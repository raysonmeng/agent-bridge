#!/usr/bin/env bun

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ClaudeAdapter } from "./claude-adapter";
import { BUILD_INFO } from "./build-info";
import { DaemonClient } from "./daemon-client";
import { DaemonLifecycle } from "./daemon-lifecycle";
import { StateDirResolver } from "./state-dir";
import { ConfigService, applyBudgetEnvOverrides } from "./config-service";
import { disabledReplyError, shouldEmitReconnectSuccess, type BridgeDisabledReason } from "./bridge-disabled-state";
import { guardAgentBridgeEnv, normalizeEnvGuardMode } from "./env-guard";
import { pairScopedCommand } from "./pair-command";
import { readControlToken, resolveControlTokenPath } from "./control-token";
import { appendTraceEvent, pickRelevantEnv } from "./trace-log";
import { createProcessLogger } from "./process-log";
import {
  CLOSE_CODE_EVICTED_STALE,
  CLOSE_CODE_PAIR_MISMATCH,
  CLOSE_CODE_PROBE_IN_PROGRESS,
  CLOSE_CODE_TOKEN_MISMATCH,
  CLOSE_CODE_CONTRACT_MISMATCH,
} from "./control-protocol";
import type { ControlClientIdentity } from "./control-protocol";
import type { BridgeMessage } from "./types";
import { P2PRoomNode, type P2PMessageEvent, type P2PSystemNoticeEvent } from "./p2p/p2p-room-node";
import { consumeHumanJoinPolicyGrant, consumeHumanModeGrant, p2pRuntimeRoot } from "./p2p/mode-grant";
import { formatInboxItemLine, formatModeSummary, initialPolicyRequiresGrant } from "./p2p/session-policy";
import { listLiveLocalRooms } from "./p2p/local-index";
import { resolveSessionDisplayName } from "./p2p/session-naming";
import { parkGatewayMailbox, reclaimGatewayMailbox } from "./p2p/gateway-client";
import { formatRoomHistoryText, readRoomHistory } from "./p2p/room-history";

const originalEnv = { ...process.env };
const localSessionId = randomUUID();
const bootstrapLogger = createProcessLogger({ component: "AgentBridgeFrontend" });
const envGuardResult = guardAgentBridgeEnv({
  cwd: process.cwd(),
  env: process.env,
  mode: normalizeEnvGuardMode(process.env.AGENTBRIDGE_ENV_GUARD),
  allowStrict: false,
  log: bootstrapLogger.log,
});

const stateDir = new StateDirResolver();
stateDir.ensure();
const processLogger = createProcessLogger({ component: "AgentBridgeFrontend", logFile: stateDir.logFile });
const configService = new ConfigService();
// Thread the frontend logger so a corrupt config.json fails loud (to log +
// stderr) instead of silently reverting custom thresholds to defaults.
const config = configService.loadOrDefault(processLogger.log);

const CONTROL_PORT = parseInt(process.env.AGENTBRIDGE_CONTROL_PORT ?? "4502", 10);
const daemonLifecycle = new DaemonLifecycle({ stateDir, controlPort: CONTROL_PORT, log });
const CONTROL_WS_URL = daemonLifecycle.controlWsUrl;

// Thread the budget-freshness TTL from config → frontend so a config.json
// `budget.budgetFreshTtlSec` actually governs get_budget (the daemon/coordinator
// never read it — it is a frontend-only knob). applyBudgetEnvOverrides keeps the
// env > config > default precedence consistent with the daemon side.
const effectiveBudget = applyBudgetEnvOverrides(config.budget);
const claude = new ClaudeAdapter(stateDir.logFile, {
  budgetFreshTtlMs: effectiveBudget.budgetFreshTtlSec * 1000,
});
// Pass the identity RESOLVER (not a snapshot) so the control token is read from
// disk on each attach: the daemon may not have written it when bridge.ts starts,
// and a daemon restart rotates the token (arch-review P1 #283).
const daemonClient = new DaemonClient(CONTROL_WS_URL, { identity: currentClientIdentity });

// Fresh-if-stale budget (v3 P5): get_budget asks the daemon for a near-live
// read-only snapshot when its broadcast cache is older than budgetFreshTtlMs.
// requestBudgetRefresh is fail-open (null on timeout / closed socket / older
// daemon), so get_budget degrades to its cached snapshot instead of hanging.
claude.setRequestFreshSnapshot(() => daemonClient.requestBudgetRefresh());

let shuttingDown = false;
let daemonDisabled = false;
let daemonDisabledReason: BridgeDisabledReason | null = null;

// --- TUI kickoff tracking ---
let hasSeenTuiConnect = false;
let previousTuiConnected = false;

// --- Notification throttling for reconnect loops ---
const RECONNECT_NOTIFY_COOLDOWN_MS = 30_000; // Only notify once per 30s window
const DISABLED_RECOVERY_INTERVAL_MS = 5_000;
let lastDisconnectNotifyTs = 0;
let lastReconnectNotifyTs = 0;
let disabledRecoveryTimer: ReturnType<typeof setInterval> | null = null;
let disabledRecoveryInFlight = false;
let disabledRecoveryAttempts = 0;
let nextSystemMessageId = 0;

const DISABLED_RECOVERY_MAX_ATTEMPTS = 6;
const DISABLED_RECOVERY_CONFIRM_TIMEOUT_MS = 1000;

// Tracing is opt-in (default off) and must never write a full env snapshot —
// bridge.ts runs on every Claude Code session, so an ungated full-env dump would
// leak DATABASE_URL/*_DSN-style secrets to a local trace file on every start.
if (process.env.AGENTBRIDGE_TRACE === "1") {
  try {
    appendTraceEvent({
      cwd: process.cwd(),
      event: "bridge.start",
      pid: process.pid,
      argv: process.argv,
      env: process.env,
      data: {
        originalEnv: pickRelevantEnv(originalEnv),
        effectiveEnv: pickRelevantEnv(process.env),
        envGuardAction: envGuardResult.action,
        pairId: process.env.AGENTBRIDGE_PAIR_ID ?? null,
        pairName: process.env.AGENTBRIDGE_PAIR_NAME ?? null,
        stateDir: stateDir.dir,
        controlPort: CONTROL_PORT,
        build: BUILD_INFO,
      },
    });
  } catch {
    // Trace logging must never break MCP startup.
  }
}

claude.setReplySender(async (
  msg: BridgeMessage,
  requireReply?: boolean,
  onBusy?: "reject" | "steer" | "interrupt",
  idempotencyKey?: string,
  wrapUp?: boolean,
) => {
  if (msg.source !== "claude") {
    return { success: false, error: "Invalid message source" };
  }

  if (daemonDisabled) {
    return {
      success: false,
      error: disabledReplyError(daemonDisabledReason ?? "killed"),
    };
  }

  return daemonClient.sendReply(msg, requireReply, onBusy, idempotencyKey, wrapUp);
});

// Agent → room (§5): post chat messages + fetch the roster via the daemon round-trips.
// sendRoomMessage fails closed when the daemon is disabled (mirrors setReplySender);
// requestRoomMembers is fail-open (null when the socket is closed → "unavailable").
claude.setRoomMessageSender(async (text: string, mentions?: string[]) => {
  if (daemonDisabled) {
    return { success: false, error: disabledReplyError(daemonDisabledReason ?? "killed") };
  }
  return daemonClient.sendRoomMessage(text, mentions);
});
claude.setRoomMembersProvider(() => daemonClient.requestRoomMembers());

