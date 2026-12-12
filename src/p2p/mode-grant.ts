import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { StateDirResolver } from "../state-dir";
import { normalizeRoomName, sanitizeInline } from "./protocol";
import {
  initialPolicyRequiresGrant,
  type InitialRoomPolicy,
  type SessionAuthMode,
  type WakeScope,
} from "./session-policy";

export interface ModeCommandGrant {
  id: string;
  action: "silent" | "mention" | "watch" | "unwatch" | "observe" | "local-trust" | "trust" | "untrust" | "full-trust";
  peerId?: string;
  peers?: string[];
  wakeScope?: WakeScope;
  issuedAt: number;
  cwd: string;
  sessionId?: string;
}

export interface JoinPolicyGrant {
  id: string;
  kind: "join";
  expectedRoom: string;
  policy: InitialRoomPolicy;
  issuedAt: number;
  cwd: string;
  sessionId?: string;
}

const MODE_GRANT_TTL_MS = 30_000;
const JOIN_GRANT_TTL_MS = 120_000;
const MAX_POLICY_PEERS = 32;

/**
 * Shared sandbox-friendly temp root for P2P runtime metadata (`/tmp/abg-p2p-<uid>` on POSIX).
 * Using `/tmp` avoids macOS Seatbelt `EPERM` errors on `~/Library/Application Support/...`
 * when agents inspect session/room metadata from standard sandboxed shells.
 */
export function p2pRuntimeRoot(): string {
  const override = process.env.AGENTBRIDGE_P2P_RUNTIME_ROOT?.trim();
  if (override) return override;
  if (process.platform === "win32") {
    return join(tmpdir(), "abg-p2p");
  }
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "user";
  return `/tmp/abg-p2p-${uid}`;
}

export interface LocalMachineSecretOptions {
  /** Persistent state directory for `local-machine-secret` (defaults to `StateDirResolver.platformBaseDir()`). */
  stateDir?: string;
  /** Legacy/ephemeral runtime root (`/tmp/abg-p2p-<uid>`) checked for seamless transition with older running sessions. */
  runtimeRoot?: string;
}

function readSecretFile(file: string): string | null {
  if (!existsSync(file)) return null;
  try {
    const val = readFileSync(file, "utf-8").trim();
    return val.length >= 32 ? val : null;
  } catch {
    return null;
  }
}

function writeSecretFileAtomic(dir: string, file: string, secret: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore */
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = readSecretFile(file);
    if (existing) return existing;
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        writeFileSync(fd, secret, { encoding: "utf-8" });
      } finally {
        closeSync(fd);
      }
      try {
        chmodSync(file, 0o600);
      } catch {
        /* ignore */
      }
      return secret;
    } catch (err: any) {
      if (err?.code === "EEXIST") continue;
      // Fallback for unusual filesystems: direct write
      writeFileSync(file, secret, { encoding: "utf-8", mode: 0o600 });
      try {
        chmodSync(file, 0o600);
      } catch {
        /* ignore */
      }
      return secret;
    }
  }
  return readSecretFile(file) ?? secret;
}

function resolvePersistentSecretDir(opts?: string | LocalMachineSecretOptions): string {
  if (typeof opts === "object" && opts?.stateDir) return opts.stateDir;
  const override = process.env.AGENTBRIDGE_P2P_MACHINE_DIR?.trim();
  if (override) return override;
  return StateDirResolver.platformBaseDir();
}

function resolveLegacyRuntimeRoot(opts?: string | LocalMachineSecretOptions): string {
  if (typeof opts === "string" && opts.trim()) return opts.trim();
  if (typeof opts === "object" && opts?.runtimeRoot) return opts.runtimeRoot;
  return p2pRuntimeRoot();
}

export function localMachineSecretPath(dir = resolvePersistentSecretDir()): string {
  return join(dir, "local-machine-secret");
}

export function legacyLocalMachineSecretPath(runtimeRoot = p2pRuntimeRoot()): string {
  return join(runtimeRoot, "local-machine-secret");
}

