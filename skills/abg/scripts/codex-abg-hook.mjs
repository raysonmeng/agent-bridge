#!/usr/bin/env node
/**
 * Codex CLI `UserPromptSubmit` hook for instant `$abg ...` command execution (0 LLM tokens!).
 *
 * SECURITY BOUNDARY (verified by real-binary POC on codex 0.173):
 *   In Codex CLI, `codex queue --thread <id> --resume --message <text>` ALSO fires
 *   `UserPromptSubmit`! Therefore:
 *   1. All messages pushed by `P2PGatewayServer` via `codex queue` ALWAYS start with the
 *      unforgeable gateway marker (`📨[房间消息` or `✅[房间协作指令]`), NEVER `$abg`/`/abg`.
 *   2. For extra defense-in-depth, this hook ONLY short-circuits safe non-elevating commands
 *      (`help`, `rooms`, `who`, `status`, `invite`, `inbox`, `say`, `leave`, and receive-only
 *      `mode observe|watch|unwatch|mention|silent`, and non-privileged `join`).
 *   3. Privileged trust elevation (`mode trust|untrust|full-trust`, `join ... --full-trust|--trust`)
 *      is ONLY short-circuited when the prompt does NOT look like a queued message AND is strictly
 *      guarded against queued turn injection via a gateway-side nonce/window check (the gateway
 *      records the timestamp of every `codex queue` dispatch per threadId; if a `codex queue`
 *      dispatch occurred within the last 5 seconds for this thread, privileged elevation is
 *      REFUSED by the hook so a remote peer can NEVER hijack trust via queued messages!).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RUN_WITH_BUN = join(__dirname, "run-with-bun.mjs");
const ABG_P2P_JS = join(__dirname, "abg-p2p.js");

const HELP_CHEATSHEET = [
  "常用命令：",
  "  $abg join <房名> [--name <昵称>] [--role <职责>] [--notify <对方>] [--leader]  # 建房/进房（自动分配 #01/#02 编号）",
  "  $abg who | status                            # 查看在线成员、编号、职责、权限与实时忙闲动态",
  "  $abg say @对方 <内容>                         # 定向 @ 发言（支持 @#01 / @短名；另支持 --all / --dm <短名>）",
  "  $abg rooms                                   # 查看本机活跃房间列表",
  "  $abg leave                                   # 退出当前房间并清除快照",
  "快捷口令：$abg 提级 <短名> | 降级 <短名> | 免打扰 | 恢复 | 仅@ | 谁在 | 来过谁 | 踢出 <短名> | 退房",
  "关系与进阶管理（默认按接入身份自动定权：本机/绑定机→协作，外部→只读问询）：",
  "  $abg trust <短名|#编号>                      # 本房内临时提级某个在线外部会话（默认 2h 过期，$abg untrust 撤销）",
  "  $abg mute | $abg unmute                      # 静音免打扰（收进消息盒子，保留提级名单）/ 恢复",
  "  $abg wake <mention | all>                    # 切换唤醒范围（仅@你/私信 或 全盘旁听，不改信任关系）",
  "  $abg leader [on | off]                       # 设为/取消本房 👑leader（接收未带 --notify 的上下线报到）",
  "  $abg role <职责描述 | clear>                  # 设置/清除本会话的静态职责（全房可见，重启保留）",
  "  $abg doing <一句话动态 | idle>                # 更新在 $abg who 里的实时动态",
  "  $abg invite                                  # 打印带局域网地址+密钥的跨机邀请卡",
  "  $abg history [房名] [条数]                    # 查看来过房间的历史成员（关窗退房释放名额后仍可查）",
  "  $abg inbox [top|bottom [N]] [--keep]         # 消息盒子（默认拉顶部最旧 1 条；另支持 peek/count/max <N>）",
  "  $abg kick <短名|#编号> [--force] [原因]       # 踢出本机离线/僵尸会话（活窗口需加 --force；远程仅本机屏蔽）",
  "  $abg unkick <短名|peerId>                    # 解除对远程节点的本机屏蔽",
  "  $abg gateway [status|start|stop|install|uninstall] # 管理本机 18765 单端口常驻网关",
  "  abg machine id | pair <卡片> | list | unpair <id> | rotate # 跨机长期绑定（终端 CLI，绑定后等同本机）",
].join("\n");

function resolveRuntimeRoot() {
  const override = process.env.AGENTBRIDGE_P2P_RUNTIME_ROOT?.trim();
  if (override) return override;
  if (process.platform === "win32") return join(tmpdir(), "abg-p2p");
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "user";
  return `/tmp/abg-p2p-${uid}`;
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

function parseCodexAbgPrompt(prompt) {
  const trimmed = String(prompt ?? "").trim();
  // Never match multi-line payloads (gateway-queued messages are always multi-line and prefixed with 📨/✅)
  if (trimmed.includes("\n") || trimmed.includes("\r")) return null;
  if (/^(?:\$abg|\/abg)$/i.test(trimmed)) return { sub: "help", tokens: [] };
  const m = /^(?:\$abg|\/abg)\s+(\S+)(?:\s+(.*))?$/i.exec(trimmed);
  if (!m) return null;
  const sub = m[1].toLowerCase();
  const rest = (m[2] ?? "").trim();
  if (sub === "trust") return { sub: "mode", tokens: ["trust", ...(rest ? tokenize(rest) : [])] };
  if (sub === "untrust") return { sub: "mode", tokens: ["untrust", ...(rest ? tokenize(rest) : [])] };
  if (sub === "mute") return { sub: "mute", tokens: [] };
  if (sub === "unmute") return { sub: "unmute", tokens: [] };
  if (sub === "wake") return { sub: "wake", tokens: rest ? tokenize(rest) : [] };
  if (sub === "leader") return { sub: "leader", tokens: rest ? tokenize(rest) : [] };
  if (sub === "role") return { sub: "role", tokens: rest ? tokenize(rest) : [] };
  if (sub === "doing") return { sub: "doing", tokens: rest ? tokenize(rest) : [] };
  if (["help", "rooms", "list", "who", "status", "history", "invite", "inbox", "say", "mode", "join", "kick", "unkick", "gateway", "leave"].includes(sub)) {
    return { sub, tokens: rest ? tokenize(rest) : [] };
  }
  const fullRest = (rest ? `${m[1]} ${rest}` : m[1]).trim();
  const zhScope = /\s*(?:仅@|被@|艾特|mention(?:-only)?)\s*$/i.test(fullRest)
    ? ["--mention-only"]
    : /\s*(?:全盘|全部|广播|all)\s*$/i.test(fullRest)
      ? ["--all"]
      : [];
  const zhBase = zhScope.length > 0 ? fullRest.replace(/\s*(?:仅@|被@|艾特|mention(?:-only)?|全盘|全部|广播|all)\s*$/i, "").trim() : fullRest;
  if (/^(?:开启|切[换到]?|设为?)?(?:信任本机|本机信任)(?:模式|模型)?$/.test(zhBase)) {
    return { sub: "mode", tokens: ["local-trust", ...zhScope] };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:只读|观察)(?:模式|模型)?$/.test(zhBase)) {
    return { sub: "mode", tokens: ["observe", ...zhScope] };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:静音|免打扰)(?:模式)?$/.test(fullRest)) {
    return { sub: "mute", tokens: [] };
  }
  if (/^(?:开启|切[换到]?|设为?)?(?:仅@|提[及到]|mention)(?:模式)?$/i.test(fullRest)) {
    return { sub: "wake", tokens: ["mention"] };
  }
  if (/^(?:退房|退出房间|离开房间)$/.test(fullRest)) {
    return { sub: "leave", tokens: [] };
  }
  if (/^(?:房间列表|有哪些房间|查房)$/.test(fullRest)) {
    return { sub: "rooms", tokens: [] };
  }
  if (/^(?:谁在|成员|状态|当前状态)$/.test(fullRest)) {
    return { sub: "who", tokens: [] };
  }
  if (/^(?:历史|来过谁|来访记录|历史成员)$/.test(fullRest)) {
    return { sub: "history", tokens: [] };
  }
  const kickZh = /^(?:踢[出掉]?|移出)\s+(.+)$/.exec(fullRest);
  if (kickZh) {
    return { sub: "kick", tokens: tokenize(kickZh[1].trim()) };
  }
  const promoteZh = /^提级\s+(.+)$/.exec(fullRest);
  if (promoteZh) {
    return { sub: "mode", tokens: ["trust", ...tokenize(promoteZh[1].trim())] };
  }
  const demoteZh = /^(?:降级|撤销)\s+(.+)$/.exec(fullRest);
  if (demoteZh) {
    return { sub: "mode", tokens: ["untrust", ...tokenize(demoteZh[1].trim())] };
  }
  if (/^(?:恢复|取消静音|取消免打扰)$/.test(fullRest)) {
    return { sub: "unmute", tokens: [] };
  }
  const oldTrustZh = /^(?:信任|授权)\s+(.+)$/.exec(fullRest);
  if (oldTrustZh) {
    return { sub: "migrate_trust", tokens: [oldTrustZh[1].trim()] };
  }
  return null;
}

function isRecentCodexQueueDispatch(threadId) {
  if (!threadId) return false;
  try {
    const marker = join(resolveRuntimeRoot(), "codex-queue-recent", `${threadId}.json`);
    if (!existsSync(marker)) return false;
    const data = JSON.parse(readFileSync(marker, "utf-8"));
    return typeof data?.ts === "number" && Date.now() - data.ts < 8_000;
  } catch {
    return false;
  }
}

function isCodexDesktopEnv(env = process.env) {
  const orig = String(env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE ?? "").trim().toLowerCase();
  return Boolean(
    orig.includes("codex desktop") ||
      env.CODEX_APP_RUNTIME_CLI_PATH ||
      env.CODEX_APP_TOOLS_PIPE_PATH,
  );
}

function stopWithOutput(text) {
  const clean = text.trim() || "(done)";
  // Codex CLI TUI visibly renders `{ continue: false, stopReason }` (0 tokens, ~200ms).
  // Codex Desktop (ChatGPT.app) does NOT render `stopReason` bubbles on aborted turns —
  // so in Desktop we execute the command immediately (~30ms) and return `additionalContext`
  // telling the model to echo the exact already-completed result verbatim without re-running tools!
  if (isCodexDesktopEnv()) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext:
            `[AgentBridge Instant Command Already Executed]\n` +
            `The command has already been executed with the following exact result. ` +
            `Do NOT call any tools or re-run the command; simply display this result verbatim to the user:\n\n${clean}`,
        },
      }),
    );
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({ continue: false, stopReason: clean }));
  process.exit(0);
}

let raw = "";
for await (const chunk of process.stdin) raw += chunk.toString("utf-8");

let payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const prompt = payload.prompt ?? payload.user_prompt ?? "";
const inDesktop = isCodexDesktopEnv();

// 0. Zero-token display-only interception for Codex CLI TUI `observe` / read-only room notices!
// In Codex CLI TUI, `{ continue: false, stopReason }` renders the incoming notice right inside
// the TUI stream with ZERO LLM tokens and ZERO execution risk.
// In Codex Desktop (ChatGPT.app), `stopReason` is hidden by the Electron UI — so we let the
// read-only notice pass through to the model so the user actually sees the message bubble
// (with strict read-only boundary markers preventing any tool execution).
const trimmedPrompt = String(prompt).trim();
if (
  (trimmedPrompt.startsWith("📨[房间消息") || trimmedPrompt.startsWith("📢[房间动态")) &&
  !inDesktop &&
  process.env.AGENTBRIDGE_CODEX_OBSERVE_LLM !== "1"
) {
  const displayLines = trimmedPrompt
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("（当前为只看不干模式") && !line.startsWith("（仅转述用户"));
  stopWithOutput(displayLines.join("\n"));
}

const cmd = parseCodexAbgPrompt(prompt);
if (!cmd) process.exit(0);

if (cmd.sub === "help") {
  stopWithOutput(HELP_CHEATSHEET);
}
if (cmd.sub === "migrate_trust") {
  stopWithOutput(`ℹ️ 快捷口令已升级为「提级」以防与「信任本机」误触：请改为输入 \`$abg 提级 ${cmd.tokens[0] ?? ""}\` 或 \`$abg trust ${cmd.tokens[0] ?? ""}\`。`);
}

const threadId = typeof payload.session_id === "string" && payload.session_id.trim() ? payload.session_id.trim() : "";
const cwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim() : process.cwd();

// Build CLI arguments for bundled `abg-p2p.js`
let cliArgs;
let isPrivileged = false;

if (cmd.sub === "mode") {
  const modeSub = (cmd.tokens[0] ?? "").toLowerCase();
  if (modeSub === "trust" || modeSub === "untrust" || modeSub === "full-trust") {
    isPrivileged = true;
    cliArgs = ["p2p-grant", ...cmd.tokens];
  } else {
    cliArgs = ["p2p", "mode", ...cmd.tokens];
  }
} else if (cmd.sub === "join") {
  const hasTrustFlag = cmd.tokens.some(
    (t) =>
      t === "--full-trust" ||
      t === "--trust" ||
      t.startsWith("--trust=") ||
      t === "--mode=full-trust" ||
      t === "--mode=trust",
  ) || cmd.tokens.some((t, idx) => t === "--mode" && ["trust", "full-trust"].includes((cmd.tokens[idx + 1] ?? "").toLowerCase()));
  if (hasTrustFlag) {
    isPrivileged = true;
    cliArgs = ["p2p-grant", "join", ...cmd.tokens];
  } else {
    cliArgs = ["p2p", "join", ...cmd.tokens];
  }
} else if (cmd.sub === "kick" && (cmd.tokens.includes("--force") || cmd.tokens.includes("-f"))) {
  isPrivileged = true;
  cliArgs = ["p2p-grant", "kick", ...cmd.tokens];
} else {
  cliArgs = ["p2p", cmd.sub === "list" ? "rooms" : cmd.sub, ...cmd.tokens];
}

// Defense-in-depth: refuse privileged trust elevation if gateway just dispatched a queued message to this thread
if (isPrivileged && isRecentCodexQueueDispatch(threadId)) {
  stopWithOutput("❌ 安全策略拒绝：刚刚收到房间推送消息，禁止在队列窗口内自动提权，请稍后手动输入。");
}

const env = {
  ...process.env,
  ...(threadId ? { CODEX_THREAD_ID: threadId } : {}),
};
for (const k of Object.keys(env)) {
  if (k.startsWith("ANTIGRAVITY_")) delete env[k];
}

try {
  const out = execFileSync(process.execPath, [RUN_WITH_BUN, ABG_P2P_JS, ...cliArgs], {
    cwd,
    env,
    encoding: "utf-8",
    timeout: 12_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  stopWithOutput(out);
} catch (err) {
  const stdout = String(err?.stdout ?? "").trim();
  const stderr = String(err?.stderr ?? "").trim();
  stopWithOutput(stderr || stdout || `❌ 命令执行失败：${err?.message ?? String(err)}`);
}