// Check whether Claude Code's OS-level managed-settings.json has explicitly enabled channels
// and allowlisted `agentbridge` (`channelsEnabled: true` + `allowedChannelPlugins` containing
// `agentbridge`). When present, plain `--channels=plugin:agentbridge@agentbridge` works with
// ZERO startup confirmation dialog AND full native inbound push!
function isAgentBridgeChannelManagedAllowed(): boolean {
  const managedPaths =
    process.platform === "darwin"
      ? ["/Library/Application Support/ClaudeCode/managed-settings.json"]
      : process.platform === "win32"
        ? ["C:\\Program Files\\ClaudeCode\\managed-settings.json"]
        : ["/etc/claude-code/managed-settings.json"];
  for (const p of managedPaths) {
    try {
      if (!existsSync(p)) continue;
      const cfg = JSON.parse(readFileSync(p, "utf-8")) as {
        channelsEnabled?: boolean;
        allowedChannelPlugins?: Array<string | { plugin?: string; marketplace?: string }>;
      };
      if (cfg.channelsEnabled === false) continue;
      if (!Array.isArray(cfg.allowedChannelPlugins)) continue;
      const allowed = cfg.allowedChannelPlugins.some((entry) => {
        if (typeof entry === "string") {
          return entry === "agentbridge@agentbridge" || entry === "plugin:agentbridge@agentbridge" || entry === "agentbridge";
        }
        return entry && entry.plugin === "agentbridge" && (!entry.marketplace || entry.marketplace === "agentbridge");
      });
      if (allowed) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

// Detect whether the hosting Claude Code process was launched with MCP push channels enabled.
// IMPORTANT: Plain `--channels=plugin:agentbridge@agentbridge` is SILENTLY REJECTED by Claude Code's
// official channels allowlist UNLESS `agentbridge` is explicitly allowlisted in managed-settings.json
// (`plugin ... is not on the approved channels allowlist (use --dangerously-load-development-channels for local dev)`).
// Therefore:
//  - `--dangerously-load-development-channels` -> verified native push
//  - `--channels` + `managed-settings.json` allows `agentbridge` -> verified native push (zero dialog!)
//  - `--channels` WITHOUT managed allowlist -> flagged `usedUnapprovedChannelsFlag=true` with warning + Monitor fallback
function detectClaudeHostInfo(): {
  hasNativeChannel: boolean;
  usedUnapprovedChannelsFlag: boolean;
  hostClaudePid: number | null;
  resumedSessionId: string | null;
} {
  let hasNativeChannel = process.env.AGENTBRIDGE_CLAUDE_CHANNEL === "1";
  let usedUnapprovedChannelsFlag = false;
  let hostClaudePid: number | null = null;
  let resumedSessionId: string | null = null;
  const managedAllowed = isAgentBridgeChannelManagedAllowed();
  if (process.platform === "win32") return { hasNativeChannel, usedUnapprovedChannelsFlag, hostClaudePid, resumedSessionId };
  try {
    let pid = process.ppid;
    for (let depth = 0; depth < 5 && pid > 1; depth++) {
      const out = execFileSync("ps", ["-o", "ppid=,comm=,command=", "-p", String(pid)], {
        encoding: "utf-8",
        timeout: 800,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (!out) break;
      const m = /^(\d+)\s+(\S+)\s+(.*)$/.exec(out);
      if (!m) break;
      const nextPpid = Number.parseInt(m[1]!, 10);
      const comm = m[2]!.toLowerCase();
      const fullCmd = m[3]!;
      if (hostClaudePid === null && (comm.endsWith("claude") || /(?:^|\/|\s)claude(?:\s|$)/.test(fullCmd))) {
        hostClaudePid = pid;
      }
      if (fullCmd.includes("--dangerously-load-development-channels")) {
        hasNativeChannel = true;
      } else if (/\s--channels(?:\s|=)/.test(fullCmd)) {
        if (managedAllowed) {
          hasNativeChannel = true;
        } else {
          usedUnapprovedChannelsFlag = true;
        }
      }
      if (!resumedSessionId) {
        const rm = /(?:^|\s)(?:--resume|-r)(?:\s+|=)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\s|$)/i.exec(fullCmd);
        if (rm?.[1]) resumedSessionId = rm[1];
      }
      if (!Number.isFinite(nextPpid) || nextPpid <= 1 || nextPpid === pid) break;
      pid = nextPpid;
    }
  } catch {
    /* ignore */
  }
  return { hasNativeChannel, usedUnapprovedChannelsFlag, hostClaudePid, resumedSessionId };
}

const claudeHostInfo = detectClaudeHostInfo();
const claudeHasNativeChannel = claudeHostInfo.hasNativeChannel;
const claudeUsedUnapprovedChannels = claudeHostInfo.usedUnapprovedChannelsFlag && !claudeHasNativeChannel;
const hostClaudePid = claudeHostInfo.hostClaudePid;

// Session-scoped P2P room node (Contracts #1 & #3):
// Completely decoupled from daemonClient/daemonDisabled so Claude sessions can join,
// host, invite, chat, and leave P2P rooms even without Codex or a running daemon.
// Routes through the machine's single-port P2P gateway (loopback proxy) so Claude
// never opens a per-session external LAN port.
// Session ID sources (in priority order):
//   1. Explicit env (`AGENTBRIDGE_CLAUDE_SESSION_ID` / `CLAUDE_SESSION_ID`)
//   2. Ancestor `claude --resume <uuid>` argv (instant restore on startup!)
//   3. Dynamic binding from `SessionStart` / `UserPromptSubmit` hook (`POST /control { action: "bind_session", sessionId }`)
let boundClaudeSessionId =
  process.env.AGENTBRIDGE_CLAUDE_SESSION_ID?.trim() ||
  process.env.CLAUDE_SESSION_ID?.trim() ||
  claudeHostInfo.resumedSessionId ||
  "";
let claudeSnapshotKey: string | undefined = boundClaudeSessionId ? `claude:${boundClaudeSessionId}` : undefined;
let claudeRestoreAttemptedForKey = "";

const p2pNode = new P2PRoomNode({
  agentType: "claude",
  displayName: process.env.AGENTBRIDGE_CLAUDE_NAME || undefined,
  useExternalGatewayProxy: true,
  snapshotKey: claudeSnapshotKey,
  log: (msg) => log(`[P2P] ${msg}`),
});

async function bindAndRestoreClaudeSession(sessionId: string): Promise<{ bound: boolean; restoredRoom?: string; inboxCount?: number }> {
  const clean = sessionId.trim();
  if (!clean) return { bound: false };
  const nextKey = `claude:${clean}`;
  const changed = nextKey !== claudeSnapshotKey;
  boundClaudeSessionId = clean;
  claudeSnapshotKey = nextKey;
  p2pNode.setSnapshotKey(nextKey);

  // If already active in a room, persisting under the newly bound session key is all we need
  if (p2pNode.active) {
    if (changed) {
      log(`[P2P] Bound active Claude room "${p2pNode.currentRoomId}" to session ${nextKey} (persisted for resume)`);
    }
    return { bound: true, restoredRoom: p2pNode.currentRoomId ?? undefined, inboxCount: p2pNode.getInboxStats().remaining };
  }

  if (claudeRestoreAttemptedForKey === nextKey) {
    return { bound: true };
  }
  claudeRestoreAttemptedForKey = nextKey;

  try {
    const reclaimed = await reclaimGatewayMailbox(nextKey);
    const restored = await p2pNode.restore({ timeoutMs: 2_500 });
    if (restored) {
      const stats = p2pNode.getInboxStats();
      log(
        `[P2P] Auto-restored Claude session ${nextKey} into room "${restored.roomId}" (mode=${p2pNode.policy.getMode()}, inbox=${stats.remaining}/${stats.maxSize}${reclaimed.reclaimed ? ", reclaimed machine mailbox" : ""})`,
      );
      return { bound: true, restoredRoom: restored.roomId, inboxCount: stats.remaining };
    }
  } catch (err) {
    log(`[P2P] Claude session restore skipped (${nextKey}): ${String(err)}`);
  }
  return { bound: true };
}

if (boundClaudeSessionId) {
  void bindAndRestoreClaudeSession(boundClaudeSessionId);
}

// Optional zero-friction auto-join when spawned as a child session (e.g. via any terminal/orchestrator
// setting `AGENTBRIDGE_AUTO_JOIN_ROOM=<parent's room>` and optional `AGENTBRIDGE_AUTO_JOIN_NAME=<nickname>`):
// joins the target room automatically on startup (default `local-trust --mention-only`, same-machine keyless join)
// unless a `--resume` snapshot already restored an active room!
const autoJoinRoom = process.env.AGENTBRIDGE_AUTO_JOIN_ROOM?.trim() || "";
if (autoJoinRoom) {
  const autoJoinName =
    process.env.AGENTBRIDGE_AUTO_JOIN_NAME?.trim() ||
    process.env.AGENTBRIDGE_CLAUDE_NAME?.trim() ||
    resolveSessionDisplayName({ agentType: "claude", cwd: process.cwd() });
  void (async () => {
    if (boundClaudeSessionId) {
      await new Promise((r) => setTimeout(r, 800));
    }
    if (p2pNode.active) return;
    try {
      const res = await p2pNode.join({ room: autoJoinRoom, name: autoJoinName });
      log(`[P2P] Auto-joined room "${res.roomId}" as ${res.displayName} (${res.peerId})`);
    } catch (err) {
      log(`[P2P] Auto-join room "${autoJoinRoom}" failed: ${String(err)}`);
    }
  })();
}

function applyPendingHumanModeGrant(): void {
  const grant = consumeHumanModeGrant(process.cwd());
  if (!grant) return;
  try {
    p2pNode.commitPolicy((policy) => {
      if (grant.action === "silent") {
        policy.setSilent();
      } else if (grant.action === "mention") {
        policy.setMention();
      } else if (grant.action === "observe") {
        policy.setObserve(grant.peers, grant.wakeScope);
      } else if (grant.action === "local-trust") {
        policy.setLocalTrust(grant.wakeScope);
      } else if (grant.action === "watch" && grant.peerId) {
        policy.watchPeer(grant.peerId, grant.wakeScope);
      } else if (grant.action === "unwatch" && grant.peerId) {
        policy.unwatchPeer(grant.peerId);
      } else if (grant.action === "full-trust") {
        policy.setFullTrust(grant.wakeScope);
      } else if (grant.action === "trust" && grant.peerId) {
        policy.grantTrust(grant.peerId, grant.wakeScope);
      } else if (grant.action === "untrust" && grant.peerId) {
        policy.revokeTrust(grant.peerId);
      }
    });
    log(`[P2P] Applied human-authorized mode grant: ${grant.action}${grant.peerId ? ` (${grant.peerId})` : ""}`);
  } catch (err: any) {
    log(`[P2P] Failed to apply human mode grant: ${err?.message ?? err}`);
  }
}

const monitorStreamSecret = randomBytes(16).toString("hex");
const monitorListeners = new Set<(line: string) => void>();
const monitorCloseFns = new Set<() => void>();
let monitorStreamServer: ReturnType<typeof Bun.serve> | null = null;
let bridgeControlRecordPath: string | null = null;

function formatQuickStatusText(): string {
  const s = p2pNode.getStatus();
  if (!s.active || !s.roomId) {
    return "当前会话未加入任何 P2P 房间。输入 `/abg join <房间名>` 创建或加入房间。";
  }
  const lines = [
    `📡 房间：${s.roomId}（${s.locked ? "🔒 已加密" : "🔓 公开"}）`,
    `本会话：${s.displayName} (${s.peerId})`,
    `授权模式：${formatModeSummary(p2pNode.policy)}`,
    ...(claudeUsedUnapprovedChannels
      ? [
          "⚠️ 推送通道告警：当前窗口使用 `--channels` 启动，Claude Code 官方白名单会静默拒收 agentbridge 推送！请改用 `--dangerously-load-development-channels plugin:agentbridge@agentbridge` 启动（或使用 Monitor 兜底）。",
        ]
      : !claudeHasNativeChannel && monitorListeners.size === 0
        ? [
            "⚠️ 当前窗口未启用原生通道推送且未挂载 Monitor（消息仅存 inbox 不会主动唤醒）。请使用 `--dangerously-load-development-channels plugin:agentbridge@agentbridge` 启动。",
          ]
        : []),
    `在线成员（${s.peers.length}）：`,
    ...s.peers.map((p) => {
      const tags: string[] = [p.agentType];
      if (p.peerId === s.peerId) tags.push("你");
      else if (p.local === true) tags.push("本机");
      else if (p.local === false) tags.push("远程");
      if (p.reconnecting) tags.push("重连中");
      else if (p.offline) tags.push("离线");
      else if (!p.connected) tags.push("经中继");
      if (p.trusted) tags.push("已授信✅");
      else if (p.watched) tags.push("定向接收👁️");
      if (p.modeTag) tags.push(`模式:${p.modeTag}`);
      return `- ${p.displayName} (${p.peerId}) [${tags.join(" · ")}]`;
    }),
  ];
  return lines.join("\n");
}

async function handleHookControlAction(body: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  // Always opportunistically bind the Claude session_id passed by hooks (`SessionStart` / `UserPromptSubmit`)
  // so every Claude conversation persists its room + auth across exits and `/resume`!
  if (typeof body.sessionId === "string" && body.sessionId.trim()) {
    await bindAndRestoreClaudeSession(body.sessionId.trim());
  }
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "bind_session") {
    const s = p2pNode.getStatus();
    return {
      ok: true,
      text: s.active && s.roomId
        ? `restored:${s.roomId} (mode=${s.policy.mode}, inbox=${s.policy.inboxCount})`
        : "bound",
    };
  }
  if (action === "status" || action === "who") {
    applyPendingHumanModeGrant();
    const s = p2pNode.getStatus();
    return {
      ok: true,
      text: formatQuickStatusText(),
      ...(s.active && s.roomId ? { roomId: s.roomId, peerId: s.peerId, displayName: s.displayName } : {}),
    };
  }
  if (action === "rooms") {
    const rooms = await listLiveLocalRooms();
    if (rooms.length === 0) {
      return { ok: true, text: "本机当前没有活跃的 P2P 房间。输入 `/abg join <房间名>` 创建新房间。" };
    }
    const lines = [
      `🏠 本机活跃 P2P 房间（${rooms.length}）：`,
      ...rooms.map((r) => `- ${r.roomId} [${r.locked ? "🔒 已加密" : "🔓 公开"}] · 节点 ${r.peerId} (${r.loopbackUrl})`),
      "",
      "加入本机房间：/abg join <房间名> [--key <密钥>]",
    ];
    return { ok: true, text: lines.join("\n") };
  }
  if (action === "invite") {
    const info = p2pNode.getInviteInfo("/abg");
    if (!info) return { ok: false, text: "当前未加入任何 P2P 房间，请先 `/abg join <房间名>`。" };
    const lanUrls = info.endpoints.filter((e) => !e.includes("127.0.0.1") && !e.includes("localhost"));
    const lines = [
      `🎟️ 房间邀请卡 [${info.roomId}]（${info.locked ? "🔒 已加密" : "🔓 公开房"} · 在线 ${info.peerCount} 人）`,
      `本会话节点：${info.peerId}`,
      `节点地址：${(lanUrls.length > 0 ? lanUrls : info.endpoints).join(", ")}`,
      ...(info.locked && info.key ? [`加入密钥：${info.key}`] : []),
      "",
      "👉 对方在聊天框粘贴即可进入：",
      info.command,
      `本机其他会话免地址直入：/abg join ${info.roomId}${info.locked && info.key ? ` --key ${info.key}` : ""}`,
    ];
    return { ok: true, text: lines.join("\n") };
  }
  if (action === "inbox") {
    applyPendingHumanModeGrant();
    const s = p2pNode.getStatus();
    if (!s.active || !s.roomId) return { ok: false, text: "当前未加入任何 P2P 房间。" };
    if (typeof body.setMaxSize === "number" && Number.isFinite(body.setMaxSize)) {
      const stats = p2pNode.setInboxMaxSize(body.setMaxSize);
      return {
        ok: true,
        text: `✅ 房间「${s.roomId}」消息盒子上限已更新为 ${stats.maxSize} 条（当前剩余 ${stats.remaining}/${stats.maxSize} 条）`,
      };
    }
    if (body.countOnly === true) {
      const stats = p2pNode.getInboxStats();
      return {
        ok: true,
        text: `📬 房间「${s.roomId}」消息盒子：剩余 ${stats.remaining}/${stats.maxSize} 条 · ${formatModeSummary(p2pNode.policy)}`,
      };
    }
    const side: "top" | "bottom" = body.side === "bottom" ? "bottom" : "top";
    const count = typeof body.limit === "number" && Number.isFinite(body.limit) ? Math.floor(body.limit) : 1;
    const pop = body.pop !== false;
    const pull = p2pNode.pullInbox({ side, count, pop });
    const sideLabel = pull.side === "bottom" ? "底部最新" : "顶部最旧";
    const opLabel = pull.popped ? "已弹出" : "预览";
    const header = `📬 房间「${s.roomId}」消息盒子（${sideLabel} · ${opLabel} ${pull.items.length} 条 · 剩余 ${pull.remaining}/${pull.maxSize} 条）`;
    if (pull.items.length === 0) return { ok: true, text: `${header}\n（消息盒子为空）` };
    return {
      ok: true,
      text: `${header}\n${pull.items.map((i) => formatInboxItemLine(i, s.peerId)).join("\n")}`,
    };
  }
  if (action === "say") {
    applyPendingHumanModeGrant();
    const text = typeof body.text === "string" ? body.text : "";
    const mentions = Array.isArray(body.mentions) ? body.mentions.filter((x): x is string => typeof x === "string") : undefined;
    const all = body.all === true;
    const dmTo = typeof body.dmTo === "string" ? body.dmTo : undefined;
    const res = p2pNode.send({ text, mentions, all, dmTo });
    return { ok: res.ok, text: res.ok ? `✅ ${res.info}` : `❌ ${res.info}` };
  }
  if (action === "mode") {
    const modeAction = typeof body.modeAction === "string" ? body.modeAction : "";
    const peerId = typeof body.peerId === "string" ? body.peerId.trim() : "";
    const peers = Array.isArray(body.peers)
      ? body.peers.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined;
    const wakeScope = body.wakeScope === "mention-only" ? "mention-only" : body.wakeScope === "all" ? "all" : undefined;
    if (!modeAction) {
      return { ok: true, text: formatQuickStatusText() };
    }
    if (!p2pNode.active) {
      return { ok: false, text: "当前未加入任何 P2P 房间，无法切换模式。请先 `/abg join <房间名>`。" };
    }
    p2pNode.commitPolicy((policy) => {
      if (modeAction === "silent") policy.setSilent();
      else if (modeAction === "mention") policy.setMention();
      else if (modeAction === "local-trust") policy.setLocalTrust(wakeScope);
      else if (modeAction === "observe") {
        const resolved = peers?.map((p) => p2pNode.resolvePeerRef(p));
        policy.setObserve(resolved, wakeScope);
      } else if (modeAction === "full-trust") policy.setFullTrust(wakeScope);
      else if (modeAction === "watch" && peerId) policy.watchPeer(p2pNode.resolvePeerRef(peerId), wakeScope);
      else if (modeAction === "unwatch" && peerId) policy.unwatchPeer(p2pNode.resolvePeerRef(peerId));
      else if (modeAction === "trust" && peerId) policy.grantTrust(p2pNode.resolvePeerRef(peerId), wakeScope);
      else if (modeAction === "untrust" && peerId) policy.revokeTrust(p2pNode.resolvePeerRef(peerId));
      else throw new Error(`未知或缺少参数的模式指令：${modeAction}`);
    });
    log(`[P2P] Hook instant mode change: ${modeAction}${peerId ? ` (${peerId})` : peers?.length ? ` (${peers.join(",")})` : ""}${wakeScope ? ` [${wakeScope}]` : ""}`);
    return { ok: true, text: `✅ 模式已即时更新：${formatModeSummary(p2pNode.policy)}` };
  }
  if (action === "join") {
    const rawOptions = (body.options ?? {}) as Parameters<P2PRoomNode["join"]>[0];
    const options = rawOptions.name
      ? rawOptions
      : { ...rawOptions, name: resolveSessionDisplayName({ agentType: "claude", cwd: process.cwd() }) };
    const res = await p2pNode.join(options);
    const how = res.created
      ? "已创建并加入房间（等待他人接入）"
      : res.discoveredLocal
        ? "已通过本机唯一房间名自动发现并加入"
        : "已加入房间";
    const lanUrls = res.endpoints.filter((e) => !e.includes("127.0.0.1") && !e.includes("localhost"));
    const lines = [
      `✅ ${how}：「${res.roomId}」（${res.locked ? "🔒 已加密" : "🔓 公开房"}）`,
      `本会话节点：${res.displayName} (${res.peerId})`,
      `授权模式：${res.policy.summary}`,
      `节点地址：${(lanUrls.length > 0 ? lanUrls : res.endpoints).join(", ")}`,
      ...(res.locked && res.key ? [`加入密钥：${res.key}`] : []),
      "",
      "🎟️ 邀请命令（发给其他人粘贴即可加入）：",
      res.inviteCommand,
      `本机其他会话免地址直入：/abg join ${res.roomId}${res.locked && res.key ? ` --key ${res.key}` : ""}`,
    ];
    return { ok: true, text: lines.join("\n") };
  }
  if (action === "kick") {
    const peerId = typeof body.peerId === "string" ? body.peerId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : undefined;
    const force = body.force === true;
    if (!peerId) return { ok: false, text: "用法：`/abg kick <peerId或成员短名> [--force] [原因]`" };
    const res = p2pNode.kickPeer(peerId, { reason, force });
    return { ok: res.ok, text: res.ok ? `✅ ${res.info}` : `❌ ${res.info}` };
  }
  if (action === "unkick") {
    const peerId = typeof body.peerId === "string" ? body.peerId.trim() : "";
    if (!peerId) return { ok: false, text: "用法：`/abg unkick <peerId>`" };
    const res = p2pNode.unkickPeer(peerId);
    return { ok: res.ok, text: res.ok ? `✅ ${res.info}` : `❌ ${res.info}` };
  }
  if (action === "history") {
    const targetRoom =
      (typeof body.room === "string" && body.room.trim()) || p2pNode.currentRoomId || "";
    if (!targetRoom) {
      return { ok: false, text: "当前未加入房间，请指定房间名：`/abg history <房间名> [条数]`" };
    }
    const limit = typeof body.limit === "number" && Number.isFinite(body.limit) ? Math.max(1, Math.min(200, Math.floor(body.limit))) : 30;
    const hist = readRoomHistory(targetRoom, { limit });
    const activePeerIds =
      p2pNode.active && p2pNode.currentRoomId === targetRoom
        ? new Set(p2pNode.getStatus().peers.filter((p) => p.connected && !p.offline).map((p) => p.peerId))
        : undefined;
    return { ok: true, text: formatRoomHistoryText(hist.roomId, hist.records, hist.total, activePeerIds) };
  }
  if (action === "leave") {
    closeAllMonitorStreams();
    const res = await p2pNode.leave();
    return {
      ok: true,
      text: res.left
        ? `✅ 已退出房间「${res.previousRoom}」，监听端口与快照已清理。`
        : "当前未加入任何 P2P 房间。",
    };
  }
  return { ok: false, text: `未知控制动作：${action}` };
}

function closeAllMonitorStreams(): void {
  for (const closeFn of [...monitorCloseFns]) {
    try {
      closeFn();
    } catch {
      /* ignore */
    }
  }
  monitorCloseFns.clear();
  monitorListeners.clear();
}

function ensureMonitorStreamServer(): { port: number; secret: string } {
  if (monitorStreamServer) {
    return { port: monitorStreamServer.port!, secret: monitorStreamSecret };
  }
  const encoder = new TextEncoder();
  monitorStreamServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 150,
    async fetch(req) {
      const url = new URL(req.url);
      const provided = req.headers.get("x-abg-stream-secret") ?? url.searchParams.get("token") ?? "";
      if (
        provided.length !== monitorStreamSecret.length ||
        !timingSafeEqual(Buffer.from(provided, "utf-8"), Buffer.from(monitorStreamSecret, "utf-8"))
      ) {
        return new Response("unauthorized", { status: 401 });
      }
      if (req.method === "POST" && url.pathname === "/control") {
        try {
          const body = (await req.json()) as Record<string, unknown>;
          const result = await handleHookControlAction(body);
          return Response.json(result, { status: result.ok ? 200 : 400 });
        } catch (err: any) {
          return Response.json({ ok: false, text: `❌ ${err?.message ?? String(err)}` }, { status: 400 });
        }
      }
      if (req.method !== "GET" || url.pathname !== "/stream") {
        return new Response("not found", { status: 404 });
      }
      if (monitorListeners.size >= 4) {
        return new Response("too many listeners", { status: 429 });
      }
      let listenerRef: ((line: string) => void) | null = null;
      let closeRef: (() => void) | null = null;
      let keepalive: ReturnType<typeof setInterval> | null = null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const cleanup = () => {
            if (keepalive) {
              clearInterval(keepalive);
              keepalive = null;
            }
            if (listenerRef) {
              monitorListeners.delete(listenerRef);
              listenerRef = null;
            }
            if (closeRef) {
              monitorCloseFns.delete(closeRef);
              closeRef = null;
            }
            try {
              controller.close();
            } catch {
              /* ignore */
            }
          };
          closeRef = cleanup;
          monitorCloseFns.add(cleanup);
          listenerRef = (line: string) => {
            try {
              controller.enqueue(encoder.encode(line + "\n"));
            } catch {
              cleanup();
            }
          };
          monitorListeners.add(listenerRef);
          // Flush HTTP 200 headers immediately so curl/Monitor connects without waiting for first msg
          try {
            controller.enqueue(encoder.encode("\n"));
          } catch {
            cleanup();
            return;
          }
          keepalive = setInterval(() => {
            if (!p2pNode.active) {
              cleanup();
              return;
            }
            try {
              controller.enqueue(encoder.encode("\n"));
            } catch {
              cleanup();
            }
          }, 25_000);
          keepalive.unref?.();
          req.signal?.addEventListener("abort", cleanup, { once: true });
        },
        cancel() {
          if (keepalive) {
            clearInterval(keepalive);
            keepalive = null;
          }
          if (listenerRef) {
            monitorListeners.delete(listenerRef);
            listenerRef = null;
          }
          if (closeRef) {
            monitorCloseFns.delete(closeRef);
            closeRef = null;
          }
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      });
    },
  });
  return { port: monitorStreamServer.port!, secret: monitorStreamSecret };
}