/**
 * Return (creating atomically with O_EXCL | 0600 if absent) this OS user's persistent
 * per-machine secret under `StateDirResolver.platformBaseDir()/local-machine-secret`
 * (or the explicit `stateDir` override).
 *
 * Transition compatibility:
 * - If the persistent secret does not yet exist while the legacy `/tmp/abg-p2p-<uid>/local-machine-secret`
 *   exists (from already-running older sessions), migrate that secret into the persistent path so old
 *   and new sessions share the same `localProof` key without interruption.
 * - If the persistent file cannot be written (e.g. restricted sandbox where only `/tmp` is writable),
 *   fall back cleanly to the legacy runtime root path.
 * - Accepts a string `runtimeRoot` argument for backwards compatibility with existing callers.
 */
export function ensureLocalMachineSecret(opts?: string | LocalMachineSecretOptions): string {
  const persistentDir = resolvePersistentSecretDir(opts);
  const persistentFile = localMachineSecretPath(persistentDir);
  const legacyRoot = resolveLegacyRuntimeRoot(opts);
  const legacyFile = legacyLocalMachineSecretPath(legacyRoot);

  // 1. Prefer existing persistent secret
  const existingPersistent = readSecretFile(persistentFile);
  if (existingPersistent) return existingPersistent;

  // 2. Transition migration: adopt legacy /tmp secret if present so long-lived older sessions keep matching
  const existingLegacy = legacyFile !== persistentFile ? readSecretFile(legacyFile) : null;
  const candidate = existingLegacy ?? randomBytes(32).toString("hex");

  try {
    return writeSecretFileAtomic(persistentDir, persistentFile, candidate);
  } catch {
    // Fallback for sandboxed environments where persistent stateDir is not writable
    return writeSecretFileAtomic(legacyRoot, legacyFile, candidate);
  }
}

/**
 * Read all valid on-disk `local-machine-secret` candidates (persistent stateDir first,
 * then legacy `/tmp/abg-p2p-<uid>/local-machine-secret` if distinct). Used to retry
 * `localProof` verification dynamically without restarting long-lived sessions when the
 * secret file is recreated or migrated at runtime.
 */
export function readLocalMachineSecretCandidates(opts?: string | LocalMachineSecretOptions): string[] {
  const out: string[] = [];
  const persistentFile = localMachineSecretPath(resolvePersistentSecretDir(opts));
  const legacyFile = legacyLocalMachineSecretPath(resolveLegacyRuntimeRoot(opts));
  const p = readSecretFile(persistentFile);
  if (p) out.push(p);
  if (legacyFile !== persistentFile) {
    const l = readSecretFile(legacyFile);
    if (l && !out.includes(l)) out.push(l);
  }
  return out;
}

/**
 * Parse a human-typed `/abg mode ...` or `/agentbridge:abg mode ...` command.
 * Returns null if the prompt is not a mode command.
 */
export function parseHumanModeCommand(prompt: string): Omit<ModeCommandGrant, "id" | "issuedAt" | "cwd"> | null {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\s+mode(?:\s+(.*))?$/i.exec(trimmed);
  if (!m) return null;
  const rest = (m[1] ?? "").trim();
  if (!rest) return null;
  const rawParts = rest.split(/\s+/);
  let wakeScope: WakeScope | undefined;
  const parts: string[] = [];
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
  const sub = parts[0]!.toLowerCase();
  if (sub === "silent") return { action: "silent" };
  if (sub === "mention") return { action: "mention" };
  if (sub === "observe") {
    const peers = parts.slice(1).join(",").split(",").map((s) => s.trim()).filter(Boolean);
    return { action: "observe", ...(peers.length > 0 ? { peers } : {}), ...(wakeScope ? { wakeScope } : {}) };
  }
  if (sub === "local-trust" || sub === "local") {
    return { action: "local-trust", ...(wakeScope ? { wakeScope } : {}) };
  }
  if (sub === "full-trust") return { action: "full-trust", ...(wakeScope ? { wakeScope } : {}) };
  if (sub === "watch" && parts[1]) return { action: "watch", peerId: parts[1], ...(wakeScope ? { wakeScope } : {}) };
  if (sub === "unwatch" && parts[1]) return { action: "unwatch", peerId: parts[1] };
  if (sub === "trust" && parts[1]) return { action: "trust", peerId: parts[1], ...(wakeScope ? { wakeScope } : {}) };
  if (sub === "untrust" && parts[1]) return { action: "untrust", peerId: parts[1] };
  return null;
}

