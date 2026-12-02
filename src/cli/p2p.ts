import { spawn } from "node:child_process";
import { resolve as resolvePath } from "node:path";
import {
  deriveAgyControlSecret,
  readSessionRecord,
  type P2PControlAction,
  type P2PControlResponse,
  type P2PDaemonRecord,
} from "../p2p/p2p-daemon";
import type { InviteInfo, JoinRoomResult, RoomStatusSnapshot } from "../p2p/p2p-room-node";
import { listLiveLocalRooms } from "../p2p/local-index";
import { formatInboxItemLine, type InboxItem } from "../p2p/session-policy";
import { parsePairFlag, resolvePairReadOnly } from "../pair-resolver";
import { fetchDaemonStatus } from "../daemon-status";
import { localChatIdentity, localChatUrl } from "../local-chat-client";
import { randomUUID } from "node:crypto";

function isAgySession(env = process.env): boolean {
  return Boolean(env.ANTIGRAVITY_CONVERSATION_ID && env.ANTIGRAVITY_CSRF_TOKEN && env.ANTIGRAVITY_LS_ADDRESS);
}

function resolveSessionContext(explicitSession?: string): {
  sessionKey: string;
  agentType: "agy" | "cli";
  secretOverride?: string;
} {
  if (!explicitSession && isAgySession()) {
    const cid = process.env.ANTIGRAVITY_CONVERSATION_ID!;
    const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN!;
    return {
      sessionKey: `agy:${cid}`,
      agentType: "agy",
      secretOverride: deriveAgyControlSecret(csrf, cid),
    };
  }
  const key = explicitSession?.trim() || `cli:${process.cwd()}`;
  return { sessionKey: key, agentType: "cli" };
}

async function isDaemonAlive(record: P2PDaemonRecord): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${record.controlPort}/healthz`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: boolean; pid?: number };
    return body.ok === true && body.pid === record.pid;
  } catch {
    return false;
  }
}

async function ensureMicroDaemon(ctx: {
  sessionKey: string;
  agentType: "agy" | "cli";
}): Promise<P2PDaemonRecord> {
  const existing = readSessionRecord(ctx.sessionKey);
  if (existing && (await isDaemonAlive(existing))) {
    return existing;
  }

  const cliEntry = resolvePath(process.argv[1]!);
  const child = spawn(
    process.execPath,
    [cliEntry, "p2p-daemon", "--session-key", ctx.sessionKey, "--agent-type", ctx.agentType],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env },
    },
  );
  child.unref();

  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const rec = readSessionRecord(ctx.sessionKey);
    if (rec && (await isDaemonAlive(rec))) {
      return rec;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error("启动本会话 P2P 后台监听节点超时（如在 Antigravity 沙盒中，请允许放行出沙盒执行）");
}

async function sendMicroDaemonControl(
  record: P2PDaemonRecord,
  secret: string,
  payload: P2PControlAction,
  opts: { grantChannel?: boolean; timeoutMs?: number } = {},
): Promise<P2PControlResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-ABG-P2P-Secret": secret,
  };
  if (opts.grantChannel) {
    headers["X-ABG-Grant-Channel"] = "p2p-grant";
  }
  const res = await fetch(`http://127.0.0.1:${record.controlPort}/control`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  return (await res.json()) as P2PControlResponse;
}

/**
 * When running inside a managed Codex pair (not an agy session and no explicit --session),
 * route P2P commands to the live pair Daemon so old auto-resume Codex threads seamlessly
 * control their thread-scoped P2PRoomNode (Contract #4).
 */