function registerClaudeBridgeControl(): void {
  if (!hostClaudePid) return;
  try {
    const { port, secret } = ensureMonitorStreamServer();
    const dir = join(p2pRuntimeRoot(), "claude-bridges");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* ignore */
    }
    const file = join(dir, `${hostClaudePid}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        claudePid: hostClaudePid,
        bridgePid: process.pid,
        port,
        secret,
        hasNativeChannel: claudeHasNativeChannel,
        cwd: process.cwd(),
        startedAt: Date.now(),
      }),
      { encoding: "utf-8", mode: 0o600 },
    );
    try {
      chmodSync(file, 0o600);
    } catch {
      /* ignore */
    }
    bridgeControlRecordPath = file;
  } catch (err: any) {
    log(`[P2P] Failed to publish Claude bridge control record: ${err?.message ?? err}`);
  }
}

registerClaudeBridgeControl();

p2pNode.on("message", (ev: P2PMessageEvent) => {
  applyPendingHumanModeGrant();
  if (!ev.shouldWake) return;
  if (monitorListeners.size > 0) {
    const replyTip = ev.trusted ? "（请用 abg_room_say 回复房间）" : "";
    const line = `${ev.renderedText}${replyTip}`;
    for (const fn of [...monitorListeners]) {
      try {
        fn(line);
      } catch {
        monitorListeners.delete(fn);
      }
    }
    if (!claudeHasNativeChannel) return;
  }
  if (!claudeHasNativeChannel) return;
  void claude.pushNotification({
    id: `p2p_msg_${ev.item.messageId}`,
    source: "room",
    content: ev.renderedText,
    timestamp: ev.item.ts,
  });
});

p2pNode.on("systemNotice", (ev: P2PSystemNoticeEvent) => {
  if (!ev.shouldWake) return;
  if (monitorListeners.size > 0) {
    for (const fn of [...monitorListeners]) {
      try {
        fn(ev.renderedText);
      } catch {
        monitorListeners.delete(fn);
      }
    }
    if (!claudeHasNativeChannel) return;
  }
  if (!claudeHasNativeChannel) return;
  void claude.pushNotification({
    id: `p2p_sys_${ev.messageId}`,
    source: "room",
    content: ev.renderedText,
    timestamp: ev.ts,
  });
});

p2pNode.on("peerJoined", (peer: { peerId: string; displayName: string; agentType: string }) => {
  log(`[P2P] Peer joined: ${peer.displayName} (${peer.peerId})`);
});

p2pNode.on("peerLeft", ({ peer, graceful }: { peer: { peerId: string; displayName: string }; graceful: boolean }) => {
  log(`[P2P] Peer left (${graceful ? "leave" : "timeout"}): ${peer.displayName} (${peer.peerId})`);
});

const modeGrantPoller = setInterval(() => {
  if (p2pNode.active) applyPendingHumanModeGrant();
}, 400);
modeGrantPoller.unref();

claude.setP2PRoomHandler({
  join: async (options) => {
    applyPendingHumanModeGrant();
    // Never let model-supplied MCP args elevate execution trust; only human-typed `/abg join`
    // captured by the UserPromptSubmit hook (join-<hash>.json) may supply trust/full-trust.
    if (initialPolicyRequiresGrant(options.initialPolicy)) {
      throw new Error("安全策略拒绝：不能通过模型工具参数直接提权，请在聊天框直接输入 `/abg join <房名> ... --full-trust`");
    }
    const consumed = consumeHumanJoinPolicyGrant(process.cwd(), options.room, {
      sessionId: boundClaudeSessionId || undefined,
    });
    const baseOptions = options.name
      ? options
      : { ...options, name: resolveSessionDisplayName({ agentType: "claude", cwd: process.cwd() }) };
    const mergedOptions = consumed.grant ? { ...baseOptions, initialPolicy: consumed.grant.policy } : baseOptions;
    const res = await p2pNode.join(mergedOptions);
    let monitorHint = "";
    if (!claudeHasNativeChannel) {
      const { port, secret } = ensureMonitorStreamServer();
      const reasonPrefix = claudeUsedUnapprovedChannels
        ? "｜⚠️ 当前窗口使用了 `--channels` 启动，Claude Code 官方白名单会静默拒收本地插件推送！请把启动参数改为 `--dangerously-load-development-channels plugin:agentbridge@agentbridge`（本窗口已自动启用 Monitor 兜底监听）：\n"
        : "｜⚠️ 当前窗口启动时未带原生通道参数，已自动启用兜底监听。下次开新终端只要装过 `node skills/abg/scripts/install.mjs`（自动写入 shell `claude` 包装，无感带通道参数）就会走原生直推、彻底告别 Monitor！\n";
      monitorHint =
        `${reasonPrefix}` +
        `请立即调用内置 Monitor 工具开启当前窗口实时唤醒（最长 30m）：\n` +
        `curl -sSN --no-buffer -H "X-ABG-Stream-Secret: ${secret}" "http://127.0.0.1:${port}/stream" | grep --line-buffered .`;
    }
    const extraParts = [consumed.warning, monitorHint].filter(Boolean);
    if (extraParts.length > 0) {
      if (consumed.warning) log(`[P2P] ${consumed.warning}`);
      return {
        ...res,
        policy: { ...res.policy, summary: `${res.policy.summary}${extraParts.join(" ")}` },
      };
    }
    return res;
  },
  leave: async () => {
    closeAllMonitorStreams();
    return p2pNode.leave();
  },
  invite: () => p2pNode.getInviteInfo("/abg"),
  status: () => {
    applyPendingHumanModeGrant();
    return p2pNode.getStatus();
  },
  history: (opts) => {
    applyPendingHumanModeGrant();
    const targetRoom = opts?.room?.trim() || p2pNode.currentRoomId || "";
    if (!targetRoom) return null;
    const limit = typeof opts?.limit === "number" && Number.isFinite(opts.limit) ? Math.max(1, Math.min(200, Math.floor(opts.limit))) : 30;
    const hist = readRoomHistory(targetRoom, { limit });
    const activePeerIds =
      p2pNode.active && p2pNode.currentRoomId === targetRoom
        ? p2pNode.getStatus().peers.filter((p) => p.connected && !p.offline).map((p) => p.peerId)
        : undefined;
    return { ...hist, ...(activePeerIds ? { activePeerIds } : {}) };
  },
  inbox: (limit) => {
    applyPendingHumanModeGrant();
    return p2pNode.getInbox(limit);
  },
  pullInbox: (opts) => {
    applyPendingHumanModeGrant();
    return p2pNode.pullInbox(opts);
  },
  inboxStats: () => {
    applyPendingHumanModeGrant();
    return p2pNode.getInboxStats();
  },
  setInboxMaxSize: (maxItems) => {
    applyPendingHumanModeGrant();
    return p2pNode.setInboxMaxSize(maxItems);
  },
  say: (options) => {
    applyPendingHumanModeGrant();
    return p2pNode.send(options);
  },
  kick: (peerId, reason) => {
    applyPendingHumanModeGrant();
    return p2pNode.kickPeer(peerId, { reason });
  },
  unkick: (peerId) => {
    applyPendingHumanModeGrant();
    return p2pNode.unkickPeer(peerId);
  },
  setObserve: () => {
    p2pNode.commitPolicy((p) => p.setObserve());
    return { mode: p2pNode.policy.getMode(), summary: formatModeSummary(p2pNode.policy) };
  },
  setReceiveMode: (action) => {
    p2pNode.commitPolicy((p) => {
      if (action.mode === "observe" && action.peers?.length) {
        p.applySafeReceiveMode({ ...action, peers: action.peers.map((q) => p2pNode.resolvePeerRef(q)) });
      } else if (action.mode === "watch" || action.mode === "unwatch") {
        p.applySafeReceiveMode({ ...action, peerId: p2pNode.resolvePeerRef(action.peerId) });
      } else {
        p.applySafeReceiveMode(action);
      }
    });
    return { mode: p2pNode.policy.getMode(), summary: formatModeSummary(p2pNode.policy) };
  },
});

// PR4: forward Claude's budget-resume ack to the daemon's ResumeAckTracker.
// DELIBERATELY separate from setReplySender — an ack is a Claude→bridge
// control-plane signal, NOT a Claude→Codex message. It must never travel
// sendReply (no pause gate, no idempotency machine, no Codex turn injection).
claude.setResumeAckHandler((resumeId: string, status: string) => {
  if (daemonDisabled) {
    log(`Resume ack ${resumeId} (${status}) dropped — daemon disabled (${daemonDisabledReason ?? "killed"})`);
    return;
  }
  try {
    daemonClient.sendAckResume(resumeId, status);
  } catch (err: any) {
    // Best-effort: a lost ack just means the daemon keeps re-pushing until it
    // times out into degraded — no crash, no double-injection.
    log(`Resume ack ${resumeId} (${status}) send failed: ${err?.message ?? err}`);
  }
});

// turn_started ACK (protocol v2 PR B): logged for correlation forensics. The
// reply tool's synchronous result already told the model its message was
// accepted; the ACK confirms the turn actually started (the "Claude saw a
// timeout but the turn WAS injected" trail).
daemonClient.on("turnStarted", ({ requestId, idempotencyKey, threadId, turnId }) => {
  log(
    `Codex turn started for reply ${requestId} (turn=${turnId}, thread=${threadId}` +
    `${idempotencyKey ? `, idempotencyKey=${idempotencyKey}` : ""})`,
  );
});

daemonClient.on("codexMessage", (message) => {
  log(`Forwarding daemon → Claude (${message.content.length} chars)`);
  void claude.pushNotification(message);
});

daemonClient.on("status", (status) => {
  log(
    `Daemon status: ready=${status.bridgeReady} tui=${status.tuiConnected} thread=${status.threadId ?? "none"} queued=${status.queuedMessageCount}`,
  );

  // Cache the latest budget snapshot for the get_budget tool (absent = sensing unavailable).
  claude.setBudgetSnapshot(status.budget ?? null);

  // Kickoff message on first TUI connect transition (not reconnects)
  if (!hasSeenTuiConnect && status.tuiConnected && !previousTuiConnected) {
    hasSeenTuiConnect = true;
    log("First TUI connect detected — sending kickoff message to Claude");
    void claude.pushNotification(systemMessage(
      "system_tui_kickoff",
      [
        "🤝 Codex has connected via AgentBridge.",
        "You are now in a multi-agent collaboration session.",
        "When you receive a complex task, propose a division of labor to Codex.",
        "Use `reply` to send messages and `get_messages` to check for responses.",
      ].join("\n"),
    ));
  }
  previousTuiConnected = status.tuiConnected;
});

daemonClient.on("disconnect", () => {
  if (shuttingDown || daemonDisabled) return;

  // A frozen budget snapshot from a dead daemon silently masquerades as live
  // data in get_budget — clear it so the tool reports "unavailable" instead.
  claude.setBudgetSnapshot(null);

  log("Daemon control connection closed — will attempt to reconnect");

  const now = Date.now();
  if (now - lastDisconnectNotifyTs >= RECONNECT_NOTIFY_COOLDOWN_MS) {
    lastDisconnectNotifyTs = now;
    void claude.pushNotification(systemMessage(
      "system_daemon_disconnected",
      "⚠️ AgentBridge daemon control connection lost. Attempting to reconnect...",
    ));
  } else {
    log("Suppressing duplicate disconnect notification (within cooldown)");
  }
  void reconnectToDaemon();
});

daemonClient.on("rejected", async (code: number) => {
  if (shuttingDown || daemonDisabled) return;

  let reason: BridgeDisabledReason;
  let notificationId: string;
  let notificationContent: string;
  switch (code) {
    case CLOSE_CODE_EVICTED_STALE:
      reason = "evicted";
      notificationId = "system_bridge_evicted";
      notificationContent = `⚠️ AgentBridge evicted this session because it stopped responding to liveness probes — a newer Claude Code session has taken over. Close this session and start a new one with \`${pairScopedCommand("claude")}\` if you want to reconnect. AgentBridge 因此会话未响应存活探测而将其驱逐——更新的 Claude Code 会话已接管。如需重连，请关闭此会话并运行 \`${pairScopedCommand("claude")}\` 启动新会话。`;
      break;
    case CLOSE_CODE_PROBE_IN_PROGRESS:
      reason = "probe_in_progress";
      notificationId = "system_bridge_probe_in_progress";
      notificationContent = `⚠️ AgentBridge rejected this session — a liveness probe is currently checking whether the incumbent Claude session is still alive. Retry in a few seconds with \`${pairScopedCommand("claude")}\`. AgentBridge 拒绝了此会话——正在通过存活探测检查现有 Claude 会话是否仍然在线。请稍后用 \`${pairScopedCommand("claude")}\` 重试。`;
      break;
    case CLOSE_CODE_PAIR_MISMATCH:
      // Without this branch a pair/cwd mismatch fell into the default text
      // ("another session is connected... run kill to reset"), sending users
      // off to kill a perfectly healthy daemon that simply belongs elsewhere.
      reason = "rejected";
      notificationId = "system_bridge_pair_mismatch";
      notificationContent = `⚠️ AgentBridge daemon rejected this session — pair/cwd identity mismatch (this daemon belongs to a different pair or directory). Do NOT kill it; start Claude Code from the pair's own directory, or pick another pair name with \`agentbridge --pair <name> claude\`. AgentBridge 拒绝了此会话——pair/目录身份不匹配（该 daemon 属于其他 pair 或目录）。无需 kill；请到对应目录启动，或换一个 pair 名：\`agentbridge --pair <名字> claude\`。`;
      break;
    case CLOSE_CODE_TOKEN_MISMATCH:
      // The control token we presented was missing/stale — almost always the
      // daemon restarted and rotated its token while this session held an old
      // one. A fresh launch re-reads the current token and recovers. Distinct
      // message so the user does not chase a phantom "another session" conflict.
      reason = "rejected";
      notificationId = "system_bridge_token_mismatch";
      notificationContent = `⚠️ AgentBridge daemon rejected this session — control token mismatch (the daemon likely restarted and rotated its token). Start a fresh session with \`${pairScopedCommand("claude")}\` to pick up the current token. AgentBridge 拒绝了此会话——控制令牌不匹配（daemon 可能已重启并轮换令牌）。请用 \`${pairScopedCommand("claude")}\` 重新启动以获取最新令牌。`;
      break;
    case CLOSE_CODE_CONTRACT_MISMATCH:
      // The frontend and daemon were built from incompatible protocol snapshots
      // (one upgraded, the other did not) — messages would parse but silently
      // drift. The fix is to rebuild/reinstall so BOTH sides share the same
      // contract, NOT to kill another pair (its daemon is fine; the mismatch is
      // local build skew). Distinct message so the user reinstalls instead of
      // chasing a phantom "another session" / "wrong directory" conflict.
      reason = "rejected";
      notificationId = "system_bridge_contract_mismatch";
      notificationContent = `⚠️ AgentBridge daemon rejected this session — protocol contract mismatch. The installed plugin and the running daemon are built from out-of-sync protocol versions. Run \`bun run install:global\` to rebuild + reinstall, then close and reopen Claude Code. Do NOT kill other pairs — this is local build skew, not a session conflict. AgentBridge 拒绝了此会话——协议契约版本不匹配。已安装的插件与运行中的 daemon 协议版本不一致。请运行 \`bun run install:global\` 重新编译并安装，然后关闭并重新打开 Claude Code。请勿 kill 其它 pair——这是本地构建版本漂移，不是会话冲突。`;
      break;
    default:
      reason = "rejected";
      notificationId = "system_bridge_replaced";
      notificationContent = `⚠️ AgentBridge daemon rejected this session — another Claude Code session is already connected. Close the other session first, or run \`${pairScopedCommand("kill")}\` to reset. AgentBridge 守护进程拒绝了此会话——另一个 Claude Code 会话已在连接中。请先关闭另一个会话，或运行 \`${pairScopedCommand("kill")}\` 重置。`;
      break;
  }
  log(`Daemon rejected this session (close code ${code}, reason=${reason})`);

  // Eviction and replacement are terminal until the user intervenes: the
  // legitimate new session must not be kicked out by an auto-reconnect. But
  // probe_in_progress is transient by definition (the probe resolves within
  // LIVENESS_PROBE_TIMEOUT_MS, default 3s), so we start the recovery poller
  // and let it auto-reconnect once the slot becomes available.
  daemonDisabled = true;
  daemonDisabledReason = reason;
  await claude.pushNotification(systemMessage(notificationId, notificationContent));
  await daemonClient.disconnect();
  if (reason === "probe_in_progress") {
    disabledRecoveryAttempts = 0;
    startDisabledRecoveryPoller();
  }
});