export interface ParsedJoinCliArgs {
  room: string;
  key?: string;
  keyStdin: boolean;
  isPublic: boolean;
  peer?: string;
  name?: string;
  role?: string;
  notify?: string[];
  leader?: boolean;
  initialPolicy?: InitialRoomPolicy;
}

function splitPeerIdList(raw: string, out: Set<string>, flagName: string): void {
  const items = raw
    .split(",")
    .map((s) => sanitizeInline(s, 120))
    .filter(Boolean);
  if (items.length === 0) {
    throw new Error(`${flagName} 需要至少一个有效的 peerId`);
  }
  for (const id of items) {
    if (out.size >= MAX_POLICY_PEERS && !out.has(id)) {
      throw new Error(`${flagName} 最多指定 ${MAX_POLICY_PEERS} 个 peerId`);
    }
    out.add(id);
  }
}

/**
 * Strictly parse `join` CLI arguments, merging and validating receive/trust flags.
 * Throws loudly on unknown flags or conflicting policy combinations (never silently downgrades).
 */
export function parseJoinCliArgs(args: string[]): ParsedJoinCliArgs {
  let room = "";
  let key: string | undefined;
  let keyStdin = false;
  let isPublic = false;
  let peer: string | undefined;
  let name: string | undefined;
  let role: string | undefined;
  let leader = false;
  const notifySet = new Set<string>();

  let explicitMode: SessionAuthMode | undefined;
  let explicitWakeScope: WakeScope | undefined;
  const watchedSet = new Set<string>();
  const trustedSet = new Set<string>();

  const setExclusiveMode = (next: SessionAuthMode) => {
    if (explicitMode && explicitMode !== next) {
      throw new Error(`参数冲突：不能同时指定 ${explicitMode} 和 ${next}`);
    }
    explicitMode = next;
  };

  const setExclusiveWakeScope = (next: WakeScope) => {
    if (explicitWakeScope && explicitWakeScope !== next) {
      throw new Error("参数冲突：不能同时指定 --all 和 --mention-only");
    }
    explicitWakeScope = next;
  };

  const requireValue = (flag: string, val: string | undefined): string => {
    if (!val || val.startsWith("-")) {
      throw new Error(`参数 ${flag} 缺少取值`);
    }
    return val;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--key") key = requireValue("--key", args[++i]);
    else if (a.startsWith("--key=")) key = requireValue("--key", a.slice("--key=".length));
    else if (a === "--key-stdin") keyStdin = true;
    else if (a === "--public") isPublic = true;
    else if (a === "--lock") isPublic = false;
    else if (a === "--peer") peer = requireValue("--peer", args[++i]);
    else if (a.startsWith("--peer=")) peer = requireValue("--peer", a.slice("--peer=".length));
    else if (a === "--name") name = requireValue("--name", args[++i]);
    else if (a.startsWith("--name=")) name = requireValue("--name", a.slice("--name=".length));
    else if (a === "--role") role = requireValue("--role", args[++i]);
    else if (a.startsWith("--role=")) role = requireValue("--role", a.slice("--role=".length));
    else if (a === "--leader") leader = true;
    else if (a === "--notify") {
      splitPeerIdList(requireValue("--notify", args[++i]), notifySet, "--notify");
    } else if (a.startsWith("--notify=")) {
      splitPeerIdList(requireValue("--notify", a.slice("--notify=".length)), notifySet, "--notify");
    }
    else if (a === "--full-trust") setExclusiveMode("full-trust");
    else if (a === "--local-trust" || a === "--local") setExclusiveMode("local-trust");
    else if (a === "--observe") setExclusiveMode("observe");
    else if (a === "--mention") setExclusiveMode("mention");
    else if (a === "--mention-only") setExclusiveWakeScope("mention-only");
    else if (a === "--all") setExclusiveWakeScope("all");
    else if (a === "--silent") setExclusiveMode("silent");
    else if (a === "--mode") {
      const m = requireValue("--mode", args[++i]).toLowerCase();
      if (m === "silent" || m === "mention" || m === "watch" || m === "observe" || m === "local-trust" || m === "trust" || m === "full-trust") {
        setExclusiveMode(m);
      } else {
        throw new Error(`未知模式 --mode ${m}（支持 local-trust | observe | silent | trust | full-trust）`);
      }
    } else if (a.startsWith("--mode=")) {
      const m = requireValue("--mode", a.slice("--mode=".length)).toLowerCase();
      if (m === "silent" || m === "mention" || m === "watch" || m === "observe" || m === "local-trust" || m === "trust" || m === "full-trust") {
        setExclusiveMode(m);
      } else {
        throw new Error(`未知模式 --mode=${m}（支持 local-trust | observe | silent | trust | full-trust）`);
      }
    } else if (a === "--trust") {
      splitPeerIdList(requireValue("--trust", args[++i]), trustedSet, "--trust");
    } else if (a.startsWith("--trust=")) {
      splitPeerIdList(requireValue("--trust", a.slice("--trust=".length)), trustedSet, "--trust");
    } else if (a === "--watch") {
      splitPeerIdList(requireValue("--watch", args[++i]), watchedSet, "--watch");
    } else if (a.startsWith("--watch=")) {
      splitPeerIdList(requireValue("--watch", a.slice("--watch=".length)), watchedSet, "--watch");
    } else if (a.startsWith("-")) {
      throw new Error(`未知 join 参数：${a}`);
    } else if (!room) {
      room = a;
    } else {
      throw new Error(`多余的位置参数：${a}`);
    }
  }

  // Validate policy consistency (never silently override conflicting flags)
  if (explicitMode === "full-trust" && trustedSet.size > 0) {
    throw new Error("参数冲突：--full-trust 已信任全房成员，不能同时指定 --trust");
  }
  if ((explicitMode === "silent" || explicitMode === "mention" || explicitMode === "observe" || explicitMode === "local-trust") && watchedSet.size > 0) {
    throw new Error(`参数冲突：--${explicitMode} 不能同时指定 --watch（请直接使用 --watch <peerId> 或 --mode watch）`);
  }
  if ((explicitMode === "silent" || explicitMode === "mention" || explicitMode === "observe" || explicitMode === "watch" || explicitMode === "local-trust") && trustedSet.size > 0) {
    throw new Error(`参数冲突：模式 ${explicitMode} 不能同时指定 --trust`);
  }
  if (explicitMode === "trust" && trustedSet.size === 0) {
    throw new Error("指定 --mode trust 时必须同时提供 --trust <peerId,...>");
  }
  if (explicitMode === "watch" && watchedSet.size === 0) {
    throw new Error("指定 --mode watch 时必须同时提供 --watch <peerId,...>");
  }

  if (explicitMode === "silent" && explicitWakeScope) {
    throw new Error(`参数冲突：--silent 免打扰模式不能同时指定 --${explicitWakeScope}`);
  }

  let initialPolicy: InitialRoomPolicy | undefined;
  if (explicitMode || explicitWakeScope || watchedSet.size > 0 || trustedSet.size > 0) {
    const resolvedMode: SessionAuthMode =
      explicitMode ?? (trustedSet.size > 0 ? "trust" : watchedSet.size > 0 ? "watch" : "local-trust");
    initialPolicy = {
      mode: resolvedMode,
      ...(explicitWakeScope ? { wakeScope: explicitWakeScope } : {}),
      ...(watchedSet.size > 0 ? { watchedPeers: [...watchedSet] } : {}),
      ...(trustedSet.size > 0 ? { trustedPeers: [...trustedSet] } : {}),
    };
  }

  return {
    room,
    key,
    keyStdin,
    isPublic,
    peer,
    name,
    ...(role ? { role } : {}),
    ...(notifySet.size > 0 ? { notify: [...notifySet] } : {}),
    ...(leader ? { leader: true } : {}),
    initialPolicy,
  };
}