async function tryCodexPairDaemonControl(
  pairFlag: string | undefined,
  action: P2PControlAction,
  opts: { grantChannel?: boolean; timeoutMs?: number } = {},
): Promise<P2PControlResponse | null> {
  if (isAgySession()) return null;
  const { pair, registered } = resolvePairReadOnly(pairFlag ?? process.env.AGENTBRIDGE_PAIR_NAME);
  if (!registered && !pair.manual) return null;
  const status = await fetchDaemonStatus(pair.ports.controlPort);
  if (!status || !status.tuiConnected) return null;

  const identity = localChatIdentity(pair);
  const requestId = randomUUID();
  return await new Promise<P2PControlResponse>((resolve, reject) => {
    const ws = new WebSocket(localChatUrl(pair));
    let settled = false;
    const finish = (err?: Error, resp?: P2PControlResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else resolve(resp!);
    };
    const timer = setTimeout(() => finish(new Error("Daemon P2P 控制请求超时")), opts.timeoutMs ?? 15_000);
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "p2p_control",
          requestId,
          identity,
          action,
          ...(opts.grantChannel ? { grantChannel: "p2p-grant" } : {}),
        }),
      );
    };
    ws.onerror = () => finish(new Error("无法连接到当前 Pair 的 AgentBridge Daemon"));
    ws.onclose = () => finish(new Error("Daemon 在确认 P2P 操作前断开"));
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; requestId?: string; ok?: boolean; data?: unknown; error?: string };
        if (msg.type === "p2p_control_result" && msg.requestId === requestId) {
          finish(undefined, { ok: Boolean(msg.ok), data: msg.data, error: msg.error });
        }
      } catch {
        /* ignore */
      }
    };
  });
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
  lines.push(`（本机其他会话免地址直入：/abg join ${info.roomId}${info.locked && info.key ? ` --key ${info.key}` : ""}）`);
  return lines.join("\n");
}

function formatStatusText(s: RoomStatusSnapshot): string {
  if (!s.active || !s.roomId) {
    return "当前会话未加入任何 P2P 房间。使用 `/abg join <房间名>` 创建或加入房间。";
  }
  const extra: string[] = [];
  if (s.policy.watchedPeers?.length) extra.push(`定向接收 [${s.policy.watchedPeers.join(", ")}]`);
  if (s.policy.trustedPeers?.length) extra.push(`已授信 [${s.policy.trustedPeers.join(", ")}]`);
  const lines = [
    `📡 房间：${s.roomId}（${s.locked ? "🔒 已加密" : "🔓 公开"}）`,
    `本会话：${s.displayName} (${s.peerId})`,
    `授权模式：${s.policy.mode}${extra.length ? ` · ${extra.join(" · ")}` : ""}`,
    `在线成员（${s.peers.length}）：`,
  ];
  for (const p of s.peers) {
    const tags: string[] = [p.agentType];
    if (p.peerId === s.peerId) tags.push("你");
    if (p.reconnecting) tags.push("重连中");
    else if (!p.connected) tags.push("经中继");
    if (p.trusted) tags.push("已授信✅");
    else if (p.watched) tags.push("定向接收👁️");
    lines.push(`  - ${p.displayName} (${p.peerId}) [${tags.join(" · ")}]`);
  }
  return lines.join("\n");
}

async function readKeyFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf-8").replace(/\r?\n$/, "");
}

function stripSessionFlag(args: string[]): { sessionFlag?: string; jsonOutput: boolean; rest: string[] } {
  const rest: string[] = [];
  let sessionFlag: string | undefined;
  let jsonOutput = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--session") sessionFlag = args[++i];
    else if (a.startsWith("--session=")) sessionFlag = a.slice("--session=".length);
    else if (a === "--json") jsonOutput = true;
    else rest.push(a);
  }
  return { sessionFlag, jsonOutput, rest };
}