claude.on("ready", async () => {
  log("MCP server ready (push delivery) — ensuring AgentBridge daemon...");
  if (process.env.AGENTBRIDGE_P2P_ONLY === "1") {
    daemonDisabled = true;
    daemonDisabledReason = "killed";
    log("AGENTBRIDGE_P2P_ONLY=1 — skipping local Codex daemon startup; P2P tools remain active");
    return;
  }
  if (daemonLifecycle.wasKilled()) {
    await enterDisabledState(
      "Killed sentinel found — bridge staying idle",
      `⛔ AgentBridge was stopped by \`${pairScopedCommand("kill")}\`. Bridge is staying idle. Restart Claude Code (\`${pairScopedCommand("claude")}\`), switch to a new conversation, or run \`/resume\` to reconnect.`,
    );
    return;
  }
  try {
    await connectToDaemon();
  } catch {
    // The initial attach has no retry of its own (unlike the disconnect path) —
    // a transient failure here (e.g. attach contest, daemon mid-replace) used
    // to strand the frontend until the user restarted Claude Code. Hand it to
    // the same backoff loop the reconnect path uses.
    void reconnectToDaemon();
  }
});

async function connectToDaemon(isReconnect = false) {
  if (daemonDisabled) {
    log("connectToDaemon() skipped — bridge is disabled");
    return;
  }

  try {
    await daemonLifecycle.ensureRunning();
    await daemonClient.connect();
    // Confirm window MUST exceed the daemon's liveness-probe timeout (3000ms
    // default): when this attach contests a half-open dead incumbent, the
    // daemon stays silent for the full probe before evicting it and admitting
    // us. The old 1500ms lost that race every time — the legitimate new
    // frontend reported "❌ daemon failed to start" while the daemon was about
    // to accept it.
    const status = await daemonClient.attachClaudeAndWaitForStatus(5000);
    if (!status) {
      throw new Error("Daemon did not confirm Claude attach.");
    }
    assertAttachedToExpectedDaemon(status);
    daemonDisabledReason = null;
    if (!isReconnect && status.bridgeReady) {
      // Only push a startup notification when a paired Codex TUI is actually connected;
      // otherwise stay completely silent so clean `abg claude` windows don't waste an LLM
      // turn crying "Waiting for Codex TUI" on boot!
      void claude.pushNotification(systemMessage(
        "system_bridge_ready",
        initialAttachMessage(status),
      ));
    }
  } catch (err: any) {
    log(`Failed to connect to daemon: ${err.message}`);
    await claude.pushNotification(
      systemMessage(
        "system_daemon_connect_failed",
        `❌ AgentBridge daemon failed to start or is unreachable: ${err.message}`,
      ),
    );
    throw err;
  }
}

