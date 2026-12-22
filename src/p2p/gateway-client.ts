import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import {
  DEFAULT_P2P_GATEWAY_PORT,
} from "./protocol";
import {
  readGatewayRecord,
  resolveGatewayPort,
  tryAcquireGatewaySpawnLock,
  type GatewayProxyRegistration,
  type GatewayRecord,
} from "./port-router";
import { tryKickstartGatewayService } from "./gateway-service";
import { p2pRuntimeRoot } from "./mode-grant";

export interface GatewayHealth {
  ok: boolean;
  pid: number;
  lanPort: number;
  sessions: number;
  routes: number;
}

export async function probeGatewayHealth(record: GatewayRecord, timeoutMs = 1_200): Promise<GatewayHealth | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${record.controlPort}/healthz`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<GatewayHealth>;
    if (body.ok !== true || body.pid !== record.pid || typeof body.lanPort !== "number") return null;
    return {
      ok: true,
      pid: body.pid,
      lanPort: body.lanPort,
      sessions: typeof body.sessions === "number" ? body.sessions : 0,
      routes: typeof body.routes === "number" ? body.routes : 0,
    };
  } catch {
    return null;
  }
}

export async function getLiveGateway(runtimeRoot = p2pRuntimeRoot()): Promise<GatewayRecord | null> {
  const rec = readGatewayRecord(runtimeRoot);
  if (!rec) return null;
  const health = await probeGatewayHealth(rec);
  return health ? rec : null;
}

/**
 * Resolve the executable entry script for spawning `p2p-gateway` from either
 * `abg` CLI / skill bundle or an external host (Claude `bridge-server.js`, Codex `daemon.js`).
 */
function resolveGatewaySpawnCommand(cliEntryOverride?: string): { command: string; args: string[] } | null {
  if (cliEntryOverride && existsSync(cliEntryOverride)) {
    return { command: process.execPath, args: [cliEntryOverride, "p2p-gateway"] };
  }
  const argv1 = process.argv[1];
  if (argv1 && (argv1.endsWith("cli.ts") || argv1.endsWith("cli.js") || argv1.endsWith("abg-p2p.js"))) {
    return { command: process.execPath, args: [resolvePath(argv1), "p2p-gateway"] };
  }
  // When running from plugins/agentbridge/server/bridge-server.js or dist/daemon.js, look for sibling cli.js or global skill bundle
  if (argv1) {
    const candidates = [
      resolvePath(argv1, "..", "cli.js"),
      resolvePath(argv1, "..", "..", "..", "dist", "cli.js"),
      resolvePath(argv1, "..", "..", "..", "skills", "abg", "scripts", "abg-p2p.js"),
    ];
    for (const c of candidates) {
      if (existsSync(c)) {
        return { command: process.execPath, args: [c, "p2p-gateway"] };
      }
    }
  }
  return null;
}

/**
 * Ensure the single machine-wide P2P gateway is running on the configured port (default 18765).
 * Uses an atomic spawn lock so concurrent sessions never race to bind the same port.
 */
export async function ensureGatewayRunning(opts: {
  cliEntry?: string;
  runtimeRoot?: string;
  timeoutMs?: number;
} = {}): Promise<GatewayRecord> {
  const runtimeRoot = opts.runtimeRoot ?? p2pRuntimeRoot();
  const existing = await getLiveGateway(runtimeRoot);
  if (existing) return existing;

  // Validate port configuration early so invalid env fails loudly
  const desiredPort = resolveGatewayPort();

  const releaseLock = tryAcquireGatewaySpawnLock(runtimeRoot);
  if (!releaseLock) {
    // Another process is currently spawning the gateway -> wait for it
    const deadline = Date.now() + (opts.timeoutMs ?? 8_000);
    while (Date.now() < deadline) {
      const live = await getLiveGateway(runtimeRoot);
      if (live) return live;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`等待 P2P 常驻网关（端口 ${desiredPort}）启动超时`);
  }

  try {
    // Re-check inside lock
    const afterLock = await getLiveGateway(runtimeRoot);
    if (afterLock) return afterLock;

    // If an OS supervisor service (LaunchAgent / systemd / schtasks) is installed for the default
    // runtime root AND default port (no env overrides), kickstart it instead of spawning a competing detached process!
    const envOverridesRuntime = Boolean(process.env.AGENTBRIDGE_P2P_RUNTIME_ROOT?.trim());
    const isDefaultRuntime =
      !envOverridesRuntime &&
      (!opts.runtimeRoot || opts.runtimeRoot === p2pRuntimeRoot()) &&
      desiredPort === DEFAULT_P2P_GATEWAY_PORT;
    const kickstarted = isDefaultRuntime ? tryKickstartGatewayService() : false;

    if (!kickstarted) {
      const spawnSpec = resolveGatewaySpawnCommand(opts.cliEntry);
      if (!spawnSpec) {
        throw new Error("未找到 abg CLI 入口，无法自动拉起单端口 P2P 常驻网关");
      }

      // Never pass Antigravity per-conversation credentials into the shared machine gateway env!
      const cleanEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...(opts.runtimeRoot ? { AGENTBRIDGE_P2P_RUNTIME_ROOT: opts.runtimeRoot } : {}),
      };
      for (const k of Object.keys(cleanEnv)) {
        if (k.startsWith("ANTIGRAVITY_")) delete cleanEnv[k];
      }

      let logFd: number | "ignore" = "ignore";
      try {
        mkdirSync(runtimeRoot, { recursive: true, mode: 0o700 });
        logFd = openSync(join(runtimeRoot, "gateway.log"), "a", 0o600);
      } catch {
        logFd = "ignore";
      }

      const child = spawn(spawnSpec.command, spawnSpec.args, {
        detached: true,
        stdio: ["ignore", logFd, logFd],
        windowsHide: true,
        env: cleanEnv,
      });
      child.unref();
    }

    const deadline = Date.now() + (opts.timeoutMs ?? 8_000);
    while (Date.now() < deadline) {
      const rec = readGatewayRecord(runtimeRoot);
      if (rec && (await probeGatewayHealth(rec, 800))) {
        return rec;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(
      `启动单端口 P2P 常驻网关（端口 ${desiredPort}）超时（如端口被占用请检查 AGENTBRIDGE_P2P_PORT；如在沙盒中请使用 BypassSandbox: true）`,
    );
  } finally {
    releaseLock();
  }
}

/**
 * Register a loopback proxy route (`/r/<roomId>/<peerId> -> 127.0.0.1:<loopbackPort>`)
 * on the machine's single-port P2P gateway for external hosts (Claude MCP bridge / Codex daemon).
 */
export async function registerGatewayProxyRoute(
  reg: GatewayProxyRegistration,
  opts: { runtimeRoot?: string; cliEntry?: string; autoStart?: boolean } = {},
): Promise<{ ok: true; lanPort: number; endpoints: string[]; loopbackUrl: string } | { ok: false; error: string }> {
  try {
    const gw =
      opts.autoStart === false
        ? await getLiveGateway(opts.runtimeRoot)
        : await ensureGatewayRunning({ runtimeRoot: opts.runtimeRoot, cliEntry: opts.cliEntry });
    if (!gw) {
      return { ok: false, error: "单端口 P2P 网关当前未运行" };
    }
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/proxy/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-Gateway-Secret": gw.controlSecret,
      },
      body: JSON.stringify(reg),
      signal: AbortSignal.timeout(3_000),
    });
    const body = (await res.json()) as {
      ok?: boolean;
      lanPort?: number;
      endpoints?: string[];
      loopbackUrl?: string;
      error?: string;
    };
    if (!body.ok || !Array.isArray(body.endpoints) || typeof body.lanPort !== "number") {
      return { ok: false, error: body.error ?? "网关注册路由失败" };
    }
    return {
      ok: true,
      lanPort: body.lanPort,
      endpoints: body.endpoints,
      loopbackUrl: body.loopbackUrl ?? body.endpoints.find((e) => e.includes("127.0.0.1")) ?? reg.loopbackUrl,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

export async function reportGatewayUiThrow(
  payload: {
    id: string;
    roomId: string;
    fromPeerId: string;
    fromName: string;
    fromAgentType: string;
    toPeerIds: string[];
    kind: "task" | "ask" | "dm" | "broadcast" | "system";
    summary: string;
    ts: number;
  },
  opts: { runtimeRoot?: string } = {},
): Promise<void> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return;
    await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/ui-throw`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-Gateway-Secret": gw.controlSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1_000),
    }).catch(() => {});
  } catch {
    /* best-effort UI feed relay */
  }
}

