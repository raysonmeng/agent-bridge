import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Database } from "bun:sqlite";

const execFileAsync = promisify(execFile);

export interface FocusSessionTarget {
  agentType: string;
  surface: "cli" | "gui";
  displayName?: string;
  pid?: number;
  tty?: string;
  lsAddress?: string;
  conversationId?: string;
  codexThreadId?: string;
  cwd?: string;
  /** Exact Antigravity conversation title when known (from Hub GetConversation/ListConversations). */
  conversationTitle?: string;
}

export interface FocusSessionResult {
  ok: boolean;
  message: string;
  method?: string;
  /** Optional hint when the host app itself lacks a conversation deep-link API (e.g. Antigravity GUI). */
  copiedHint?: string;
}

/** Escape a string safely for AppleScript double-quoted string literals. */
function asQuote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Normalize a TTY name to `/dev/ttysXXX` form (returns null if invalid or `??`). */
export function normalizeTtyPath(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "?" || trimmed === "??") return null;
  const clean = trimmed.startsWith("/dev/") ? trimmed : `/dev/${trimmed}`;
  if (!/^\/dev\/[a-zA-Z0-9/_-]+$/.test(clean)) return null;
  return clean;
}

/**
 * Resolve the visible Ghostty TTY for a Claude `bg-spare` / `bg-pty-host` worker process:
 * When launched under `claude agents` (multiplexer TUI), the worker runs on an internal PTY (`ttys013`),
 * while the user-facing terminal tab belongs to the `claude agents` frontend process whose `daemon run`
 * child carries the same `cwd`!
 */