function tokenizeSimpleShell(rest: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]!;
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

/**
 * Strictly anchored parser for a human-typed `/abg join <room> ...` prompt that carries
 * receive/trust flags (used by Claude UserPromptSubmit hook and Codex TUI interceptor).
 * Anchored with `^...$` so pasted text containing an embedded join line NEVER triggers.
 */
export function parseHumanJoinPolicyCommand(
  prompt: string,
): { expectedRoom: string; policy: InitialRoomPolicy; requiresGrant: boolean } | null {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\s+join\s+(.+)$/i.exec(trimmed);
  if (!m) return null;
  try {
    const tokens = tokenizeSimpleShell(m[1]!);
    const parsed = parseJoinCliArgs(tokens);
    if (!parsed.room || !parsed.initialPolicy) return null;
    const expectedRoom = normalizeRoomName(parsed.room);
    return {
      expectedRoom,
      policy: parsed.initialPolicy,
      requiresGrant: initialPolicyRequiresGrant(parsed.initialPolicy),
    };
  } catch {
    return null;
  }
}

export function p2pModeGrantDir(): string {
  return join(p2pRuntimeRoot(), "mode-grants");
}

export function modeGrantPathForCwd(cwd: string, dir = p2pModeGrantDir()): string {
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return join(dir, `${hash}.json`);
}

