#!/usr/bin/env node
/**
 * Claude Code UserPromptSubmit hook for `/abg ...` commands:
 *  1. True instant command short-circuit (0 LLM tokens, ~30–100ms!) for:
 *     - `/abg` / `/abg help`
 *     - `/abg rooms` / `who` / `status` / `invite` / `inbox [N]` / `say ...` / `mode ...` / `leave`
 *     - `/abg join ...` when running inside `abg claude` (native channel push enabled)
 *     Talks directly to THIS Claude window's `bridge-server.js` loopback `/control` endpoint
 *     (matched by ancestor Claude PID in `/tmp/abg-p2p-<uid>/claude-bridges/<claudePid>.json`).
 *  2. Safe fallback: if the bridge control server isn't registered yet (e.g. older bridge or
 *     plain `claude` `join` that needs the model to arm built-in `Monitor`), writes the 0600
 *     one-shot grant file (`<hash>.json` / `join-<hash>.json`) and lets Claude execute normally.
 *
 * Security (Contract #1): Remote channel pushes NEVER pass through UserPromptSubmit — only
 * literal human input submitted in the prompt box reaches this hook.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const HELP_CHEATSHEET = [
  "常用命令：",
  "  /abg join <房名> [--name <昵称>] [--role <职责>] [--notify <对方>] [--leader]  # 建房/进房（自动分配 #01/#02 编号）",
  "  /abg who | status                            # 查看在线成员、编号、职责、权限与实时忙闲动态",
  "  /abg say @对方 <内容>                         # 定向 @ 发言（支持 @#01 / @短名；另支持 --all / --dm <短名>）",
  "  /abg rooms                                   # 查看本机活跃房间列表",
  "  /abg leave                                   # 退出当前房间并清除快照",
  "快捷口令：/abg 提级 <短名> | 降级 <短名> | 免打扰 | 恢复 | 仅@ | 谁在 | 来过谁 | 踢出 <短名> | 退房",
  "关系与进阶管理（默认按接入身份自动定权：本机/绑定机→协作，外部→只读问询）：",
  "  /abg trust <短名|#编号>                      # 本房内临时提级某个在线外部会话（默认 2h 过期，/abg untrust 撤销）",
  "  /abg mute | /abg unmute                      # 静音免打扰（收进消息盒子，保留提级名单）/ 恢复",
  "  /abg wake <mention | all>                    # 切换唤醒范围（仅@你/私信 或 全盘旁听，不改信任关系）",
  "  /abg leader [on | off]                       # 设为/取消本房 👑leader（接收未带 --notify 的上下线报到）",
  "  /abg role <职责描述 | clear>                  # 设置/清除本会话的静态职责（全房可见，重启保留）",
  "  /abg doing <一句话动态 | idle>                # 更新在 /abg who 里的实时动态（Claude 自动上报）",
  "  /abg invite                                  # 打印带局域网地址+密钥的跨机邀请卡",
  "  /abg history [房名] [条数]                    # 查看来过房间的历史成员（关窗退房释放名额后仍可查）",
  "  /abg inbox [top|bottom [N]] [--keep]         # 消息盒子（默认拉顶部最旧 1 条；另支持 peek/count/max <N>）",
  "  /abg kick <短名|#编号> [--force] [原因]       # 踢出本机离线/僵尸会话（活窗口需加 --force；远程仅本机屏蔽）",
  "  /abg unkick <短名|peerId>                    # 解除对远程节点的本机屏蔽",
  "  abg machine id | pair <卡片> | list | unpair <id> | rotate  # 跨机长期绑定（终端 CLI，绑定后等同本机）",
].join("\n");

function resolveRuntimeRoot() {
  const override = process.env.AGENTBRIDGE_P2P_RUNTIME_ROOT?.trim();
  if (override) return override;
  if (process.platform === "win32") return join(tmpdir(), "abg-p2p");
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "user";
  return `/tmp/abg-p2p-${uid}`;
}

function normalizeRoomName(name) {
  const slug = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, 64);
}

function tokenize(rest) {
  const tokens = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function parseModeArgs(rest) {
  const trimmed = rest.trim();
  if (!trimmed) return { action: "" };
  const rawParts = tokenize(trimmed);
  let wakeScope;
  const parts = [];
  for (const tok of rawParts) {
    const low = tok.toLowerCase();
    if (low === "--mention-only" || low === "--mention") {
      if (wakeScope && wakeScope !== "mention-only") return null;
      wakeScope = "mention-only";
    } else if (low === "--all") {
      if (wakeScope && wakeScope !== "all") return null;
      wakeScope = "all";
    } else {
      parts.push(tok);
    }
  }
  if (parts.length === 0) return null;
  const sub = parts[0].toLowerCase();
  if (sub === "mute" || sub === "unmute") {
    return { action: sub };
  }
  if (sub === "wake") {
    const scope = (parts[1] ?? "").toLowerCase();
    if (scope === "all" || scope === "全盘") return { action: "wake", wakeScope: "all" };
    if (scope === "mention" || scope === "mention-only" || scope === "仅@") return { action: "wake", wakeScope: "mention-only" };
    return null;
  }
  if (sub === "observe") {
    const peers = parts.slice(1).join(",").split(",").map((s) => s.trim()).filter(Boolean);
    return { action: "observe", ...(peers.length > 0 ? { peers } : {}), ...(wakeScope ? { wakeScope } : {}) };
  }
  if (sub === "silent" || sub === "mention") {
    return { action: sub };
  }
  if (sub === "local-trust" || sub === "local") {
    return { action: "local-trust", ...(wakeScope ? { wakeScope } : {}) };
  }
  if (sub === "full-trust") {
    return { action: "full-trust", ...(wakeScope ? { wakeScope } : {}) };
  }
  if ((sub === "watch" || sub === "trust") && parts[1]) {
    return { action: sub, peerId: parts[1], ...(wakeScope ? { wakeScope } : {}) };
  }
  if ((sub === "unwatch" || sub === "untrust") && parts[1]) {
    return { action: sub, peerId: parts[1] };
  }
  return null;
}

function parseInboxArgs(rest) {
  const tokens = tokenize(rest);
  const keep = tokens.includes("--keep") || tokens.includes("--peek");
  const filtered = tokens.filter((t) => t !== "--keep" && t !== "--peek");
  const first = (filtered[0] ?? "").toLowerCase();
  if (!first) return { action: "inbox", side: "top", limit: 1, pop: !keep };
  if (first === "count" || first === "status" || first === "len") return { action: "inbox", countOnly: true };
  if (first === "max" || first === "cap" || first === "limit") {
    const n = Number.parseInt(filtered[1] ?? "", 10);
    if (!Number.isFinite(n) || n < 10 || n > 1000) return null;
    return { action: "inbox", setMaxSize: n };
  }
  if (first === "top" || first === "head") {
    const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 1;
    return { action: "inbox", side: "top", limit: Number.isFinite(n) && n > 0 ? n : 1, pop: !keep };
  }
  if (first === "bottom" || first === "tail") {
    const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 1;
    return { action: "inbox", side: "bottom", limit: Number.isFinite(n) && n > 0 ? n : 1, pop: !keep };
  }
  if (first === "peek") {
    const n = filtered[1] ? Number.parseInt(filtered[1], 10) : 10;
    return { action: "inbox", side: "bottom", limit: Number.isFinite(n) && n > 0 ? n : 10, pop: false };
  }
  if (/^\d+$/.test(first)) {
    const n = Number.parseInt(first, 10) || 1;
    return { action: "inbox", side: "top", limit: n, pop: !keep };
  }
  return null;
}

function parseJoinFull(rest) {
  const tokens = tokenize(rest);
  let room = "";
  let key;
  let isPublic = false;
  let peer;
  let name;
  let role;
  let leader = false;
  const notify = new Set();
  let explicitMode;
  let explicitWakeScope;
  const watched = new Set();
  const trusted = new Set();

  const setExclusive = (next) => {
    if (explicitMode && explicitMode !== next) return false;
    explicitMode = next;
    return true;
  };
  const setExclusiveWake = (next) => {
    if (explicitWakeScope && explicitWakeScope !== next) return false;
    explicitWakeScope = next;
    return true;
  };
  const addList = (raw, set) => {
    if (!raw || raw.startsWith("-")) return false;
    const items = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (items.length === 0) return false;
    for (const item of items) {
      if (set.size >= 32 && !set.has(item)) return false;
      set.add(item);
    }
    return true;
  };

  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    if (a === "--key" || a.startsWith("--key=")) {
      key = a === "--key" ? tokens[++i] : a.slice("--key=".length);
      if (!key) return null;
    } else if (a === "--peer" || a.startsWith("--peer=")) {
      peer = a === "--peer" ? tokens[++i] : a.slice("--peer=".length);
      if (!peer) return null;
    } else if (a === "--name" || a.startsWith("--name=")) {
      name = a === "--name" ? tokens[++i] : a.slice("--name=".length);
      if (!name) return null;
    } else if (a === "--role" || a.startsWith("--role=")) {
      role = a === "--role" ? tokens[++i] : a.slice("--role=".length);
      if (!role) return null;
    } else if (a === "--leader") {
      leader = true;
    } else if (a === "--notify" || a.startsWith("--notify=")) {
      const val = a === "--notify" ? tokens[++i] : a.slice("--notify=".length);
      if (!addList(val, notify)) return null;
    } else if (a === "--public") {
      isPublic = true;
    } else if (a === "--lock" || a === "--key-stdin") {
      /* ok */
    } else if (a === "--full-trust") {
      if (!setExclusive("full-trust")) return null;
    } else if (a === "--local-trust" || a === "--local") {
      if (!setExclusive("local-trust")) return null;
    } else if (a === "--observe") {
      if (!setExclusive("observe")) return null;
    } else if (a === "--mention") {
      if (!setExclusive("mention")) return null;
    } else if (a === "--mention-only") {
      if (!setExclusiveWake("mention-only")) return null;
    } else if (a === "--all") {
      if (!setExclusiveWake("all")) return null;
    } else if (a === "--silent") {
      if (!setExclusive("silent")) return null;
    } else if (a === "--mode" || a.startsWith("--mode=")) {
      const val = (a === "--mode" ? tokens[++i] : a.slice("--mode=".length))?.toLowerCase();
      if (!val || !["silent", "mention", "watch", "observe", "local-trust", "trust", "full-trust"].includes(val)) return null;
      if (!setExclusive(val)) return null;
    } else if (a === "--trust" || a.startsWith("--trust=")) {
      const val = a === "--trust" ? tokens[++i] : a.slice("--trust=".length);
      if (!addList(val, trusted)) return null;
    } else if (a === "--watch" || a.startsWith("--watch=")) {
      const val = a === "--watch" ? tokens[++i] : a.slice("--watch=".length);
      if (!addList(val, watched)) return null;
    } else if (a.startsWith("-")) {
      return null;
    } else if (!room) {
      room = a;
    } else {
      return null;
    }
  }

  if (!room) return null;
  if (explicitMode === "full-trust" && trusted.size > 0) return null;
  if ((explicitMode === "silent" || explicitMode === "mention" || explicitMode === "observe" || explicitMode === "local-trust") && watched.size > 0) return null;
  if (["silent", "mention", "observe", "watch", "local-trust"].includes(explicitMode) && trusted.size > 0) return null;
  if (explicitMode === "trust" && trusted.size === 0) return null;
  if (explicitMode === "watch" && watched.size === 0) return null;
  if (explicitMode === "silent" && explicitWakeScope) return null;

  const expectedRoom = normalizeRoomName(room);
  if (!expectedRoom) return null;

  let initialPolicy;
  if (explicitMode || explicitWakeScope || watched.size > 0 || trusted.size > 0) {
    const mode = explicitMode ?? (trusted.size > 0 ? "trust" : watched.size > 0 ? "watch" : "local-trust");
    initialPolicy = {
      mode,
      ...(explicitWakeScope ? { wakeScope: explicitWakeScope } : {}),
      ...(watched.size > 0 ? { watchedPeers: [...watched] } : {}),
      ...(trusted.size > 0 ? { trustedPeers: [...trusted] } : {}),
    };
  }
  return {
    expectedRoom,
    options: {
      room,
      ...(key ? { key } : {}),
      ...(isPublic ? { public: true } : {}),
      ...(peer ? { peer } : {}),
      ...(name ? { name } : {}),
      ...(role ? { role } : {}),
      ...(notify.size > 0 ? { notify: [...notify] } : {}),
      ...(leader ? { leader: true } : {}),
      ...(initialPolicy ? { initialPolicy } : {}),
    },
    initialPolicy,
  };
}

