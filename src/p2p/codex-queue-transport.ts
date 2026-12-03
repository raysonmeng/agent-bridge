import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { p2pRuntimeRoot } from "./mode-grant";

const execFileAsync = promisify(execFile);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Determine whether the current shell belongs to a standalone Codex CLI session
 * whose thread is managed by the local `codex app-server-daemon` (eligible for
 * real-time wake via `codex queue --thread <id> --resume`), as opposed to
 * Codex Desktop (ChatGPT.app) or T-Desk which run private stdio app-servers.
 *
 * Uses strict admission:
 *  1. `CODEX_THREAD_ID` must be a valid UUID;
 *  2. Desktop / private-host env markers must be absent (`BROWSER_USE_CODEX_APP_VERSION`,
 *     `CODEX_APP_RUNTIME_CLI_PATH`, `TDESK_*`);
 *  3. `codex app-server daemon version` must confirm a running local daemon (`status === "running"`).
 */
export function detectEligibleCodexQueueThread(
  env: NodeJS.ProcessEnv = process.env,
  checkDaemonRunning: () => boolean = isCodexLocalDaemonRunning,
): { threadId: string; codexBin: string } | null {
  const threadId = env.CODEX_THREAD_ID?.trim();
  if (!threadId || !UUID_RE.test(threadId)) return null;

  // Reject private desktop / T-Desk hosts that run isolated stdio app-servers
  if (
    env.CODEX_APP_RUNTIME_CLI_PATH ||
    env.BROWSER_USE_CODEX_APP_VERSION ||
    env.BROWSER_USE_CODEX_APP_BUILD_FLAVOR ||
    Object.keys(env).some((k) => k.startsWith("TDESK_"))
  ) {
    return null;
  }

  if (!checkDaemonRunning()) return null;
  return { threadId, codexBin: resolveCodexQueueBin(env) };
}

export function resolveCodexQueueBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.AGENTBRIDGE_CODEX_BIN?.trim();
  if (override) return override;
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
 * Push a room message into an active standalone Codex CLI thread via the official
 * `codex queue --thread <threadId> --resume --message <text>` command.
 * Verified via live PTY POC: 68ms enqueue, live TUI rendering, zero rollout fork.
 */
export async function sendCodexQueueMessage(
  params: { threadId: string; text: string; codexBin?: string; pathEnv?: string },
  run: typeof execFileAsync = execFileAsync,
): Promise<{ queued: true }> {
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

  const file = process.platform === "win32" && bin.toLowerCase().endsWith(".cmd") ? "cmd.exe" : bin;
  const args =
    file === "cmd.exe"
      ? ["/c", bin, "queue", "--thread", params.threadId, "--resume", "--message", text]
      : ["queue", "--thread", params.threadId, "--resume", "--message", text];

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
  return { queued: true };
}