export async function unregisterGatewayProxyRoute(
  roomId: string,
  peerId: string,
  opts: { runtimeRoot?: string; snapshotKey?: string } = {},
): Promise<void> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return;
    await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/proxy/unregister`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-Gateway-Secret": gw.controlSecret,
      },
      body: JSON.stringify({ roomId, peerId, ...(opts.snapshotKey ? { snapshotKey: opts.snapshotKey } : {}) }),
      signal: AbortSignal.timeout(1_500),
    });
  } catch {
    /* best effort */
  }
}

/**
 * Hand off a persistent external session (e.g. Claude MCP bridge) to this machine's
 * always-on 18765 gateway when the window closes WITHOUT `/abg leave`.
 * Incoming room messages are delivered directly to THIS machine's gateway and persisted
 * to disk even if the sender later goes offline!
 */
export async function parkGatewayMailbox(
  params: { snapshotKey: string; roomId?: string; peerId?: string; agentType?: "claude" | "codex" | "agy" | "tcoder" | "tdesk" | "cli" },
  opts: { runtimeRoot?: string } = {},
): Promise<boolean> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return false;
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/mailbox/park`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-Gateway-Secret": gw.controlSecret,
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(2_500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Reclaim a previously parked machine mailbox when the host window reopens.
 * Flushes all messages received while closed into the snapshot file before returning.
 */
export async function reclaimGatewayMailbox(
  snapshotKey: string,
  opts: { runtimeRoot?: string } = {},
): Promise<{ reclaimed: boolean; itemCount: number }> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return { reclaimed: false, itemCount: 0 };
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/mailbox/reclaim`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-Gateway-Secret": gw.controlSecret,
      },
      body: JSON.stringify({ snapshotKey }),
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return { reclaimed: false, itemCount: 0 };
    const body = (await res.json()) as { reclaimed?: boolean; items?: unknown[] };
    return { reclaimed: Boolean(body.reclaimed), itemCount: Array.isArray(body.items) ? body.items.length : 0 };
  } catch {
    return { reclaimed: false, itemCount: 0 };
  }
}

export async function lookupLocalRoomKeyOnGateway(
  roomId: string,
  opts: { runtimeRoot?: string } = {},
): Promise<string | null> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return null;
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/room-key?room=${encodeURIComponent(roomId)}`, {
      method: "GET",
      headers: { "X-ABG-Gateway-Secret": gw.controlSecret },
      signal: AbortSignal.timeout(1_500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: boolean; key?: string | null };
    return body.ok && typeof body.key === "string" && body.key ? body.key : null;
  } catch {
    return null;
  }
}

export async function listGatewayRooms(
  opts: { runtimeRoot?: string } = {},
): Promise<
  Array<{
    roomId: string;
    peerId: string;
    peerCount: number;
    locked: boolean;
    loopbackUrl: string;
    endpoints: string[];
  }>
> {
  try {
    const gw = await getLiveGateway(opts.runtimeRoot);
    if (!gw) return [];
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/rooms`, {
      method: "GET",
      headers: { "X-ABG-Gateway-Secret": gw.controlSecret },
      signal: AbortSignal.timeout(1_500),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { ok?: boolean; rooms?: Array<any> };
    return body.ok && Array.isArray(body.rooms) ? body.rooms : [];
  } catch {
    return [];
  }
}