function parseSayArgs(rest) {
  const tokens = tokenize(rest);
  const textParts = [];
  const mentions = [];
  let all = false;
  let dmTo;
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    if (a === "--all") {
      all = true;
    } else if (a === "--mention" || a.startsWith("--mention=")) {
      const val = a === "--mention" ? tokens[++i] : a.slice("--mention=".length);
      if (val) mentions.push(...val.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (a === "--dm" || a.startsWith("--dm=")) {
      dmTo = a === "--dm" ? tokens[++i] : a.slice("--dm=".length);
    } else {
      textParts.push(a);
    }
  }
  const text = textParts.join(" ").trim();
  if (!text) return null;
  return { text, ...(mentions.length > 0 ? { mentions } : {}), ...(all ? { all: true } : {}), ...(dmTo ? { dmTo } : {}) };
}

function parseAbgPrompt(prompt) {
  const trimmed = String(prompt ?? "").trim();
  // Match bare `/abg` or `/agentbridge:abg` or `$abg` (require slash/dollar for bare command to avoid prose)
  const bare = /^(?:\/(?:agentbridge:)?abg|\$abg)$/i.exec(trimmed);
  if (bare) return { sub: "help", rest: "" };
  const m = /^(\/(?:agentbridge:)?abg|\$abg|abg)\s+(\S+)(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!m) return null;
  const hadExplicitPrefix = m[1].startsWith("/") || m[1].startsWith("$");
  const sub = m[2].toLowerCase();
  const rest = (m[3] ?? "").trim();
  // Guard against hijacking normal user prose like "abg status 为什么返回不对？" when typed without `/` or `$`!
  if (!hadExplicitPrefix) {
    const zeroArgSubs = new Set(["help", "rooms", "list", "who", "status", "invite", "leave", "mute", "unmute"]);
    if (zeroArgSubs.has(sub) && rest.length > 0) return null;
    if (/[？?。！!]/.test(rest) && sub !== "say" && sub !== "role" && sub !== "doing") return null;
  }
  if (sub === "trust") return { sub: "mode", rest: `trust ${rest}`.trim() };
  if (sub === "untrust") return { sub: "mode", rest: `untrust ${rest}`.trim() };
  if (sub === "mute") return { sub: "mode", rest: "mute" };
  if (sub === "unmute") return { sub: "mode", rest: "unmute" };
  if (sub === "wake") return { sub: "mode", rest: `wake ${rest}`.trim() };
  if (sub === "leader") return { sub: "leader", rest };
  if (sub === "role") return { sub: "role", rest };
  if (sub === "doing") return { sub: "doing", rest };
  if (
    ["help", "rooms", "list", "who", "status", "history", "invite", "inbox", "say", "mode", "join", "kick", "unkick", "leave"].includes(sub)
  ) {
    return { sub, rest };
  }
  // Natural-language Chinese instant shortcuts so users typing `/abg 开启全信任` or `/abg 观察模式`
  // get the exact same ~200ms zero-LLM local mode switch on THIS Claude window (never misrouting to Bash!).
  const fullRest = (rest ? `${m[2]} ${rest}` : m[2]).trim();
  const zhScope = /\s*(?:仅@|被@|艾特|mention(?:-only)?)\s*$/i.test(fullRest)
    ? " --mention-only"
    : /\s*(?:全盘|全部|广播|all)\s*$/i.test(fullRest)
      ? " --all"
      : "";
  const zhBase = zhScope ? fullRest.replace(/\s*(?:仅@|被@|艾特|mention(?:-only)?|全盘|全部|广播|all)\s*$/i, "").trim() : fullRest;
  if (/^(?:开启|切[换到]?|设为?)?(?:信任本机|本机信任)(?:模式|模型)?$/.test(zhBase)) {
    return { sub: "mode", rest: `local-trust${zhScope}` };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:只读|观察)(?:模式|模型)?$/.test(zhBase)) {
    return { sub: "mode", rest: `observe${zhScope}` };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:静音|免打扰)(?:模式)?$/.test(fullRest)) {
    return { sub: "mode", rest: "mute" };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:仅@|提[及到]|mention)(?:模式)?$/i.test(fullRest)) {
    return { sub: "mode", rest: "wake mention" };
  }
  if (/^(?:退房|退出房间|离开房间)$/.test(fullRest)) {
    return { sub: "leave", rest: "" };
  }
  if (/^(?:房间列表|有哪些房间|查房)$/.test(fullRest)) {
    return { sub: "rooms", rest: "" };
  }
  if (/^(?:谁在|成员|状态|当前状态)$/.test(fullRest)) {
    return { sub: "who", rest: "" };
  }
  if (/^(?:历史|来过谁|来访记录|历史成员)$/.test(fullRest)) {
    return { sub: "history", rest: "" };
  }
  const kickZh = /^(?:踢[出掉]?|移出)\s+(.+)$/.exec(fullRest);
  if (kickZh) {
    return { sub: "kick", rest: kickZh[1].trim() };
  }
  const promoteZh = /^提级\s+(.+)$/.exec(fullRest);
  if (promoteZh) {
    return { sub: "mode", rest: `trust ${promoteZh[1].trim()}` };
  }
  const demoteZh = /^(?:降级|撤销)\s+(.+)$/.exec(fullRest);
  if (demoteZh) {
    return { sub: "mode", rest: `untrust ${demoteZh[1].trim()}` };
  }
  if (/^(?:恢复|取消静音|取消免打扰)$/.test(fullRest)) {
    return { sub: "mode", rest: "unmute" };
  }
  const oldTrustZh = /^(?:信任|授权)\s+(.+)$/.exec(fullRest);
  if (oldTrustZh) {
    return { sub: "migrate_trust", rest: oldTrustZh[1].trim() };
  }
  return null;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function findClaudeBridgeControl() {
  if (process.platform === "win32") return null;
  const bridgesDir = join(resolveRuntimeRoot(), "claude-bridges");
  if (!existsSync(bridgesDir)) return null;
  try {
    let pid = process.ppid;
    for (let depth = 0; depth < 6 && pid > 1; depth++) {
      const candidate = join(bridgesDir, `${pid}.json`);
      if (existsSync(candidate)) {
        const rec = JSON.parse(readFileSync(candidate, "utf-8"));
        if (rec && typeof rec.port === "number" && typeof rec.secret === "string") {
          // Guard against PID reuse / crashed old bridge records: verify bridgePid is still alive!
          if (typeof rec.bridgePid === "number" && !isPidAlive(rec.bridgePid)) {
            try {
              rmSync(candidate, { force: true });
            } catch {
              /* ignore */
            }
          } else {
            return rec;
          }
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

async function callBridgeControl(rec, payload) {
  const res = await fetch(`http://127.0.0.1:${rec.port}/control`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-ABG-Control-Secret": rec.secret,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(4_000),
  });
  const data = await res.json();
  return data;
}

function stopWithOutput(text) {
  process.stdout.write(JSON.stringify({ continue: false, stopReason: text }));
  process.exit(0);
}

function writeGrantFile(dir, filename, data) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore */
  }
  const file = join(dir, filename);
  writeFileSync(file, JSON.stringify(data), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

let raw = "";
for await (const chunk of process.stdin) raw += chunk.toString("utf-8");

let payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const hookEvent = payload.hook_event_name ?? "";
const hookSessionId = typeof payload.session_id === "string" ? payload.session_id.trim() : "";

// 0. SessionStart hook: bind THIS Claude window's real `session_id` to its `bridge-server.js`
//    so every Claude conversation persists its room/auth snapshot and auto-restores on `/resume`
//    (including reclaiming any messages parked on this machine's 18765 gateway while closed!).
if (hookEvent === "SessionStart") {
  if (hookSessionId) {
    // Poll briefly (up to ~1.5s) in case MCP bridge-server.js is still finishing startup
    for (let i = 0; i < 15; i++) {
      const rec = findClaudeBridgeControl();
      if (rec) {
        try {
          await callBridgeControl(rec, { action: "bind_session", sessionId: hookSessionId });
        } catch {
          /* ignore */
        }
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  process.exit(0);
}

function summarizePreToolUse(toolName, toolInput) {
  const name = String(toolName ?? "").trim();
  if (!name || name.startsWith("mcp__plugin_agentbridge") || name.startsWith("abg_room_")) {
    return null;
  }
  const inp = toolInput && typeof toolInput === "object" ? toolInput : {};
  const filePath = typeof inp.file_path === "string" ? inp.file_path : typeof inp.path === "string" ? inp.path : "";
  const base = filePath ? basename(filePath) : "";
  if (name === "Edit" || name === "MultiEdit" || name === "Write" || name === "NotebookEdit") {
    return base ? `编辑 ${base}` : "编辑文件";
  }
  if (name === "Read") {
    return base ? `查看 ${base}` : "读取文件";
  }
  if (name === "Bash") {
    const cmd = typeof inp.command === "string" ? inp.command.trim().split(/\r?\n/)[0] ?? "" : "";
    const firstBin = cmd.split(/\s+/)[0] ?? "";
    if (/^(bun|npm|pnpm|yarn|pytest|cargo|go|jest|vitest)$/i.test(firstBin)) {
      const second = cmd.split(/\s+/)[1] ?? "";
      return `执行 ${firstBin}${second ? ` ${second}` : ""}`.slice(0, 40);
    }
    if (/^git$/i.test(firstBin)) {
      const sub = cmd.split(/\s+/)[1] ?? "";
      return `执行 git ${sub}`.trim();
    }
    return firstBin ? `运行 ${basename(firstBin)}`.slice(0, 40) : "执行终端命令";
  }
  if (name === "Grep" || name === "Glob") {
    return "检索代码";
  }
  if (name === "Agent" || name === "Task") {
    return "调度子代理";
  }
  if (name === "WebFetch" || name === "WebSearch") {
    return "查阅网页资料";
  }
  return `调用 ${name.replace(/^mcp__[^_]+__/, "")}`.slice(0, 40);
}

// 0b. Lightweight zero-token activity hooks (`PreToolUse` -> busy, `Stop` -> idle):
//     ONLY notifies this window's local bridge-server.js (fast 600ms timeout, never blocks Claude!).
if (hookEvent === "PreToolUse" || hookEvent === "Stop") {
  const rec = findClaudeBridgeControl();
  if (rec) {
    const state = hookEvent === "Stop" ? "idle" : "busy";
    const summary = hookEvent === "PreToolUse" ? summarizePreToolUse(payload.tool_name, payload.tool_input) : undefined;
    if (hookEvent === "Stop" || summary) {
      try {
        await fetch(`http://127.0.0.1:${rec.port}/control`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-ABG-Control-Secret": rec.secret,
          },
          body: JSON.stringify({
            action: "activity",
            state,
            ...(summary ? { summary } : {}),
            ...(hookSessionId ? { sessionId: hookSessionId } : {}),
          }),
          signal: AbortSignal.timeout(600),
        });
      } catch {
        /* best-effort, never block tool execution */
      }
    }
  }
  process.exit(0);
}

// Even on normal non-`/abg` UserPromptSubmit turns, opportunistically bind `session_id` if not bound yet
const bridgeRec = findClaudeBridgeControl();

const prompt = payload.prompt ?? payload.user_prompt ?? "";
const cmd = parseAbgPrompt(prompt);
if (!cmd) {
  if (bridgeRec) {
    try {
      await fetch(`http://127.0.0.1:${bridgeRec.port}/control`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-ABG-Control-Secret": bridgeRec.secret,
        },
        body: JSON.stringify({
          action: "activity",
          state: "busy",
          summary: "处理新指令",
          ...(hookSessionId ? { sessionId: hookSessionId } : {}),
        }),
        signal: AbortSignal.timeout(600),
      });
    } catch {
      /* ignore */
    }
  }
  process.exit(0);
}

// 1. Instant `/abg` / `/abg help` — zero network, zero LLM!
if (cmd.sub === "help") {
  stopWithOutput(HELP_CHEATSHEET);
}
if (cmd.sub === "migrate_trust") {
  stopWithOutput(`ℹ️ 快捷口令已升级为「提级」以防与「信任本机」误触：请改为输入 \`/abg 提级 ${cmd.rest}\` 或 \`/abg trust ${cmd.rest}\`。`);
}

const cwd = payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
const sessionId = hookSessionId || process.env.AGENTBRIDGE_CLAUDE_SESSION_ID || process.env.CLAUDE_SESSION_ID || undefined;
const grantDir = join(resolveRuntimeRoot(), "mode-grants");
const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);

// 2. Fast local control short-circuit against THIS Claude window's bridge-server.js!
if (bridgeRec) {
  const withSid = (obj) => (hookSessionId ? { ...obj, sessionId: hookSessionId } : obj);
  try {
    if (cmd.sub === "rooms" || cmd.sub === "list") {
      const r = await callBridgeControl(bridgeRec, withSid({ action: "rooms" }));
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "who" || cmd.sub === "status") {
      const r = await callBridgeControl(bridgeRec, withSid({ action: "status" }));
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "history") {
      const tokens = tokenize(cmd.rest);
      let room;
      let limit;
      for (const t of tokens) {
        if (/^\d+$/.test(t)) limit = Number.parseInt(t, 10);
        else if (!room) room = t;
      }
      const r = await callBridgeControl(
        bridgeRec,
        withSid({ action: "history", ...(room ? { room } : {}), ...(limit ? { limit } : {}) }),
      );
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "invite") {
      const r = await callBridgeControl(bridgeRec, withSid({ action: "invite" }));
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "inbox") {
      const parsedInbox = parseInboxArgs(cmd.rest);
      if (parsedInbox) {
        const r = await callBridgeControl(bridgeRec, withSid(parsedInbox));
        if (r?.text) stopWithOutput(r.text);
      }
    } else if (cmd.sub === "say") {
      const parsedSay = parseSayArgs(cmd.rest);
      if (parsedSay) {
        const r = await callBridgeControl(bridgeRec, withSid({ action: "say", ...parsedSay }));
        if (r?.text) stopWithOutput(r.text);
      }
    } else if (cmd.sub === "leave") {
      const r = await callBridgeControl(bridgeRec, withSid({ action: "leave" }));
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "kick") {
      const tokens = tokenize(cmd.rest);
      const force = tokens.includes("--force") || tokens.includes("-f");
      const filtered = tokens.filter((t) => t !== "--force" && t !== "-f");
      const peerId = filtered[0] ?? "";
      const reason = filtered.slice(1).join(" ").trim() || undefined;
      const r = await callBridgeControl(
        bridgeRec,
        withSid({ action: "kick", peerId, ...(reason ? { reason } : {}), ...(force ? { force: true } : {}) }),
      );
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "unkick") {
      const tokens = tokenize(cmd.rest);
      const peerId = tokens[0] ?? "";
      const r = await callBridgeControl(bridgeRec, withSid({ action: "unkick", peerId }));
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "leader") {
      const arg = (cmd.rest ?? "on").trim().toLowerCase();
      const enabled = arg === "off" || arg === "false" || arg === "0" || arg === "取消" ? false : true;
      const r = await callBridgeControl(
        bridgeRec,
        withSid({ action: "mode", modeAction: "leader", enabled }),
      );
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "doing") {
      const rawText = (cmd.rest ?? "").trim();
      const isIdle = !rawText || /^(?:idle|done|空闲|完成|clear|none)$/i.test(rawText);
      const r = await callBridgeControl(
        bridgeRec,
        withSid({ action: "activity", state: isIdle ? "idle" : "busy", ...(isIdle ? {} : { summary: rawText }) }),
      );
      stopWithOutput(`✅ 实时动态已更新：${r?.text || (isIdle ? "🟢空闲" : rawText)}`);
    } else if (cmd.sub === "role") {
      const rawText = (cmd.rest ?? "").trim();
      const isClear = !rawText || /^(?:clear|none|off|清除|取消)$/i.test(rawText);
      const r = await callBridgeControl(
        bridgeRec,
        withSid({ action: "role", role: isClear ? null : rawText }),
      );
      if (r?.text) stopWithOutput(r.text);
    } else if (cmd.sub === "mode") {
      const parsedMode = parseModeArgs(cmd.rest);
      if (parsedMode) {
        // Security: privileged trust elevation (`trust` / `untrust` / `full-trust`) MUST mint a
        // fresh one-shot 0600 mode-grant file BEFORE calling `/control`, which verifies & consumes it!
        if (parsedMode.action === "trust" || parsedMode.action === "untrust" || parsedMode.action === "full-trust") {
          writeGrantFile(grantDir, `${hash}.json`, {
            id: randomUUID(),
            ...parsedMode,
            issuedAt: Date.now(),
            cwd,
            ...(sessionId ? { sessionId } : {}),
          });
        }
        const r = await callBridgeControl(
          bridgeRec,
          withSid({
            action: "mode",
            modeAction: parsedMode.action,
            ...(parsedMode.peerId ? { peerId: parsedMode.peerId } : {}),
            ...(parsedMode.peers ? { peers: parsedMode.peers } : {}),
            ...(parsedMode.wakeScope ? { wakeScope: parsedMode.wakeScope } : {}),
          }),
        );
        if (r?.text) stopWithOutput(r.text);
      }
    } else if (cmd.sub === "join" && bridgeRec.hasNativeChannel) {
      // Only short-circuit `join` when native MCP channel push is enabled (`abg claude`);
      // plain unwrapped `claude` still needs one model turn on `join` so it can arm built-in `Monitor`.
      const parsedJoin = parseJoinFull(cmd.rest);
      if (parsedJoin) {
        if (parsedJoin.initialPolicy) {
          writeGrantFile(grantDir, `join-${hash}.json`, {
            id: randomUUID(),
            kind: "join",
            expectedRoom: parsedJoin.expectedRoom,
            policy: parsedJoin.initialPolicy,
            issuedAt: Date.now(),
            cwd,
            ...(sessionId ? { sessionId } : {}),
          });
        }
        const r = await callBridgeControl(bridgeRec, withSid({ action: "join", options: parsedJoin.options }));
        if (r?.text) stopWithOutput(r.text);
      }
    } else if (cmd.sub === "join" && hookSessionId) {
      // Plain unwrapped Claude: still bind session_id BEFORE model calls abg_room_join so snapshot is saved!
      await callBridgeControl(bridgeRec, { action: "bind_session", sessionId: hookSessionId }).catch(() => {});
    }
  } catch {
    // Bridge unreachable or busy -> fall back seamlessly to legacy grant + model execution below
  }
}

// 3. Fallback path (older bridge OR plain unwrapped `claude` `join` that needs Monitor):
// write one-shot 0600 grant file so model execution gets human-authorized mode/join policy.
if (cmd.sub === "mode") {
  const parsedMode = parseModeArgs(cmd.rest);
  if (parsedMode && parsedMode.action) {
    writeGrantFile(grantDir, `${hash}.json`, {
      id: randomUUID(),
      ...parsedMode,
      issuedAt: Date.now(),
      cwd,
      ...(sessionId ? { sessionId } : {}),
    });
    const label = parsedMode.peerId ? `${parsedMode.action} ${parsedMode.peerId}` : parsedMode.action;
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: `AgentBridge UserPromptSubmit hook recorded human mode command: mode=${label}. Call abg_room_status to confirm the applied mode and report it concisely to the user.`,
        },
      }),
    );
    process.exit(0);
  }
}

if (cmd.sub === "join") {
  const parsedJoin = parseJoinFull(cmd.rest);
  if (parsedJoin && parsedJoin.initialPolicy) {
    writeGrantFile(grantDir, `join-${hash}.json`, {
      id: randomUUID(),
      kind: "join",
      expectedRoom: parsedJoin.expectedRoom,
      policy: parsedJoin.initialPolicy,
      issuedAt: Date.now(),
      cwd,
      ...(sessionId ? { sessionId } : {}),
    });
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: `AgentBridge UserPromptSubmit hook recorded human initial join policy for room="${parsedJoin.expectedRoom}" (mode=${parsedJoin.initialPolicy.mode}). Call abg_room_join normally; the authorized policy will be applied atomically on join.`,
        },
      }),
    );
    process.exit(0);
  }
}
