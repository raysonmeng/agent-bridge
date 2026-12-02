import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson } from "../atomic-json";
import { StateDirResolver } from "../state-dir";
import type { P2PAgentType, PeerInfo } from "./protocol";
import type { InboxItem, SessionAuthMode } from "./session-policy";

export interface P2PRoomSnapshot {
  version: 2;
  snapshotKey: string;
  roomId: string;
  locked: boolean;
  /** Stored only in owner-only 0600 snapshot file; wiped immediately on explicit `/abg leave`. */
  key: string | null;
  peerId: string;
  displayName: string;
  agentType: P2PAgentType;
  /** Optional legacy port hint (unused when routed through the shared single-port P2P gateway). */
  preferredPort?: number;
  knownPeers: PeerInfo[];
  policy: {
    mode: SessionAuthMode;
    watchedPeers: string[];
    trustedPeers: string[];
  };
  inbox: InboxItem[];
  savedAt: number;
}

const DEFAULT_SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function defaultSnapshotDir(): string {
  const override = process.env.AGENTBRIDGE_P2P_SNAPSHOT_DIR?.trim();
  if (override) return override;
  return join(StateDirResolver.platformBaseDir(), "p2p-snapshots");
}

export function snapshotFilePath(snapshotKey: string, dir = defaultSnapshotDir()): string {
  const hash = createHash("sha256").update(snapshotKey).digest("hex").slice(0, 24);
  return join(dir, `${hash}.json`);
}

export function saveRoomSnapshot(snapshot: P2PRoomSnapshot, dir = defaultSnapshotDir()): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const file = snapshotFilePath(snapshot.snapshotKey, dir);
  atomicWriteJson(file, snapshot, { mode: 0o600, fsync: true });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

function parseSnapshotRaw(
  raw: Omit<Partial<P2PRoomSnapshot>, "version"> & { version?: number },
  expectedKey?: string,
): P2PRoomSnapshot | null {
  if (
    (raw.version !== 1 && raw.version !== 2) ||
    typeof raw.snapshotKey !== "string" ||
    !raw.snapshotKey ||
    (expectedKey !== undefined && raw.snapshotKey !== expectedKey) ||
    typeof raw.roomId !== "string" ||
    !raw.roomId ||
    typeof raw.peerId !== "string" ||
    !raw.peerId
  ) {
    return null;
  }
  const savedAt = typeof raw.savedAt === "number" && Number.isFinite(raw.savedAt) ? raw.savedAt : 0;
  const mode =
    raw.policy?.mode === "silent" ||
    raw.policy?.mode === "mention" ||
    raw.policy?.mode === "watch" ||
    raw.policy?.mode === "observe" ||
    raw.policy?.mode === "trust" ||
    raw.policy?.mode === "full-trust"
      ? raw.policy.mode
      : "observe";

  return {
    version: 2,
    snapshotKey: raw.snapshotKey,
    roomId: raw.roomId,
    locked: Boolean(raw.locked),
    key: typeof raw.key === "string" ? raw.key : null,
    peerId: raw.peerId,
    displayName: typeof raw.displayName === "string" && raw.displayName ? raw.displayName : raw.peerId,
    agentType:
      raw.agentType === "claude" || raw.agentType === "codex" || raw.agentType === "agy" || raw.agentType === "cli"
        ? raw.agentType
        : "cli",
    ...(typeof raw.preferredPort === "number" && raw.preferredPort > 0 ? { preferredPort: raw.preferredPort } : {}),
    knownPeers: Array.isArray(raw.knownPeers) ? (raw.knownPeers as PeerInfo[]) : [],
    policy: {
      mode,
      watchedPeers: Array.isArray(raw.policy?.watchedPeers)
        ? raw.policy.watchedPeers.filter((x): x is string => typeof x === "string")
        : [],
      trustedPeers: Array.isArray(raw.policy?.trustedPeers)
        ? raw.policy.trustedPeers.filter((x): x is string => typeof x === "string")
        : [],
    },
    inbox: Array.isArray(raw.inbox) ? (raw.inbox as InboxItem[]).slice(-100) : [],
    savedAt,
  };
}

function quarantineCorruptSnapshot(file: string, log?: (msg: string) => void): void {
  try {
    const backup = `${file}.corrupt.${Date.now()}`;
    renameSync(file, backup);
    log?.(`quarantined corrupt snapshot ${file} -> ${backup}`);
  } catch {
    /* ignore */
  }
}

export function loadRoomSnapshot(
  snapshotKey: string,
  opts: { dir?: string; maxAgeMs?: number; log?: (msg: string) => void } = {},
): P2PRoomSnapshot | null {
  const dir = opts.dir ?? defaultSnapshotDir();
  const maxAgeMs = opts.maxAgeMs ?? DEFAULT_SNAPSHOT_TTL_MS;
  const file = snapshotFilePath(snapshotKey, dir);
  if (!existsSync(file)) return null;
  let content: string;
  try {
    content = readFileSync(file, "utf-8");
  } catch (err: any) {
    if (err?.code === "EPERM" || err?.code === "EACCES") {
      throw new Error(`无权读取持久化房间快照（${file}）：${err.message}`);
    }
    return null;
  }
  try {
    const raw = JSON.parse(content) as Omit<Partial<P2PRoomSnapshot>, "version"> & { version?: number };
    const snap = parseSnapshotRaw(raw, snapshotKey);
    if (!snap) {
      quarantineCorruptSnapshot(file, opts.log);
      return null;
    }
    if (maxAgeMs > 0 && Date.now() - snap.savedAt > maxAgeMs) {
      clearRoomSnapshot(snapshotKey, dir);
      return null;
    }
    return snap;
  } catch {
    quarantineCorruptSnapshot(file, opts.log);
    return null;
  }
}

/**
 * List all valid persisted snapshots in `dir` (used by the single-port P2P gateway
 * on startup to restore every session that was active before a restart).
 */
export function listAllRoomSnapshots(
  opts: { dir?: string; maxAgeMs?: number; log?: (msg: string) => void } = {},
): P2PRoomSnapshot[] {
  const dir = opts.dir ?? defaultSnapshotDir();
  const maxAgeMs = opts.maxAgeMs ?? DEFAULT_SNAPSHOT_TTL_MS;
  if (!existsSync(dir)) return [];
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json") && !f.includes(".corrupt.") && !f.includes(".tmp."));
  } catch {
    return [];
  }
  const out: P2PRoomSnapshot[] = [];
  for (const f of files) {
    const full = join(dir, f);
    try {
      const raw = JSON.parse(readFileSync(full, "utf-8")) as Omit<Partial<P2PRoomSnapshot>, "version"> & { version?: number };
      const snap = parseSnapshotRaw(raw);
      if (!snap) {
        quarantineCorruptSnapshot(full, opts.log);
        continue;
      }
      if (maxAgeMs > 0 && Date.now() - snap.savedAt > maxAgeMs) {
        try {
          rmSync(full, { force: true });
        } catch {
          /* ignore */
        }
        continue;
      }
      out.push(snap);
    } catch {
      quarantineCorruptSnapshot(full, opts.log);
    }
  }
  return out;
}

export function clearRoomSnapshot(snapshotKey: string, dir = defaultSnapshotDir()): void {
  const file = snapshotFilePath(snapshotKey, dir);
  if (!existsSync(file)) return;
  try {
    rmSync(file, { force: true });
  } catch (err: any) {
    if (err?.code === "EPERM" || err?.code === "EACCES") {
      throw new Error(`无权清除房间快照（${file}）：${err.message}`);
    }
  }
}