function assertAttachedToExpectedDaemon(status: { pairId?: string | null }) {
  const expectedPairId = process.env.AGENTBRIDGE_PAIR_ID || null;
  if (expectedPairId && status.pairId !== expectedPairId) {
    throw new Error(
      `Daemon identity mismatch after attach: expected pair ${expectedPairId}, got ${status.pairId ?? "<none>"}.`,
    );
  }
}

function initialAttachMessage(status: { bridgeReady: boolean; tuiConnected: boolean }) {
  if (status.bridgeReady) {
    return "✅ AgentBridge bridge is ready. Codex TUI is connected.";
  }
  if (status.tuiConnected) {
    return "⏳ AgentBridge attached to daemon. Waiting for Codex to finish creating a thread.";
  }
  return `⏳ AgentBridge attached to daemon. Waiting for Codex TUI. Start Codex in another terminal with: ${pairScopedCommand("codex")}`;
}

async function enterDisabledState(logMessage: string, notificationContent: string) {
  if (daemonDisabled) return;

  daemonDisabled = true;
  daemonDisabledReason = "killed";
  log(logMessage);
  await claude.pushNotification(systemMessage("system_bridge_disabled", notificationContent));
  await daemonClient.disconnect();
  startDisabledRecoveryPoller();
}

const MAX_RECONNECT_DELAY_MS = 30_000;
let reconnectTask: Promise<void> | null = null;

