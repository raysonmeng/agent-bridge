import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { Database } from "bun:sqlite";
import { encodeClaudeProjectDir, findLatestClaudeSession } from "../claude-session";
import { openSqliteReadonlySafe } from "./ui-focus";
import { p2pRuntimeRoot } from "./mode-grant";
import { sanitizeInline, type P2PAgentType, type PeerActivity } from "./protocol";

export type UiClientSurface = "cli" | "gui";

export interface UiPeerSnapshot {
  peerId: string;
  /** Local hosted sessionKey (e.g. `tdesk:<chatId>`, `tcoder:<threadId>`, `agy:<convId>`) when hosted on this machine. */
  sessionKey?: string;
  displayName: string;
  agentType: P2PAgentType | string;
  /** Whether this session is running in a desktop GUI app (`gui`) or terminal/headless CLI (`cli`). */
  surface?: UiClientSurface;
  /** True when the localhost UI can directly move/leave this session (same-machine hosted or controllable Claude bridge). */
  movable?: boolean;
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
  /** Real epoch ms of the session's last observed work/turn update (transcript mtime / rollout mtime / Hub updateTime). */
  lastWorkedAt?: number;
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
  surface: UiClientSurface;
  /** True when the localhost UI can drag this solo session directly into a room. */
  movable?: boolean;
  pid?: number;
  tty?: string;
  cwd?: string;
  state: "busy" | "idle";
  summary?: string;
  updatedAt: number;
  /** Real epoch ms of the session's last observed work/turn update (only populated when backed by real transcript/rollout/Hub timestamp). */
  lastWorkedAt?: number;
  source: "claude-bridge" | "codex-lock" | "agy-hub" | "ps-cli";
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

/**
 * Full-text room message event streamed on `/ui/events` as `event: roomMessage`
 * and queryable via `GET /ui/room-messages` (kept separate from lightweight `UiThrowEvent`
 * so canvas paper-plane animations stay compact while the chat drawer shows full DLP-scrubbed replies).
 */
export interface UiRoomMessageEvent {
  type: "roomMessage";
  seq: number;
  id: string;
  roomId: string;
  fromPeerId: string;
  fromName: string;
  fromAgentType: string;
  originKind?: "human" | "agent";
  mentions: string[];
  dmTo?: string;
  kind: "task" | "ask" | "dm" | "broadcast" | "system";
  text: string;
  redacted?: boolean;
  ts: number;
}

export interface UiPresenceEvent {
  type: "presence";
  kind: "join" | "leave" | "kicked" | "window_closed" | "timeout";
  roomId: string;
  peerId: string;
  displayName: string;
  agentType: string;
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

interface PsProcessEntry {
  pid: number;
  ppid: number;
  pcpu: number;
  tty: string;
  command: string;
}

/** Single lightweight `ps` snapshot shared across all solo scanners in one refresh cycle. */
function captureLocalProcessTable(): Map<number, PsProcessEntry> {
  const map = new Map<number, PsProcessEntry>();
  if (process.platform === "win32") return map;
  try {
    const out = execFileSync("ps", ["-eo", "pid=,ppid=,pcpu=,tty=,command="], {
      encoding: "utf-8",
      timeout: 1_200,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const rawLine of out.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const m = /^(\d+)\s+(\d+)\s+([0-9.]+)\s+(\S+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const pid = Number.parseInt(m[1]!, 10);
      const ppid = Number.parseInt(m[2]!, 10);
      const pcpu = Number.parseFloat(m[3]!) || 0;
      if (!Number.isFinite(pid)) continue;
      map.set(pid, { pid, ppid, pcpu, tty: m[4]!, command: m[5]! });
    }
  } catch {
    /* ignore */
  }
  return map;
}

/**
 * Sum CPU% of a process and its direct non-bridge/non-MCP children.
 * IMPORTANT: Idle Claude/AGY sessions frequently keep long-lived MCP bridge/server children
 * (e.g. `agy-bridge.mjs`, `python` MCP/helper servers, `caffeinate`, `/bin/sh` watchers) at 0% CPU!
 * Never mark a session `busy` merely because it has a 0% CPU `bun`/`node`/`python` child —
 * require REAL CPU activity (`pcpu >= 2.5`) on the child or an actual running build/test/VCS command!
 */
function computeProcessActivityCpu(pid: number, psTable: Map<number, PsProcessEntry>): { pcpu: number; hasActiveChild: boolean } {
  const self = psTable.get(pid);
  let totalCpu = self?.pcpu ?? 0;
  let hasActiveChild = false;
  for (const entry of psTable.values()) {
    if (entry.ppid !== pid) continue;
    const cmd = entry.command;
    // Skip resident MCP servers, bridges, watchers, and keepalive helpers
    if (
      cmd.includes("bridge-server.js") ||
      cmd.includes("run-with-bun.mjs") ||
      cmd.includes("-bridge") ||
      cmd.includes("mcp") ||
      cmd.includes("caffeinate") ||
      cmd.includes("watcher=$!")
    ) {
      continue;
    }
    totalCpu += entry.pcpu;
    if (entry.pcpu >= 2.5) {
      hasActiveChild = true;
    } else if (entry.pcpu >= 0.5 && /\b(go\s+(test|build)|cargo\s+(test|build)|pytest|vitest|bun\s+test|npm\s+run|tsc|make|git\s+(push|pull|clone|rebase))\b/.test(cmd)) {
      hasActiveChild = true;
    }
  }
  return { pcpu: totalCpu, hasActiveChild };
}

export interface ClaudeBridgeRoomEnrichment {
  roomId: string;
  locked: boolean;
  /** The local Claude bridge's own peerId (directly controllable via its loopback `/control`). */
  selfPeerId?: string;
  peers: Array<{
    peerId: string;
    displayName: string;
    agentType: string;
    surface?: UiClientSurface;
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
    lastWorkedAt?: number;
  }>;
}

/**
 * Read exact Claude Code `(sessionId, cwd)` for a live Claude PID from `~/.claude/sessions/<pid>.json`.
 * This is Claude Code's native per-PID registry — works for BOTH room bridges and standalone `claude` CLIs!
 */
export function lookupClaudePidSession(
  claudePid: number | undefined,
  claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
): { sessionId: string; cwd?: string } | null {
  if (typeof claudePid !== "number" || !Number.isInteger(claudePid) || claudePid <= 0) return null;
  try {
    const file = join(claudeHome, "sessions", `${claudePid}.json`);
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, "utf-8")) as { pid?: number; sessionId?: string; cwd?: string };
    if (typeof raw.sessionId === "string" && /^[0-9a-f-]{16,64}$/i.test(raw.sessionId)) {
      return { sessionId: raw.sessionId, ...(typeof raw.cwd === "string" && raw.cwd ? { cwd: raw.cwd } : {}) };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Inspect the tail of a Claude Code `.jsonl` transcript file to accurately determine whether a turn
 * is CURRENTLY IN FLIGHT (`busy`) vs COMPLETED (`idle`).
 *
 * Unlike a naive `mtime < 30s` check:
 * - A completed turn (`system:turn_duration`, `system:stop_hook_summary`, `system:away_summary`,
 *   or `assistant` with `stop_reason === "end_turn"`) immediately reports `idle` even 1s after finishing!
 * - An in-flight turn (`api-request`, `api-request-route`, `user` tool_result/prompt, or
 *   `assistant` with `stop_reason === "tool_use"`) stays `busy` up to 5 minutes while the LLM thinks
 *   or a long shell command runs (0% CPU on Claude itself!).
 */
export function inspectClaudeTranscriptState(
  transcriptPath: string,
  nowMs = Date.now(),
): { state: "busy" | "idle"; summary?: string; updatedAt: number } | null {
  try {
    if (!existsSync(transcriptPath)) return null;
    const st = statSync(transcriptPath);
    const ageMs = Math.max(0, nowMs - st.mtimeMs);
    // Older than 5 minutes without a single transcript write -> definitely idle
    if (ageMs > 5 * 60_000) {
      return { state: "idle", updatedAt: st.mtimeMs };
    }
    const tailBytes = Math.min(st.size, 12_288);
    const buf = Buffer.alloc(tailBytes);
    const fd = openSync(transcriptPath, "r");
    try {
      readSync(fd, buf, 0, tailBytes, Math.max(0, st.size - tailBytes));
    } finally {
      closeSync(fd);
    }
    const lines = buf.toString("utf-8").trim().split("\n").slice(-16);
    let lastToolName = "";
    for (let i = lines.length - 1; i >= 0; i--) {
      let ev: any;
      try {
        ev = JSON.parse(lines[i]!);
      } catch {
        continue;
      }
      const evType = typeof ev.type === "string" ? ev.type : "";
      const sub = typeof ev.subtype === "string" ? ev.subtype : "";

      // Explicit turn-finished markers -> immediately IDLE!
      if (
        evType === "system" &&
        (sub === "turn_duration" || sub === "stop_hook_summary" || sub === "away_summary")
      ) {
        return { state: "idle", updatedAt: st.mtimeMs };
      }
      if (evType === "assistant") {
        const stopReason = ev.message?.stop_reason;
        const content = Array.isArray(ev.message?.content) ? ev.message.content : [];
        for (let k = content.length - 1; k >= 0; k--) {
          if (content[k]?.type === "tool_use" && typeof content[k]?.name === "string" && !lastToolName) {
            lastToolName = content[k].name;
          }
        }
        if (stopReason === "end_turn" || stopReason === "stop_sequence" || stopReason === "max_tokens") {
          return { state: "idle", updatedAt: st.mtimeMs };
        }
        if (stopReason === "tool_use") {
          return {
            state: "busy",
            summary: lastToolName ? `调用 ${lastToolName}` : "执行工具中",
            updatedAt: st.mtimeMs,
          };
        }
        // Streaming assistant message without stop_reason yet (within 3m) -> BUSY
        if (ageMs < 3 * 60_000) {
          return { state: "busy", summary: "思考/生成中", updatedAt: st.mtimeMs };
        }
        return { state: "idle", updatedAt: st.mtimeMs };
      }
      if (evType === "api-request" || evType === "api-request-route" || evType === "progress") {
        // An LLM API request was just dispatched and no `assistant:end_turn` or `turn_duration` followed!
        if (ageMs < 3 * 60_000) {
          return {
            state: "busy",
            summary: lastToolName ? `调用 ${lastToolName}` : "等待模型响应中",
            updatedAt: st.mtimeMs,
          };
        }
        return { state: "idle", updatedAt: st.mtimeMs };
      }
      if (evType === "user") {
        // User message or tool_result written, awaiting assistant turn
        if (ageMs < 3 * 60_000) {
          return { state: "busy", summary: "处理输入/工具结果中", updatedAt: st.mtimeMs };
        }
        return { state: "idle", updatedAt: st.mtimeMs };
      }
    }
    return { state: "idle", updatedAt: st.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Inspect a Codex `.jsonl` rollout file tail cleanly (works for both room sessions & solo threads,
 * covering both Codex CLI `function_call` AND Codex Desktop `custom_tool_call` / `item_completed` / Computer Use):
 * - If the latest turn ended with `task_complete` or `turn_aborted` -> immediately `idle`!
 * - If a turn is mid-flight (any active tool/reasoning/item/token event without a subsequent
 *   `task_complete`/`turn_aborted`) and modified within 3 minutes -> `busy`!
 * - Also handles oversized base64 screenshot lines (>64KB) written within the last 25s -> `busy`!
 */
export function inspectCodexRolloutState(
  rolloutPath: string,
  nowMs = Date.now(),
): {
  state: "busy" | "idle";
  lastToolName?: string;
  updatedAt: number;
  /** How the latest turn terminated when `state === "idle"` (`turn_aborted` = user hit Stop/interrupted). */
  lastTermination?: "task_complete" | "turn_aborted";
} | null {
  try {
    if (!existsSync(rolloutPath)) return null;
    const st = statSync(rolloutPath);
    const ageMs = Math.max(0, nowMs - st.mtimeMs);
    if (ageMs > 3 * 60_000) {
      return { state: "idle", updatedAt: st.mtimeMs };
    }
    const tailBytes = Math.min(st.size, 65_536);
    const buf = Buffer.alloc(tailBytes);
    const fd = openSync(rolloutPath, "r");
    try {
      readSync(fd, buf, 0, tailBytes, Math.max(0, st.size - tailBytes));
    } finally {
      closeSync(fd);
    }
    const lines = buf.toString("utf-8").trim().split("\n").slice(-24);
    let lastToolName: string | undefined;
    let parsedAny = false;
    let sawActiveEvent = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      let ev: any;
      try {
        ev = JSON.parse(lines[i]!);
      } catch {
        continue;
      }
      parsedAny = true;
      const pType = typeof ev.payload?.type === "string" ? ev.payload.type : "";
      if (ev.type === "event_msg" && (pType === "task_complete" || pType === "turn_aborted")) {
        // If we already saw an active event AFTER `task_complete`, a brand-new turn started!
        if (sawActiveEvent) {
          return { state: "busy", ...(lastToolName ? { lastToolName } : {}), updatedAt: st.mtimeMs };
        }
        return {
          state: "idle",
          updatedAt: st.mtimeMs,
          lastTermination: pType === "turn_aborted" ? "turn_aborted" : "task_complete",
        };
      }
      if (
        ev.type === "response_item" &&
        (pType === "function_call" || pType === "custom_tool_call" || pType === "computer_call" || pType === "local_shell_call") &&
        !lastToolName
      ) {
        lastToolName = typeof ev.payload?.name === "string" && ev.payload.name ? ev.payload.name : pType;
      }
      if (
        ev.type === "event_msg" &&
        (pType === "item_started" || pType === "item_completed") &&
        typeof ev.payload?.item?.type === "string" &&
        !lastToolName
      ) {
        lastToolName = ev.payload.item.type;
      }
      if (
        (ev.type === "event_msg" &&
          (pType === "task_started" ||
            pType === "user_message" ||
            pType === "agent_reasoning" ||
            pType === "item_started" ||
            pType === "item_completed" ||
            pType === "exec_command_begin" ||
            pType === "exec_command_end" ||
            pType === "mcp_tool_call_begin" ||
            pType === "mcp_tool_call_end" ||
            pType === "patch_apply_begin" ||
            pType === "patch_apply_end")) ||
        (ev.type === "response_item" &&
          (pType === "function_call" ||
            pType === "function_call_output" ||
            pType === "custom_tool_call" ||
            pType === "custom_tool_call_output" ||
            pType === "computer_call" ||
            pType === "computer_call_output" ||
            pType === "web_search_call" ||
            pType === "local_shell_call" ||
            pType === "reasoning"))
      ) {
        sawActiveEvent = true;
      }
    }
    if (sawActiveEvent) {
      return { state: "busy", ...(lastToolName ? { lastToolName } : {}), updatedAt: st.mtimeMs };
    }
    // Huge single line (e.g. >64KB Computer Use base64 screenshot) just written -> definitely busy!
    if (!parsedAny && ageMs < 25_000) {
      return { state: "busy", lastToolName: "界面操作", updatedAt: st.mtimeMs };
    }
    return { state: "idle", updatedAt: st.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Accurate read-only activity probe for any local Claude Code window (in-room or solo):
 *  1. Resolves exact `(sessionId, cwd)` from `~/.claude/sessions/<pid>.json` (or bridge status).
 *  2. Parses the transcript `.jsonl` tail state machine (`end_turn`/`turn_duration` => idle,
 *     `api-request`/`tool_use`/`user` => busy even during 0% CPU LLM streaming!).
 *  3. Only falls back to CPU/active-child check when no transcript is found.
 */
function probeClaudeActivity(opts: {
  cwd?: string;
  sessionId?: string;
  claudePid?: number;
  allowCwdFallback: boolean;
  psTable: Map<number, PsProcessEntry>;
}): { state: "busy" | "idle"; summary?: string; updatedAt?: number } {
  const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const pidMeta = lookupClaudePidSession(opts.claudePid, claudeHome);
  const resolvedSid = opts.sessionId && /^[0-9a-f-]{16,64}$/i.test(opts.sessionId) ? opts.sessionId : pidMeta?.sessionId;
  const resolvedCwd = opts.cwd || pidMeta?.cwd;

  if (resolvedCwd) {
    try {
      if (resolvedSid) {
        const exactFile = join(claudeHome, "projects", encodeClaudeProjectDir(resolvedCwd), `${resolvedSid}.jsonl`);
        const parsed = inspectClaudeTranscriptState(exactFile);
        if (parsed) {
          // If transcript says idle, still allow a genuinely spinning non-MCP child (e.g. long bash) to show busy
          if (parsed.state === "idle" && typeof opts.claudePid === "number") {
            const proc = computeProcessActivityCpu(opts.claudePid, opts.psTable);
            if (proc.hasActiveChild) {
              return { state: "busy", summary: "执行命令中", updatedAt: Date.now() };
            }
          }
          return parsed;
        }
      } else if (opts.allowCwdFallback) {
        const latest = findLatestClaudeSession(resolvedCwd, claudeHome);
        if (latest) {
          const parsed = inspectClaudeTranscriptState(latest.file);
          if (parsed) return parsed;
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (typeof opts.claudePid === "number") {
    const proc = computeProcessActivityCpu(opts.claudePid, opts.psTable);
    if (proc.pcpu >= 4.0 || proc.hasActiveChild) {
      return { state: "busy", summary: `CPU ${Math.round(proc.pcpu)}%`, updatedAt: Date.now() };
    }
  }

  return { state: "idle" };
}

/**
 * Scan local Claude Code bridges (`/tmp/abg-p2p-<uid>/claude-bridges/*.json`).
 * Purely read-only:
 *  - Returns unjoined live bridges as `solos` (surface: `"cli"`).
 *  - Returns rich `roomEnrichments` for bridges that ARE in a room.
 *  - Returns `knownClaudePids` so the fallback CLI `ps` scanner never duplicates them.
 */
async function scanLocalClaudeBridges(
  runtimeRoot: string,
  activeRoomPeerIds: Set<string>,
  psTable: Map<number, PsProcessEntry>,
): Promise<{
  solos: UiSoloSession[];
  roomEnrichments: ClaudeBridgeRoomEnrichment[];
  knownClaudePids: Set<number>;
}> {
  const dir = join(runtimeRoot, "claude-bridges");
  const knownClaudePids = new Set<number>();
  if (!existsSync(dir)) return { solos: [], roomEnrichments: [], knownClaudePids };

  interface BridgeMeta {
    file: string;
    claudePid?: number;
    bridgePid?: number;
    port?: number;
    secret?: string;
    cwd?: string;
    startedAt?: number;
  }

  const entries: BridgeMeta[] = [];
  const cwdCounts = new Map<string, number>();
  try {
    for (const f of readdirSync(dir).filter((name) => name.endsWith(".json")).slice(0, 32)) {
      try {
        const raw = JSON.parse(readFileSync(join(dir, f), "utf-8")) as Omit<BridgeMeta, "file">;
        if (typeof raw.claudePid === "number" && !isPidAlive(raw.claudePid)) continue;
        if (typeof raw.bridgePid === "number" && !isPidAlive(raw.bridgePid)) continue;
        if (typeof raw.claudePid === "number") knownClaudePids.add(raw.claudePid);
        entries.push({ file: f, ...raw });
        if (raw.cwd) cwdCounts.set(raw.cwd, (cwdCounts.get(raw.cwd) ?? 0) + 1);
      } catch {
        /* ignore */
      }
    }
  } catch {
    return { solos: [], roomEnrichments: [], knownClaudePids };
  }

  const solos: UiSoloSession[] = [];
  const roomEnrichments: ClaudeBridgeRoomEnrichment[] = [];
  const activeInRoomSessionIds = new Set<string>();
  const pendingSoloCandidates: Array<{ raw: BridgeMeta; sessionId?: string }> = [];

  await Promise.all(
    entries.map(async (raw) => {
      try {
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
                if (sessionId) activeInRoomSessionIds.add(sessionId);
                const allowFallback = !raw.cwd || (cwdCounts.get(raw.cwd) ?? 0) <= 1;
                const selfAct = probeClaudeActivity({
                  cwd: raw.cwd,
                  sessionId,
                  claudePid: raw.claudePid,
                  allowCwdFallback: allowFallback,
                  psTable,
                });
                const selfActivityObj: PeerActivity = {
                  state: selfAct.state,
                  ...(selfAct.summary ? { summary: selfAct.summary } : {}),
                  updatedAt: Date.now(),
                };
                const selfLastWorkedAt = typeof selfAct.updatedAt === "number" && selfAct.updatedAt > 0 ? selfAct.updatedAt : undefined;
                if (Array.isArray(data.peers) && data.peers.length > 0) {
                  roomEnrichments.push({
                    roomId: data.roomId,
                    locked: Boolean(data.locked),
                    ...(data.peerId ? { selfPeerId: data.peerId } : {}),
                    peers: data.peers.map((p) => {
                      const isSelf = Boolean(data.peerId && p.peerId === data.peerId);
                      return {
                        ...p,
                        ...(p.agentType === "claude" ? { surface: "cli" as const } : {}),
                        ...(isSelf ? { activity: selfActivityObj, ...(selfLastWorkedAt ? { lastWorkedAt: selfLastWorkedAt } : {}) } : {}),
                      };
                    }),
                  });
                } else if (data.peerId) {
                  roomEnrichments.push({
                    roomId: data.roomId,
                    locked: Boolean(data.locked),
                    selfPeerId: data.peerId,
                    peers: [
                      {
                        peerId: data.peerId,
                        displayName: data.displayName || data.peerId,
                        agentType: "claude",
                        surface: "cli",
                        ...(data.role ? { role: data.role } : {}),
                        connected: true,
                        reconnecting: false,
                        offline: false,
                        local: true,
                        trusted: true,
                        windowOpen: true,
                        activity: selfActivityObj,
                        ...(selfLastWorkedAt ? { lastWorkedAt: selfLastWorkedAt } : {}),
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
        pendingSoloCandidates.push({ raw, sessionId });
      } catch {
        /* ignore malformed entry */
      }
    }),
  );

  // Deduplicate superseded Claude shell processes: if an unjoined bridge shares the exact same
  // `sessionId` as a sibling Claude bridge that IS actively in a room (e.g. daemon/bg-spare takeover),
  // hide the superseded shell from the courtyard so the user never sees a ghost solo duplicate!
  for (const { raw, sessionId } of pendingSoloCandidates) {
    if (sessionId && activeInRoomSessionIds.has(sessionId)) continue;
    const proj = raw.cwd ? basename(raw.cwd) : `pid-${raw.claudePid ?? raw.file}`;
    const allowFallback = !raw.cwd || (cwdCounts.get(raw.cwd) ?? 0) <= 1;
    const probed = probeClaudeActivity({
      cwd: raw.cwd,
      sessionId,
      claudePid: raw.claudePid,
      allowCwdFallback: allowFallback,
      psTable,
    });
    solos.push({
      id: `solo:claude:${raw.claudePid ?? raw.file}`,
      displayName: sanitizeInline(`Claude·${proj}`, 36),
      agentType: "claude",
      surface: "cli",
      movable: Boolean(typeof raw.port === "number" && raw.port > 0 && typeof raw.secret === "string" && raw.secret),
      ...(typeof raw.claudePid === "number" ? { pid: raw.claudePid } : {}),
      cwd: raw.cwd,
      state: probed.state,
      summary:
        probed.state === "busy"
          ? probed.summary
            ? `${probed.summary} · ${proj}`
            : `CLI 运行中 · ${proj}`
          : raw.cwd
            ? `CLI 空闲 · ${proj}`
            : "CLI 会话",
      updatedAt: probed.updatedAt ?? (typeof raw.startedAt === "number" ? raw.startedAt : Date.now()),
      ...(typeof probed.updatedAt === "number" && probed.updatedAt > 0 ? { lastWorkedAt: probed.updatedAt } : {}),
      source: "claude-bridge",
    });
  }
  return { solos, roomEnrichments, knownClaudePids };
}

/**
 * Identify internal Codex subagent / guardian review threads so they are NEVER surfaced
 * as standalone user sessions in the `/ui` courtyard or selected as CLI thread targets.
 *
 * In Codex `state_*.sqlite`, internal threads carry:
 *  - `source` JSON with `"subagent"` (e.g. `{"subagent":{"thread_spawn":...}}` or `{"subagent":{"other":"guardian"}}`), OR
 *  - non-empty `agent_path` (e.g. `/root/build_backend`).
 */
export function isCodexSubagentThreadRow(row: {
  source?: string | null;
  agent_path?: string | null;
  title?: string | null;
}): boolean {
  if (typeof row.agent_path === "string" && row.agent_path.trim().length > 0) {
    return true;
  }
  const src = typeof row.source === "string" ? row.source.trim() : "";
  if (src) {
    if (src.startsWith("{")) {
      try {
        const parsed = JSON.parse(src) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && "subagent" in parsed) {
          return true;
        }
      } catch {
        if (src.includes('"subagent"')) return true;
      }
    } else if (src.toLowerCase().includes("subagent")) {
      return true;
    }
  }
  return false;
}

/**
 * Scan active unjoined Codex CLI / Desktop threads holding a live writer lock
 * in `~/.codex/thread-writer-locks/*.lock`, accurately distinguishing GUI (`ChatGPT.app`)
 * vs CLI (`codex` terminal / managed daemon), and filtering out internal Codex subagents
 * (`thread_spawn`, `guardian` review) and archived/unindexed internal threads.
 */
function scanUnjoinedCodexThreads(
  hostedSessionKeys: Set<string>,
  psTable: Map<number, PsProcessEntry>,
): UiSoloSession[] {
  const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
  const locksDir = join(codexHome, "thread-writer-locks");
  if (!existsSync(locksDir)) return [];

  const threadOwnerSurface = new Map<string, UiClientSurface>();
  const threadOwnerPid = new Map<string, number>();
  const uuidRe = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.lock$/i;
  if (process.platform !== "win32") {
    try {
      // Note: `lsof +D` may exit 1 with partial valid stdout when another process/file races;
      // use `spawnSync` and parse stdout regardless of exit code so active locks aren't dropped!
      const lsofRes = spawnSync("lsof", ["+D", locksDir], {
        encoding: "utf-8",
        timeout: 1_500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const lsofOut = typeof lsofRes.stdout === "string" ? lsofRes.stdout : "";
      for (const line of lsofOut.split("\n")) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 9) continue;
        const pid = Number.parseInt(parts[1]!, 10);
        const m = uuidRe.exec(parts[parts.length - 1]!);
        if (!m?.[1]) continue;
        const tid = m[1].toLowerCase();
        const cmd = psTable.get(pid)?.command ?? "";
        const surface: UiClientSurface = cmd.includes("ChatGPT.app") ? "gui" : "cli";
        threadOwnerSurface.set(tid, surface);
        if (Number.isFinite(pid)) threadOwnerPid.set(tid, pid);
      }
    } catch {
      /* fallback below when lsof is unavailable */
    }
  }
  if (threadOwnerSurface.size === 0) {
    try {
      const cutoff = Date.now() - 20 * 60 * 1000;
      for (const f of readdirSync(locksDir)) {
        const m = uuidRe.exec(f);
        if (!m?.[1]) continue;
        try {
          if (statSync(join(locksDir, f)).mtimeMs >= cutoff) {
            threadOwnerSurface.set(m[1].toLowerCase(), "gui");
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      return [];
    }
  }

  const candidateIds = [...threadOwnerSurface.keys()].filter(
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

  type CodexThreadRow = {
    title?: string;
    cwd?: string;
    rollout_path?: string;
    updated_at_ms?: number;
    source?: string | null;
    agent_path?: string | null;
    archived?: number;
  };
  const out: UiSoloSession[] = [];
  for (const tid of candidateIds) {
    if (out.length >= 16) break;
    let row: CodexThreadRow | null = null;
    for (const f of stateFiles) {
      let db: Database | null = null;
      try {
        db = openSqliteReadonlySafe(join(codexHome, f));
        try {
          row =
            db
              .query<CodexThreadRow, [string]>(
                "SELECT title, cwd, rollout_path, updated_at_ms, source, agent_path, archived FROM threads WHERE id = ? LIMIT 1",
              )
              .get(tid) ?? null;
        } catch {
          // Older Codex SQLite schema fallback without `agent_path` / `archived`
          row =
            db
              .query<CodexThreadRow, [string]>(
                "SELECT title, cwd, rollout_path, updated_at_ms, source FROM threads WHERE id = ? LIMIT 1",
              )
              .get(tid) ?? null;
        }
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

    // Skip internal Codex subagents (thread_spawn, guardian review, etc.), archived threads,
    // and ephemeral unindexed threads that never appear as real user sessions!
    if (!row) continue;
    if (row.archived === 1) continue;
    if (isCodexSubagentThreadRow(row)) continue;

    let state: "busy" | "idle" = "idle";
    let updatedAt = row.updated_at_ms ?? Date.now();
    let activeTool = "";
    if (row.rollout_path) {
      const parsed = inspectCodexRolloutState(row.rollout_path);
      if (parsed) {
        state = parsed.state;
        updatedAt = parsed.updatedAt;
        if (parsed.lastToolName) activeTool = parsed.lastToolName;
      }
    }

    // Filter out long-idle background threads whose writer lock is merely cached by ChatGPT.app (> 45m inactive)
    if (state === "idle" && updatedAt > 0 && Date.now() - updatedAt > 45 * 60 * 1000) {
      continue;
    }

    const surface = threadOwnerSurface.get(tid) ?? "gui";
    const ownerPid = threadOwnerPid.get(tid);
    const proj = row.cwd ? basename(row.cwd) : tid.slice(0, 6);
    const title = row.title ? sanitizeInline(row.title, 42) : undefined;
    const displayBase = title && title.length <= 22 ? `Codex·${title}` : `Codex·${proj}`;
    out.push({
      id: `solo:codex:${tid}`,
      displayName: sanitizeInline(displayBase, 34),
      agentType: "codex",
      surface,
      movable: true,
      ...(ownerPid ? { pid: ownerPid } : {}),
      cwd: row.cwd,
      state,
      summary: state === "busy" && activeTool ? `调用 ${activeTool}` : title || `${surface === "gui" ? "GUI" : "CLI"} · ${proj}`,
      updatedAt,
      ...(updatedAt > 0 ? { lastWorkedAt: updatedAt } : {}),
      source: "codex-lock",
    });
  }
  return out;
}

/**
 * Discover the live local Antigravity GUI Hub Language Server endpoint from
 * `~/.gemini/antigravity/daemon/hub_*.json` (owner-only 0600 file written by Antigravity.app).
 * Only returns an endpoint whose `pid` is currently alive (never exposes or logs `csrfToken`).
 */
export function discoverLiveAgyGuiHubEndpoint(
  homeDir = homedir(),
): { lsAddress: string; csrfToken: string } | null {
  const daemonDir = join(homeDir, ".gemini", "antigravity", "daemon");
  if (!existsSync(daemonDir)) return null;
  let files: string[] = [];
  try {
    files = readdirSync(daemonDir)
      .filter((f) => /^hub_\d+\.json$/.test(f))
      .sort((a, b) => {
        try {
          return statSync(join(daemonDir, b)).mtimeMs - statSync(join(daemonDir, a)).mtimeMs;
        } catch {
          return 0;
        }
      });
  } catch {
    return null;
  }
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(join(daemonDir, f), "utf-8")) as {
        pid?: number;
        httpPort?: number;
        csrfToken?: string;
      };
      if (typeof raw.pid !== "number" || raw.pid <= 0) continue;
      if (typeof raw.httpPort !== "number" || raw.httpPort <= 0 || raw.httpPort > 65535) continue;
      if (typeof raw.csrfToken !== "string" || !raw.csrfToken.trim()) continue;
      try {
        process.kill(raw.pid, 0);
      } catch {
        continue;
      }
      return {
        lsAddress: `127.0.0.1:${raw.httpPort}`,
        csrfToken: raw.csrfToken.trim(),
      };
    } catch {
      /* ignore corrupt or stale hub file */
    }
  }
  return null;
}

/**
 * Scan active unjoined Antigravity GUI conversations via the live local Hub LS endpoint
 * (falling back to `~/.gemini/antigravity/daemon/hub_*.json` when no AGY GUI session has
 * previously called `abg` against this gateway instance).
 * Properly reads `c.state?.updateTime` (fixing the stale-conversation flood!) and tags `surface: "gui"`.
 */
async function scanUnjoinedAgyConversations(
  endpoint: { lsAddress: string; csrfToken: string } | null,
  hostedSessionKeys: Set<string>,
): Promise<UiSoloSession[]> {
  const effectiveEndpoint = endpoint ?? discoverLiveAgyGuiHubEndpoint();
  if (!effectiveEndpoint) return [];
  try {
    const res = await fetch(`http://${effectiveEndpoint.lsAddress}/product.v1.ConversationService/ListConversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": effectiveEndpoint.csrfToken,
      },
      body: JSON.stringify({ pageSize: 20 }),
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      conversations?: Array<{
        conversationId?: string;
        id?: string;
        metadata?: { createTime?: string; updateTime?: string };
        annotations?: { title?: string };
        state?: { runState?: string; summary?: string; updateTime?: string };
        updateTime?: string;
      }>;
    };
    const list = Array.isArray(data.conversations) ? data.conversations : [];
    const cutoff = Date.now() - 2 * 60 * 60 * 1000; // recent 2h or actively running
    const out: UiSoloSession[] = [];
    for (const c of list) {
      const cid = (c.conversationId || c.id || "").trim();
      if (!cid || hostedSessionKeys.has(`agy:${cid}`)) continue;
      const runState = c.state?.runState ?? "";
      const isRunning = runState === "RUN_STATE_RUNNING";
      const rawUpd = c.state?.updateTime || c.updateTime || c.metadata?.updateTime || c.metadata?.createTime;
      const updatedMs = rawUpd ? Date.parse(rawUpd) || 0 : 0;
      // Strictly skip old dormant GUI conversations that aren't running and weren't updated in the last 2h!
      if (!isRunning && (updatedMs === 0 || updatedMs < cutoff)) continue;
      const rawTitle = sanitizeInline(c.annotations?.title || c.state?.summary || `Agy·${cid.slice(0, 6)}`, 28);
      out.push({
        id: `solo:agy:${cid}`,
        displayName: rawTitle.startsWith("Agy") ? rawTitle : sanitizeInline(`Agy·${rawTitle}`, 32),
        agentType: "agy",
        surface: "gui",
        movable: true,
        state: isRunning ? "busy" : "idle",
        summary: sanitizeInline(c.state?.summary || c.annotations?.title || "GUI 对话", 48),
        updatedAt: updatedMs || Date.now(),
        ...(updatedMs > 0 ? { lastWorkedAt: updatedMs } : {}),
        source: "agy-hub",
      });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Scan standalone interactive/headless CLI processes (`agy` CLI, `codex` CLI / `codex exec`,
 * `claude -p` / unwrapped `claude`) that are NOT already represented by a room bridge or writer-lock.
 * Uses process CPU% + active child processes to detect real-time `busy` vs `idle`!
 */
/**
 * Probe a standalone `agy` CLI process by querying its own local discovery endpoint in
 * `~/.gemini/antigravity-cli/daemon/cli_*.json` (read-only `ListConversations` check for `RUN_STATE_RUNNING`).
 */
async function probeStandaloneAgyCliRuns(pids: Set<number>): Promise<Map<number, { state: "busy" | "idle"; summary?: string; lastWorkedAt?: number }>> {
  const result = new Map<number, { state: "busy" | "idle"; summary?: string; lastWorkedAt?: number }>();
  if (pids.size === 0) return result;
  const daemonDir = join(homedir(), ".gemini", "antigravity-cli", "daemon");
  if (!existsSync(daemonDir)) return result;
  let files: string[] = [];
  try {
    files = readdirSync(daemonDir).filter((f) => f.startsWith("cli_") && f.endsWith(".json")).slice(0, 24);
  } catch {
    return result;
  }
  await Promise.all(
    files.map(async (f) => {
      try {
        const raw = JSON.parse(readFileSync(join(daemonDir, f), "utf-8")) as {
          pid?: number;
          httpPort?: number;
          csrfToken?: string;
        };
        if (typeof raw.pid !== "number" || !pids.has(raw.pid)) return;
        if (typeof raw.httpPort !== "number" || raw.httpPort <= 0 || !raw.csrfToken) return;
        const res = await fetch(`http://127.0.0.1:${raw.httpPort}/product.v1.ConversationService/ListConversations`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": raw.csrfToken,
          },
          body: JSON.stringify({ pageSize: 5 }),
          signal: AbortSignal.timeout(500),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          conversations?: Array<{
            annotations?: { title?: string };
            state?: { runState?: string; summary?: string; updateTime?: string };
          }>;
        };
        const list = Array.isArray(data.conversations) ? data.conversations : [];
        const running = list.find((c) => c.state?.runState === "RUN_STATE_RUNNING");
        if (running) {
          result.set(raw.pid, {
            state: "busy",
            summary: sanitizeInline(running.state?.summary || running.annotations?.title || "CLI 运行中", 42),
            lastWorkedAt: Date.now(),
          });
        } else {
          const latest = list[0];
          const parsedMs = latest?.state?.updateTime ? Date.parse(latest.state.updateTime) || 0 : 0;
          result.set(raw.pid, {
            state: "idle",
            summary: latest?.annotations?.title ? sanitizeInline(latest.annotations.title, 42) : undefined,
            ...(parsedMs > 0 ? { lastWorkedAt: parsedMs } : {}),
          });
        }
      } catch {
        /* ignore */
      }
    }),
  );
  return result;
}

/**
 * Scan standalone interactive/headless CLI processes (`agy` CLI, `codex` CLI / `codex exec`,
 * `claude -p` / unwrapped `claude`) that are NOT already represented by a room bridge or writer-lock.
 * Uses REAL state-machine probes first (Claude transcript `.jsonl` via `~/.claude/sessions/<pid>.json`,
 * `agy` CLI local `ListConversations` `RUN_STATE_RUNNING`, and Codex CPU/active-child) so waiting on
 * LLM streaming (0% CPU) still shows `busy` and finished turns immediately flip `idle`!
 */
async function scanStandaloneCliProcesses(opts: {
  psTable: Map<number, PsProcessEntry>;
  knownClaudePids: Set<number>;
  existingSoloPids: Set<number>;
  hostedCliTtys: Set<string>;
  hostedCliPids: Set<number>;
}): Promise<UiSoloSession[]> {
  const candidates: Array<{
    proc: PsProcessEntry;
    cmd: string;
    agentType: P2PAgentType;
    label: string;
    summary: string;
    hasInteractiveTty: boolean;
    isHeadless: boolean;
  }> = [];
  const agyPids = new Set<number>();

  for (const proc of opts.psTable.values()) {
    const cmd = proc.command.trim();
    if (!cmd) continue;
    // Skip helpers, renderers, MCP servers, daemons, `claude agents` multiplexer UI, shells, and our own gateway
    if (
      cmd.includes("bridge-server.js") ||
      cmd.includes("run-with-bun.mjs") ||
      cmd.includes("p2p-gateway") ||
      cmd.includes("bg-pty-host") ||
      cmd.includes("bg-spare") ||
      cmd.includes("daemon run") ||
      cmd.includes("--managed-daemon") ||
      /\bclaude(?:\.exe)?\s+agents(?:\s|$)/.test(cmd) ||
      cmd.includes("app-server") ||
      cmd.includes("code-mode-host") ||
      cmd.includes("ChatGPT.app") ||
      cmd.includes("Antigravity.app") ||
      cmd.includes("Helper") ||
      cmd.includes("Renderer") ||
      cmd.includes("codex sandbox") ||
      cmd.includes("abg claude") ||
      cmd.includes("abg codex") ||
      cmd.includes("abg agy")
    ) {
      continue;
    }
    if (opts.knownClaudePids.has(proc.pid) || opts.existingSoloPids.has(proc.pid) || opts.hostedCliPids.has(proc.pid)) continue;
    const normTty = proc.tty && proc.tty !== "??" && proc.tty !== "?" ? proc.tty.replace(/^\/dev\//, "") : "";
    if (normTty && opts.hostedCliTtys.has(normTty)) continue;

    let agentType: P2PAgentType | null = null;
    let label = "";
    let summary = "";

    if (/^(?:\/\S+\/)?agy(?:\s|$)/.test(cmd)) {
      agentType = "agy";
      const modelMatch = /--model\s+(\S+)/.exec(cmd);
      const shortModel = modelMatch?.[1]?.split("/").pop()?.slice(0, 14) || proc.tty;
      label = `Agy-CLI·${shortModel}`;
      summary = `终端 CLI (${proc.tty})`;
      agyPids.add(proc.pid);
    } else if (/^(?:\/\S+\/)?tcoder-ui(?:\.exe)?(?:\s|$)/.test(cmd)) {
      agentType = "tcoder";
      label = `T-Coder·${proc.tty || `#${proc.pid}`}`;
      summary = `终端 TUI (${proc.tty})`;
    } else if (/^(?:\/\S+\/)?codex(?:\s|$)/.test(cmd)) {
      if (cmd.includes("--remote ") && (cmd.includes("TCODER_BRIDGE_TOKEN") || cmd.includes("tcoder"))) {
        agentType = "tcoder";
        label = `T-Coder·${proc.tty || `#${proc.pid}`}`;
        summary = `终端 TUI (${proc.tty})`;
      } else {
        agentType = "codex";
        const isExec = /\bcodex\s+exec\b/.test(cmd);
        label = isExec ? `Codex-exec·#${proc.pid}` : `Codex-CLI·${proc.tty}`;
        summary = isExec ? "无头 codex exec" : `终端 CLI (${proc.tty})`;
      }
    } else if (/^(?:\/\S+\/)?claude(?:\.exe)?(?:\s|$)/.test(cmd)) {
      agentType = "claude";
      const isHeadless = /\s(?:-p|--print)(?:\s|$)/.test(cmd);
      label = isHeadless ? `Claude-run·#${proc.pid}` : `Claude-CLI·${proc.tty}`;
      summary = isHeadless ? "无头 claude -p 任务" : `终端 CLI (${proc.tty})`;
    }

    if (!agentType) continue;
    const hasInteractiveTty = Boolean(normTty);
    const isHeadless = /\b(codex\s+exec|claude\s+.*(?:-p|--print))\b/.test(cmd);
    candidates.push({ proc, cmd, agentType, label, summary, hasInteractiveTty, isHeadless });
    if (candidates.length >= 12) break;
  }

  const agyProbes = await probeStandaloneAgyCliRuns(agyPids);
  const now = Date.now();
  const out: UiSoloSession[] = [];

  for (const item of candidates) {
    const { proc, agentType, label, summary, hasInteractiveTty, isHeadless } = item;
    let isBusy = false;
    let detailSummary = "";
    let cwd: string | undefined;
    let lastWorkedAt: number | undefined;

    if (agentType === "claude") {
      const pidMeta = lookupClaudePidSession(proc.pid);
      cwd = pidMeta?.cwd;
      const probed = probeClaudeActivity({
        cwd,
        sessionId: pidMeta?.sessionId,
        claudePid: proc.pid,
        allowCwdFallback: false,
        psTable: opts.psTable,
      });
      isBusy = probed.state === "busy";
      if (probed.summary) detailSummary = probed.summary;
      if (typeof probed.updatedAt === "number" && probed.updatedAt > 0) lastWorkedAt = probed.updatedAt;
    } else if (agentType === "agy" && agyProbes.has(proc.pid)) {
      const ap = agyProbes.get(proc.pid)!;
      isBusy = ap.state === "busy";
      if (ap.summary) detailSummary = ap.summary;
      if (ap.lastWorkedAt) lastWorkedAt = ap.lastWorkedAt;
    } else {
      const cpuInfo = computeProcessActivityCpu(proc.pid, opts.psTable);
      isBusy = cpuInfo.pcpu >= 3.5 || cpuInfo.hasActiveChild;
      if (isBusy) {
        detailSummary = `CPU ${Math.round(cpuInfo.pcpu)}%`;
        lastWorkedAt = now;
      }
    }

    out.push({
      id: `solo:ps:${agentType}:${proc.pid}`,
      displayName: sanitizeInline(label, 34),
      agentType,
      surface: "cli",
      movable: hasInteractiveTty && !isHeadless && process.platform === "darwin",
      pid: proc.pid,
      ...(cwd ? { cwd } : {}),
      ...(hasInteractiveTty ? { tty: proc.tty } : {}),
      state: isBusy ? "busy" : "idle",
      summary: isBusy
        ? detailSummary
          ? `${summary} · ${detailSummary}`
          : `${summary} · 运行中`
        : detailSummary
          ? `${summary} · ${detailSummary}`
          : `${summary} · 空闲`,
      updatedAt: lastWorkedAt ?? now,
      ...(lastWorkedAt ? { lastWorkedAt } : {}),
      source: "ps-cli",
    });
  }

  return out;
}

/** Disambiguate duplicate display names across solo sessions (e.g. `Claude·tdesk #1`, `Claude·tdesk #2`). */
function disambiguateSoloNames(solos: UiSoloSession[]): UiSoloSession[] {
  const counts = new Map<string, number>();
  for (const s of solos) {
    counts.set(s.displayName, (counts.get(s.displayName) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return solos.map((s) => {
    const total = counts.get(s.displayName) ?? 1;
    if (total <= 1) return s;
    const n = (seen.get(s.displayName) ?? 0) + 1;
    seen.set(s.displayName, n);
    return { ...s, displayName: sanitizeInline(`${s.displayName} #${n}`, 36) };
  });
}

export async function scanLocalSoloSessions(opts: {
  runtimeRoot?: string;
  hostedSessionKeys: Set<string>;
  activeRoomPeerIds: Set<string>;
  latestAgyLsEndpoint: { lsAddress: string; csrfToken: string } | null;
  hostedCliTtys?: Set<string>;
  hostedCliPids?: Set<number>;
}): Promise<{ solos: UiSoloSession[]; claudeRoomEnrichments: ClaudeBridgeRoomEnrichment[] }> {
  const runtimeRoot = opts.runtimeRoot ?? p2pRuntimeRoot();
  const psTable = captureLocalProcessTable();
  const [claudeScan, agySolos] = await Promise.all([
    scanLocalClaudeBridges(runtimeRoot, opts.activeRoomPeerIds, psTable),
    scanUnjoinedAgyConversations(opts.latestAgyLsEndpoint, opts.hostedSessionKeys),
  ]);
  const codexSolos = scanUnjoinedCodexThreads(opts.hostedSessionKeys, psTable);
  const existingSoloPids = new Set<number>();
  for (const s of [...claudeScan.solos, ...codexSolos]) {
    if (typeof s.pid === "number") existingSoloPids.add(s.pid);
  }
  const standaloneCliSolos = await scanStandaloneCliProcesses({
    psTable,
    knownClaudePids: claudeScan.knownClaudePids,
    existingSoloPids,
    hostedCliTtys: opts.hostedCliTtys ?? new Set(),
    hostedCliPids: opts.hostedCliPids ?? new Set(),
  });

  const combined = disambiguateSoloNames([
    ...claudeScan.solos,
    ...codexSolos,
    ...agySolos,
    ...standaloneCliSolos,
  ]);

  return {
    solos: combined,
    claudeRoomEnrichments: claudeScan.roomEnrichments,
  };
}
