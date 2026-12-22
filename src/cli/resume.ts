import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findLatestClaudeSession } from "../claude-session";

export interface ResumeTargets {
  claudeSessionId: string | null;
  codexThreadId: string | null;
}

/** Find the most recently updated Codex thread ID for `cwd` from ~/.codex/state_*.sqlite. */
export function findLatestCodexThread(cwd: string, codexHome = join(homedir(), ".codex")): string | null {
  if (!existsSync(codexHome)) return null;
  let files: string[];
  try {
    files = readdirSync(codexHome)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort()
      .reverse();
  } catch {
    return null;
  }
  for (const file of files) {
    let db: Database | null = null;
    try {
      db = new Database(join(codexHome, file), { readonly: true });
      const row = db
        .query<{ id: string }, [string]>(
          "SELECT id FROM threads WHERE cwd = ? AND archived = 0 AND (source IS NULL OR source NOT LIKE '%subagent%') ORDER BY updated_at DESC LIMIT 1",
        )
        .get(cwd);
      if (row?.id) return row.id;
    } catch {
      /* try next sqlite file */
    } finally {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

export function resolveResumeTargets(opts: {
  cwd?: string;
  claudeHome?: string;
  codexHome?: string;
} = {}): ResumeTargets {
  const cwd = opts.cwd ?? process.cwd();
  const claude = findLatestClaudeSession(cwd, opts.claudeHome);
  const codexThreadId = findLatestCodexThread(cwd, opts.codexHome);
  return {
    claudeSessionId: claude?.sessionId ?? null,
    codexThreadId,
  };
}

export async function runResume(args: string[]) {
  const target = args[0];
  const extra = args.slice(1);

  if (target === "--help" || target === "-h") {
    console.log(
      "Usage:\n" +
        "  abg resume           # print resume commands for this directory\n" +
        "  abg resume claude    # resume the last Claude Code session here (auto-rejoins its P2P room)\n" +
        "  abg resume codex     # resume the last Codex thread here",
    );
    return;
  }

  if (target === "claude") {
    const session = findLatestClaudeSession(process.cwd());
    if (!session) {
      console.error("[agentbridge] No Claude Code session found for this directory.");
      console.error("[agentbridge] Start one with: abg claude");
      process.exit(1);
    }
    console.error(`[agentbridge] Resuming Claude Code session ${session.sessionId}`);
    const { runClaude } = await import("./claude");
    await runClaude(["--resume", session.sessionId, ...extra]);
    return;
  }

  if (target === "codex") {
    const threadId = findLatestCodexThread(process.cwd());
    if (!threadId) {
      console.error("[agentbridge] No Codex thread found for this directory.");
      console.error("[agentbridge] Start one with: abg codex");
      process.exit(1);
    }
    console.error(`[agentbridge] Resuming Codex thread ${threadId}`);
    const { runCodex } = await import("./codex");
    await runCodex(["resume", threadId, ...extra]);
    return;
  }

  if (target !== undefined) {
    console.error(`Error: unknown resume target "${target}".`);
    console.error("Usage: abg resume [claude | codex]");
    process.exit(1);
  }

  const targets = resolveResumeTargets();
  const lines: string[] = [];
  if (targets.claudeSessionId) {
    lines.push(`abg claude --resume ${targets.claudeSessionId}`);
  } else {
    lines.push("# no Claude Code session found for this directory (start one: abg claude)");
  }
  if (targets.codexThreadId) {
    lines.push(`abg codex resume ${targets.codexThreadId}`);
  } else {
    lines.push("# no Codex thread found for this directory (start one: abg codex)");
  }
  console.log(lines.join("\n"));
  console.error("");
  console.error("Tip: `abg resume claude` / `abg resume codex` runs these directly.");

  if (!targets.claudeSessionId && !targets.codexThreadId) {
    process.exit(1);
  }
}