async function dispatchControl(
  pairFlag: string | undefined,
  sessionFlag: string | undefined,
  action: P2PControlAction,
  opts: { spawnIfMissing?: boolean; grantChannel?: boolean } = {},
): Promise<P2PControlResponse> {
  if (!sessionFlag) {
    const viaCodexDaemon = await tryCodexPairDaemonControl(pairFlag, action, {
      grantChannel: opts.grantChannel,
    });
    if (viaCodexDaemon) return viaCodexDaemon;
  }

  const ctx = resolveSessionContext(sessionFlag);
  let record: P2PDaemonRecord | null;
  try {
    record = readSessionRecord(ctx.sessionKey);
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
  if (!record || !(await isDaemonAlive(record))) {
    if (!opts.spawnIfMissing) {
      if (record) {
        return {
          ok: false,
          error: `无法连接本会话后台监听节点 (127.0.0.1:${record.controlPort})：若在沙盒内执行，请使用 BypassSandbox: true 重试`,
        };
      }
      return { ok: false, error: "当前会话未加入任何 P2P 房间（请先执行 abg p2p join <房间名>）" };
    }
    record = await ensureMicroDaemon(ctx);
  }
  const secret = ctx.secretOverride ?? record.controlSecret ?? "";
  return await sendMicroDaemonControl(record, secret, action, {
    grantChannel: opts.grantChannel,
  });
}

function printP2PUsage(): void {
  console.log(`用法（Session 级无房主 P2P 房间）：
  abg p2p join <房间名> [--key <密钥> | --key-stdin | --public] [--peer <ws://ip:port,...>] [--name <昵称>]
  abg p2p rooms
  abg p2p invite
  abg p2p say <内容> [--mention <peerId,...>] [--all] [--dm <peerId>]
  abg p2p who | status
  abg p2p inbox [条数]
  abg p2p mode [observe | watch <peerId> | unwatch <peerId> | mention | silent]
  abg p2p leave

安全执行授权提升（仅人类审批通道）：
  abg p2p-grant trust <peerId>
  abg p2p-grant untrust <peerId>
  abg p2p-grant full-trust
  abg p2p-grant observe | watch <peerId> | unwatch <peerId> | mention | silent`);
}

export async function runP2P(rawArgs: string[]): Promise<void> {
  const { pairFlag, rest: pairRest } = parsePairFlag(rawArgs);
  const { sessionFlag, jsonOutput, rest } = stripSessionFlag(pairRest);
  const sub = rest[0];

  if (!sub || sub === "--help" || sub === "-h") {
    printP2PUsage();
    return;
  }

  if (sub === "join") {
    const args = rest.slice(1);
    let room = "";
    let key: string | undefined;
    let keyStdin = false;
    let isPublic = false;
    let peer: string | undefined;
    let name: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--key") key = args[++i];
      else if (a.startsWith("--key=")) key = a.slice("--key=".length);
      else if (a === "--key-stdin") keyStdin = true;
      else if (a === "--public") isPublic = true;
      else if (a === "--lock") isPublic = false;
      else if (a === "--peer") peer = args[++i];
      else if (a.startsWith("--peer=")) peer = a.slice("--peer=".length);
      else if (a === "--name") name = args[++i];
      else if (a.startsWith("--name=")) name = a.slice("--name=".length);
      else if (!a.startsWith("-") && !room) room = a;
    }
    if (keyStdin) key = await readKeyFromStdin();
    if (!room) {
      console.error("缺少房间名称：abg p2p join <房间名> [--key <密钥> | --public] [--peer <url,...>]");
      process.exitCode = 1;
      return;
    }

    const resp = await dispatchControl(
      pairFlag,
      sessionFlag,
      { action: "join", options: { room, key, public: isPublic, peer, name } },
      { spawnIfMissing: true },
    );
    if (jsonOutput) {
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
    const how = r.created
      ? "已声明并创建房间（等待其他人加入）"
      : r.discoveredLocal
        ? "已通过本机唯一房间名自动发现并加入"
        : "已加入房间";
    console.log(`✅ ${how}：「${r.roomId}」`);
    console.log(`当前模式：observe（默认实时推送让你看见来信，但绝不自动干活；可切 silent / mention / watch <id>，授权干活用 abg p2p-grant）`);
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
    return;
  }

  if (sub === "rooms" || sub === "list") {
    const rooms = await listLiveLocalRooms();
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
      console.log(`  - ${r.roomId} [${lockIcon}] · 节点 ${r.peerId} (${r.loopbackUrl})`);
    }
    console.log("\n加入本机房间：/abg join <房间名> [--key <密钥>]");
    return;
  }

  if (sub === "invite") {
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "invite" });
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
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "status" });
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
    const limit = Number.parseInt(rest[1] ?? "20", 10) || 20;
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "inbox", limit });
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
    const data = resp.data as { roomId: string; selfPeerId?: string | null; mode: string; items: InboxItem[] };
    console.log(`📬 房间「${data.roomId}」收件箱（最近 ${data.items.length} 条 · ${data.mode}）`);
    if (data.items.length === 0) {
      console.log("（暂无消息）");
      return;
    }
    for (const item of data.items) {
      console.log(formatInboxItemLine(item, data.selfPeerId));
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
    });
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
    return;
  }

  if (sub === "mode") {
    const target = rest[1]?.toLowerCase();
    if (!target || target === "status") {
      const resp = await dispatchControl(pairFlag, sessionFlag, { action: "mode_read" });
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
    if (target === "observe" || target === "silent" || target === "mention") {
      const resp = await dispatchControl(pairFlag, sessionFlag, {
        action: "mode_receive",
        receive: { mode: target },
      });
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
      });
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

  if (sub === "leave") {
    const resp = await dispatchControl(pairFlag, sessionFlag, { action: "leave" });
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
  const { pairFlag, rest: pairRest } = parsePairFlag(rawArgs);
  const { sessionFlag, jsonOutput, rest } = stripSessionFlag(pairRest);
  const sub = rest[0];

  if (!sub || sub === "--help" || sub === "-h") {
    console.log("用法：abg p2p-grant observe | trust <peerId> | untrust <peerId> | full-trust");
    return;
  }

  let action: P2PControlAction;
  if (sub === "observe" || sub === "silent" || sub === "mention") {
    action = { action: "mode_receive", receive: { mode: sub } };
  } else if (sub === "watch" || sub === "unwatch") {
    const peerId = rest[1];
    if (!peerId) {
      console.error(`缺少 peerId：abg p2p-grant ${sub} <peerId>`);
      process.exitCode = 1;
      return;
    }
    action = { action: "mode_receive", receive: { mode: sub, peerId } };
  } else if (sub === "full-trust") {
    action = { action: "mode_grant", grant: "full-trust" };
  } else if (sub === "trust") {
    const peerId = rest[1];
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant trust <peerId>");
      process.exitCode = 1;
      return;
    }
    action = { action: "mode_grant", grant: "trust", peerId };
  } else if (sub === "untrust") {
    const peerId = rest[1];
    if (!peerId) {
      console.error("缺少 peerId：abg p2p-grant untrust <peerId>");
      process.exitCode = 1;
      return;
    }
    action = { action: "mode_grant", grant: "untrust", peerId };
  } else {
    console.error(`未知授权模式：${sub}（支持 observe | trust <peerId> | untrust <peerId> | full-trust）`);
    process.exitCode = 1;
    return;
  }

  const resp = await dispatchControl(pairFlag, sessionFlag, action, { grantChannel: true });
  if (jsonOutput) {
    console.log(JSON.stringify(resp));
    if (!resp.ok) process.exitCode = 1;
    return;
  }
  if (!resp.ok) {
    console.error(`❌ 授权变更失败：${resp.error ?? "未知错误"}`);
    process.exitCode = 1;
    return;
  }
  console.log(`✅ 授权模式已更新：${(resp.data as { summary?: string })?.summary ?? sub}`);
}

/**
 * `abg skill install [--dry-run]` — install the self-contained `abg` P2P skill
 * into ~/.agents/skills/abg, ~/.claude/skills/abg, ~/.codex/skills/abg, and ~/.gemini/config/skills/abg.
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
