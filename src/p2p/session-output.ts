import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { Database } from "bun:sqlite";
import { encodeClaudeProjectDir } from "../claude-session";
import { openSqliteReadonlySafe } from "./ui-focus";
import { lookupClaudePidSession } from "./ui-state";

export type SessionOutputSourceKind = "claude" | "codex" | "tcoder" | "unsupported";

export interface SessionOutputEvent {
  seq: number;
  ts: number;
  kind: "user" | "text" | "thinking" | "tool_call" | "tool_result" | "turn_end";
  text?: string;
  tool?: string;
  status?: "running" | "ok" | "error";
  durationMs?: number;
  tokens?: number;
  redacted?: boolean;
}

export interface SessionOutputReadResult {
  ok: boolean;
  source: SessionOutputSourceKind;
  cursor: string;
  reset?: boolean;
  hasMore: boolean;
  events: SessionOutputEvent[];
  reason?: string;
}

interface ParsedCursor {
  inode: number;
  offset: number;
  seq: number;
}

const INITIAL_TAIL_BYTES = 256 * 1024; // 256KB initial read cap
const INCREMENTAL_CHUNK_BYTES = 64 * 1024; // 64KB incremental chunk cap
const MAX_LINE_BYTES = 64 * 1024; // Skip giant single lines (e.g. Computer Use base64 screenshots)
const MAX_EVENT_TEXT_CHARS = 4000;
const MAX_TOOL_RESULT_CHARS = 1200;

/**
 * Redact common secrets/tokens/private keys from local transcript/rollout output
 * before ever streaming to localhost `/ui`.
 */
export function redactOutputText(raw: string, maxChars = MAX_EVENT_TEXT_CHARS): { text: string; redacted: boolean } {
  let text = String(raw ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  let redacted = false;
  const patterns: RegExp[] = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/gi,
    /("?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret[_-]?key)"?\s*[:=]\s*"?)([^"\s,}]{8,})/gi,
  ];
  for (let i = 0; i < patterns.length; i++) {
    const pat = patterns[i]!;
    if (pat.test(text)) {
      redacted = true;
      text = text.replace(pat, (match, p1) => {
        if (i === 2 && typeof p1 === "string") return `${p1}[REDACTED]`;
        if (i === 3 && typeof p1 === "string") return `${p1}[REDACTED]`;
        return "[REDACTED]";
      });
    }
  }
  if (text.length > maxChars) {
    text = Array.from(text).slice(0, maxChars).join("") + "…";
  }
  return { text, redacted };
}

export function encodeOutputCursor(c: ParsedCursor): string {
  return Buffer.from(JSON.stringify(c), "utf-8").toString("base64url");
}

