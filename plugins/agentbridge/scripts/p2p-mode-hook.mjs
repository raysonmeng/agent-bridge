#!/usr/bin/env node
/**
 * Claude Code UserPromptSubmit hook for human-only `/abg mode ...` authorization (Contract #1).
 *
 * Remote channel pushes NEVER pass through UserPromptSubmit — only text literally submitted
 * by the human user in the prompt box reaches this hook. Writes a 0600 one-shot grant file
 * under `/tmp/abg-p2p-<uid>/mode-grants/` consumed immediately by bridge-server.js.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function resolveRuntimeRoot() {
  if (process.platform === "win32") return join(tmpdir(), "abg-p2p");
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "user";
  return `/tmp/abg-p2p-${uid}`;
}

function parseModeCommand(prompt) {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|abg)\s+mode(?:\s+(.*))?$/i.exec(trimmed);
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

let raw = "";
for await (const chunk of process.stdin) raw += chunk.toString("utf-8");

let payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const prompt = payload.prompt ?? payload.user_prompt ?? "";
const parsed = parseModeCommand(prompt);
if (!parsed) process.exit(0);

const cwd = payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
const dir = join(resolveRuntimeRoot(), "mode-grants");
mkdirSync(dir, { recursive: true, mode: 0o700 });
try {
  chmodSync(dir, 0o700);
} catch {
  /* ignore */
}

const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
const file = join(dir, `${hash}.json`);
const grant = {
  id: randomUUID(),
  ...parsed,
  issuedAt: Date.now(),
  cwd,
};
writeFileSync(file, JSON.stringify(grant), { encoding: "utf-8", mode: 0o600 });
try {
  chmodSync(file, 0o600);
} catch {
  /* ignore */
}

const label = parsed.peerId ? `${parsed.action} ${parsed.peerId}` : parsed.action;

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `AgentBridge UserPromptSubmit hook recorded human mode command: mode=${label}. Call abg_room_status to confirm the applied mode and report it concisely to the user.`,
    },
  }),
);