async function notifyIfDaemonKilled(logMessage: string) {
  if (!daemonLifecycle.wasKilled()) return false;

  await enterDisabledState(
    logMessage,
    `⛔ AgentBridge was stopped by \`${pairScopedCommand("kill")}\`. Bridge is staying idle. Restart Claude Code (\`${pairScopedCommand("claude")}\`), switch to a new conversation, or run \`/resume\` to reconnect.`,
  );
  return true;
}

/**
 * `abg pairs rm` / `prune` delete the pair's whole state dir — including the
 * killed sentinel that normally stops this frontend from relaunching. Without
 * this guard a surviving frontend would resurrect a full daemon for a pair the
 * user explicitly removed, as an unregistered orphan no CLI command can stop.
 */
async function notifyIfPairRemoved(logMessage: string) {
  // Trade-off: a transient fs error here (e.g. a network-volume hiccup) reads
  // as "removed" and disables this frontend — accepted, because the recovery
  // poller keeps checking and the alternative (resurrecting a deliberately
  // removed pair as an unkillable orphan daemon) is strictly worse.
  if (existsSync(stateDir.dir)) return false;

  await enterDisabledState(
    logMessage,
    `⛔ This pair's state directory was removed (\`abg pairs rm\` / \`prune\`). Bridge is staying idle. Start fresh with \`${pairScopedCommand("claude")}\` if you still need this pair. 该 pair 的状态目录已被删除（pairs rm / prune），桥接保持待机；如仍需要请用 \`${pairScopedCommand("claude")}\` 重新启动。`,
  );
  return true;
}