export function decodeOutputCursor(raw: string | null | undefined): ParsedCursor | null {
  if (!raw || typeof raw !== "string" || raw.length > 256) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf-8")) as Partial<ParsedCursor>;
    if (
      typeof parsed.inode === "number" &&
      Number.isFinite(parsed.inode) &&
      typeof parsed.offset === "number" &&
      Number.isFinite(parsed.offset) &&
      parsed.offset >= 0 &&
      typeof parsed.seq === "number" &&
      Number.isFinite(parsed.seq) &&
      parsed.seq >= 0
    ) {
      return { inode: Math.floor(parsed.inode), offset: Math.floor(parsed.offset), seq: Math.floor(parsed.seq) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validate that a candidate local transcript file:
 *  1. Is NOT a symlink (`lstatSync`),
 *  2. Resolves via `realpathSync` strictly inside one of the whitelisted root directories,
 *  3. NEVER points at any known credential/secret file (`auth.json`, `.credentials.json`, `config.toml`, etc.).
 */
export function validateSafeOutputPath(candidatePath: string, allowedRoots: string[]): string | null {
  if (!candidatePath || !existsSync(candidatePath)) return null;
  const lowerBase = candidatePath.toLowerCase();
  if (
    lowerBase.includes("auth.json") ||
    lowerBase.includes("auth.lock") ||
    lowerBase.includes(".credentials") ||
    lowerBase.endsWith("config.toml") ||
    lowerBase.includes("oauth") ||
    lowerBase.includes(`${sep}.ssh${sep}`)
  ) {
    return null;
  }
  try {
    const lst = lstatSync(candidatePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const real = realpathSync(candidatePath);
    for (const root of allowedRoots) {
      if (!root || !existsSync(root)) continue;
      const realRoot = realpathSync(root);
      const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
      if (real.startsWith(prefix)) {
        return real;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve a local Codex rollout `.jsonl` path from `~/.codex/state_*.sqlite` given a thread UUID.
 * Strictly validates the resulting file path stays inside `codexHome/sessions` (or `codexHome`).
 */
export function resolveCodexRolloutPath(
  threadId: string,
  codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"),
): string | null {
  if (!threadId || !/^[0-9a-f-]{16,64}$/i.test(threadId)) return null;
  if (!existsSync(codexHome)) return null;
  try {
    const files = readdirSync(codexHome)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => (Number.parseInt(b.slice(6, -7), 10) || 0) - (Number.parseInt(a.slice(6, -7), 10) || 0));
    for (const f of files) {
      let db: Database | null = null;
      try {
        db = openSqliteReadonlySafe(join(codexHome, f));
        const row =
          db
            .query<{ rollout_path?: string }, [string]>("SELECT rollout_path FROM threads WHERE id = ? LIMIT 1")
            .get(threadId) ?? null;
        if (row?.rollout_path) {
          const safe = validateSafeOutputPath(row.rollout_path, [join(codexHome, "sessions"), codexHome]);
          if (safe) return safe;
        }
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
  } catch {
    /* ignore */
  }
  return null;
}

/** Resolve a local Claude Code `.jsonl` transcript file from `(sessionId, cwd, claudePid)`. */
export function resolveClaudeTranscriptPath(
  opts: { sessionId?: string; cwd?: string; claudePid?: number },
  claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
): string | null {
  const pidMeta = lookupClaudePidSession(opts.claudePid, claudeHome);
  const sid = opts.sessionId && /^[0-9a-f-]{16,64}$/i.test(opts.sessionId) ? opts.sessionId : pidMeta?.sessionId;
  const cwd = opts.cwd || pidMeta?.cwd;
  if (!sid) return null;
  const projectsDir = join(claudeHome, "projects");
  if (!existsSync(projectsDir)) return null;
  if (cwd) {
    const exact = join(projectsDir, encodeClaudeProjectDir(cwd), `${sid}.jsonl`);
    const safe = validateSafeOutputPath(exact, [projectsDir]);
    if (safe) return safe;
  }
  // Bounded fallback scan across `~/.claude/projects/*/<sid>.jsonl` when cwd isn't cached
  try {
    for (const dirName of readdirSync(projectsDir)) {
      const cand = join(projectsDir, dirName, `${sid}.jsonl`);
      if (existsSync(cand)) {
        const safe = validateSafeOutputPath(cand, [projectsDir]);
        if (safe) return safe;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Resolve a local T-Coder relay stream file `~/.tas/relay-streams/<threadId>.ndjson`. */
export function resolveTcoderRelayStreamPath(
  threadId: string,
  tasHome = process.env.TAS_HOME?.trim() || join(homedir(), ".tas"),
): string | null {
  if (!threadId || !/^[a-zA-Z0-9._-]{4,96}$/.test(threadId)) return null;
  const root = join(tasHome, "relay-streams");
  const candidate = resolve(root, `${threadId}.ndjson`);
  return validateSafeOutputPath(candidate, [root]);
}

function parseTimestamp(val: unknown, fallback: number): number {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return val > 1e12 ? val : val * 1000;
  }
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      if (typeof rec.text === "string" && (rec.type === "text" || rec.type === "output_text" || rec.type === "input_text" || !rec.type)) {
        parts.push(rec.text);
      }
    }
  }
  return parts.join("\n").trim();
}

function parseClaudeLine(rawLine: string, fallbackTs: number): Omit<SessionOutputEvent, "seq">[] {
  let ev: any;
  try {
    ev = JSON.parse(rawLine);
  } catch {
    return [];
  }
  if (!ev || typeof ev !== "object") return [];
  if (ev.isSidechain === true) return [];
  const ts = parseTimestamp(ev.timestamp, fallbackTs);
  const type = typeof ev.type === "string" ? ev.type : "";
  const out: Omit<SessionOutputEvent, "seq">[] = [];

  if (type === "user") {
    const content = ev.message?.content;
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "tool_result") {
          const txt = extractTextFromContent(block.content);
          const sc = redactOutputText(txt || (block.is_error ? "工具执行出错" : "完成"), MAX_TOOL_RESULT_CHARS);
          out.push({
            ts,
            kind: "tool_result",
            status: block.is_error ? "error" : "ok",
            text: sc.text,
            ...(sc.redacted ? { redacted: true } : {}),
          });
        } else if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) {
          const sc = redactOutputText(block.text, MAX_EVENT_TEXT_CHARS);
          out.push({ ts, kind: "user", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
        }
      }
    } else if (typeof content === "string" && content.trim()) {
      const sc = redactOutputText(content, MAX_EVENT_TEXT_CHARS);
      out.push({ ts, kind: "user", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
    }
    return out;
  }

  if (type === "assistant") {
    const content = Array.isArray(ev.message?.content) ? ev.message.content : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
        const sc = redactOutputText(block.thinking, 1600);
        out.push({ ts, kind: "thinking", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        let argSummary = "";
        if (block.input && typeof block.input === "object") {
          const inp = block.input as Record<string, unknown>;
          const hint = inp.command ?? inp.file_path ?? inp.path ?? inp.pattern ?? inp.query ?? inp.text ?? "";
          if (typeof hint === "string" && hint.trim()) {
            argSummary = redactOutputText(hint, 240).text;
          }
        }
        out.push({
          ts,
          kind: "tool_call",
          tool: block.name,
          status: "running",
          ...(argSummary ? { text: argSummary } : {}),
        });
      } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
        const sc = redactOutputText(block.text, MAX_EVENT_TEXT_CHARS);
        out.push({ ts, kind: "text", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
      }
    }
    return out;
  }

  if (type === "system" && ev.subtype === "turn_duration") {
    const durationMs = typeof ev.durationMs === "number" ? ev.durationMs : undefined;
    out.push({
      ts,
      kind: "turn_end",
      ...(durationMs !== undefined ? { durationMs } : {}),
      text: durationMs !== undefined ? `本轮耗时 ${(durationMs / 1000).toFixed(1)}s` : "本轮完成",
    });
  }
  return out;
}

function parseCodexLine(rawLine: string, fallbackTs: number): Omit<SessionOutputEvent, "seq">[] {
  let ev: any;
  try {
    ev = JSON.parse(rawLine);
  } catch {
    return [];
  }
  if (!ev || typeof ev !== "object") return [];
  const ts = parseTimestamp(ev.timestamp, fallbackTs);
  const type = typeof ev.type === "string" ? ev.type : "";
  const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
  const pType = typeof payload.type === "string" ? payload.type : "";
  const out: Omit<SessionOutputEvent, "seq">[] = [];

  if (type === "response_item") {
    if (pType === "message") {
      const role = payload.role;
      const txt = extractTextFromContent(payload.content);
      if (!txt) return out;
      const sc = redactOutputText(txt, MAX_EVENT_TEXT_CHARS);
      if (role === "assistant") {
        out.push({ ts, kind: "text", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
      } else if (role === "user") {
        out.push({ ts, kind: "user", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
      }
    } else if (pType === "reasoning") {
      const summary = Array.isArray(payload.summary)
        ? payload.summary.map((s: any) => (typeof s?.text === "string" ? s.text : "")).filter(Boolean).join("\n")
        : "";
      if (summary) {
        const sc = redactOutputText(summary, 1600);
        out.push({ ts, kind: "thinking", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
      }
    } else if (pType === "function_call" || pType === "custom_tool_call" || pType === "local_shell_call") {
      const tool = typeof payload.name === "string" ? payload.name : pType === "local_shell_call" ? "shell" : "tool";
      const rawArgs = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input : "";
      const sc = rawArgs ? redactOutputText(rawArgs, 240) : { text: "", redacted: false };
      out.push({
        ts,
        kind: "tool_call",
        tool,
        status: "running",
        ...(sc.text ? { text: sc.text } : {}),
        ...(sc.redacted ? { redacted: true } : {}),
      });
    } else if (pType === "function_call_output" || pType === "custom_tool_call_output") {
      const rawOut = typeof payload.output === "string" ? payload.output : "";
      const sc = redactOutputText(rawOut || "完成", MAX_TOOL_RESULT_CHARS);
      out.push({
        ts,
        kind: "tool_result",
        status: "ok",
        text: sc.text,
        ...(sc.redacted ? { redacted: true } : {}),
      });
    }
    return out;
  }

  if (type === "event_msg") {
    if (pType === "agent_message" && typeof payload.message === "string" && payload.message.trim()) {
      const sc = redactOutputText(payload.message, MAX_EVENT_TEXT_CHARS);
      out.push({ ts, kind: "text", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
    } else if (pType === "agent_reasoning" && typeof payload.text === "string" && payload.text.trim()) {
      const sc = redactOutputText(payload.text, 1600);
      out.push({ ts, kind: "thinking", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
    } else if (pType === "task_complete" || pType === "turn_aborted") {
      out.push({
        ts,
        kind: "turn_end",
        text: pType === "turn_aborted" ? "本轮已中止" : "本轮完成",
      });
    }
  }
  return out;
}

function parseTcoderLine(rawLine: string, fallbackTs: number): Omit<SessionOutputEvent, "seq">[] {
  let ev: any;
  try {
    ev = JSON.parse(rawLine);
  } catch {
    return [];
  }
  if (!ev || typeof ev !== "object") return [];
  const ts = parseTimestamp(ev.ts ?? ev.timestamp, fallbackTs);
  const type = typeof ev.type === "string" ? ev.type : typeof ev.event === "string" ? ev.event : "";
  const out: Omit<SessionOutputEvent, "seq">[] = [];

  if (type === "turn_started" && typeof ev.prompt === "string" && ev.prompt.trim()) {
    const sc = redactOutputText(ev.prompt, MAX_EVENT_TEXT_CHARS);
    out.push({ ts, kind: "user", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
  } else if (type === "tool_started") {
    const tool = typeof ev.tool === "string" ? ev.tool : typeof ev.name === "string" ? ev.name : "tool";
    const summary = typeof ev.summary === "string" ? redactOutputText(ev.summary, 240).text : "";
    out.push({ ts, kind: "tool_call", tool, status: "running", ...(summary ? { text: summary } : {}) });
  } else if (type === "tool_completed") {
    const tool = typeof ev.tool === "string" ? ev.tool : typeof ev.name === "string" ? ev.name : undefined;
    const summary = typeof ev.summary === "string" ? redactOutputText(ev.summary, MAX_TOOL_RESULT_CHARS).text : "完成";
    out.push({
      ts,
      kind: "tool_result",
      ...(tool ? { tool } : {}),
      status: ev.ok === false || ev.error ? "error" : "ok",
      ...(typeof ev.durationMs === "number" ? { durationMs: ev.durationMs } : {}),
      text: summary,
    });
  } else if (type === "agent_completed" || type === "agent_delta") {
    const txt = typeof ev.text === "string" ? ev.text : typeof ev.delta === "string" ? ev.delta : "";
    if (txt.trim()) {
      const sc = redactOutputText(txt, MAX_EVENT_TEXT_CHARS);
      out.push({ ts, kind: "text", text: sc.text, ...(sc.redacted ? { redacted: true } : {}) });
    }
  } else if (type === "turn_completed") {
    out.push({
      ts,
      kind: "turn_end",
      ...(typeof ev.durationMs === "number" ? { durationMs: ev.durationMs } : {}),
      text: typeof ev.durationMs === "number" ? `本轮耗时 ${(ev.durationMs / 1000).toFixed(1)}s` : "本轮完成",
    });
  }
  return out;
}

/**
 * Incrementally read new structured events from a validated local JSONL/NDJSON output file
 * using byte offsets (`openSync` + `readSync` ONLY — never `readFileSync` on multi-MB logs!).
 *
 * Handles:
 *  - Initial tail read capped at 256KB (drops partial leading line cleanly)
 *  - Incremental chunk read capped at 64KB (stops at last complete `\n` so partial trailing lines are never corrupted)
 *  - File truncation / rotation (`inode` changed or `size < offset`) -> resets cursor with `reset: true`
 *  - Oversized single lines (`> 64KB`, e.g. base64 screenshots) -> safely skipped without OOM
 */
export function readSessionOutputChunk(params: {
  filePath: string;
  source: Exclude<SessionOutputSourceKind, "unsupported">;
  cursor?: string | null;
  limit?: number;
}): SessionOutputReadResult {
  const { filePath, source } = params;
  const maxEvents = Math.max(1, Math.min(200, params.limit ?? 120));
  const prev = decodeOutputCursor(params.cursor);

  let st;
  try {
    st = statSync(filePath);
  } catch {
    return { ok: false, source, cursor: params.cursor || "", hasMore: false, events: [], reason: "输出文件暂不可读" };
  }

  const inode = Number(st.ino) || 0;
  const size = st.size;
  let reset = false;
  let startOffset: number;
  let nextSeq: number;

  if (!prev) {
    startOffset = Math.max(0, size - INITIAL_TAIL_BYTES);
    nextSeq = 0;
  } else if (prev.inode !== inode || size < prev.offset) {
    // Truncated or rotated file -> reset cleanly from tail/start
    reset = true;
    startOffset = Math.max(0, size - INITIAL_TAIL_BYTES);
    nextSeq = 0;
  } else {
    startOffset = prev.offset;
    nextSeq = prev.seq;
  }

  if (startOffset >= size) {
    return {
      ok: true,
      source,
      cursor: encodeOutputCursor({ inode, offset: size, seq: nextSeq }),
      ...(reset ? { reset: true } : {}),
      hasMore: false,
      events: [],
    };
  }

  const maxBytes = prev && !reset ? INCREMENTAL_CHUNK_BYTES : INITIAL_TAIL_BYTES;
  const bytesToRead = Math.min(size - startOffset, maxBytes);
  const buf = Buffer.alloc(bytesToRead);
  const fd = openSync(filePath, "r");
  let actualRead = 0;
  try {
    actualRead = readSync(fd, buf, 0, bytesToRead, startOffset);
  } finally {
    closeSync(fd);
  }

  const slice = buf.subarray(0, actualRead);
  const lastNewline = slice.lastIndexOf(0x0a); // '\n'

  let parseSlice: Buffer;
  let nextOffset: number;
  if (lastNewline === -1) {
    if (actualRead >= MAX_LINE_BYTES) {
      // Single giant line (>64KB, e.g. base64 screenshot) without newline -> skip past it so cursor never stalls!
      return {
        ok: true,
        source,
        cursor: encodeOutputCursor({ inode, offset: startOffset + actualRead, seq: nextSeq }),
        ...(reset ? { reset: true } : {}),
        hasMore: startOffset + actualRead < size,
        events: [],
      };
    }
    // Partial trailing line still being written -> wait for newline on next poll
    return {
      ok: true,
      source,
      cursor: encodeOutputCursor({ inode, offset: startOffset, seq: nextSeq }),
      ...(reset ? { reset: true } : {}),
      hasMore: false,
      events: [],
    };
  } else {
    parseSlice = slice.subarray(0, lastNewline);
    nextOffset = startOffset + lastNewline + 1;
  }

  // If we jumped into the middle of the file on initial tail, discard the first partial line
  if ((!prev || reset) && startOffset > 0) {
    const firstNl = parseSlice.indexOf(0x0a);
    parseSlice = firstNl === -1 ? Buffer.alloc(0) : parseSlice.subarray(firstNl + 1);
  }

  const parser = source === "claude" ? parseClaudeLine : source === "codex" ? parseCodexLine : parseTcoderLine;
  const rawLines = parseSlice.toString("utf-8").split("\n");
  const events: SessionOutputEvent[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (Buffer.byteLength(trimmed, "utf-8") > MAX_LINE_BYTES) {
      // Skip oversized single lines (base64 screenshots / huge binary blobs)
      continue;
    }
    const parsed = parser(trimmed, st.mtimeMs);
    for (const item of parsed) {
      events.push({ seq: ++nextSeq, ...item });
    }
  }

  const trimmedEvents = events.length > maxEvents ? events.slice(-maxEvents) : events;
  return {
    ok: true,
    source,
    cursor: encodeOutputCursor({ inode, offset: nextOffset, seq: nextSeq }),
    ...(reset ? { reset: true } : {}),
    hasMore: nextOffset < size,
    events: trimmedEvents,
  };
}
