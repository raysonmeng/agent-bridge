#!/usr/bin/env node
/**
 * Claude Code UserPromptSubmit hook for human-only `/abg mode ...` and `/abg join ... --full-trust|--trust`
 * authorization (Contract #1).
 *
 * Remote channel pushes NEVER pass through UserPromptSubmit — only text literally submitted
 * by the human user in the prompt box reaches this hook. Writes 0600 one-shot grant files
 * under `/tmp/abg-p2p-<uid>/mode-grants/` consumed immediately by bridge-server.js.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

function parseModeCommand(prompt) {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\s+mode(?:\s+(.*))?$/i.exec(trimmed);
  if (!m) return null;
  const rest = (m[1] ?? "").trim();
  if (!rest) return null;
  const parts = rest.split(/\s+/);
  const sub = parts[0].toLowerCase();
  if (sub === "silent") return { action: "silent" };
  if (sub === "mention") return { action: "mention" };
  if (sub === "observe") return { action: "observe" };
  if (sub === "full-trust") return { action: "full-trust" };
  if (sub === "watch" && parts[1]) return { action: "watch", peerId: parts[1] };
  if (sub === "unwatch" && parts[1]) return { action: "unwatch", peerId: parts[1] };
  if (sub === "trust" && parts[1]) return { action: "trust", peerId: parts[1] };
  if (sub === "untrust" && parts[1]) return { action: "untrust", peerId: parts[1] };
  return null;
}

function parseJoinPolicyCommand(prompt) {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\s+join\s+(.+)$/i.exec(trimmed);
  if (!m) return null;
  const tokens = tokenize(m[1]);
  let room = "";
  let explicitMode;
  const watched = new Set();
  const trusted = new Set();

  const setExclusive = (next) => {
    if (explicitMode && explicitMode !== next) return false;
    explicitMode = next;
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
    if (a === "--key" || a === "--peer" || a === "--name") {
      i++;
    } else if (a.startsWith("--key=") || a.startsWith("--peer=") || a.startsWith("--name=")) {
      /* ok */
    } else if (a === "--key-stdin" || a === "--public" || a === "--lock") {
      /* ok */
    } else if (a === "--full-trust") {
      if (!setExclusive("full-trust")) return null;
    } else if (a === "--observe") {
      if (!setExclusive("observe")) return null;
    } else if (a === "--mention") {
      if (!setExclusive("mention")) return null;
    } else if (a === "--silent") {
      if (!setExclusive("silent")) return null;
    } else if (a === "--mode" || a.startsWith("--mode=")) {
      const val = (a === "--mode" ? tokens[++i] : a.slice("--mode=".length))?.toLowerCase();
      if (!val || !["silent", "mention", "watch", "observe", "trust", "full-trust"].includes(val)) return null;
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
  if (!explicitMode && watched.size === 0 && trusted.size === 0) return null;
  if (explicitMode === "full-trust" && trusted.size > 0) return null;
  if ((explicitMode === "silent" || explicitMode === "mention" || explicitMode === "observe") && watched.size > 0) return null;
  if (["silent", "mention", "observe", "watch"].includes(explicitMode) && trusted.size > 0) return null;
  if (explicitMode === "trust" && trusted.size === 0) return null;
  if (explicitMode === "watch" && watched.size === 0) return null;

  const expectedRoom = normalizeRoomName(room);
  if (!expectedRoom) return null;
  const mode = explicitMode ?? (trusted.size > 0 ? "trust" : watched.size > 0 ? "watch" : "observe");
  return {
    expectedRoom,
    policy: {
      mode,
      ...(watched.size > 0 ? { watchedPeers: [...watched] } : {}),
      ...(trusted.size > 0 ? { trustedPeers: [...trusted] } : {}),
    },
  };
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
const cwd = payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
// Only bind sessionId when the MCP server (`bridge-server.js`) ALSO receives the same env var;
// Claude Code injects `payload.session_id` into hooks but does NOT inject `CLAUDE_SESSION_ID` into
// MCP stdio server env, so binding `payload.session_id` would cause a 100% mismatch on consume!
const sessionId = process.env.AGENTBRIDGE_CLAUDE_SESSION_ID || process.env.CLAUDE_SESSION_ID || undefined;
const dir = join(resolveRuntimeRoot(), "mode-grants");

function writeGrantFile(filename, data) {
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

const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);

const parsedMode = parseModeCommand(prompt);
if (parsedMode) {
  writeGrantFile(`${hash}.json`, {
    id: randomUUID(),
    ...parsedMode,
    issuedAt: Date.now(),
    cwd,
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

const parsedJoin = parseJoinPolicyCommand(prompt);
if (parsedJoin) {
  writeGrantFile(`join-${hash}.json`, {
    id: randomUUID(),
    kind: "join",
    expectedRoom: parsedJoin.expectedRoom,
    policy: parsedJoin.policy,
    issuedAt: Date.now(),
    cwd,
    ...(sessionId ? { sessionId } : {}),
  });
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: `AgentBridge UserPromptSubmit hook recorded human initial join policy for room="${parsedJoin.expectedRoom}" (mode=${parsedJoin.policy.mode}). Call abg_room_join normally; the authorized policy will be applied atomically on join.`,
      },
    }),
  );
  process.exit(0);
}