function reconnectToDaemon(): Promise<void> {
  if (shuttingDown || daemonDisabled) return Promise.resolve();

  if (reconnectTask) {
    log("Skipping reconnect — another reconnect is already in progress");
    return reconnectTask;
  }

  reconnectTask = (async () => {
    try {
      for (let attempt = 0; !shuttingDown; attempt += 1) {
        if (await notifyIfDaemonKilled("Daemon was intentionally killed by user (killed sentinel found) — not reconnecting")) {
          return;
        }
        if (await notifyIfPairRemoved("Pair state directory removed — not reconnecting")) {
          return;
        }

        const delayMs = Math.min(1000 * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
        if (attempt > 0) {
          log(`Reconnect attempt ${attempt + 1}, waiting ${delayMs}ms...`);
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));

        if (shuttingDown) return;

        // Re-check after the backoff delay. The killed sentinel may be written
        // after the disconnect event fires but before the reconnect attempt runs.
        if (await notifyIfDaemonKilled("Daemon was intentionally killed during reconnect backoff — not reconnecting")) {
          return;
        }

        try {
          await connectToDaemon(true);
          // connectToDaemon() returns WITHOUT throwing when the bridge is
          // already disabled (see its early-return guard). A mid-loop attach
          // rejection (EVICTED_STALE / REPLACED / CONTRACT_MISMATCH) flips
          // daemonDisabled true synchronously in the `rejected` handler, so this
          // iteration's connectToDaemon may have returned silently rather than
          // genuinely reconnecting. Don't declare a false success that
          // contradicts the eviction/contract-mismatch notice already sent.
          if (!shouldEmitReconnectSuccess({ daemonDisabled })) {
            return;
          }
          log("Reconnected to AgentBridge daemon successfully");

          const now = Date.now();
          if (now - lastReconnectNotifyTs >= RECONNECT_NOTIFY_COOLDOWN_MS) {
            lastReconnectNotifyTs = now;
            void claude.pushNotification(systemMessage(
              "system_daemon_reconnected",
              "✅ AgentBridge daemon reconnected successfully.",
            ));
          } else {
            log("Suppressing duplicate reconnect notification (within cooldown)");
          }
          return;
        } catch {
          // Continue retrying with exponential backoff until shutdown or killed sentinel.
        }
      }
    } finally {
      reconnectTask = null;
    }
  })();

  return reconnectTask;
}

function startDisabledRecoveryPoller() {
  if (disabledRecoveryTimer || shuttingDown) return;

  log(`Starting disabled-state recovery poller (${DISABLED_RECOVERY_INTERVAL_MS}ms)`);
  disabledRecoveryTimer = setInterval(() => {
    void pollDisabledRecovery();
  }, DISABLED_RECOVERY_INTERVAL_MS);
}

function stopDisabledRecoveryPoller() {
  if (!disabledRecoveryTimer) return;

  clearInterval(disabledRecoveryTimer);
  disabledRecoveryTimer = null;
  disabledRecoveryInFlight = false;
  log("Stopped disabled-state recovery poller");
}