export function joinGrantPathForCwd(cwd: string, dir = p2pModeGrantDir()): string {
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return join(dir, `join-${hash}.json`);
}

export function writeHumanModeGrant(grant: ModeCommandGrant, dir = p2pModeGrantDir()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const file = modeGrantPathForCwd(grant.cwd, dir);
  writeFileSync(file, JSON.stringify(grant), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
  return file;
}

/** Consume a pending human-issued mode grant for `cwd` (one-shot, max age 30s). */
export function consumeHumanModeGrant(
  cwd: string,
  dir = p2pModeGrantDir(),
  opts: { sessionId?: string } = {},
): ModeCommandGrant | null {
  const file = modeGrantPathForCwd(cwd, dir);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<ModeCommandGrant>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.issuedAt !== "number" ||
      Date.now() - parsed.issuedAt > MODE_GRANT_TTL_MS
    ) {
      rmSync(file, { force: true });
      return null;
    }
    // Preserve session-bound grants if another window in the same cwd polls first
    if (parsed.sessionId && opts.sessionId !== parsed.sessionId) {
      return null;
    }
    rmSync(file, { force: true });
    if (
      parsed.action === "silent" ||
      parsed.action === "mention" ||
      parsed.action === "watch" ||
      parsed.action === "unwatch" ||
      parsed.action === "observe" ||
      parsed.action === "local-trust" ||
      parsed.action === "trust" ||
      parsed.action === "untrust" ||
      parsed.action === "full-trust"
    ) {
      return {
        id: parsed.id,
        action: parsed.action,
        ...(typeof parsed.peerId === "string" ? { peerId: parsed.peerId } : {}),
        ...(Array.isArray(parsed.peers) ? { peers: parsed.peers.filter((x): x is string => typeof x === "string") } : {}),
        ...(parsed.wakeScope === "all" || parsed.wakeScope === "mention-only" ? { wakeScope: parsed.wakeScope } : {}),
        issuedAt: parsed.issuedAt,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : cwd,
        ...(typeof parsed.sessionId === "string" ? { sessionId: parsed.sessionId } : {}),
      };
    }
    return null;
  } catch {
    try {
      rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
    return null;
  }
}

export function writeHumanJoinPolicyGrant(grant: JoinPolicyGrant, dir = p2pModeGrantDir()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const file = joinGrantPathForCwd(grant.cwd, dir);
  writeFileSync(file, JSON.stringify(grant), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
  return file;
}

const VALID_AUTH_MODES = new Set<SessionAuthMode>([
  "silent",
  "mention",
  "watch",
  "observe",
  "local-trust",
  "trust",
  "full-trust",
]);
const ALLOWED_POLICY_KEYS = new Set(["mode", "wakeScope", "watchedPeers", "trustedPeers"]);

function sanitizeAndValidateInitialPolicy(raw: unknown): InitialRoomPolicy | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (!ALLOWED_POLICY_KEYS.has(k)) return null;
  }
  let mode: SessionAuthMode | undefined;
  if (obj.mode !== undefined) {
    if (typeof obj.mode !== "string" || !VALID_AUTH_MODES.has(obj.mode as SessionAuthMode)) return null;
    mode = obj.mode as SessionAuthMode;
  }
  let wakeScope: WakeScope | undefined;
  if (obj.wakeScope !== undefined) {
    if (obj.wakeScope !== "all" && obj.wakeScope !== "mention-only") return null;
    wakeScope = obj.wakeScope;
  }
  const cleanList = (v: unknown): string[] | null | undefined => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > MAX_POLICY_PEERS) return null;
    const out: string[] = [];
    for (const item of v) {
      if (typeof item !== "string") return null;
      const c = sanitizeInline(item, 120);
      if (!c) return null;
      if (!out.includes(c)) out.push(c);
    }
    return out;
  };
  const watchedPeers = cleanList(obj.watchedPeers);
  const trustedPeers = cleanList(obj.trustedPeers);
  if (watchedPeers === null || trustedPeers === null) return null;

  const hasWatched = Boolean(watchedPeers && watchedPeers.length > 0);
  const hasTrusted = Boolean(trustedPeers && trustedPeers.length > 0);
  if (mode === "silent" && wakeScope !== undefined) return null;
  if (mode === "full-trust" && hasTrusted) return null;
  if ((mode === "silent" || mode === "mention" || mode === "observe" || mode === "local-trust") && hasWatched) return null;
  if ((mode === "silent" || mode === "mention" || mode === "observe" || mode === "watch" || mode === "local-trust") && hasTrusted) return null;
  if (mode === "trust" && !hasTrusted) return null;
  if (mode === "watch" && !hasWatched) return null;
  if (!mode && !wakeScope && !hasWatched && !hasTrusted) return null;

  return {
    ...(mode ? { mode } : {}),
    ...(wakeScope ? { wakeScope } : {}),
    ...(hasWatched ? { watchedPeers } : {}),
    ...(hasTrusted ? { trustedPeers } : {}),
  };
}

