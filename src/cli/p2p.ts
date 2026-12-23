import { resolve as resolvePath } from "node:path";
import type { P2PControlAction, P2PControlResponse } from "../p2p/p2p-daemon";
import type { InviteInfo, JoinRoomResult, RoomStatusSnapshot } from "../p2p/p2p-room-node";
import { listLiveLocalRooms } from "../p2p/local-index";
import { formatInboxItemLine, initialPolicyRequiresGrant, type InboxItem } from "../p2p/session-policy";
import { parseJoinCliArgs } from "../p2p/mode-grant";
import { ensureGatewayRunning, getLiveGateway, listGatewayRooms } from "../p2p/gateway-client";
import { readGatewayRecord, type GatewayRecord } from "../p2p/port-router";
import {
  readSessionToken,
  writeSessionToken,
  removeSessionToken,
  type AgyDeliveryRegistration,
  type CodexQueueRegistration,
} from "../p2p/p2p-gateway";
import { detectEligibleCodexQueueThread } from "../p2p/codex-queue-transport";
import { resolveSessionDisplayName } from "../p2p/session-naming";
import {
  getGatewayServiceInfo,
  installGatewayService,
  uninstallGatewayService,
} from "../p2p/gateway-service";
import { p2pRuntimeRoot } from "../p2p/mode-grant";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { clearRoomSnapshot, loadRoomSnapshot } from "../p2p/room-snapshot";
import { formatRoomHistoryText, readRoomHistory, type RoomVisitRecord } from "../p2p/room-history";
import { formatPeerActivityTag } from "../p2p/protocol";

/**
 * Detect when `abg p2p` / `abg p2p-grant` is accidentally invoked from inside
 * Claude Code's Bash tool! In Claude Code, the session's P2P room node lives inside THIS
 * window's `bridge-server.js` (NOT the gateway's `cli:<cwd>` bucket). Letting Bash mutate
 * `cli:<cwd>` would silently modify a completely different session/room (the real bug seen
 * in `agent-workspace` vs `xhr-kpi`)!
 */
