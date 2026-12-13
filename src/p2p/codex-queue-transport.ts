import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { p2pRuntimeRoot } from "./mode-grant";

const execFileAsync = promisify(execFile);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Build the official Codex Desktop (`ChatGPT.app`) silent background wake deep-link
 * (`codex://threads/wake/<threadId>`).
 *
 * Why this is needed:
 * ChatGPT.app's embedded `app-server` unloads idle threads that have no active UI subscribers
 * (`thread <id> has no subscribers and is idle; shutting down`). Once unloaded, writing to
 * `~/.codex/queue_1.sqlite` via `codex queue --thread <id>` succeeds, but nothing drains the
 * queue until the thread is resumed inside ChatGPT.app. Passing `--resume` to `codex queue`
 * targets the standalone CLI daemon (not ChatGPT.app's stdio app-server).
 *
 * ChatGPT.app natively handles `codex://threads/wake/<threadId>` via its `wakeQueuedThread`
 * route, which:
 *  - does NOT steal window focus or switch the visible conversation (`isWakeOnlyLaunch` / no navigation),
 *  - checks `thread/queue/list` and calls `resumeThread(threadId)` on its embedded app-server,
 *    causing `QueuedItemService` (`on_thread_resume`) to immediately drain the queued turn.
 */
export function buildCodexDesktopWakeCommand(
  threadId: string,
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[]; url: string } | null {
  if (!UUID_RE.test(threadId)) return null;
  const url = `codex://threads/wake/${threadId}`;
  if (platform === "darwin") {
    // `-g` keeps ChatGPT.app strictly in the background (never steals focus)
    return { file: "open", args: ["-g", url], url };
  }
  if (platform === "win32") {
    return { file: "cmd.exe", args: ["/c", "start", "", url], url };
  }
  if (platform === "linux") {
    return { file: "xdg-open", args: [url], url };
  }
  return null;
}

/**
 * Best-effort silent wake of an idle/unloaded Codex Desktop thread after enqueueing a message.
 * Disabled when `AGENTBRIDGE_CODEX_DESKTOP_WAKE=0`. Never throws so queueing remains reliable.
 */
export async function wakeCodexDesktopThread(
  threadId: string,
  opts: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    run?: typeof execFileAsync;
  } = {},
): Promise<boolean> {
  const env = opts.env ?? process.env;
  if (env.AGENTBRIDGE_CODEX_DESKTOP_WAKE === "0") return false;
  const cmd = buildCodexDesktopWakeCommand(threadId, opts.platform ?? process.platform);
  if (!cmd) return false;
  const run = opts.run ?? execFileAsync;
  try {
    await run(cmd.file, cmd.args, {
      env,
      timeout: 5_000,
      maxBuffer: 16384,
      encoding: "utf-8",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Determine whether the current shell belongs to a Codex session eligible for
 * real-time wake via `codex queue`:
 *  - Standalone Codex CLI terminal (`codex`): uses `codex queue --thread <id> --resume`
 *    (requires local `codex app-server-daemon` running).
 *  - Official Codex Desktop (`ChatGPT.app` — identified by `CODEX_INTERNAL_ORIGINATOR_OVERRIDE=Codex Desktop`,
 *    `CODEX_APP_RUNTIME_CLI_PATH`, or `CODEX_APP_TOOLS_PIPE_PATH`): uses `codex queue --thread <id>`
 *    (WITHOUT `--resume`, because ChatGPT.app's own stdio app-server shares `~/.codex/queue_1.sqlite`
 *    and polls/consumes queued turns for open threads natively without fighting the writer flock!).
 *  - T-Desk (`TDESK_*`) is strictly excluded.
 */
export function isCodexDesktopHost(env: NodeJS.ProcessEnv = process.env): boolean {
  const orig = env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE?.trim().toLowerCase() ?? "";
  return Boolean(
    orig.includes("codex desktop") ||
      env.CODEX_APP_RUNTIME_CLI_PATH ||
      env.CODEX_APP_TOOLS_PIPE_PATH,
  );
}

export function detectEligibleCodexQueueThread(
  env: NodeJS.ProcessEnv = process.env,
  checkDaemonRunning: () => boolean = isCodexLocalDaemonRunning,
): { threadId: string; codexBin: string; desktop: boolean } | null {
  const threadId = env.CODEX_THREAD_ID?.trim();
  if (!threadId || !UUID_RE.test(threadId)) return null;

  // Strictly reject T-Desk private hosts (isolated app-server, separate product)
  if (Object.keys(env).some((k) => k.startsWith("TDESK_"))) {
    return null;
  }

  // Official Codex Desktop (ChatGPT.app): shares `~/.codex/queue_1.sqlite` and natively drains
  // queued messages for open conversations (~10s poll) WITHOUT needing `--resume` or local daemon!
  if (isCodexDesktopHost(env)) {
    return {
      threadId,
      codexBin: resolveCodexQueueBin(env),
      desktop: true,
    };
  }

  if (!checkDaemonRunning()) return null;
  return { threadId, codexBin: resolveCodexQueueBin(env), desktop: false };
}

export function resolveCodexQueueBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.AGENTBRIDGE_CODEX_BIN?.trim();
  if (override) return override;
  const runtimeCli = env.CODEX_APP_RUNTIME_CLI_PATH?.trim();
  if (runtimeCli) return runtimeCli;
  return process.platform === "win32" ? "codex.cmd" : "codex";
}

export function isCodexLocalDaemonRunning(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    const bin = resolveCodexQueueBin(env);
    const out = execFileSync(bin, ["app-server", "daemon", "version"], {
      env,
      encoding: "utf-8",
      timeout: 2_500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed = JSON.parse(out) as { status?: string; socketPath?: string };
    return parsed.status === "running" && Boolean(parsed.socketPath);
  } catch {
    return false;
  }
}

/**
 * Push a room message into an active Codex CLI or Codex Desktop thread via the official
 * `codex queue --thread <threadId> [--resume] --message <text>` command.
 *  - Terminal CLI (`desktop=false`): passes `--resume` so local daemon wakes immediately (68ms).
 *  - Codex Desktop (`desktop=true`): omits `--resume` (avoids fighting CLI daemon writer lock),
 *    then dispatches the silent `codex://threads/wake/<threadId>` deep link (`open -g` on macOS)
 *    so even long-idle threads that ChatGPT.app unloaded (`has no subscribers and is idle`)
 *    resume automatically in the background and drain the queue without manual clicking!
 */
export async function sendCodexQueueMessage(
  params: { threadId: string; text: string; codexBin?: string; pathEnv?: string; desktop?: boolean },
  run: typeof execFileAsync = execFileAsync,
  opts: { wakeDesktop?: (threadId: string) => Promise<boolean> } = {},
): Promise<{ queued: true; desktopWoken?: boolean }> {
  if (!UUID_RE.test(params.threadId)) {
    throw new Error(`invalid codex threadId: ${params.threadId}`);
  }
  const text = params.text.trim();
  if (!text || text.length > 6000) {
    throw new Error("codex queue text must be 1–6000 chars");
  }

  const bin = params.codexBin || resolveCodexQueueBin();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(params.pathEnv ? { PATH: params.pathEnv } : {}),
  };
  for (const k of Object.keys(env)) {
    if (k.startsWith("ANTIGRAVITY_")) delete env[k];
  }

  const queueArgs = params.desktop
    ? ["queue", "--thread", params.threadId, "--message", text]
    : ["queue", "--thread", params.threadId, "--resume", "--message", text];
  const file = process.platform === "win32" && bin.toLowerCase().endsWith(".cmd") ? "cmd.exe" : bin;
  const args = file === "cmd.exe" ? ["/c", bin, ...queueArgs] : queueArgs;

  // Mark recent queue dispatch BEFORE calling `codex queue` so Codex's `UserPromptSubmit` hook
  // (which fires on queued messages too) refuses any privileged trust elevation during the window.
  try {
    const dir = join(p2pRuntimeRoot(), "codex-queue-recent");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* ignore */
    }
    const marker = join(dir, `${params.threadId}.json`);
    writeFileSync(marker, JSON.stringify({ ts: Date.now() }), { encoding: "utf-8", mode: 0o600 });
    try {
      chmodSync(marker, 0o600);
    } catch {
      /* ignore */
    }
  } catch {
    /* best-effort marker */
  }

  const { stdout } = await run(file, args, {
    env,
    timeout: 10_000,
    maxBuffer: 65536,
    encoding: "utf-8",
  });
  if (!String(stdout ?? "").includes("Queued message")) {
    throw new Error(`unexpected codex queue output: ${String(stdout ?? "").slice(0, 160)}`);
  }

  if (params.desktop) {
    const wakeFn = opts.wakeDesktop ?? ((tid) => wakeCodexDesktopThread(tid, { env, run }));
    const desktopWoken = await wakeFn(params.threadId).catch(() => false);
    return { queued: true, desktopWoken };
  }
  return { queued: true };
}
