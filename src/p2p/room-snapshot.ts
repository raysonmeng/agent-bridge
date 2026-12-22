import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson } from "../atomic-json";
import { StateDirResolver } from "../state-dir";
import type { ChatPayload, P2PAgentType, PeerActivity, PeerIdentityKeypair, PeerInfo } from "./protocol";
import type { InboxItem, SessionAuthMode, WakeScope } from "./session-policy";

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
  /** Ed25519 identity keypair for anti-spoofing peerId verification across restarts. */
  identity?: PeerIdentityKeypair;
  /** TOFU pinned Ed25519 public keys keyed by peerId (`peerId -> spkiBase64`). */
  peerPublicKeys?: Record<string, string>;
  /** Per-session isolated gateway control token (prevents cross-session control/grant tampering). */
  sessionToken?: string;
  /** Optional legacy port hint (unused when routed through the shared single-port P2P gateway). */
  preferredPort?: number;
  knownPeers: PeerInfo[];
  /** PeerIds currently offline (stopped dialing after grace window, still in room awaiting return). */
  offlinePeerIds?: string[];
  /** Timestamps (epoch ms) when each offline peer transitioned to offline (used for 24h TTL eviction). */
  offlinePeerSince?: Record<string, number>;
  /** Per-peer offline outbox (held on sender when target machine itself is unreachable; flushed on target reconnect). */
  offlineOutboxByPeer?: Record<string, ChatPayload[]>;
  /** Remote peerIds locally blocked on this node (cannot reconnect or deliver messages until unblocked). */
  blockedPeers?: string[];
  /** Optional sequential 1-based join number in this room (`#01`, `#02`, ...). */
  joinNumber?: number;
  /** Highest monotonic join number ever issued in this room (preserved across gateway/process restarts so departed numbers are never reused). */
  highestJoinNumber?: number;
  /** Optional static role/responsibility label for this session in the room. */
  role?: string;
  /** Last known live activity (persisted so `--resume` / gateway restarts keep `🟢空闲·上次: ...` visible). */
  lastActivity?: PeerActivity;
  /** Optional peer refs to notify on join/resume (`--notify <short|id,...>`). */
  notifyPeers?: string[];
  policy: {
    mode: SessionAuthMode;
    wakeScope?: WakeScope;
    muted?: boolean;
    isLeader?: boolean;
    watchedPeers: string[];
    trustedPeers: string[];
    trustedPeerExpiries?: Record<string, number>;
    inboxMaxItems?: number;
  };
  inbox: InboxItem[];
  savedAt: number;
  /** Timestamp of last user/session control activity (used for idle session TTL, immune to incoming chatter). */
  lastControlActivityAt?: number;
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
    raw.policy?.mode === "local-trust" ||
    raw.policy?.mode === "trust" ||
    raw.policy?.mode === "full-trust"
      ? raw.policy.mode
      : "local-trust";

  const identity =
    raw.identity &&
    typeof raw.identity.publicKey === "string" &&
    raw.identity.publicKey.length > 0 &&
    typeof raw.identity.privateKey === "string" &&
    raw.identity.privateKey.length > 0
      ? { publicKey: raw.identity.publicKey, privateKey: raw.identity.privateKey }
      : undefined;

  let peerPublicKeys: Record<string, string> | undefined;
  if (raw.peerPublicKeys && typeof raw.peerPublicKeys === "object" && !Array.isArray(raw.peerPublicKeys)) {
    const cleaned: Record<string, string> = {};
    for (const [pid, pub] of Object.entries(raw.peerPublicKeys)) {
      if (typeof pid === "string" && pid && typeof pub === "string" && pub) {
        cleaned[pid] = pub;
      }
    }
    if (Object.keys(cleaned).length > 0) peerPublicKeys = cleaned;
  }

  return {
    version: 2,
    snapshotKey: raw.snapshotKey,
    roomId: raw.roomId,
    locked: Boolean(raw.locked),
    key: typeof raw.key === "string" ? raw.key : null,
    peerId: raw.peerId,
    displayName: typeof raw.displayName === "string" && raw.displayName ? raw.displayName : raw.peerId,
    agentType:
      raw.agentType === "claude" ||
      raw.agentType === "codex" ||
      raw.agentType === "agy" ||
      raw.agentType === "tcoder" ||
      raw.agentType === "tdesk" ||
      raw.agentType === "cli"
        ? raw.agentType
        : "cli",
    ...(identity ? { identity } : {}),
    ...(peerPublicKeys ? { peerPublicKeys } : {}),
    ...(typeof raw.sessionToken === "string" && raw.sessionToken ? { sessionToken: raw.sessionToken } : {}),
    ...(typeof raw.preferredPort === "number" && raw.preferredPort > 0 ? { preferredPort: raw.preferredPort } : {}),
    knownPeers: Array.isArray(raw.knownPeers) ? (raw.knownPeers as PeerInfo[]) : [],
    ...(Array.isArray(raw.offlinePeerIds)
      ? { offlinePeerIds: raw.offlinePeerIds.filter((x): x is string => typeof x === "string" && x.length > 0) }
      : {}),
    ...(raw.offlinePeerSince && typeof raw.offlinePeerSince === "object" && !Array.isArray(raw.offlinePeerSince)
      ? {
          offlinePeerSince: Object.fromEntries(
            Object.entries(raw.offlinePeerSince).filter(
              ([k, v]) => typeof k === "string" && k.length > 0 && typeof v === "number" && Number.isFinite(v),
            ),
          ),
        }
      : {}),
    ...(raw.offlineOutboxByPeer && typeof raw.offlineOutboxByPeer === "object" && !Array.isArray(raw.offlineOutboxByPeer)
      ? {
          offlineOutboxByPeer: Object.fromEntries(
            Object.entries(raw.offlineOutboxByPeer)
              .filter(([k, v]) => typeof k === "string" && k.length > 0 && Array.isArray(v) && v.length > 0)
              .map(([k, v]) => [k, (v as ChatPayload[]).slice(-1000)]),
          ),
        }
      : {}),
    ...(Array.isArray(raw.blockedPeers)
      ? { blockedPeers: raw.blockedPeers.filter((x): x is string => typeof x === "string" && x.length > 0) }
      : {}),
    ...(typeof raw.joinNumber === "number" && Number.isInteger(raw.joinNumber) && raw.joinNumber >= 1
      ? { joinNumber: raw.joinNumber }
      : {}),
    ...(typeof raw.highestJoinNumber === "number" && Number.isInteger(raw.highestJoinNumber) && raw.highestJoinNumber >= 1
      ? { highestJoinNumber: raw.highestJoinNumber }
      : {}),
    ...(typeof raw.role === "string" && raw.role.trim().length > 0
      ? { role: raw.role.trim().slice(0, 80) }
      : {}),
    ...(raw.lastActivity &&
    typeof raw.lastActivity === "object" &&
    (raw.lastActivity.state === "busy" || raw.lastActivity.state === "idle")
      ? {
          lastActivity: {
            state: raw.lastActivity.state,
            ...(typeof raw.lastActivity.summary === "string" && raw.lastActivity.summary.trim()
              ? { summary: raw.lastActivity.summary.trim().slice(0, 60) }
              : {}),
            updatedAt:
              typeof raw.lastActivity.updatedAt === "number" && Number.isFinite(raw.lastActivity.updatedAt)
                ? raw.lastActivity.updatedAt
                : savedAt || Date.now(),
          },
        }
      : {}),
    ...(Array.isArray(raw.notifyPeers)
      ? { notifyPeers: raw.notifyPeers.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 20) }
      : {}),
    policy: {
      mode,
      ...(raw.policy?.wakeScope === "mention-only" || raw.policy?.wakeScope === "all"
        ? { wakeScope: raw.policy.wakeScope }
        : {}),
      ...(raw.policy?.muted === true ? { muted: true } : {}),
      ...(raw.policy?.isLeader === true ? { isLeader: true } : {}),
      watchedPeers: Array.isArray(raw.policy?.watchedPeers)
        ? raw.policy.watchedPeers.filter((x): x is string => typeof x === "string")
        : [],
      trustedPeers: Array.isArray(raw.policy?.trustedPeers)
        ? raw.policy.trustedPeers.filter((x): x is string => typeof x === "string")
        : [],
      ...(raw.policy?.trustedPeerExpiries && typeof raw.policy.trustedPeerExpiries === "object"
        ? {
            trustedPeerExpiries: Object.fromEntries(
              Object.entries(raw.policy.trustedPeerExpiries).filter(
                ([k, v]) => typeof k === "string" && typeof v === "number" && Number.isFinite(v),
              ),
            ),
          }
        : {}),
      ...(typeof raw.policy?.inboxMaxItems === "number" && Number.isFinite(raw.policy.inboxMaxItems)
        ? { inboxMaxItems: Math.max(10, Math.min(1000, Math.floor(raw.policy.inboxMaxItems))) }
        : {}),
    },
    inbox: Array.isArray(raw.inbox) ? (raw.inbox as InboxItem[]).slice(-1000) : [],
    savedAt,
    ...(typeof raw.lastControlActivityAt === "number" && Number.isFinite(raw.lastControlActivityAt)
      ? { lastControlActivityAt: raw.lastControlActivityAt }
      : {}),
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