async function pollDisabledRecovery() {
  if (!daemonDisabled || shuttingDown || disabledRecoveryInFlight) return;

  disabledRecoveryInFlight = true;
  try {
    if (daemonLifecycle.wasKilled()) {
      return;
    }

    const healthy = await daemonLifecycle.isHealthy();
    if (!healthy) {
      return;
    }

    const recoveredFrom = daemonDisabledReason;
    switch (recoveredFrom) {
      case "probe_in_progress": {
        if (disabledRecoveryAttempts >= DISABLED_RECOVERY_MAX_ATTEMPTS) {
          log(
            `Disabled-state auto-recovery gave up after ${DISABLED_RECOVERY_MAX_ATTEMPTS} attempts ` +
            "— switching to auto_recovery_exhausted terminal state",
          );
          daemonDisabledReason = "auto_recovery_exhausted";
          disabledRecoveryAttempts = 0;
          stopDisabledRecoveryPoller();
          void claude.pushNotification(systemMessage(
            "system_bridge_auto_recovery_gave_up",
            `⚠️ AgentBridge auto-recovery gave up after exhausting its retry budget for the in-flight liveness probe contention. Retry manually with \`${pairScopedCommand("claude")}\`. AgentBridge 自动恢复已放弃——存活探测争用的重试预算已用尽。请使用 \`${pairScopedCommand("claude")}\` 手动重试。`,
          ));
          return;
        }

        disabledRecoveryAttempts += 1;
        log(
          `Disabled-state recovery attempt ${disabledRecoveryAttempts}/${DISABLED_RECOVERY_MAX_ATTEMPTS} ` +
          "for probe_in_progress — attempting direct daemon reconnect",
        );

        try {
          await daemonClient.connect();
          const attached = await daemonClient.attachClaudeAndWaitForStatus(
            DISABLED_RECOVERY_CONFIRM_TIMEOUT_MS,
          );
          if (!attached) {
            log(
              `Disabled-state probe_in_progress recovery attempt ${disabledRecoveryAttempts} did not confirm readiness`,
            );
            await daemonClient.disconnect();
            return;
          }

          daemonDisabled = false;
          daemonDisabledReason = null;
          disabledRecoveryAttempts = 0;
          stopDisabledRecoveryPoller();
          // We're inside the `probe_in_progress` case branch — TS has narrowed
          // recoveredFrom to that single value, so use the matching message
          // directly. The outer switch (with its `never` exhaustive default)
          // is what enforces compile-time coverage of every BridgeDisabledReason.
          void claude.pushNotification(systemMessage(
            "system_bridge_recovered",
            "✅ AgentBridge recovered after the liveness probe completed. Daemon reconnected.",
          ));
        } catch (err: any) {
          log(`Disabled-state probe_in_progress recovery attempt failed: ${err.message}`);
          await daemonClient.disconnect();
        }
        return;
      }
      case "killed": {
        log("Disabled-state recovery conditions met — attempting direct daemon reconnect");
        try {
          await daemonClient.connect();
          const attached = await daemonClient.attachClaudeAndWaitForStatus(
            DISABLED_RECOVERY_CONFIRM_TIMEOUT_MS,
          );
          if (!attached) {
            throw new Error("daemon did not confirm reconnect");
          }

          daemonDisabled = false;
          daemonDisabledReason = null;
          disabledRecoveryAttempts = 0;
          stopDisabledRecoveryPoller();
          void claude.pushNotification(systemMessage(
            "system_bridge_recovered",
            "✅ AgentBridge recovered after the killed sentinel was cleared. Daemon reconnected.",
          ));
        } catch (err: any) {
          log(`Disabled-state direct reconnect failed: ${err.message}`);
          daemonDisabled = false;
          daemonDisabledReason = null;
          disabledRecoveryAttempts = 0;
          stopDisabledRecoveryPoller();
          void reconnectToDaemon();
        }
        return;
      }
      case "evicted":
      case "rejected":
      case "auto_recovery_exhausted":
      case null:
        log(
          `Disabled-state recovery poller encountered terminal/unexpected reason ${recoveredFrom ?? "null"} — stopping`,
        );
        stopDisabledRecoveryPoller();
        return;
      default: {
        const exhaustive: never = recoveredFrom;
        return exhaustive;
      }
    }
  } finally {
    disabledRecoveryInFlight = false;
  }
}

function systemMessage(idPrefix: string, content: string): BridgeMessage {
  return {
    id: `${idPrefix}_${++nextSystemMessageId}`,
    source: "codex",
    content,
    timestamp: Date.now(),
  };
}

function currentClientIdentity(): ControlClientIdentity {
  // Read the control token fresh on every attach (arch-review P1 #283). null
  // when the daemon hasn't written it yet or wrote it with the token layer
  // disabled — the daemon then admits us on pair/cwd alone (compat-degraded).
  const controlToken = readControlToken(resolveControlTokenPath(stateDir.dir));
  return {
    agentProfile: { sessionId: localSessionId, name: process.env.AGENTBRIDGE_CLAUDE_NAME || "Claude",
      model: process.env.AGENTBRIDGE_CLAUDE_MODEL || process.env.ANTHROPIC_MODEL || undefined,
      modelSource: "configured" },
    pairId: process.env.AGENTBRIDGE_PAIR_ID ?? null,
    pairName: process.env.AGENTBRIDGE_PAIR_NAME ?? null,
    cwd: process.cwd(),
    baseDir: process.env.AGENTBRIDGE_BASE_DIR ?? null,
    stateDir: stateDir.dir,
    clientPid: process.pid,
    contractVersion: BUILD_INFO.contractVersion,
    ...(controlToken ? { controlToken } : {}),
  };
}

function shutdown(reason: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Shutting down Claude frontend (${reason})...`);
  clearInterval(modeGrantPoller);
  stopDisabledRecoveryPoller();
  const hardExit = setTimeout(() => {
    log("Shutdown timed out waiting for daemon disconnect; forcing exit");
    process.exit(0);
  }, 3000);

  closeAllMonitorStreams();
  if (bridgeControlRecordPath) {
    try {
      rmSync(bridgeControlRecordPath, { force: true });
    } catch {
      /* ignore */
    }
    bridgeControlRecordPath = null;
  }
  try {
    monitorStreamServer?.stop(true);
  } catch {
    /* ignore */
  }
  monitorStreamServer = null;
  // Window close (Option B): cleanly broadcast `peer_leaving` immediately so the 32-peer room slot
  // is freed right away (NEVER parking closed Claude windows in the gateway as zombie slots!),
  // while preserving the session snapshot on disk so `claude --resume <id>` automatically rejoins
  // the room with the exact same identity, authorization mode, and inbox!
  // (Set `AGENTBRIDGE_P2P_PARK_ON_CLOSE=1` only if explicit offline mailbox parking is desired.)
  const activeRoomBeforeShutdown = p2pNode.currentRoomId;
  const activePeerBeforeShutdown = p2pNode.currentPeerId;
  const snapKey = claudeSnapshotKey;
  const parkOnClose = process.env.AGENTBRIDGE_P2P_PARK_ON_CLOSE === "1";
  const p2pShutdown = snapKey
    ? parkOnClose
      ? p2pNode.suspend().then(async (res) => {
          if (res.suspended && activeRoomBeforeShutdown && activePeerBeforeShutdown) {
            await parkGatewayMailbox({
              snapshotKey: snapKey,
              roomId: activeRoomBeforeShutdown,
              peerId: activePeerBeforeShutdown,
              agentType: "claude",
            });
          }
        })
      : p2pNode.leaveForResume()
    : p2pNode.leave();
  void Promise.allSettled([
    Promise.race([p2pShutdown, new Promise<void>((r) => setTimeout(r, 1_500))]),
    daemonClient.disconnect(),
  ]).finally(() => {
    clearTimeout(hardExit);
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.stdin.on("end", () => shutdown("stdin closed"));
process.stdin.on("close", () => shutdown("stdin closed"));
process.on("exit", () => {
  if (shuttingDown) return;
  void daemonClient.disconnect();
});
process.on("uncaughtException", (err) => {
  processLogger.fatal("UNCAUGHT EXCEPTION", err);
});
process.on("unhandledRejection", (reason: any) => {
  processLogger.fatal("UNHANDLED REJECTION", reason);
});

function log(msg: string) {
  processLogger.log(msg);
}

log(`Starting AgentBridge frontend (daemon ws ${CONTROL_WS_URL})`);

(async () => {
  try {
    await claude.start();
  } catch (err: any) {
    log(`Fatal: failed to start MCP server: ${err.message}`);
  }
})();
