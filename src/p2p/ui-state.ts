import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { Database } from "bun:sqlite";
import { encodeClaudeProjectDir, findLatestClaudeSession } from "../claude-session";
import { p2pRuntimeRoot } from "./mode-grant";
import { sanitizeInline, type P2PAgentType, type PeerActivity } from "./protocol";

export interface UiPeerSnapshot {
  peerId: string;
  displayName: string;
  agentType: P2PAgentType | string;
  joinNumber?: number;
  role?: string;
  isLeader?: boolean;
  modeTag?: string;
  connected: boolean;
  reconnecting: boolean;
  offline: boolean;
  /** True if verified same-machine peer. */
  local: boolean;
  /** True if verified long-term paired remote machine. */
  pairedMachine?: boolean;
  pairedMachineLabel?: string;
  /** Remote machine identifier / host hint derived from endpoints when non-local (never includes secrets). */
  remoteHost?: string;
  trustRemainingMs?: number;
  trusted: boolean;
  windowOpen?: boolean;
  activity?: PeerActivity;
  /** Recent message burst count in last 60s for `super`-busy detection. */
  recentMsgCount: number;
  /** Pending offline backlog count when hosted locally in gateway. */
  backlogCount?: number;
}

export interface UiRoomSnapshot {
  roomId: string;
  locked: boolean;
  peerCount: number;
  peers: UiPeerSnapshot[];
}

export interface UiSoloSession {
  id: string;
  displayName: string;
  agentType: P2PAgentType | "unknown";
  cwd?: string;
  state: "busy" | "idle";
  summary?: string;
  updatedAt: number;
  source: "claude-bridge" | "codex-lock" | "agy-hub";
}

export interface UiThrowEvent {
  type: "throw";
  id: string;
  roomId: string;
  fromPeerId: string;
  fromName: string;
  fromAgentType: string;
  toPeerIds: string[];
  kind: "task" | "ask" | "dm" | "broadcast" | "system";
  summary: string;
  ts: number;
}

export interface UiWorldSnapshot {
  ts: number;
  lanPort: number;
  hostName?: string;
  rooms: UiRoomSnapshot[];
  solos: UiSoloSession[];
  recentThrows: UiThrowEvent[];
}

export function isLoopbackRemoteIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1" || clean.startsWith("127.");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