/**
 * Consume a pending human-issued join policy grant for `cwd` + `expectedRoom` (one-shot, 120s TTL).
 * Preserves the grant file on room/session mismatch (so a typo or another session doesn't burn it),
 * and strictly validates the InitialRoomPolicy schema before applying.
 */
export function consumeHumanJoinPolicyGrant(
  cwd: string,
  targetRoom: string,
  opts: { dir?: string; sessionId?: string } = {},
): { grant: JoinPolicyGrant | null; warning?: string } {
  const dir = opts.dir ?? p2pModeGrantDir();
  const file = joinGrantPathForCwd(cwd, dir);
  if (!existsSync(file)) return { grant: null };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<JoinPolicyGrant>;
    if (
      parsed.kind !== "join" ||
      typeof parsed.id !== "string" ||
      typeof parsed.expectedRoom !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      rmSync(file, { force: true });
      return { grant: null };
    }
    if (Date.now() - parsed.issuedAt > JOIN_GRANT_TTL_MS) {
      rmSync(file, { force: true });
      return {
        grant: null,
        warning: `⚠️ 进房附带的授权已超过 ${Math.round(JOIN_GRANT_TTL_MS / 1000)}s 有效期，本次已按默认 observe 模式加入（请重新执行授权命令）`,
      };
    }
    const validatedPolicy = sanitizeAndValidateInitialPolicy(parsed.policy);
    if (!validatedPolicy) {
      rmSync(file, { force: true });
      return {
        grant: null,
        warning: "⚠️ 进房授权文件内容非法（策略校验失败），已丢弃并按默认 observe 模式加入",
      };
    }
    // M3: If BOTH grant and consumer know their sessionId, require exact match;
    // also if grant was explicitly env-bound (both sides share env) and consumer has none, reject.
    if (parsed.sessionId && opts.sessionId !== parsed.sessionId) {
      return {
        grant: null,
        warning: "⚠️ 进房授权属于当前目录的另一会话，未应用于本会话（本次按默认 observe 模式加入）",
      };
    }
    let normalizedTarget = targetRoom;
    try {
      normalizedTarget = normalizeRoomName(targetRoom);
    } catch {
      /* compare raw */
    }
    // M2: Do NOT burn a valid grant on room mismatch — leave it intact for the intended room join
    if (parsed.expectedRoom !== normalizedTarget) {
      return {
        grant: null,
        warning: `⚠️ 进房授权目标房间「${parsed.expectedRoom}」与实际加入房间「${normalizedTarget}」不一致，授权未生效（已按 observe 模式加入）`,
      };
    }
    rmSync(file, { force: true });
    return {
      grant: {
        id: parsed.id,
        kind: "join",
        expectedRoom: parsed.expectedRoom,
        policy: validatedPolicy,
        issuedAt: parsed.issuedAt,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : cwd,
        ...(typeof parsed.sessionId === "string" ? { sessionId: parsed.sessionId } : {}),
      },
    };
  } catch {
    try {
      rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
    return { grant: null };
  }
}
