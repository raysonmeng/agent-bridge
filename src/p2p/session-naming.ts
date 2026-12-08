import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { sanitizeInline, type P2PAgentType } from "./protocol";

const COMMAND_TITLE_RE = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\b/i;
const POLLUTED_TITLE_RE = /(?:📨|✅|\[房间|\[p2p|房间消息|房间协作指令|<channel\b|<task-notification\b|Operation stopped by hook)/i;

function compactSlug(raw: string, maxLen = 18): string {
  const cleaned = sanitizeInline(raw, 80)
    .replace(/^["'「『（(]+|["'」』）)]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || COMMAND_TITLE_RE.test(cleaned) || POLLUTED_TITLE_RE.test(cleaned)) return "";
  // Drop sentence-like prompt dumps (URLs, colons + long prose) so names stay short & crisp
  if (cleaned.includes("http://") || cleaned.includes("https://") || cleaned.length > 48) return "";
  const chars = Array.from(cleaned);
  return chars.length <= maxLen ? cleaned : chars.slice(0, maxLen).join("") + "…";
}

function projectNameFromCwd(cwd: string): string {
  const base = basename(cwd || process.cwd()).trim();
  if (!base || base === "/" || base === "." || base === "Users") return "";
  return compactSlug(base, 20);
}

function readGitBranch(cwd: string): string {
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf-8",
      timeout: 500,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!out || out === "HEAD" || out === "main" || out === "master") return "";
    // Shorten `feat/session-p2p-rooms` -> `session-p2p-rooms`
    const short = out.includes("/") ? out.slice(out.lastIndexOf("/") + 1) : out;
    return compactSlug(short, 16);
  } catch {
    return "";
  }
}

function readCodexThreadTitle(threadId: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!threadId || !/^[0-9a-f-]{16,64}$/i.test(threadId)) return "";
  const codexHome = env.CODEX_HOME?.trim() || join(homedir(), ".codex");
  const dbPath = join(codexHome, "state_5.sqlite");
  if (!existsSync(dbPath)) return "";
  try {
    // Parameter-safe: threadId already verified as hex+dash UUID
    const out = execFileSync(
      "sqlite3",
      [dbPath, `SELECT title FROM threads WHERE id='${threadId}' LIMIT 1;`],
      { encoding: "utf-8", timeout: 600, stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    return compactSlug(out, 16);
  } catch {
    return "";
  }
}

function readClaudeSessionTitle(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  // Prefer explicit env name if user set `-n` or AGENTBRIDGE_CLAUDE_NAME (ignore generic "Claude")
  const explicit = env.AGENTBRIDGE_CLAUDE_NAME?.trim();
  if (explicit && explicit.toLowerCase() !== "claude") {
    return compactSlug(explicit, 20);
  }
  // Check ~/.claude/projects/<encoded-cwd>/ newest session jsonl for custom-title or first human prompt
  try {
    const encoded = cwd.replace(/[/.]/g, "-");
    const projDir = join(homedir(), ".claude", "projects", encoded);
    if (!existsSync(projDir)) return "";
    const files = readdirSync(projDir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => {
        const p = join(projDir, f);
        try {
          return { p, mtime: statSync(p).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { p: string; mtime: number } => x !== null)
      .sort((a, b) => b.mtime - a.mtime);
    const latest = files[0];
    if (!latest || Date.now() - latest.mtime > 15 * 60_000) return "";
    const head = readFileSync(latest.p, "utf-8").slice(0, 16_384);
    for (const line of head.split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as { type?: string; customTitle?: string; summary?: string };
        if (obj.type === "custom-title" && obj.customTitle) {
          const t = compactSlug(obj.customTitle, 16);
          if (t) return t;
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

function readAgyConversationHint(conversationId: string): string {
  if (!conversationId || !/^[0-9a-f-]{8,64}$/i.test(conversationId)) return "";
  try {
    const brainDir = join(homedir(), ".gemini", "antigravity", "brain", conversationId);
    if (existsSync(brainDir)) {
      const planPath = join(brainDir, "implementation_plan.md");
      if (existsSync(planPath)) {
        const firstLine = readFileSync(planPath, "utf-8").split("\n").find((l) => l.startsWith("# "));
        if (firstLine) {
          const title = compactSlug(firstLine.replace(/^#+\s*/, ""), 16);
          if (title) return title;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return conversationId.slice(0, 6);
}

/**
 * Automatically derive a human-readable, session-relevant display name when the user
 * did not explicitly pass `--name`. Examples:
 *  - Codex Desktop/TUI: `Codex·agent-bridge·联通测试` or `Codex·agent-workspace`
 *  - Claude Code:       `Claude·agent-bridge(session-p2p-rooms)` or `Claude·kit-issue3`
 *  - Antigravity:       `Agy·agent-bridge·93c099`
 *  - Generic CLI:       `CLI·agent-bridge`
 */
export function resolveSessionDisplayName(params: {
  agentType: P2PAgentType;
  cwd?: string;
  threadId?: string;
  conversationId?: string;
  desktop?: boolean;
  env?: NodeJS.ProcessEnv;
}): string {
  const env = params.env ?? process.env;
  const cwd = params.cwd || process.cwd();
  const proj = projectNameFromCwd(cwd);

  if (params.agentType === "codex") {
    const prefix = params.desktop ? "CodexDesk" : "Codex";
    const tid = params.threadId || env.CODEX_THREAD_ID?.trim() || "";
    const title = tid ? readCodexThreadTitle(tid, env) : "";
    if (proj && title) return sanitizeInline(`${prefix}·${proj}·${title}`, 40);
    if (title) return sanitizeInline(`${prefix}·${title}`, 40);
    if (proj) {
      const branch = readGitBranch(cwd);
      return sanitizeInline(branch ? `${prefix}·${proj}(${branch})` : `${prefix}·${proj}`, 40);
    }
    return tid ? `${prefix}·${tid.slice(0, 6)}` : prefix;
  }

  if (params.agentType === "claude") {
    const title = readClaudeSessionTitle(cwd, env);
    if (title && proj && !title.toLowerCase().includes(proj.toLowerCase())) {
      return sanitizeInline(`Claude·${proj}·${title}`, 40);
    }
    if (title) return sanitizeInline(`Claude·${title}`, 40);
    if (proj) {
      const branch = readGitBranch(cwd);
      return sanitizeInline(branch ? `Claude·${proj}(${branch})` : `Claude·${proj}`, 40);
    }
    return "Claude";
  }

  if (params.agentType === "agy") {
    const cid = params.conversationId || env.ANTIGRAVITY_CONVERSATION_ID?.trim() || "";
    const hint = readAgyConversationHint(cid);
    if (proj && hint) return sanitizeInline(`Agy·${proj}·${hint}`, 40);
    if (proj) return sanitizeInline(`Agy·${proj}`, 40);
    return hint ? sanitizeInline(`Agy·${hint}`, 40) : "Agy";
  }

  const branch = readGitBranch(cwd);
  if (proj) return sanitizeInline(branch ? `CLI·${proj}(${branch})` : `CLI·${proj}`, 40);
  return "CLI";
}