function findAncestorClaudeBridge(): { claudePid: number; port: number; secret?: string } | null {
  if (process.platform === "win32") return null;
  const bridgesDir = join(p2pRuntimeRoot(), "claude-bridges");
  if (!existsSync(bridgesDir)) return null;
  try {
    let pid = process.ppid;
    for (let depth = 0; depth < 8 && pid > 1; depth++) {
      const candidate = join(bridgesDir, `${pid}.json`);
      if (existsSync(candidate)) {
        const rec = JSON.parse(readFileSync(candidate, "utf-8")) as { claudePid?: number; port?: number; secret?: string };
        if (typeof rec?.port === "number") {
          return { claudePid: pid, port: rec.port, ...(typeof rec.secret === "string" ? { secret: rec.secret } : {}) };
        }
      }
      const out = execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], {
        encoding: "utf-8",
        timeout: 400,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      const nextPpid = Number.parseInt(out, 10);
      if (!Number.isFinite(nextPpid) || nextPpid <= 1 || nextPpid === pid) break;
      pid = nextPpid;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function isAgySession(env = process.env): boolean {
  return Boolean(env.ANTIGRAVITY_CONVERSATION_ID && env.ANTIGRAVITY_CSRF_TOKEN && env.ANTIGRAVITY_LS_ADDRESS);
}

/**
 * Distinguish Antigravity Desktop GUI (`Antigravity.app` shared Hub LS) from standalone
 * terminal `agy` CLI (`antigravity-cli`, private per-process LS port).
 */
export function detectAgySurface(env = process.env): "cli" | "gui" {
  const appData = (env.ANTIGRAVITY_APP_DATA_DIR || "").toLowerCase();
  const exe = (env.ANTIGRAVITY_AGENTAPI_EXE || "").toLowerCase();
  if (appData.includes("antigravity-cli")) return "cli";
  if (exe.includes("antigravity.app")) return "gui";
  if (exe && !exe.includes(".app/")) return "cli";
  return "gui";
}

export function resolveSessionContext(
  explicitSession?: string,
  opts: { grantChannel?: boolean; explicitAgentType?: string; env?: NodeJS.ProcessEnv } = {},
): {
  sessionKey: string;
  agentType: "agy" | "codex" | "tcoder" | "tdesk" | "cli";
  agyContext?: AgyDeliveryRegistration;
  codexQueueContext?: CodexQueueRegistration;
} {
  const env = opts.env ?? process.env;
  if (isAgySession(env)) {
    const cid = env.ANTIGRAVITY_CONVERSATION_ID!;
    const csrf = env.ANTIGRAVITY_CSRF_TOKEN!;
    const lsAddress = env.ANTIGRAVITY_LS_ADDRESS!;
    const ownKey = `agy:${cid}`;
    // Security: inside an Antigravity session, block any attempt to target another agy session
    // via `--session` (and forbid `--session` altogether on the human grant channel).
    if (explicitSession) {
      const target = explicitSession.trim();
      if (opts.grantChannel && target !== ownKey) {
        throw new Error("安全策略拒绝：在 Antigravity 会话内禁止使用 --session 跨越修改其他会话的授权");
      }
      if (target.startsWith("agy:") && target !== ownKey) {
        throw new Error(`安全策略拒绝：当前会话 (${ownKey}) 禁止使用 --session 访问其他 Antigravity 会话 (${target})`);
      }
    }
    if (!explicitSession || explicitSession.trim() === ownKey) {
      return {
        sessionKey: ownKey,
        agentType: "agy",
        agyContext: {
          conversationId: cid,
          lsAddress,
          csrfToken: csrf,
          pathEnv: env.PATH,
          surface: detectAgySurface(env),
        },
      };
    }
  }

  // Native Codex CLI terminal (`codex`) AND official Codex Desktop (`ChatGPT.app`):
  // both share `~/.codex/queue_1.sqlite` and wake automatically via `codex queue`!
  // T-Desk (`TDESK_*`) remains strictly excluded.
  if (!explicitSession) {
    const codexQueue = detectEligibleCodexQueueThread(env);
    if (codexQueue) {
      return {
        sessionKey: `${codexQueue.desktop ? "codex-desktop" : "codex-queue"}:${codexQueue.threadId}`,
        agentType: "codex",
        codexQueueContext: {
          threadId: codexQueue.threadId,
          codexBin: codexQueue.codexBin,
          pathEnv: env.PATH,
          desktop: codexQueue.desktop,
        },
      };
    }
    // Even if Desktop/private Codex doesn't qualify for `codex queue`, isolate its sessionKey
    // by `CODEX_THREAD_ID` so two windows in the same cwd never collide on `cli:<cwd>`.
    const rawCodexTid = env.CODEX_THREAD_ID?.trim();
    if (rawCodexTid && /^[0-9a-f-]{16,64}$/i.test(rawCodexTid)) {
      return { sessionKey: `codex-cli:${rawCodexTid}`, agentType: "cli" };
    }
    // Guard: refuse mutating `cli:<cwd>` from inside Claude Code's Bash tool when this window
    // already owns an MCP bridge (`bridge-server.js`) — prevents cross-session/cross-room corruption!
    if (findAncestorClaudeBridge() || env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) {
      throw new Error(
        "当前处于 Claude Code 会话内，禁止通过 Bash 调 `abg p2p` / `abg p2p-grant`（那会误改同目录下其他 `cli:<cwd>` 会话！）。请直接使用 MCP 工具（abg_room_*），或让用户在聊天框输入 `/abg mode full-trust` / `/abg 全信任` 即时生效。",
      );
    }
  }

  const key = explicitSession?.trim() || `cli:${process.cwd()}`;
  const rawAgentOverride = (opts.explicitAgentType ?? env.AGENTBRIDGE_AGENT_TYPE ?? "").trim().toLowerCase();
  if (rawAgentOverride === "tcoder" || key.startsWith("tcoder:")) {
    return { sessionKey: key, agentType: "tcoder" };
  }
  if (rawAgentOverride === "tdesk" || key.startsWith("tdesk:")) {
    return { sessionKey: key, agentType: "tdesk" };
  }
  return { sessionKey: key, agentType: "cli" };
}

function detectCurrentTty(): string | undefined {
  if (process.platform === "win32") return undefined;
  try {
    const out = execFileSync("ps", ["-o", "tty=", "-p", String(process.pid)], {
      encoding: "utf-8",
      timeout: 400,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out && out !== "?" && out !== "??") return out.startsWith("/dev/") ? out : `/dev/${out}`;
    const pOut = execFileSync("ps", ["-o", "tty=", "-p", String(process.ppid)], {
      encoding: "utf-8",
      timeout: 400,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (pOut && pOut !== "?" && pOut !== "??") return pOut.startsWith("/dev/") ? pOut : `/dev/${pOut}`;
  } catch {
    /* ignore */
  }
  return undefined;
}

/**
 * Walk ancestor PIDs to locate the long-lived host CLI process (`codex`, `claude`, etc.)
 * that spawned this short-lived `abg p2p` command. Used by the gateway to detect when a
 * hosted `codex-queue:*` CLI worker was killed without calling `abg leave` so zombie seats
 * are promptly marked `windowOpen=false` and auto-reaped instead of occupying room slots!
 * Never returns a desktop GUI app / shared daemon PID (e.g. `codex app-server`, `ChatGPT.app`).
 */
export function detectAncestorHostPid(
  sessionKey: string,
  opts: { startPid?: number; readProcess?: (pid: number) => { ppid: number; command: string } | null } = {},
): number | undefined {
  if (!sessionKey.startsWith("codex-queue:") && !sessionKey.startsWith("codex-cli:")) return undefined;
  if (process.platform === "win32" && !opts.readProcess) return undefined;
  const readProc =
    opts.readProcess ??
    ((pid: number) => {
      try {
        const line = execFileSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], {
          encoding: "utf-8",
          timeout: 400,
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (!line) return null;
        const m = /^(\d+)\s+(.+)$/.exec(line);
        if (!m) return null;
        return { ppid: Number.parseInt(m[1]!, 10), command: m[2]!.trim() };
      } catch {
        return null;
      }
    });

  let cur = opts.startPid ?? process.ppid;
  for (let depth = 0; depth < 10 && Number.isInteger(cur) && cur > 1; depth++) {
    const info = readProc(cur);
    if (!info) break;
    const cmd = info.command;
    const low = cmd.toLowerCase();
    // Skip shared app-server daemons & Desktop apps; match standalone Codex CLI sessions!
    const isSharedDaemon =
      low.includes("app-server") ||
      low.includes("chatgpt.app") ||
      low.includes("t-desk") ||
      low.includes("codex.app");
    const isCodexCli =
      !isSharedDaemon &&
      /(?:^|\/|\s)codex(?:\.exe)?(?:\s|$)/.test(low) &&
      !low.includes("abg p2p") &&
      !low.includes("codex queue");
    if (isCodexCli) return cur;
    if (info.ppid <= 1 || info.ppid === cur) break;
    cur = info.ppid;
  }
  return undefined;
}

async function sendGatewayControl(
  gateway: GatewayRecord,
  ctx: {
    sessionKey: string;
    agentType: "agy" | "codex" | "tcoder" | "tdesk" | "cli";
    agyContext?: AgyDeliveryRegistration;
    codexQueueContext?: CodexQueueRegistration;
  },
  action: P2PControlAction,
  opts: { grantChannel?: boolean; timeoutMs?: number } = {},
): Promise<P2PControlResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-ABG-Gateway-Secret": gateway.controlSecret,
  };
  // Fallback to snapshot.sessionToken if runtime token file in /tmp was pruned while gateway kept running
  let sessionToken = readSessionToken(ctx.sessionKey);
  if (!sessionToken) {
    try {
      const snap = loadRoomSnapshot(ctx.sessionKey);
      if (snap?.sessionToken) {
        sessionToken = snap.sessionToken;
        try {
          writeSessionToken(ctx.sessionKey, sessionToken);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }
  if (sessionToken) {
    headers["X-ABG-Session-Token"] = sessionToken;
  }
  if (opts.grantChannel) {
    headers["X-ABG-Grant-Channel"] = "p2p-grant";
  }
  const clientTty = detectCurrentTty();
  const ownerPid = detectAncestorHostPid(ctx.sessionKey);
  const res = await fetch(`http://127.0.0.1:${gateway.controlPort}/control`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      sessionKey: ctx.sessionKey,
      agentType: ctx.agentType,
      action,
      ...(clientTty ? { clientTty } : {}),
      ...(ownerPid ? { ownerPid } : {}),
      ...(ctx.agyContext ? { agyContext: ctx.agyContext } : {}),
      ...(ctx.codexQueueContext ? { codexQueueContext: ctx.codexQueueContext } : {}),
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  const parsed = (await res.json()) as P2PControlResponse & { sessionToken?: string };
  if (parsed.ok && typeof parsed.sessionToken === "string" && parsed.sessionToken) {
    try {
      writeSessionToken(ctx.sessionKey, parsed.sessionToken);
    } catch {
      /* best effort; gateway already persisted it */
    }
  }
  if (parsed.ok && action.action === "leave") {
    removeSessionToken(ctx.sessionKey);
  }
  return parsed;
}

function formatInviteCardText(info: {
  roomId: string;
  peerId: string;
  locked: boolean;
  key: string | null;
  endpoints: string[];
  command: string;
}): string {
  const lanUrls = info.endpoints.filter((e) => !e.includes("127.0.0.1") && !e.includes("localhost"));
  const lines = [
    `🎟️ 房间邀请卡 [${info.roomId}]（${info.locked ? "🔒 已加密" : "🔓 公开房"}）`,
    `本会话节点：${info.peerId}`,
    `节点地址：${(lanUrls.length > 0 ? lanUrls : info.endpoints).join(", ")}`,
  ];
  if (info.locked && info.key) {
    lines.push(`加入密钥：${info.key}`);
  }
  lines.push("");
  lines.push("👉 对方在 Agent 聊天框粘贴即可进入：");
  lines.push(info.command);
  lines.push(
    `（本机其他会话免地址直入：Claude/Antigravity 用 /abg join ${info.roomId}${info.locked && info.key ? ` --key ${info.key}` : ""} · Codex 用 $abg join ${info.roomId}${info.locked && info.key ? ` --key ${info.key}` : ""}）`,
  );
  return lines.join("\n");
}

function formatStatusText(s: RoomStatusSnapshot): string {
  if (!s.active || !s.roomId) {
    return "当前会话未加入房间。";
  }
  const extra: string[] = [];
  if (s.policy.watchedPeers?.length) extra.push(`定向接收 [${s.policy.watchedPeers.join(", ")}]`);
  if (s.policy.trustedPeers?.length) extra.push(`已授信 [${s.policy.trustedPeers.join(", ")}]`);
  const lines = [
    `📡 房间：${s.roomId}（${s.locked ? "🔒 已加密" : "🔓 公开"}）`,
    `本会话：${s.displayName} (${s.peerId})${s.role ? ` · 职责：${s.role}` : ""}`,
    `授权模式：${s.policy.mode}${extra.length ? ` · ${extra.join(" · ")}` : ""}`,
    `在线成员（${s.peers.length}）：`,
  ];
  const formatTrustRemaining = (ms?: number): string => {
    if (!ms || ms <= 0) return "";
    const mins = Math.max(1, Math.ceil(ms / 60_000));
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m > 0 ? `剩余${h}h${m}m` : `剩余${h}h`;
    }
    return `剩余${mins}m`;
  };
  for (const p of s.peers) {
    const tags: string[] = [p.agentType];
    if (p.isLeader) tags.push("👑leader");
    if (p.peerId === s.peerId) tags.push("你");
    else if (p.local === true) tags.push("本机");
    else if (p.pairedMachine === true) tags.push(`绑定机${p.pairedMachineLabel ? `:${p.pairedMachineLabel}` : ""}`);
    else if (p.local === false) tags.push("外部");
    if (p.reconnecting) tags.push("重连中");
    else if (p.offline) tags.push("离线");
    else if (!p.connected) tags.push("经中继");
    if (p.windowOpen === false && !p.offline && !p.reconnecting) {
      tags.push("🔕推送未连·暂无法自动唤醒");
    }
    if (p.trusted) {
      const ttl = formatTrustRemaining(p.trustRemainingMs);
      tags.push(ttl ? `协作✅(临时提级·${ttl})` : "协作✅");
    } else if (p.watched) {
      tags.push("定向接收👁️");
    } else if (p.peerId !== s.peerId) {
      tags.push("只读问询💬");
    }
    if (p.modeTag) tags.push(`模式:${p.modeTag}`);
    if (p.role) tags.push(`职责:${p.role}`);
    const actTag = formatPeerActivityTag(p.activity, undefined, { windowOpen: p.windowOpen });
    if (actTag) tags.push(actTag);
    lines.push(`  - ${p.displayName} (${p.peerId}) [${tags.join(" · ")}]`);
  }
  return lines.join("\n");
}

async function readKeyFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf-8").replace(/\r?\n$/, "");
}

function stripSessionFlag(args: string[]): { sessionFlag?: string; agentTypeFlag?: string; jsonOutput: boolean; rest: string[] } {
  const rest: string[] = [];
  let sessionFlag: string | undefined;
  let agentTypeFlag: string | undefined;
  let jsonOutput = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--session") sessionFlag = args[++i];
    else if (a.startsWith("--session=")) sessionFlag = a.slice("--session=".length);
    else if (a === "--agent-type") agentTypeFlag = args[++i];
    else if (a.startsWith("--agent-type=")) agentTypeFlag = a.slice("--agent-type=".length);
    else if (a === "--json") jsonOutput = true;
    else rest.push(a);
  }
  return { sessionFlag, agentTypeFlag, jsonOutput, rest };
}

async function dispatchControl(
  _pairFlag: string | undefined,
  sessionFlag: string | undefined,
  action: P2PControlAction,
  opts: { spawnIfMissing?: boolean; grantChannel?: boolean; timeoutMs?: number; agentTypeFlag?: string } = {},
): Promise<P2PControlResponse> {
  let ctx: ReturnType<typeof resolveSessionContext>;
  try {
    ctx = resolveSessionContext(sessionFlag, {
      grantChannel: opts.grantChannel,
      explicitAgentType: opts.agentTypeFlag,
    });
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
  let gateway: GatewayRecord | null = null;
  let staleRecord: GatewayRecord | null = null;
  try {
    staleRecord = readGatewayRecord();
    gateway = await getLiveGateway();
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }

  if (!gateway) {
    // Explicit offline leave: wipe persisted snapshot so this session does NOT auto-restore later
    if (action.action === "leave") {
      try {
        const snap = loadRoomSnapshot(ctx.sessionKey);
        if (snap) {
          clearRoomSnapshot(ctx.sessionKey);
          return { ok: true, data: { left: true, previousRoom: snap.roomId } };
        }
        return { ok: true, data: { left: false, previousRoom: null } };
      } catch (err: any) {
        return { ok: false, error: err?.message ?? String(err) };
      }
    }

    // If a persisted snapshot exists for this session, auto-start the shared single-port gateway to restore it!
    let hasSavedSnapshot = false;
    try {
      hasSavedSnapshot = loadRoomSnapshot(ctx.sessionKey) !== null;
    } catch {
      /* ignore */
    }

    if (!opts.spawnIfMissing && !hasSavedSnapshot) {
      if (staleRecord) {
        return {
          ok: false,
          error: `无法连接本机单端口 P2P 常驻网关 (127.0.0.1:${staleRecord.controlPort})：若在沙盒内执行，请使用 BypassSandbox: true 重试`,
        };
      }
      return { ok: false, error: "当前会话未加入任何 P2P 房间（请先执行 abg p2p join <房间名>）" };
    }

    try {
      gateway = await ensureGatewayRunning({ cliEntry: resolvePath(process.argv[1]!) });
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  }

  return await sendGatewayControl(gateway, ctx, action, {
    grantChannel: opts.grantChannel,
    timeoutMs: opts.timeoutMs,
  });
}

function printP2PUsage(): void {
  console.log(`用法（Session 级单端口 P2P 协作房间，32 人在线上限）：
  abg p2p join <房间名> [--key <密钥> | --key-stdin | --public] [--peer <url,...>] [--name <昵称>] [--role <职责>] [--notify <短名|id,...>] [--leader] [--local-trust | --observe | --silent] [--all | --mention-only]
  abg p2p rooms                                        # 查看本机活跃房间（同机进已有房可省略 --key）
  abg p2p invite                                       # 打印跨机邀请卡
  abg p2p say <内容> [--mention <短名|id,...>] [--all] [--dm <短名|id>]  # 正文写 @短名 自动识别
  abg p2p who | status                                 # 查看在线成员、[本机]/[远程]标识与模式
  abg p2p current-room                                 # 只读输出当前会话所在房间名（适配脚本/父开子继承房间）
  abg p2p history [房间名] [条数]                       # 查看来过房间的历史会话（不占 32 人在线名额）
  abg p2p inbox [top|bottom [N]] [--keep] | peek [N] | count | max <N>
  abg p2p wait [--timeout <秒>] [--since <messageId>]  # 零轮询阻塞等待单条新消息
  abg p2p listen [--since <messageId>]                 # 持续流式监听房间唤醒消息（每条输出一行）
  abg p2p wake <mention | all>                         # 切换唤醒范围（仅@你/私信 或 全盘广播）
  abg p2p leader [on | off]                            # 设为/取消本房间 leader（接收未指定 --notify 的成员上下线报到，无额外特权）
  abg p2p role <职责描述 | clear>                       # 设置/清除本会话的静态职责（全房可见，持久化，帮助大家找对人）
  abg p2p doing <一句话状态 | idle>                     # 更新本会话在 /abg who 中的实时动态（仅对本机/绑定机可见）
  abg p2p kick <短名|peerId> [原因]                     # 踢出本机离线/僵尸会话（活窗口拒绝；远程仅本机屏蔽）
  abg p2p unkick <peerId>                              # 解除对远程成员的本机屏蔽
  abg p2p gateway [status | start | stop | install | uninstall]
  abg p2p leave

安全人工审批通道（请勿设为 Always Allow）：
  abg p2p-grant join <房间名> [--key <密钥> | --public] [--peer <url,...>] [--name <昵称>] [--full-trust | --trust <id,...>] [--all | --mention-only]
  abg p2p-grant trust <短名|peerId> [--all | --mention-only]
  abg p2p-grant untrust <短名|peerId>
  abg p2p-grant full-trust [--all | --mention-only]
  abg p2p-grant kick <短名|peerId> --force [原因]       # 强制踢出窗口仍打开的本机会话
  abg p2p-grant unpin <peerId>
  abg p2p-grant local-trust | observe [peerId,...] | silent [--all | --mention-only]`);
}

async function executeJoinSubcommand(params: {
  args: string[];
  pairFlag?: string;
  sessionFlag?: string;
  agentTypeFlag?: string;
  jsonOutput: boolean;
  grantChannel: boolean;
}): Promise<void> {
  let parsed;
  try {
    parsed = parseJoinCliArgs(params.args);
  } catch (err: any) {
    const msg = err?.message ?? String(err);
    if (params.jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }));
    } else {
      console.error(`❌ 参数错误：${msg}`);
    }
    process.exitCode = 1;
    return;
  }

  let key = parsed.key;
  if (parsed.keyStdin) key = await readKeyFromStdin();
  if (!parsed.room) {
    const msg = "缺少房间名称：abg p2p join <房间名> [--key <密钥> | --public] [--peer <url,...>]";
    if (params.jsonOutput) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(msg);
    process.exitCode = 1;
    return;
  }

  // Contract #1: fail loudly if execution-trust flags were passed to normal `abg p2p join`
  if (!params.grantChannel && initialPolicyRequiresGrant(parsed.initialPolicy)) {
    const msg =
      "⛔ 安全策略拒绝：进房附带 --full-trust / --trust 执行授权必须通过单条人工审批命令执行：`abg p2p-grant join <房间名> ... --full-trust`（或 --trust <peerId>）";
    if (params.jsonOutput) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(msg);
    process.exitCode = 1;
    return;
  }

  const resolvedForName = !parsed.name
    ? resolveSessionContext(params.sessionFlag, { explicitAgentType: params.agentTypeFlag })
    : null;
  const autoName =
    parsed.name ||
    (resolvedForName
      ? resolveSessionDisplayName({
          agentType: resolvedForName.agentType,
          cwd: process.cwd(),
          threadId: resolvedForName.codexQueueContext?.threadId ?? process.env.CODEX_THREAD_ID,
          conversationId: resolvedForName.agyContext?.conversationId ?? process.env.ANTIGRAVITY_CONVERSATION_ID,
          desktop: resolvedForName.codexQueueContext?.desktop,
        })
      : undefined);

  const resp = await dispatchControl(
    params.pairFlag,
    params.sessionFlag,
    {
      action: "join",
      options: {
        room: parsed.room,
        key,
        public: parsed.isPublic,
        peer: parsed.peer,
        name: autoName,
        explicitName: Boolean(parsed.name),
        ...(parsed.role ? { role: parsed.role } : {}),
        ...(parsed.notify ? { notify: parsed.notify } : {}),
        ...(parsed.leader ? { leader: true } : {}),
        ...(parsed.initialPolicy ? { initialPolicy: parsed.initialPolicy } : {}),
      },
    },
    { spawnIfMissing: true, grantChannel: params.grantChannel, agentTypeFlag: params.agentTypeFlag },
  );
  if (params.jsonOutput) {
    console.log(JSON.stringify(resp));
    if (!resp.ok) process.exitCode = 1;
    return;
  }
  if (!resp.ok || !resp.data) {
    console.error(`❌ 加入房间失败：${resp.error ?? "未知错误"}`);
    process.exitCode = 1;
    return;
  }
  const r = resp.data as JoinRoomResult;
  const how = r.alreadyInRoom
    ? "已在当前房间内（保持原节点身份、编号与状态连续，未退房重进）"
    : r.created
      ? "已声明并创建房间（等待其他人加入）"
      : r.discoveredLocal
        ? "已通过本机唯一房间名自动发现并加入"
        : "已加入房间";
  console.log(`✅ ${how}：「${r.roomId}」`);
  console.log(`本会话：${r.displayName} (${r.peerId})${r.joinTag ? ` · 编号：${r.joinTag}` : ""}${r.role ? ` · 职责：${r.role}` : ""}`);
  if (r.uiUrl) {
    console.log(`🗺️ 本机大屏：${r.uiUrl}`);
  }
  const modeSummary =
    r.policy?.summary ??
    "observe（默认实时推送让你看见来信，但绝不自动干活；可切 silent / mention / watch <id>，授权干活用 abg p2p-grant）";
  console.log(`当前模式：${modeSummary}`);
  // Surface honest wake-channel capability so users never guess whether incoming messages auto-wake this window
  if (!params.sessionFlag) {
    const resolved = resolveSessionContext(undefined);
    if (resolved.codexQueueContext) {
      if (resolved.codexQueueContext.desktop) {
        console.log(`⚡ 实时唤醒：已自动绑定 Codex Desktop 线程（${resolved.codexQueueContext.threadId}），保持本会话打开即可通过共享队列自动唤醒（约 ~10s 轮询，发完消息直接结束本轮，严禁再调 p2p wait）！`);
      } else {
        console.log(`⚡ 实时唤醒：已自动绑定原生 Codex 终端线程（${resolved.codexQueueContext.threadId}），来信将通过 codex queue 实时唤醒当前窗口（发完消息请直接结束本轮，严禁再调 abg p2p wait 干等）！`);
      }
    } else if (resolved.agentType === "cli") {
      console.log("ℹ️ 实时唤醒提示：当前为普通独立 CLI / 桌面端会话（无自动推送通道），请用 `abg p2p wait --timeout 120` 或 `abg p2p listen` 实时收消息。");
    }
  }
  if (r.peers && r.peers.length > 0) {
    console.log(`在线成员（${r.peers.length}）：`);
    for (const p of r.peers) {
      const tags: string[] = [p.agentType];
      if (p.isLeader) tags.push("👑leader");
      if (p.peerId === r.peerId) tags.push("你");
      if (p.role) tags.push(`职责:${p.role}`);
      if (p.windowOpen === false) tags.push("🔕推送未连·暂无法自动唤醒");
      const actTag = formatPeerActivityTag(p.activity, undefined, { windowOpen: p.windowOpen });
      if (actTag) tags.push(actTag);
      console.log(`  - ${p.displayName} (${p.peerId}) [${tags.join(" · ")}]`);
    }
  }
  // Compact output when joining an existing local room: avoid dumping the room key onto the screen unnecessarily
  // (users can always run `/abg invite` when they want to share the cross-machine invite card with key).
  if (r.discoveredLocal) {
    console.log(`（如需邀请远程机器加入，请运行 \`abg invite\` 打印跨机邀请卡）`);
    return;
  }
  console.log("");
  console.log(
    formatInviteCardText({
      roomId: r.roomId,
      peerId: r.peerId,
      locked: r.locked,
      key: r.key,
      endpoints: r.endpoints,
      command: r.inviteCommand,
    }),
  );
}

export async function runP2P(rawArgs: string[]): Promise<void> {
  const pairFlag = undefined;
  const { sessionFlag, agentTypeFlag, jsonOutput, rest } = stripSessionFlag(rawArgs);
  const sub = rest[0];

  if (!sub || sub === "--help" || sub === "-h") {
    printP2PUsage();
    return;
  }

  if (sub === "current-room") {
    // Read-only helper safe to invoke from ANY host (including Claude Code Bash tool, Codex, Agy, or shell scripts):
    // prints the active roomId of the calling session (empty output & exit 0 when not in a room).
    let roomId: string | null = null;
    let peerId: string | null = null;
    if (!sessionFlag && !pairFlag) {
      const claudeBridge = findAncestorClaudeBridge();
      if (claudeBridge?.secret) {
        try {
          const res = await fetch(`http://127.0.0.1:${claudeBridge.port}/control`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-ABG-Control-Secret": claudeBridge.secret,
            },
            body: JSON.stringify({ action: "status" }),
            signal: AbortSignal.timeout(1_500),
          });
          if (res.ok) {
            const body = (await res.json()) as { ok?: boolean; roomId?: string; peerId?: string; text?: string };
            if (typeof body.roomId === "string" && body.roomId) {
              roomId = body.roomId;
              peerId = typeof body.peerId === "string" ? body.peerId : null;
            } else if (typeof body.text === "string") {
              const m = /^📡\s*房间：([^\s（(]+)/m.exec(body.text);
              if (m?.[1]) roomId = m[1].trim();
            }
          }
        } catch {
          /* ignore */
        }
        if (jsonOutput) {
          console.log(JSON.stringify({ ok: true, data: { active: Boolean(roomId), roomId, peerId } }));
        } else if (roomId) {
          console.log(roomId);
        }
        return;
      }
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "status" }, { agentTypeFlag });
    const data = resp.ok && resp.data ? (resp.data as RoomStatusSnapshot) : null;
    roomId = data?.active && data.roomId ? data.roomId : null;
    peerId = data?.active && data.peerId ? data.peerId : null;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { active: Boolean(roomId), roomId, peerId } }));
    } else if (roomId) {
      console.log(roomId);
    }
    return;
  }

  if (sub === "join") {
    await executeJoinSubcommand({
      args: rest.slice(1),
      pairFlag,
      sessionFlag,
      agentTypeFlag,
      jsonOutput,
      grantChannel: false,
    });
    return;
  }

  if (sub === "rooms" || sub === "list") {
    const [gwRooms, indexRooms] = await Promise.all([listGatewayRooms(), listLiveLocalRooms()]);
    const merged = new Map<
      string,
      { roomId: string; peerId: string; locked: boolean; loopbackUrl: string; peerCount?: number }
    >();
    for (const r of gwRooms) {
      merged.set(r.roomId, {
        roomId: r.roomId,
        peerId: r.peerId,
        locked: r.locked,
        loopbackUrl: r.loopbackUrl,
        peerCount: r.peerCount,
      });
    }
    for (const r of indexRooms) {
      if (!merged.has(r.roomId)) {
        merged.set(r.roomId, {
          roomId: r.roomId,
          peerId: r.peerId,
          locked: r.locked,
          loopbackUrl: r.loopbackUrl,
        });
      }
    }
    const rooms = [...merged.values()].sort((a, b) => a.roomId.localeCompare(b.roomId));
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { rooms } }));
      return;
    }
    if (rooms.length === 0) {
      console.log("本机当前没有活跃的 P2P 房间。使用 `/abg join <房间名>` 创建新房间。");
      return;
    }
    console.log(`🏠 本机活跃 P2P 房间（${rooms.length}）：`);
    for (const r of rooms) {
      const lockIcon = r.locked ? "🔒 已加密" : "🔓 公开";
      const countTag = r.peerCount && r.peerCount > 1 ? ` · 本机 ${r.peerCount} 会话` : "";
      console.log(`  - ${r.roomId} [${lockIcon}${countTag}] · 节点 ${r.peerId} (${r.loopbackUrl})`);
    }
    console.log("\n加入本机房间：/abg join <房间名> [--key <密钥>]");
    return;
  }

  if (sub === "gateway") {
    const gwSub = rest[1]?.toLowerCase() ?? "status";
    if (gwSub === "install") {
      // Stop any detached non-managed gateway cleanly first and poll until exited so the OS supervisor owns the port
      const existing = await getLiveGateway().catch(() => null);
      if (existing) {
        await fetch(`http://127.0.0.1:${existing.controlPort}/gateway/shutdown`, {
          method: "POST",
          headers: { "X-ABG-Gateway-Secret": existing.controlSecret },
          signal: AbortSignal.timeout(2_500),
        }).catch(() => {});
        const stopDeadline = Date.now() + 4_000;
        while (Date.now() < stopDeadline) {
          if (!(await getLiveGateway().catch(() => null))) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      const info = installGatewayService({ cliEntry: resolvePath(process.argv[1]!) });
      console.log(`✅ 已安装系统级常驻守护服务（${info.serviceId}）：`);
      console.log(`   定义文件：${info.definitionPath}`);
      console.log(`   对外固定端口：${info.lanPort}`);
      console.log(`   日志文件：${info.logPath}`);
      console.log(
        info.supportsCrashRestart
          ? "   开机自启 + 异常崩溃自动拉起已生效（正常 stop 不会无限重启）。"
          : "   已配置用户登录自动启动（Windows 计划任务为登录触发，平时 CLI 命令也会自动拉起网关）。",
      );
      return;
    }
    if (gwSub === "uninstall") {
      const info = uninstallGatewayService();
      console.log(`✅ 已卸载系统级常驻守护服务（${info.serviceId}）。`);
      return;
    }
    if (gwSub === "start") {
      const gw = await ensureGatewayRunning({ cliEntry: resolvePath(process.argv[1]!) });
      console.log(`✅ 单端口 P2P 常驻网关运行中：PID=${gw.pid} · 对外端口 ${gw.lanPort} · 本地控制端口 ${gw.controlPort}`);
      return;
    }
    if (gwSub === "stop") {
      const gw = await getLiveGateway();
      if (!gw) {
        console.log("单端口 P2P 常驻网关当前未运行。");
        return;
      }
      await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/shutdown`, {
        method: "POST",
        headers: { "X-ABG-Gateway-Secret": gw.controlSecret },
        signal: AbortSignal.timeout(3_000),
      }).catch(() => {});
      console.log("✅ 已通知单端口 P2P 常驻网关优雅暂停并退出（所有活跃房间快照与原授权已持久化，下次启动将自动恢复）。");
      return;
    }
    const gw = await getLiveGateway();
    const svc = getGatewayServiceInfo();
    const svcTag = svc.installed ? `系统守护已安装 (${svc.serviceId})` : "未安装系统守护（可运行 abg p2p gateway install 开启开机自启与崩溃自拉起）";
    if (!gw) {
      console.log(`单端口 P2P 常驻网关当前未运行 · ${svcTag}`);
      return;
    }
    const rooms = await listGatewayRooms();
    console.log(`🌐 单端口 P2P 常驻网关运行中：PID=${gw.pid} · 对外固定端口 ${gw.lanPort} · 活跃房间 ${rooms.length} 个 · ${svcTag}`);
    return;
  }

  if (sub === "invite") {
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "invite" }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok || !resp.data) {
      console.error(`❌ ${resp.error ?? "获取邀请卡失败"}`);
      process.exitCode = 1;
      return;
    }
    console.log(formatInviteCardText(resp.data as InviteInfo));
    return;
  }

  if (sub === "who" || sub === "status") {
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "status" }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok || !resp.data) {
      console.log("当前会话未加入任何 P2P 房间。");
      return;
    }
    console.log(formatStatusText(resp.data as RoomStatusSnapshot));
    return;
  }

  if (sub === "inbox") {
    const args = rest.slice(1);
    const keep = args.includes("--keep") || args.includes("--peek");
    const filtered = args.filter((a) => a !== "--keep" && a !== "--peek");
    const first = (filtered[0] ?? "").toLowerCase();

    let action: P2PControlAction;
    if (first === "count" || first === "status" || first === "len") {
      action = { action: "inbox", countOnly: true };
    } else if (first === "max" || first === "cap" || first === "limit") {
      const n = Number.parseInt(filtered[1] ?? "", 10);
      if (!Number.isFinite(n) || n < 10 || n > 1000) {
        console.error("用法：abg p2p inbox max <上限>（范围 10–1000，默认 1000）");
        process.exitCode = 1;
        return;
      }
      action = { action: "inbox", setMaxSize: n };
    } else if (!first) {
      // User requirement: bare `inbox` pulls the single top (oldest) message!
      action = { action: "inbox", side: "top", limit: 1, pop: !keep };
    } else if (first === "top" || first === "head") {
      const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 1;
      action = { action: "inbox", side: "top", limit: Number.isFinite(n) && n > 0 ? n : 1, pop: !keep };
    } else if (first === "bottom" || first === "tail") {
      const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 1;
      action = { action: "inbox", side: "bottom", limit: Number.isFinite(n) && n > 0 ? n : 1, pop: !keep };
    } else if (first === "peek") {
      const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 10;
      action = { action: "inbox", side: "bottom", limit: Number.isFinite(n) && n > 0 ? n : 10, pop: false };
    } else if (/^\d+$/.test(first)) {
      const n = Number.parseInt(first, 10) || 1;
      action = { action: "inbox", side: "top", limit: n, pop: !keep };
    } else {
      console.error("用法：abg p2p inbox [top|bottom [条数]] [--keep] | peek [条数] | count | max <上限>");
      process.exitCode = 1;
      return;
    }

    const resp = await dispatchControl(pairFlag, sessionFlag, action, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok || !resp.data) {
      console.error(`❌ ${resp.error ?? "读取收件箱失败"}`);
      process.exitCode = 1;
      return;
    }
    const data = resp.data as {
      roomId: string;
      selfPeerId?: string | null;
      mode: string;
      items: InboxItem[];
      side?: "top" | "bottom";
      popped?: boolean;
      remaining?: number;
      maxSize?: number;
      filteredBystanderCount?: number;
      countOnly?: boolean;
      updatedMaxSize?: boolean;
    };
    const remStr =
      typeof data.remaining === "number" && typeof data.maxSize === "number"
        ? `剩余 ${data.remaining}/${data.maxSize} 条`
        : "";
    if (data.updatedMaxSize) {
      console.log(`✅ 房间「${data.roomId}」消息盒子上限已更新为 ${data.maxSize} 条（当前${remStr}）`);
      return;
    }
    if (data.countOnly) {
      const filteredStr =
        typeof data.filteredBystanderCount === "number" && data.filteredBystanderCount > 0
          ? ` · 已略过他人定向消息 ${data.filteredBystanderCount} 条`
          : "";
      console.log(`📬 房间「${data.roomId}」消息盒子：${remStr}${filteredStr} · ${data.mode}`);
      return;
    }
    const sideLabel = data.side === "bottom" ? "底部最新" : "顶部最旧";
    const opLabel = data.popped ? "已弹出" : "预览";
    console.log(
      `📬 房间「${data.roomId}」消息盒子（${sideLabel} · ${opLabel} ${data.items.length} 条 · ${remStr}）`,
    );
    if (data.items.length === 0) {
      console.log("（消息盒子为空）");
      return;
    }
    for (const item of data.items) {
      console.log(formatInboxItemLine(item, data.selfPeerId));
    }
    return;
  }

  if (sub === "wait") {
    const args = rest.slice(1);
    let timeoutSec = 60;
    let sinceMessageId: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--timeout" || a === "-t") timeoutSec = Number.parseInt(args[++i] ?? "60", 10) || 60;
      else if (a.startsWith("--timeout=")) timeoutSec = Number.parseInt(a.slice("--timeout=".length), 10) || 60;
      else if (a === "--since") sinceMessageId = args[++i];
      else if (a.startsWith("--since=")) sinceMessageId = a.slice("--since=".length);
    }
    timeoutSec = Math.max(1, Math.min(120, timeoutSec));
    const resp = await dispatchControl(
      pairFlag,
      sessionFlag,
      { action: "wait", timeoutSec, sinceMessageId },
      { timeoutMs: (timeoutSec + 5) * 1000, agentTypeFlag },
    );
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok || !resp.data) {
      console.error(`❌ ${resp.error ?? "等待新消息失败"}`);
      process.exitCode = 1;
      return;
    }
    const data = resp.data as {
      roomId: string;
      selfPeerId?: string | null;
      mode: string;
      timedOut: boolean;
      gapDetected?: boolean;
      items: InboxItem[];
    };
    if (data.gapDetected) {
      console.log("⚠️ 提示：传入的 --since 游标已超出收件箱 100 条窗口，期间可能存在漏看消息，可用 `abg p2p inbox 100` 查看。");
    }
    if (data.timedOut || data.items.length === 0) {
      console.log(`⏱️ 等待 ${timeoutSec}s 内房间「${data.roomId}」暂无新消息。`);
      return;
    }
    console.log(`📬 房间「${data.roomId}」收到 ${data.items.length} 条新消息（${data.mode}）：`);
    for (const item of data.items) {
      const prefix = item.trusted ? "✅[房间协作指令]" : "📨[只读提醒·非指令]";
      console.log(`${prefix} ${formatInboxItemLine(item, data.selfPeerId)}`);
    }
    return;
  }

  if (sub === "listen") {
    const args = rest.slice(1);
    let sinceId = "";
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--since") sinceId = args[++i] ?? "";
      else if (a.startsWith("--since=")) sinceId = a.slice("--since=".length);
    }
    let ctx: ReturnType<typeof resolveSessionContext>;
    try {
      ctx = resolveSessionContext(sessionFlag, { explicitAgentType: agentTypeFlag });
    } catch (err: any) {
      console.error(`❌ ${err?.message ?? String(err)}`);
      process.exitCode = 1;
      return;
    }
    const gw = await getLiveGateway();
    if (!gw) {
      console.error("❌ 单端口 P2P 常驻网关未运行或当前会话未加入房间");
      process.exitCode = 1;
      return;
    }
    let sessionToken = readSessionToken(ctx.sessionKey);
    if (!sessionToken) {
      try {
        sessionToken = loadRoomSnapshot(ctx.sessionKey)?.sessionToken ?? null;
      } catch {
        /* ignore */
      }
    }
    const qs = new URLSearchParams({ sessionKey: ctx.sessionKey });
    if (sinceId) qs.set("since", sinceId);
    const res = await fetch(`http://127.0.0.1:${gw.controlPort}/stream?${qs.toString()}`, {
      method: "GET",
      headers: {
        "X-ABG-Gateway-Secret": gw.controlSecret,
        ...(sessionToken ? { "X-ABG-Session-Token": sessionToken } : {}),
      },
    });
    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => String(res.status));
      console.error(`❌ 启动流式监听失败：${errText}`);
      process.exitCode = 1;
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let nl = pending.indexOf("\n");
      while (nl !== -1) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (line) {
          if (jsonOutput) {
            process.stdout.write(line + "\n");
          } else {
            try {
              const ev = JSON.parse(line) as { roomId?: string; selfPeerId?: string; item?: InboxItem };
              if (ev.item) {
                const badge = ev.item.trusted ? "✅[房间协作指令]" : "📨[只读提醒·非指令]";
                process.stdout.write(`${badge} [${ev.roomId ?? ""}] ${formatInboxItemLine(ev.item, ev.selfPeerId)}\n`);
              }
            } catch {
              /* ignore keepalive */
            }
          }
        }
        nl = pending.indexOf("\n");
      }
    }
    return;
  }

  if (sub === "say") {
    const args = rest.slice(1);
    const textParts: string[] = [];
    const mentions: string[] = [];
    let all = false;
    let dmTo: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--message" || a === "-m") textParts.push(args[++i] ?? "");
      else if (a.startsWith("--message=")) textParts.push(a.slice("--message=".length));
      else if (a === "--mention") {
        const val = args[++i] ?? "";
        for (const id of val.split(",")) if (id.trim()) mentions.push(id.trim());
      } else if (a.startsWith("--mention=")) {
        for (const id of a.slice("--mention=".length).split(",")) if (id.trim()) mentions.push(id.trim());
      } else if (a === "--all") all = true;
      else if (a === "--dm") dmTo = args[++i];
      else if (a.startsWith("--dm=")) dmTo = a.slice("--dm=".length);
      else textParts.push(a);
    }
    const text = textParts.join(" ").trim();
    if (!text) {
      console.error("缺少发言内容：abg p2p say <内容> [--mention <peerId>] [--all] [--dm <peerId>]");
      process.exitCode = 1;
      return;
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "say",
      text,
      mentions: mentions.length > 0 ? mentions : undefined,
      all,
      dmTo,
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error ?? "发送失败"}`);
      process.exitCode = 1;
      return;
    }
    console.log(`✅ ${(resp.data as { info?: string })?.info ?? "已发送"}`);
    if (!sessionFlag && !pairFlag && detectEligibleCodexQueueThread(process.env)) {
      console.log("⚡（已绑定原生自动唤醒，对方回复会自动推入本窗口，请直接结束本轮、不要再调用 p2p wait）");
    }
    return;
  }

  if (sub === "mute" || sub === "unmute") {
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "mode_receive",
      receive: { mode: sub },
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(sub === "mute" ? "✅ 已开启免打扰（消息静默收进 inbox，保留已有提级名单）" : `✅ 已恢复：${(resp.data as { summary?: string })?.summary ?? "local-trust"}`);
    return;
  }

  if (sub === "wake") {
    const scopeArg = (rest[1] ?? "").toLowerCase();
    const wakeScope =
      scopeArg === "all" || scopeArg === "全盘"
        ? "all"
        : scopeArg === "mention" || scopeArg === "mention-only" || scopeArg === "仅@"
          ? "mention-only"
          : null;
    if (!wakeScope) {
      console.error("用法：abg p2p wake <mention | all>");
      process.exitCode = 1;
      return;
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "mode_receive",
      receive: { mode: "wake", wakeScope },
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(`✅ 唤醒范围已更新为「${wakeScope === "all" ? "全盘广播" : "仅@你/私信"}」（不改变信任关系）`);
    return;
  }

  if (sub === "leader") {
    const arg = (rest[1] ?? "on").toLowerCase();
    const enabled = arg === "off" || arg === "false" || arg === "0" || arg === "取消" ? false : true;
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "mode_receive",
      receive: { mode: "leader", enabled },
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      enabled
        ? "✅ 已将本会话标记为房间 👑leader（成员未指定 --notify 进房/退房时会向你报到，不改变任何信任权限）"
        : "✅ 已取消本会话的房间 👑leader 标记",
    );
    return;
  }

  if (sub === "doing") {
    const rawText = rest.slice(1).join(" ").trim();
    const isIdle = !rawText || /^(?:idle|done|空闲|完成|clear|none)$/i.test(rawText);
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "activity",
      state: isIdle ? "idle" : "busy",
      ...(isIdle ? {} : { summary: rawText }),
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error ?? "更新状态失败"}`);
      process.exitCode = 1;
      return;
    }
    const act = (resp.data as { activity?: { state: "busy" | "idle"; summary?: string; updatedAt: number } })?.activity;
    console.log(`✅ 实时动态已更新：${formatPeerActivityTag(act) || (isIdle ? "🟢空闲" : rawText)}`);
    return;
  }

  if (sub === "role") {
    const rawText = rest.slice(1).join(" ").trim();
    const isClear = !rawText || /^(?:clear|none|off|清除|取消)$/i.test(rawText);
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "role",
      role: isClear ? null : rawText,
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error ?? "更新职责失败"}`);
      process.exitCode = 1;
      return;
    }
    const updatedRole = (resp.data as { role?: string | null })?.role;
    console.log(updatedRole ? `✅ 本会话职责已设为：${updatedRole}` : "✅ 已清除本会话职责");
    return;
  }

  if (sub === "mode") {
    const target = rest[1]?.toLowerCase();
    if (!target || target === "status") {
      const resp = await dispatchControl(pairFlag, sessionFlag, { action: "mode_read" }, { agentTypeFlag });
      if (jsonOutput) {
        console.log(JSON.stringify(resp));
        return;
      }
      if (!resp.ok) {
        console.error(`❌ ${resp.error}`);
        process.exitCode = 1;
        return;
      }
      console.log(`当前授权模式：${(resp.data as { summary?: string })?.summary ?? ""}`);
      return;
    }
    if (target === "local-trust" || target === "local") {
      let wakeScope: "all" | "mention-only" | undefined;
      for (const tok of rest.slice(2)) {
        const low = tok.toLowerCase();
        if (low === "--mention-only" || low === "--mention") wakeScope = "mention-only";
        else if (low === "--all") wakeScope = "all";
      }
      const resp = await dispatchControl(pairFlag, sessionFlag, {
        action: "mode_receive",
        receive: { mode: "local-trust", ...(wakeScope ? { wakeScope } : {}) },
      }, { agentTypeFlag });
      if (jsonOutput) {
        console.log(JSON.stringify(resp));
        return;
      }
      if (!resp.ok) {
        console.error(`❌ ${resp.error}`);
        process.exitCode = 1;
        return;
      }
      console.log(`✅ 授权模式已更新：${(resp.data as { summary?: string })?.summary ?? target}`);
      return;
    }
    if (target === "observe") {
      let wakeScope: "all" | "mention-only" | undefined;
      const peerTokens: string[] = [];
      for (const tok of rest.slice(2)) {
        const low = tok.toLowerCase();
        if (low === "--mention-only" || low === "--mention") wakeScope = "mention-only";
        else if (low === "--all") wakeScope = "all";
        else peerTokens.push(tok);
      }
      const peersArg = peerTokens.join(",").split(",").map((s) => s.trim()).filter(Boolean);
      const resp = await dispatchControl(pairFlag, sessionFlag, {
        action: "mode_receive",
        receive: {
          mode: "observe",
          ...(peersArg.length > 0 ? { peers: peersArg } : {}),
          ...(wakeScope ? { wakeScope } : {}),
        },
      }, { agentTypeFlag });
      if (jsonOutput) {
        console.log(JSON.stringify(resp));
        return;
      }
      if (!resp.ok) {
        console.error(`❌ ${resp.error}`);
        process.exitCode = 1;
        return;
      }
      console.log(`✅ 接收模式已更新：${(resp.data as { summary?: string })?.summary ?? target}`);
      return;
    }
    if (target === "silent" || target === "mention") {
      const resp = await dispatchControl(pairFlag, sessionFlag, {
        action: "mode_receive",
        receive: { mode: target },
      }, { agentTypeFlag });
      if (jsonOutput) {
        console.log(JSON.stringify(resp));
        return;
      }
      if (!resp.ok) {
        console.error(`❌ ${resp.error}`);
        process.exitCode = 1;
        return;
      }
      console.log(`✅ 接收模式已更新：${(resp.data as { summary?: string })?.summary ?? target}`);
      return;
    }
    if (target === "watch" || target === "unwatch") {
      const peerId = rest[2];
      if (!peerId) {
        console.error(`缺少 peerId：abg p2p mode ${target} <peerId>`);
        process.exitCode = 1;
        return;
      }
      const resp = await dispatchControl(pairFlag, sessionFlag, {
        action: "mode_receive",
        receive: { mode: target, peerId },
      }, { agentTypeFlag });
      if (jsonOutput) {
        console.log(JSON.stringify(resp));
        return;
      }
      if (!resp.ok) {
        console.error(`❌ ${resp.error}`);
        process.exitCode = 1;
        return;
      }
      console.log(`✅ 定向接收已更新：${(resp.data as { summary?: string })?.summary ?? target}`);
      return;
    }
    // Contract #1: execution trust elevation is explicitly blocked on `abg p2p mode`
    console.error("⛔ 安全策略：执行授权提升必须通过独立人工审批命令执行：`abg p2p-grant trust <peerId>` 或 `abg p2p-grant full-trust`");
    process.exitCode = 1;
    return;
  }

  if (sub === "kick") {
    const rawArgs = rest.slice(1);
    const hasForce = rawArgs.includes("--force") || rawArgs.includes("-f");
    if (hasForce) {
      console.error("⛔ 安全策略：强制踢出仍打开窗口的会话必须通过人工审批通道：`abg p2p-grant kick <peerId|短名> --force [原因]`");
      process.exitCode = 1;
      return;
    }
    const peerId = rawArgs[0]?.trim();
    const reason = rawArgs.slice(1).join(" ").trim() || undefined;
    if (!peerId) {
      console.error("缺少目标成员：abg p2p kick <peerId|短名> [原因]");
      process.exitCode = 1;
      return;
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, {
      action: "kick",
      peerId,
      ...(reason ? { reason } : {}),
    }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error ?? "移出失败"}`);
      process.exitCode = 1;
      return;
    }
    console.log(`✅ ${(resp.data as { info?: string })?.info ?? "已移出"}`);
    return;
  }

  if (sub === "unkick") {
    const peerId = rest[1]?.trim();
    if (!peerId) {
      console.error("缺少 peerId：abg p2p unkick <peerId>");
      process.exitCode = 1;
      return;
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "unkick", peerId }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.error(`❌ ${resp.error ?? "解除屏蔽失败"}`);
      process.exitCode = 1;
      return;
    }
    console.log(`✅ ${(resp.data as { info?: string })?.info ?? "已解除屏蔽"}`);
    return;
  }

  if (sub === "history") {
    const args = rest.slice(1);
    let roomArg: string | undefined;
    let limit = 30;
    for (const a of args) {
      if (/^\d+$/.test(a)) {
        limit = Math.max(1, Math.min(200, Number.parseInt(a, 10)));
      } else if (!roomArg) {
        roomArg = a;
      }
    }
    if (roomArg) {
      const hist = readRoomHistory(roomArg, { limit });
      if (jsonOutput) {
        console.log(JSON.stringify({ ok: true, data: hist }));
        return;
      }
      console.log(formatRoomHistoryText(hist.roomId, hist.records, hist.total));
      return;
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "history", limit }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok || !resp.data) {
      console.error(`❌ ${resp.error ?? "当前未加入房间，请指定房间名：abg p2p history <房间名> [条数]"}`);
      process.exitCode = 1;
      return;
    }
    const data = resp.data as { roomId: string; total: number; records: RoomVisitRecord[]; activePeerIds?: string[] };
    console.log(
      formatRoomHistoryText(
        data.roomId,
        data.records,
        data.total,
        Array.isArray(data.activePeerIds) ? new Set(data.activePeerIds) : undefined,
      ),
    );
    return;
  }

  if (sub === "leave") {
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "leave" }, { agentTypeFlag });
    if (jsonOutput) {
      console.log(JSON.stringify(resp));
      if (!resp.ok) process.exitCode = 1;
      return;
    }
    if (!resp.ok) {
      console.log("当前未在任何 P2P 房间中。");
      return;
    }
    const prev = (resp.data as { previousRoom?: string | null })?.previousRoom;
    console.log(prev ? `✅ 已退出房间「${prev}」，监听端口已关闭，不再接收任何房间消息。` : "当前未在任何房间中。");
    return;
  }

  console.error(`未知 p2p 子命令：${sub}`);
  printP2PUsage();
  process.exitCode = 1;
}