export function extractRemoteHostHint(endpoints: string[] | undefined): string | undefined {
  if (!Array.isArray(endpoints)) return undefined;
  for (const ep of endpoints) {
    try {
      const u = new URL(ep);
      const h = u.hostname.toLowerCase();
      if (h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]") continue;
      return h;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

export interface ClaudeBridgeRoomEnrichment {
  roomId: string;
  locked: boolean;
  peers: Array<{
    peerId: string;
    displayName: string;
    agentType: string;
    joinNumber?: number;
    role?: string;
    isLeader?: boolean;
    modeTag?: string;
    connected: boolean;
    reconnecting: boolean;
    offline?: boolean;
    local?: boolean;
    pairedMachine?: boolean;
    pairedMachineLabel?: string;
    endpoints?: string[];
    trustRemainingMs?: number;
    trusted: boolean;
    windowOpen?: boolean;
    activity?: PeerActivity;
  }>;
}

/**
 * Best-effort read-only activity probe for a local Claude Code window by checking
 * its session transcript `.jsonl` mtime (never reads prompt/message content!).
 * Active write within the last 18s -> `busy`; otherwise `idle`.
 */
function probeClaudeTranscriptActivity(cwd?: string, sessionId?: string): { state: "busy" | "idle"; updatedAt?: number } {
  if (!cwd) return { state: "idle" };
  try {
    const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
    if (sessionId && /^[0-9a-f-]{16,64}$/i.test(sessionId)) {
      const exactFile = join(claudeHome, "projects", encodeClaudeProjectDir(cwd), `${sessionId}.jsonl`);
      if (existsSync(exactFile)) {
        const st = statSync(exactFile);
        return {
          state: Date.now() - st.mtimeMs < 18_000 ? "busy" : "idle",
          updatedAt: st.mtimeMs,
        };
      }
    }
    const latest = findLatestClaudeSession(cwd, claudeHome);
    if (latest) {
      return {
        state: Date.now() - latest.mtimeMs < 18_000 ? "busy" : "idle",
        updatedAt: latest.mtimeMs,
      };
    }
  } catch {
    /* ignore */
  }
  return { state: "idle" };
}

/**
 * Scan local Claude Code bridges (`/tmp/abg-p2p-<uid>/claude-bridges/*.json`).
 * Purely read-only:
 *  - Returns unjoined live bridges as `solos` (with real transcript mtime busy/idle!).
 *  - Also returns rich `roomEnrichments` for bridges that ARE in a room (so Claude-only
 *    proxy rooms show real displayNames, roles, activities, and full peer rosters!).
 */
async function scanLocalClaudeBridges(
  runtimeRoot: string,
  activeRoomPeerIds: Set<string>,
): Promise<{ solos: UiSoloSession[]; roomEnrichments: ClaudeBridgeRoomEnrichment[] }> {
  const dir = join(runtimeRoot, "claude-bridges");
  if (!existsSync(dir)) return { solos: [], roomEnrichments: [] };
  const solos: UiSoloSession[] = [];
  const roomEnrichments: ClaudeBridgeRoomEnrichment[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return { solos: [], roomEnrichments: [] };
  }

  await Promise.all(
    files.slice(0, 32).map(async (f) => {
      try {
        const raw = JSON.parse(readFileSync(join(dir, f), "utf-8")) as {
          claudePid?: number;
          bridgePid?: number;
          port?: number;
          secret?: string;
          cwd?: string;
          startedAt?: number;
        };
        if (typeof raw.claudePid === "number" && !isPidAlive(raw.claudePid)) return;
        if (typeof raw.bridgePid === "number" && !isPidAlive(raw.bridgePid)) return;
        let inRoom = false;
        let peerId: string | undefined;
        let sessionId: string | undefined;
        if (typeof raw.port === "number" && raw.port > 0 && typeof raw.secret === "string" && raw.secret) {
          try {
            const res = await fetch(`http://127.0.0.1:${raw.port}/control`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-ABG-Control-Secret": raw.secret,
              },
              body: JSON.stringify({ action: "status" }),
              signal: AbortSignal.timeout(450),
            });
            if (res.ok) {
              const data = (await res.json()) as {
                roomId?: string;
                peerId?: string;
                displayName?: string;
                role?: string;
                locked?: boolean;
                sessionId?: string;
                peers?: ClaudeBridgeRoomEnrichment["peers"];
              };
              if (typeof data.sessionId === "string" && data.sessionId) sessionId = data.sessionId;
              if (data.roomId) {
                inRoom = true;
                if (Array.isArray(data.peers) && data.peers.length > 0) {
                  roomEnrichments.push({
                    roomId: data.roomId,
                    locked: Boolean(data.locked),
                    peers: data.peers,
                  });
                } else if (data.peerId) {
                  const act = probeClaudeTranscriptActivity(raw.cwd, sessionId);
                  roomEnrichments.push({
                    roomId: data.roomId,
                    locked: Boolean(data.locked),
                    peers: [
                      {
                        peerId: data.peerId,
                        displayName: data.displayName || data.peerId,
                        agentType: "claude",
                        ...(data.role ? { role: data.role } : {}),
                        connected: true,
                        reconnecting: false,
                        offline: false,
                        local: true,
                        trusted: true,
                        windowOpen: true,
                        activity: { state: act.state, updatedAt: act.updatedAt ?? Date.now() },
                      },
                    ],
                  });
                }
              }
              if (typeof data.peerId === "string") peerId = data.peerId;
            }
          } catch {
            /* bridge busy or unreachable */
          }
        }
        if (inRoom || (peerId && activeRoomPeerIds.has(peerId))) return;
        const proj = raw.cwd ? basename(raw.cwd) : `pid-${raw.claudePid ?? f}`;
        const probed = probeClaudeTranscriptActivity(raw.cwd, sessionId);
        solos.push({
          id: `solo:claude:${raw.claudePid ?? f}`,
          displayName: sanitizeInline(`Claude·${proj}`, 36),
          agentType: "claude",
          cwd: raw.cwd,
          state: probed.state,
          summary: probed.state === "busy" ? `执行中 · ${proj}` : raw.cwd ? `未入房 · ${proj}` : "未入房 · 本地会话",
          updatedAt: probed.updatedAt ?? (typeof raw.startedAt === "number" ? raw.startedAt : Date.now()),
          source: "claude-bridge",
        });
      } catch {
        /* ignore malformed entry */
      }
    }),
  );
  return { solos, roomEnrichments };
}

/**
 * Scan active unjoined Codex CLI / Desktop threads holding a live writer lock
 * in `~/.codex/thread-writer-locks/*.lock`. Purely read-only metadata lookup.
 */
function scanUnjoinedCodexThreads(hostedSessionKeys: Set<string>): UiSoloSession[] {
  const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
  const locksDir = join(codexHome, "thread-writer-locks");
  if (!existsSync(locksDir)) return [];

  // Identify thread UUIDs whose lock file is actively held by a live process (`lsof` on POSIX; mtime fallback on Windows)
  const activeThreadIds = new Set<string>();
  const uuidRe = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.lock$/i;
  if (process.platform !== "win32") {
    try {
      const lsofOut = execFileSync("lsof", ["+D", locksDir], {
        encoding: "utf-8",
        timeout: 1_500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      for (const line of lsofOut.split("\n")) {
        const m = uuidRe.exec(line.trim());
        if (m?.[1]) activeThreadIds.add(m[1].toLowerCase());
      }
    } catch {
      /* fallback below */
    }
  }
  if (activeThreadIds.size === 0) {
    try {
      const cutoff = Date.now() - 30 * 60 * 1000;
      for (const f of readdirSync(locksDir)) {
        const m = uuidRe.exec(f);
        if (!m?.[1]) continue;
        try {
          if (statSync(join(locksDir, f)).mtimeMs >= cutoff) {
            activeThreadIds.add(m[1].toLowerCase());
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      return [];
    }
  }

  // Filter out threads already hosted in a P2P room
  const candidateIds = [...activeThreadIds].filter(
    (tid) =>
      !hostedSessionKeys.has(`codex-queue:${tid}`) &&
      !hostedSessionKeys.has(`codex-desktop:${tid}`) &&
      !hostedSessionKeys.has(`codex-cli:${tid}`),
  );
  if (candidateIds.length === 0) return [];

  let stateFiles: string[] = [];
  try {
    stateFiles = readdirSync(codexHome)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => {
        const na = Number.parseInt(a.slice(6, -7), 10) || 0;
        const nb = Number.parseInt(b.slice(6, -7), 10) || 0;
        return nb - na;
      });
  } catch {
    return [];
  }

  const out: UiSoloSession[] = [];
  for (const tid of candidateIds.slice(0, 16)) {
    let row: { title?: string; cwd?: string; rollout_path?: string; updated_at_ms?: number } | null = null;
    for (const f of stateFiles) {
      let db: Database | null = null;
      try {
        db = new Database(join(codexHome, f), { readonly: true });
        row =
          db
            .query<{ title?: string; cwd?: string; rollout_path?: string; updated_at_ms?: number }, [string]>(
              "SELECT title, cwd, rollout_path, updated_at_ms FROM threads WHERE id = ? LIMIT 1",
            )
            .get(tid) ?? null;
        if (row) break;
      } catch {
        /* try next sqlite */
      } finally {
        try {
          db?.close();
        } catch {
          /* ignore */
        }
      }
    }

    let state: "busy" | "idle" = "idle";
    let updatedAt = row?.updated_at_ms ?? Date.now();
    if (row?.rollout_path && existsSync(row.rollout_path)) {
      try {
        const st = statSync(row.rollout_path);
        updatedAt = st.mtimeMs;
        if (Date.now() - st.mtimeMs < 45_000) {
          const tailBytes = Math.min(st.size, 8192);
          const buf = Buffer.alloc(tailBytes);
          const fd = openSync(row.rollout_path, "r");
          try {
            readSync(fd, buf, 0, tailBytes, Math.max(0, st.size - tailBytes));
          } finally {
            closeSync(fd);
          }
          const lines = buf.toString("utf-8").trim().split("\n").slice(-6);
          let sawComplete = false;
          for (let i = lines.length - 1; i >= 0; i--) {
            try {
              const ev = JSON.parse(lines[i]!) as { type?: string; payload?: { type?: string } };
              if (ev.type === "event_msg" && (ev.payload?.type === "task_complete" || ev.payload?.type === "turn_aborted")) {
                sawComplete = true;
                break;
              }
            } catch {
              /* partial */
            }
          }
          if (!sawComplete) state = "busy";
        }
      } catch {
        /* ignore */
      }
    }

    const proj = row?.cwd ? basename(row.cwd) : tid.slice(0, 6);
    const title = row?.title ? sanitizeInline(row.title, 42) : undefined;
    out.push({
      id: `solo:codex:${tid}`,
      displayName: sanitizeInline(`Codex·${proj}`, 36),
      agentType: "codex",
      cwd: row?.cwd,
      state,
      summary: title || `未入房 · ${proj}`,
      updatedAt,
      source: "codex-lock",
    });
  }
  return out;
}

/**
 * Best-effort read-only scan of recent unjoined Antigravity conversations via the live
 * in-memory local Hub LS endpoint (never reads credentials from disk).
 */
async function scanUnjoinedAgyConversations(
  endpoint: { lsAddress: string; csrfToken: string } | null,
  hostedSessionKeys: Set<string>,
): Promise<UiSoloSession[]> {
  if (!endpoint) return [];
  try {
    const res = await fetch(`http://${endpoint.lsAddress}/product.v1.ConversationService/ListConversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": endpoint.csrfToken,
      },
      body: JSON.stringify({ pageSize: 16 }),
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      conversations?: Array<{
        conversationId?: string;
        id?: string;
        annotations?: { title?: string };
        state?: { runState?: string; summary?: string };
        updateTime?: string;
      }>;
    };
    const list = Array.isArray(data.conversations) ? data.conversations : [];
    const cutoff = Date.now() - 4 * 60 * 60 * 1000; // recent 4h
    const out: UiSoloSession[] = [];
    for (const c of list) {
      const cid = (c.conversationId || c.id || "").trim();
      if (!cid || hostedSessionKeys.has(`agy:${cid}`)) continue;
      const runState = c.state?.runState ?? "";
      const isRunning = runState === "RUN_STATE_RUNNING";
      const updatedMs = c.updateTime ? Date.parse(c.updateTime) || Date.now() : Date.now();
      if (!isRunning && updatedMs < cutoff) continue;
      const title = sanitizeInline(c.annotations?.title || c.state?.summary || `Agy·${cid.slice(0, 6)}`, 36);
      out.push({
        id: `solo:agy:${cid}`,
        displayName: title.startsWith("Agy") ? title : sanitizeInline(`Agy·${title}`, 36),
        agentType: "agy",
        state: isRunning ? "busy" : "idle",
        summary: sanitizeInline(c.state?.summary || c.annotations?.title || "未入房 · Antigravity", 50),
        updatedAt: updatedMs,
        source: "agy-hub",
      });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function scanLocalSoloSessions(opts: {
  runtimeRoot?: string;
  hostedSessionKeys: Set<string>;
  activeRoomPeerIds: Set<string>;
  latestAgyLsEndpoint: { lsAddress: string; csrfToken: string } | null;
}): Promise<{ solos: UiSoloSession[]; claudeRoomEnrichments: ClaudeBridgeRoomEnrichment[] }> {
  const runtimeRoot = opts.runtimeRoot ?? p2pRuntimeRoot();
  const [claudeScan, agySolos] = await Promise.all([
    scanLocalClaudeBridges(runtimeRoot, opts.activeRoomPeerIds),
    scanUnjoinedAgyConversations(opts.latestAgyLsEndpoint, opts.hostedSessionKeys),
  ]);
  const codexSolos = scanUnjoinedCodexThreads(opts.hostedSessionKeys);
  return {
    solos: [...claudeScan.solos, ...codexSolos, ...agySolos],
    claudeRoomEnrichments: claudeScan.roomEnrichments,
  };
}