export function resolveClaudeAgentsHostTty(pid: number, cwd?: string): string | null {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform === "win32") return null;
  try {
    const out = execFileSync("ps", ["-eo", "pid=,ppid=,tty=,command="], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const rows: Array<{ pid: number; ppid: number; tty: string; cmd: string }> = [];
    const byPid = new Map<number, { pid: number; ppid: number; tty: string; cmd: string }>();
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const r = { pid: Number(m[1]), ppid: Number(m[2]), tty: m[3]!, cmd: m[4]! };
      rows.push(r);
      byPid.set(r.pid, r);
    }
    const self = byPid.get(pid);
    if (!self || (!self.cmd.includes("bg-spare") && !self.cmd.includes("bg-pty-host"))) return null;
    // Look for a `claude daemon run` whose `--spawned-by` JSON mentions the same cwd (or unique `claude agents` frontend)
    const agentFrontends = rows.filter((r) => /\bclaude(?:\.exe)?\s+agents(?:\s|$)/.test(r.cmd) && normalizeTtyPath(r.tty));
    if (cwd) {
      for (const r of rows) {
        if (r.cmd.includes("daemon run") && r.cmd.includes(cwd)) {
          const host = byPid.get(r.ppid);
          const tty = host ? normalizeTtyPath(host.tty) : null;
          if (tty) return tty;
        }
      }
    }
    if (agentFrontends.length === 1) {
      return normalizeTtyPath(agentFrontends[0]!.tty);
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Resolve a process's controlling TTY (walking up at most 6 ancestors if the child is detached/subshell). */
export function resolveTtyForPid(pid: number, cwd?: string): string | null {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform === "win32") return null;
  const agentsTty = resolveClaudeAgentsHostTty(pid, cwd);
  if (agentsTty) return agentsTty;
  try {
    const out = execFileSync("ps", ["-eo", "pid=,ppid=,tty="], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const table = new Map<number, { ppid: number; tty: string }>();
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)/.exec(line);
      if (m) table.set(Number(m[1]), { ppid: Number(m[2]), tty: m[3]! });
    }
    let cur = pid;
    for (let depth = 0; depth < 6 && cur > 1; depth++) {
      const row = table.get(cur);
      if (!row) break;
      const tty = normalizeTtyPath(row.tty);
      if (tty) return tty;
      if (row.ppid === cur) break;
      cur = row.ppid;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Resolve the listening PID owning `127.0.0.1:<port>` (used to find standalone `agy` CLI terminal TTY). */
export function resolveListeningPidForAddress(lsAddress?: string): number | null {
  if (!lsAddress || process.platform === "win32") return null;
  const m = /:([0-9]{1,5})$/.exec(lsAddress.trim());
  if (!m?.[1]) return null;
  const port = Number(m[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  try {
    const out = execFileSync("lsof", [`-iTCP:${port}`, "-sTCP:LISTEN", "-t", "-nP"], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const first = Number.parseInt(out.split("\n")[0] ?? "", 10);
    return Number.isInteger(first) && first > 0 ? first : null;
  } catch {
    return null;
  }
}

/**
 * Safely open a Codex SQLite database read-only even when it is in WAL mode without a `-shm` file
 * (plain `{ readonly: true }` throws `SQLITE_CANTOPEN` in that case; falling back to
 * `file:<path>?mode=ro&immutable=1` succeeds cleanly!).
 */
export function openSqliteReadonlySafe(filePath: string): Database {
  try {
    const db = new Database(filePath, { readonly: true });
    // Touch sqlite_master once to surface WAL-without-SHM SQLITE_CANTOPEN immediately
    db.query("SELECT 1").get();
    return db;
  } catch {
    return new Database(`file:${filePath}?mode=ro&immutable=1`, { readonly: true });
  }
}

/** Look up `cwd` and `title` of a Codex thread from `~/.codex/state_*.sqlite` (read-only). */
function lookupCodexThreadMeta(threadId?: string): { cwd?: string; title?: string } | null {
  if (!threadId) return null;
  try {
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    if (!existsSync(codexHome)) return null;
    const files = readdirSync(codexHome)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => (Number.parseInt(b.slice(6, -7), 10) || 0) - (Number.parseInt(a.slice(6, -7), 10) || 0));
    for (const f of files) {
      let db: Database | null = null;
      try {
        db = openSqliteReadonlySafe(join(codexHome, f));
        const row = db
          .query<{ cwd?: string; title?: string }, [string]>("SELECT cwd, title FROM threads WHERE id = ? LIMIT 1")
          .get(threadId);
        if (row) return row;
      } catch {
        /* try next */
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

/**
 * Find the live TTY of a standalone `agy` CLI process that currently holds open
 * `~/.gemini/antigravity-cli/conversations/<conversationId>.db*` (via `lsof`).
 * Allows jumping to sleeping/restored `agy` CLI room peers even before they send a new command!
 */
function resolveAgyCliTtyByConversationId(conversationId?: string): string | null {
  if (!conversationId || process.platform === "win32") return null;
  if (!/^[0-9a-f-]{16,64}$/i.test(conversationId)) return null;
  const base = join(homedir(), ".gemini", "antigravity-cli", "conversations", `${conversationId}.db`);
  for (const candidate of [base, `${base}-wal`, `${base}-shm`]) {
    if (!existsSync(candidate)) continue;
    try {
      const out = execFileSync("lsof", ["-t", candidate], {
        encoding: "utf-8",
        timeout: 900,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      for (const pidLine of out.split("\n")) {
        const pid = Number.parseInt(pidLine.trim(), 10);
        if (!Number.isInteger(pid) || pid <= 0) continue;
        const tty = resolveTtyForPid(pid);
        if (tty) return tty;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Find a live `codex` CLI process on a TTY matching `cwd` (best-effort when `codex-queue:*` hasn't reported TTY yet). */
function resolveCodexCliTtyByCwd(cwd?: string): string | null {
  if (!cwd || process.platform === "win32") return null;
  try {
    const out = execFileSync("ps", ["-eo", "pid=,tty=,command="], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const candidates: Array<{ pid: number; tty: string }> = [];
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(ttys\d+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const cmd = m[3]!.trim();
      if (/^(?:\/\S+\/)?codex(?:\s|$)/.test(cmd) && !cmd.includes("ChatGPT.app") && !cmd.includes("app-server")) {
        candidates.push({ pid: Number(m[1]), tty: `/dev/${m[2]}` });
      }
    }
    for (const c of candidates) {
      try {
        const lsofOut = execFileSync("lsof", ["-a", "-p", String(c.pid), "-d", "cwd", "-Fn"], {
          encoding: "utf-8",
          timeout: 800,
          stdio: ["ignore", "pipe", "ignore"],
        });
        const pLine = lsofOut.split("\n").find((l) => l.startsWith("n"));
        const procCwd = pLine ? pLine.slice(1).trim() : "";
        if (procCwd === cwd) return c.tty;
      } catch {
        /* ignore */
      }
    }
    // If only 1 interactive Codex CLI process is running on the whole machine, match it cleanly
    if (candidates.length === 1) return candidates[0]!.tty;
  } catch {
    /* ignore */
  }
  return null;
}

interface GhosttyTabEntry {
  winId: string;
  tabId: string;
  tabIndex: number;
  tabCount: number;
  tabName: string;
  termId: string;
  tty: string;
  cwd: string;
}

async function listGhosttyTerminals(): Promise<GhosttyTabEntry[]> {
  if (process.platform !== "darwin") return [];
  const script = [
    'if application "Ghostty" is running then',
    '  tell application "Ghostty"',
    "    set sep to ASCII character 31",
    '    set out to ""',
    "    repeat with w in windows",
    "      set wid to id of w as text",
    "      set tcnt to count of tabs of w",
    "      repeat with t in tabs of w",
    "        set tid to id of t as text",
    "        set tidx to index of t as text",
    "        set tname to name of t as text",
    "        repeat with term in terminals of t",
    '          set ttty to ""',
    '          set tcwd to ""',
    "          try",
    "            set ttty to tty of term as text",
    "          end try",
    "          try",
    "            set tcwd to working directory of term as text",
    "          end try",
    "          set termId to id of term as text",
    "          set out to out & wid & sep & tid & sep & tidx & sep & (tcnt as text) & sep & tname & sep & termId & sep & ttty & sep & tcwd & linefeed",
    "        end repeat",
    "      end repeat",
    "    end repeat",
    "    return out",
    "  end tell",
    "end if",
    'return ""',
  ].join("\n");
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 6_000 });
    const rows: GhosttyTabEntry[] = [];
    for (const line of stdout.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("\x1f");
      if (parts.length < 7) continue;
      rows.push({
        winId: parts[0]!,
        tabId: parts[1]!,
        tabIndex: Number.parseInt(parts[2]!, 10) || 1,
        tabCount: Number.parseInt(parts[3]!, 10) || 1,
        tabName: parts[4] ?? "",
        termId: parts[5]!,
        tty: parts[6] ?? "",
        cwd: parts[7] ?? "",
      });
    }
    return rows;
  } catch {
    return [];
  }
}

/**
 * Focus an exact Ghostty window + tab + split terminal by explicit IDs!
 * CRITICAL ordering:
 *  1. `activate` FIRST to bring Ghostty app forward (never at the end, which can re-raise the previous window!).
 *  2. `select tab (tab id <tid> of window id <wid>)` using explicit IDs (not loop iterator refs).
 *  3. `activate window (window id <wid>)` to raise the exact target window above all sibling Ghostty windows.
 *  4. `focus (terminal id <termId> of t)` to place cursor focus inside the exact tab/split pane.
 */
async function focusExactGhosttyEntry(entry: GhosttyTabEntry): Promise<boolean> {
  const script = [
    'tell application "Ghostty"',
    "  activate",
    `  set w to window id ${asQuote(entry.winId)}`,
    `  set t to tab id ${asQuote(entry.tabId)} of w`,
    "  select tab t",
    "  activate window w",
    `  focus (terminal id ${asQuote(entry.termId)} of t)`,
    '  return "OK"',
    "end tell",
  ].join("\n");
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 6_000 });
    return stdout.trim() === "OK";
  } catch {
    return false;
  }
}

/**
 * Single-shot early-exit Ghostty focus script:
 * Finds the matching terminal by exact TTY (preferred) or tab title substring,
 * then IMMEDIATELY activates Ghostty, selects the exact tab by explicit ID, raises
 * its window, and focuses the exact terminal surface — in ONE AppleScript round-trip!
 */
async function focusGhosttyTab(opts: {
  tty?: string | null;
  titleHint?: string;
  cwd?: string;
  agentType?: string;
}): Promise<string | null> {
  if (process.platform !== "darwin") return null;

  // 1. Single-shot exact TTY match (fast early exit, handles multi-tab & split panes!)
  if (opts.tty) {
    const script = [
      'if application "Ghostty" is running then',
      '  tell application "Ghostty"',
      "    repeat with w in windows",
      "      repeat with t in tabs of w",
      "        repeat with term in terminals of t",
      '          set ttty to ""',
      "          try",
      "            set ttty to tty of term as text",
      "          end try",
      `          if ttty is ${asQuote(opts.tty)} then`,
      "            set wid to id of w as text",
      "            set tid to id of t as text",
      "            set termId to id of term as text",
      "            set tname to name of t as text",
      "            set tidx to index of t as text",
      "            set tcnt to (count of tabs of w) as text",
      "            activate",
      "            set targetWin to window id wid",
      "            set targetTab to tab id tid of targetWin",
      "            select tab targetTab",
      "            activate window targetWin",
      "            focus (terminal id termId of targetTab)",
      '            return tname & (ASCII character 31) & tidx & (ASCII character 31) & tcnt',
      "          end if",
      "        end repeat",
      "      end repeat",
      "    end repeat",
      "  end tell",
      "end if",
      'return ""',
    ].join("\n");
    try {
      const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 6_000 });
      const raw = stdout.trim();
      if (raw) {
        const [tname, tidx, tcnt] = raw.split("\x1f");
        const tabNote = Number(tcnt) > 1 ? ` [第 ${tidx}/${tcnt} 标签]` : "";
        return `Ghostty「${tname || "终端"}」${tabNote} (${opts.tty.replace(/^\/dev\//, "")})`;
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Single-shot tab title substring fallback
  if (opts.titleHint) {
    const cleanTitle = opts.titleHint
      .replace(/^#\d+\s+/, "")
      .replace(/^Claude·|^Codex·|^Agy·|^Agy-CLI·/i, "")
      .replace(/\s+#\d+$/, "")
      .trim();
    if (cleanTitle.length >= 2) {
      const script = [
        'if application "Ghostty" is running then',
        '  tell application "Ghostty"',
        "    repeat with w in windows",
        "      repeat with t in tabs of w",
        "        set tname to name of t as text",
        `        if tname contains ${asQuote(cleanTitle)} then`,
        "          set wid to id of w as text",
        "          set tid to id of t as text",
        "          set tidx to index of t as text",
        "          set tcnt to (count of tabs of w) as text",
        "          activate",
        "          set targetWin to window id wid",
        "          set targetTab to tab id tid of targetWin",
        "          select tab targetTab",
        "          activate window targetWin",
        "          focus (focused terminal of targetTab)",
        '          return tname & (ASCII character 31) & tidx & (ASCII character 31) & tcnt',
        "        end if",
        "      end repeat",
        "    end repeat",
        "  end tell",
        "end if",
        'return ""',
      ].join("\n");
      try {
        const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 6_000 });
        const raw = stdout.trim();
        if (raw) {
          const [tname, tidx, tcnt] = raw.split("\x1f");
          const tabNote = Number(tcnt) > 1 ? ` [第 ${tidx}/${tcnt} 标签]` : "";
          return `Ghostty「${tname || "终端"}」${tabNote}`;
        }
      } catch {
        /* ignore */
      }
    }
  }

  // 3. Unique working-directory match fallback
  if (opts.cwd) {
    const entries = await listGhosttyTerminals();
    const cwdMatches = entries.filter((e) => e.cwd === opts.cwd);
    if (cwdMatches.length === 1) {
      const matched = cwdMatches[0]!;
      const ok = await focusExactGhosttyEntry(matched);
      if (ok) {
        const tabNote = matched.tabCount > 1 ? ` [第 ${matched.tabIndex}/${matched.tabCount} 标签]` : "";
        return `Ghostty「${matched.tabName || "终端"}」${tabNote}`;
      }
    }
  }

  return null;
}

/** Try to focus an iTerm2 or Apple Terminal tab matching exact TTY on macOS. */
async function focusOtherMacTerminal(tty: string): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  // iTerm2
  try {
    const script = [
      'if application "iTerm2" is running then',
      '  tell application "iTerm2"',
      "    activate",
      "    repeat with w in windows",
      "      repeat with t in tabs of w",
      "        repeat with s in sessions of t",
      `          if (tty of s as text) is ${asQuote(tty)} then`,
      "            select t",
      "            select s",
      "            select w",
      '            return "iTerm2"',
      "          end if",
      "        end repeat",
      "      end repeat",
      "    end repeat",
      "  end tell",
      "end if",
      'return ""',
    ].join("\n");
    const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 1_500 });
    if (stdout.trim()) return `iTerm2 (${tty.replace(/^\/dev\//, "")})`;
  } catch {
    /* ignore */
  }
  // Apple Terminal.app
  try {
    const script = [
      'if application "Terminal" is running then',
      '  tell application "Terminal"',
      "    activate",
      "    repeat with w in windows",
      "      repeat with t in tabs of w",
      `        if (tty of t as text) is ${asQuote(tty)} then`,
      "          set selected of t to true",
      "          set index of w to 1",
      '          return "Terminal"',
      "        end if",
      "      end repeat",
      "    end repeat",
      "  end tell",
      "end if",
      'return ""',
    ].join("\n");
    const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 1_500 });
    if (stdout.trim()) return `Terminal (${tty.replace(/^\/dev\//, "")})`;
  } catch {
    /* ignore */
  }
  return null;
}

/** Copy a short search keyword to macOS clipboard (best-effort) so user can Cmd+K/Cmd+V in apps lacking conversation deep-links. */
function copyToClipboardBestEffort(text: string): boolean {
  if (!text || process.platform !== "darwin") return false;
  try {
    execFileSync("pbcopy", [], { input: text, timeout: 600, stdio: ["pipe", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a standalone `agy` CLI process's active `(conversationId, lsAddress, csrfToken)`
 * so the gateway can join it into a room IN THE BACKGROUND (even while it is busy!) without
 * typing anything into its terminal!
 */
export function resolveStandaloneAgyCliContext(pid: number): {
  conversationId: string;
  lsAddress: string;
  csrfToken: string;
} | null {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform === "win32") return null;
  const agyCliHome = join(homedir(), ".gemini", "antigravity-cli");
  const daemonDir = join(agyCliHome, "daemon");
  if (!existsSync(daemonDir)) return null;

  let httpPort = 0;
  let csrfToken = "";
  try {
    for (const f of readdirSync(daemonDir).filter((x) => x.startsWith("cli_") && x.endsWith(".json"))) {
      try {
        const raw = JSON.parse(readFileSync(join(daemonDir, f), "utf-8")) as {
          pid?: number;
          httpPort?: number;
          csrfToken?: string;
        };
        if (raw.pid === pid && typeof raw.httpPort === "number" && raw.httpPort > 0 && raw.csrfToken) {
          httpPort = raw.httpPort;
          csrfToken = raw.csrfToken;
          break;
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    return null;
  }
  if (!httpPort || !csrfToken) return null;

  // Find this PID's active conversationId via its open conversation `.db` or `log/cli-*.log`
  let conversationId = "";
  try {
    const lo = execFileSync("lsof", ["-p", String(pid), "-Fn"], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const uuidRe = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
    for (const line of lo.split("\n")) {
      if (line.includes("/antigravity-cli/conversations/") && line.endsWith(".db")) {
        const m = uuidRe.exec(line);
        if (m?.[1]) {
          conversationId = m[1];
          break;
        }
      }
    }
    if (!conversationId) {
      const logLine = lo
        .split("\n")
        .find((l) => l.includes("/antigravity-cli/log/cli-") && l.endsWith(".log"));
      const logPath = logLine ? logLine.slice(1).trim() : "";
      if (logPath && existsSync(logPath)) {
        const txt = readFileSync(logPath, "utf-8");
        const tail = txt.slice(-65_536);
        const matches = [...tail.matchAll(/conversation\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)];
        if (matches.length > 0) {
          conversationId = matches[matches.length - 1]![1]!;
        }
      }
    }
  } catch {
    /* ignore */
  }
  if (!conversationId) return null;
  return { conversationId, lsAddress: `127.0.0.1:${httpPort}`, csrfToken };
}

/**
 * Resolve a standalone `codex` CLI process's latest `threadId` from its `cwd` + `~/.codex/state_*.sqlite`
 * so the gateway can join it into a room IN THE BACKGROUND via `codex queue` even while it is busy!
 */
export function resolveStandaloneCodexCliThreadId(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform === "win32") return null;
  let cwd = "";
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      encoding: "utf-8",
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const line = out.split("\n").find((l) => l.startsWith("n"));
    if (line) cwd = line.slice(1).trim();
  } catch {
    return null;
  }
  if (!cwd) return null;
  try {
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    if (!existsSync(codexHome)) return null;
    const files = readdirSync(codexHome)
      .filter((f) => /^state_\d+\.sqlite$/.test(f))
      .sort((a, b) => (Number.parseInt(b.slice(6, -7), 10) || 0) - (Number.parseInt(a.slice(6, -7), 10) || 0));
    for (const f of files) {
      let db: Database | null = null;
      try {
        db = openSqliteReadonlySafe(join(codexHome, f));
        const row = db
          .query<{ id?: string }, [string]>(
            "SELECT id FROM threads WHERE cwd = ? AND (source IS NULL OR source NOT LIKE '%subagent%') ORDER BY updated_at DESC LIMIT 1",
          )
          .get(cwd);
        if (row?.id && /^[0-9a-f-]{16,64}$/i.test(row.id)) return row.id;
      } catch {
        /* try next */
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

/**
 * Send a join command (`/abg join <room>` or `$abg join <room>`) directly into an interactive
 * Ghostty terminal tab matching exact TTY (used when dragging a standalone CLI solo into a room).
 * Does NOT steal window focus; strictly validates TTY path and room name.
 */
export async function sendJoinCommandToGhosttyTty(opts: {
  tty?: string;
  pid?: number;
  agentType: string;
  roomId: string;
}): Promise<FocusSessionResult> {
  if (process.platform !== "darwin") {
    return { ok: false, message: "当前平台暂不支持向独立终端注入加房指令，请在该终端手动输入 /abg join " + opts.roomId };
  }
  if (!/^[a-zA-Z0-9._\u4e00-\u9fa5-]{1,48}$/.test(opts.roomId)) {
    return { ok: false, message: "房间名不合法" };
  }
  let tty = normalizeTtyPath(opts.tty);
  if (!tty && opts.pid) tty = resolveTtyForPid(opts.pid);
  if (!tty) {
    return { ok: false, message: "该无头后台进程没有交互式终端，无法直接拉入房间" };
  }
  const cmdText =
    opts.agentType === "codex" || opts.agentType === "tcoder"
      ? `$abg join ${opts.roomId}`
      : `/abg join ${opts.roomId}`;
  const script = [
    'if application "Ghostty" is running then',
    '  tell application "Ghostty"',
    "    repeat with w in windows",
    "      repeat with t in tabs of w",
    "        repeat with term in terminals of t",
    '          set ttty to ""',
    "          try",
    "            set ttty to tty of term as text",
    "          end try",
    `          if ttty is ${asQuote(tty)} then`,
    `            input text ${asQuote(cmdText)} to term`,
    '            send key "enter" to term',
    "            return name of t as text",
    "          end if",
    "        end repeat",
    "      end repeat",
    "    end repeat",
    "  end tell",
    "end if",
    'return ""',
  ].join("\n");
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 6_000 });
    const tabName = stdout.trim();
    if (tabName) {
      return {
        ok: true,
        method: "ghostty-tty-join",
        message: `已向终端「${tabName}」发送 ${cmdText}，数秒内将自动入房`,
      };
    }
    return { ok: false, message: `未在 Ghostty 中找到对应终端 (${tty.replace(/^\/dev\//, "")})` };
  } catch {
    return { ok: false, message: `向终端发送加房指令失败，请手动输入 ${cmdText}` };
  }
}

/**
 * Focus / jump to the EXACT native session, conversation, or terminal tab owning a local AgentBridge session.
 * Purely local UI navigation: never invokes any model or sends any message!
 */
export async function focusLocalSessionWindow(target: FocusSessionTarget): Promise<FocusSessionResult> {
  // 1. Codex Desktop GUI -> native foreground `codex://threads/<threadId>` deep link (jumps directly to the exact thread!)
  if (target.agentType === "codex" && target.surface === "gui" && target.codexThreadId) {
    const tid = target.codexThreadId.trim();
    if (/^[0-9a-f-]{16,64}$/i.test(tid)) {
      const url = `codex://threads/${tid}`;
      if (process.platform === "darwin") {
        try {
          await execFileAsync("open", [url], { timeout: 3_000 });
          return { ok: true, message: `已精确定位到 Codex Desktop 会话 (${tid.slice(0, 8)})`, method: "codex-deeplink" };
        } catch {
          return { ok: false, message: `Codex Desktop 深链打开失败 (${tid.slice(0, 8)})，请确认 ChatGPT/Codex 应用正在运行` };
        }
      } else if (process.platform === "win32") {
        try {
          await execFileAsync("cmd.exe", ["/c", "start", "", url], { timeout: 3_000 });
          return { ok: true, message: `已精确定位到 Codex Desktop 会话 (${tid.slice(0, 8)})`, method: "codex-deeplink" };
        } catch {
          return { ok: false, message: `Codex Desktop 深链打开失败 (${tid.slice(0, 8)})` };
        }
      }
    }
  }

  // 2. CLI sessions (Claude, Codex CLI, standalone `agy` CLI): resolve exact TTY -> switch to exact Ghostty/iTerm2/Terminal tab!
  let tty = normalizeTtyPath(target.tty);
  let effectiveCwd = target.cwd;
  let effectiveTitle = target.displayName;

  if (!tty && target.pid) {
    tty = resolveTtyForPid(target.pid, target.cwd);
  }
  if (!tty && target.lsAddress && target.surface === "cli") {
    const listenPid = resolveListeningPidForAddress(target.lsAddress);
    if (listenPid) tty = resolveTtyForPid(listenPid);
  }
  if (!tty && target.agentType === "agy" && target.conversationId) {
    tty = resolveAgyCliTtyByConversationId(target.conversationId);
  }
  if (!tty && target.agentType === "codex" && target.surface === "cli" && target.codexThreadId) {
    const meta = lookupCodexThreadMeta(target.codexThreadId);
    if (meta?.cwd) effectiveCwd = effectiveCwd || meta.cwd;
    if (meta?.title) effectiveTitle = effectiveTitle || meta.title;
    tty = resolveCodexCliTtyByCwd(effectiveCwd);
  }

  if (tty || target.surface === "cli") {
    const gh = await focusGhosttyTab({
      tty,
      titleHint: effectiveTitle,
      cwd: effectiveCwd,
      agentType: target.agentType,
    });
    if (gh) {
      return { ok: true, message: `已精确定位到 ${gh}`, method: "ghostty-tab" };
    }
    if (tty) {
      const other = await focusOtherMacTerminal(tty);
      if (other) {
        return { ok: true, message: `已精确定位到 ${other}`, method: "mac-terminal" };
      }
      // Honest diagnostic for headless/background PTY sessions (e.g., Claude `bg-pty-host` daemon without a visible terminal tab!)
      return {
        ok: false,
        message: `该会话运行在后台无界面终端 (${tty.replace(/^\/dev\//, "")})，不在任何可见 Ghostty/iTerm2/Terminal 标签页中`,
      };
    }
    return {
      ok: false,
      message: "未匹配到该 CLI 会话的终端标签页（可能尚未在终端里执行过新命令，或终端标签已关闭）",
    };
  }

  // 3. Antigravity GUI:
  //    First check if this AGY peer is actually a standalone `agy` CLI sitting in a Ghostty tab (exact title match).
  if (target.agentType === "agy" && target.surface === "gui") {
    if (target.displayName) {
      const ghFallback = await focusGhosttyTab({ titleHint: target.displayName });
      if (ghFallback) {
        return { ok: true, message: `已精确定位到 ${ghFallback}`, method: "ghostty-tab-title" };
      }
    }
    // IMPORTANT HONEST LIMITATION:
    // Antigravity.app (v2.41) registers `antigravity://` only for `open?prompt=`, `plugin`, and `teleport/ai_studio` —
    // it does NOT expose a `conversationId` deep-link API to switch directly to an existing conversation inside the app.
    // So we bring Antigravity.app forward AND copy the exact conversation title to clipboard so the user can jump in 1 keystroke!
    if (process.platform === "darwin") {
      try {
        await execFileAsync("open", ["-a", "Antigravity"], { timeout: 2_500 });
        const searchTitle = (target.conversationTitle || target.displayName || "").replace(/^#\d+\s+/, "").trim();
        const copied = searchTitle ? copyToClipboardBestEffort(searchTitle) : false;
        const shortCid = target.conversationId ? target.conversationId.slice(0, 8) : "";
        return {
          ok: true,
          method: "open-antigravity-app",
          ...(copied ? { copiedHint: searchTitle } : {}),
          message: copied
            ? `已切到 Antigravity 窗口（Antigravity 客户端暂未开放按会话 ID 直达的深链，已为你复制会话名「${searchTitle}」到剪贴板，Cmd+K 粘贴即可直达）`
            : `已切到 Antigravity 窗口（Antigravity 客户端暂未开放会话直达深链，会话 ID: ${shortCid || "未知"}）`,
        };
      } catch {
        return { ok: false, message: "未找到本机 Antigravity 应用窗口" };
      }
    }
  }

  return {
    ok: false,
    message: "未找到该会话对应的活跃本机窗口或终端标签（窗口可能已关闭）",
  };
}