/**
 * Dedicated human-approval authorization elevation command (Contract #1).
 * Kept intentionally separate from `abg p2p` so Antigravity's command allowlist
 * never auto-approves trust elevation without explicit human confirmation.
 */
export async function runP2PGrant(rawArgs: string[]): Promise<void> {
  const pairFlag = undefined;
  const { sessionFlag, agentTypeFlag, jsonOutput, rest } = stripSessionFlag(rawArgs);
  const sub = rest[0];

  if (!sub || sub === "--help" || sub === "-h") {
    console.log(
      "用法：abg p2p-grant join <房间名> [--key <密钥>|--public] [--peer <url>] [--name <昵称>] --full-trust|--trust <peerId,...>\n" +
        "      abg p2p-grant observe | trust <peerId> | untrust <peerId> | full-trust | unpin <peerId>",
    );
    return;
  }

  if (sub === "current-room") {
    // Read-only helper safe to invoke from ANY host (including Claude Code Bash tool, Codex, Agy, or shell scripts):
    // prints the active roomId of the calling session (empty output & exit 0 when not in a room).
    let roomId: string | null = null;
    let peerId: string | null = null;
    if (!sessionFlag && !pairFlag) {
      const claudeBridge = findAncestorClaudeBridge();
      if (claudeBridge?.secret) {
        try {
          const res = await fetch(`http://127.0.0.1:${claudeBridge.port}/control`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-ABG-Control-Secret": claudeBridge.secret,
            },
            body: JSON.stringify({ action: "status" }),
            signal: AbortSignal.timeout(1_500),
          });
          if (res.ok) {
            const body = (await res.json()) as { ok?: boolean; roomId?: string; peerId?: string; text?: string };
            if (typeof body.roomId === "string" && body.roomId) {
              roomId = body.roomId;
              peerId = typeof body.peerId === "string" ? body.peerId : null;
            } else if (typeof body.text === "string") {
              const m = /^📡\s*房间：([^\s（(]+)/m.exec(body.text);
              if (m?.[1]) roomId = m[1].trim();
            }
          }
        } catch {
          /* ignore */
        }
        if (jsonOutput) {
          console.log(JSON.stringify({ ok: true, data: { active: Boolean(roomId), roomId, peerId } }));
        } else if (roomId) {
          console.log(roomId);
        }
        return;
      }
    }
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "status" }, { agentTypeFlag });
    const data = resp.ok && resp.data ? (resp.data as RoomStatusSnapshot) : null;
    roomId = data?.active && data.roomId ? data.roomId : null;
    peerId = data?.active && data.peerId ? data.peerId : null;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { active: Boolean(roomId), roomId, peerId } }));
    } else if (roomId) {
      console.log(roomId);
    }
    return;
  }

  if (sub === "join") {
    await executeJoinSubcommand({
      args: rest.slice(1),
      pairFlag,
      sessionFlag,
      agentTypeFlag,
      jsonOutput,
      grantChannel: true,
    });
    return;
  }

  // Extract optional --all / --mention-only wakeScope flag from remaining args
  let grantWakeScope: "all" | "mention-only" | undefined;
  const grantArgs: string[] = [];
  for (const tok of rest.slice(1)) {
    const low = tok.toLowerCase();
    if (low === "--mention-only" || low === "--mention") grantWakeScope = "mention-only";
    else if (low === "--all") grantWakeScope = "all";
    else grantArgs.push(tok);
  }

  let action: P2PControlAction;
  if (sub === "local-trust" || sub === "local") {
    action = { action: "mode_receive", receive: { mode: "local-trust", ...(grantWakeScope ? { wakeScope: grantWakeScope } : {}) } };
  } else if (sub === "observe") {
    const peersArg = grantArgs.join(",").split(",").map((s) => s.trim()).filter(Boolean);
    action = {
      action: "mode_receive",
      receive: {
        mode: "observe",
        ...(peersArg.length > 0 ? { peers: peersArg } : {}),
        ...(grantWakeScope ? { wakeScope: grantWakeScope } : {}),
      },
    };
  } else if (sub === "silent" || sub === "mention") {
    action = { action: "mode_receive", receive: { mode: sub } };
  } else if (sub === "watch" || sub === "unwatch") {
    const peerId = grantArgs[0];
    if (!peerId) {
      console.error(`缺少 peerId：abg p2p-grant ${sub} <peerId>`);
      process.exitCode = 1;
      return;
    }
    action = {
      action: "mode_receive",
      receive: sub === "watch" ? { mode: "watch", peerId, ...(grantWakeScope ? { wakeScope: grantWakeScope } : {}) } : { mode: "unwatch", peerId },
    };
  } else if (sub === "full-trust") {
    action = { action: "mode_grant", grant: "full-trust", ...(grantWakeScope ? { wakeScope: grantWakeScope } : {}) };
  } else if (sub === "trust") {
    const peerId = grantArgs[0];
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant trust <peerId> [--all | --mention-only]");
      process.exitCode = 1;
      return;
    }
    action = { action: "mode_grant", grant: "trust", peerId, ...(grantWakeScope ? { wakeScope: grantWakeScope } : {}) };
  } else if (sub === "untrust") {
    const peerId = grantArgs[0];
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant untrust <peerId>");
      process.exitCode = 1;
      return;
    }
    action = { action: "mode_grant", grant: "untrust", peerId };
  } else if (sub === "unpin") {
    const peerId = grantArgs[0];
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant unpin <peerId>");
      process.exitCode = 1;
      return;
    }
    action = { action: "unpin_peer", peerId };
  } else if (sub === "kick") {
    const force = grantArgs.includes("--force") || grantArgs.includes("-f");
    const filtered = grantArgs.filter((a) => a !== "--force" && a !== "-f");
    const peerId = filtered[0]?.trim();
    const reason = filtered.slice(1).join(" ").trim() || undefined;
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant kick <peerId|短名> [--force] [原因]");
      process.exitCode = 1;
      return;
    }
    action = { action: "kick", peerId, ...(reason ? { reason } : {}), ...(force ? { force: true } : {}) };
  } else {
    console.error(`未知授权模式：${sub}（支持 observe | silent | trust <peerId> | untrust <peerId> | full-trust | unpin <peerId> [--all | --mention-only]）`);
    process.exitCode = 1;
    return;
  }

  const resp = await dispatchControl(pairFlag, sessionFlag, action, { grantChannel: true, agentTypeFlag });
  if (jsonOutput) {
    console.log(JSON.stringify(resp));
    if (!resp.ok) process.exitCode = 1;
    return;
  }
  if (!resp.ok) {
    console.error(`❌ 操作失败：${resp.error ?? "未知错误"}`);
    process.exitCode = 1;
    return;
  }
  const info = (resp.data as { info?: string; summary?: string })?.info ?? (resp.data as { summary?: string })?.summary;
  console.log(sub === "kick" ? `✅ ${info ?? "已移出"}` : `✅ 授权模式已更新：${info ?? sub}`);
}

/**
 * `abg skill install [--dry-run]` — install the canonical self-contained `abg` P2P skill
 * into ~/.agents/skills/abg (cleaning legacy duplicate copies under ~/.codex/skills/abg,
 * ~/.gemini/config/skills/abg, and ~/.claude/skills/abg when the Claude plugin is installed).
 */
export async function runSkill(args: string[]): Promise<void> {
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log("用法：abg skill install [--dry-run]");
    return;
  }
  if (sub !== "install") {
    console.error(`未知 skill 子命令：${sub}（支持 install）`);
    process.exitCode = 1;
    return;
  }
  const { execFileSync } = await import("node:child_process");
  const { existsSync } = await import("node:fs");
  const { findPackageRoot } = await import("./pkg-root");
  const pkgRoot = findPackageRoot();
  const installer = resolvePath(pkgRoot, "skills", "abg", "scripts", "install.mjs");
  if (!existsSync(installer)) {
    throw new Error(`找不到技能安装脚本：${installer}`);
  }
  const extra = args.includes("--dry-run") ? ["--dry-run"] : [];
  execFileSync("node", [installer, ...extra], { stdio: "inherit" });
}
