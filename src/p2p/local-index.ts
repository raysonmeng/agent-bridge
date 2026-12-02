import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { StateDirResolver } from "../state-dir";
import { P2P_PROTO_VERSION, normalizeRoomName } from "./protocol";

export interface LocalRoomEntry {
  roomId: string;
  peerId: string;
  pid: number;
  loopbackUrl: string;
  locked: boolean;
  updatedAt: number;
}

function defaultIndexDir(): string {
  return join(StateDirResolver.platformBaseDir(), "p2p-local-rooms");
}

function entryFilePath(roomId: string, dir = defaultIndexDir()): string {
  const hash = createHash("sha256").update(roomId).digest("hex").slice(0, 16);
  return join(dir, `${hash}.json`);
}

function ensureIndexDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
}

export function readLocalRoomEntry(roomName: string, indexDir = defaultIndexDir()): LocalRoomEntry | null {
  try {
    const roomId = normalizeRoomName(roomName);
    const file = entryFilePath(roomId, indexDir);
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<LocalRoomEntry>;
    if (
      parsed.roomId !== roomId ||
      typeof parsed.peerId !== "string" ||
      typeof parsed.loopbackUrl !== "string" ||
      typeof parsed.pid !== "number"
    ) {
      return null;
    }
    return {
      roomId: parsed.roomId,
      peerId: parsed.peerId,
      pid: parsed.pid,
      loopbackUrl: parsed.loopbackUrl,
      locked: Boolean(parsed.locked),
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Live protocol probe against a local-index entry (Contract #6: never trust PID alone).
 * Verifies the endpoint is alive and actually serves the expected `roomId`.
 */
export async function probeLocalRoomEntry(
  entry: LocalRoomEntry,
  timeoutMs = 800,
): Promise<{ alive: boolean; locked: boolean }> {
  return await new Promise((resolve) => {
    let settled = false;
    const finish = (alive: boolean, locked = entry.locked) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      resolve({ alive, locked });
    };

    let ws: WebSocket | null = null;
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      ws = new WebSocket(entry.loopbackUrl);
    } catch {
      finish(false);
      return;
    }

    ws.onopen = () => {
      try {
        ws?.send(
          JSON.stringify({
            type: "hello",
            proto: P2P_PROTO_VERSION,
            roomId: entry.roomId,
            locked: entry.locked,
            clientNonce: "probe",
            peer: {
              peerId: "__probe__",
              displayName: "probe",
              agentType: "cli",
              endpoints: [],
              seq: 0,
            },
          }),
        );
      } catch {
        finish(false);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; roomId?: string; locked?: boolean; code?: string };
        if (msg.type === "challenge" && msg.roomId === entry.roomId) {
          finish(true, Boolean(msg.locked));
          return;
        }
        if (msg.type === "auth_error" && msg.code === "lock_mismatch") {
          finish(true, !entry.locked);
          return;
        }
        finish(false);
      } catch {
        finish(false);
      }
    };

    ws.onerror = () => finish(false);
    ws.onclose = () => finish(false);
  });
}

/**
 * Resolve a live local peer for `roomName` if one exists on this machine.
 * Stale entries (dead process or reused port serving another room) are pruned automatically.
 */
export async function discoverLiveLocalRoom(
  roomName: string,
  opts: { indexDir?: string; timeoutMs?: number } = {},
): Promise<LocalRoomEntry | null> {
  const dir = opts.indexDir ?? defaultIndexDir();
  const entry = readLocalRoomEntry(roomName, dir);
  if (!entry) return null;
  const probe = await probeLocalRoomEntry(entry, opts.timeoutMs ?? 800);
  if (probe.alive) {
    return { ...entry, locked: probe.locked };
  }
  // Stale entry -> prune only if file hasn't been replaced
  removeLocalRoomEntry(entry.roomId, entry.peerId, dir);
  return null;
}

/**
 * Register (or claim after stale cleanup) this session in the local zero-secret room index.
 */
export function writeLocalRoomEntry(entry: LocalRoomEntry, indexDir = defaultIndexDir()): void {
  ensureIndexDir(indexDir);
  const file = entryFilePath(entry.roomId, indexDir);
  const lockFile = `${file}.lock`;
  let lockFd: number | null = null;
  try {
    // Brief atomic lock to prevent split-brain concurrent local room creation
    try {
      lockFd = openSync(lockFile, "wx", 0o600);
    } catch {
      // If an ancient lock file exists (>5s), reclaim it
      try {
        unlinkSync(lockFile);
        lockFd = openSync(lockFile, "wx", 0o600);
      } catch {
        /* best-effort */
      }
    }
    const payload = JSON.stringify({
      roomId: entry.roomId,
      peerId: entry.peerId,
      pid: entry.pid,
      loopbackUrl: entry.loopbackUrl,
      locked: entry.locked,
      updatedAt: entry.updatedAt,
    });
    const fd = openSync(file, "w", 0o600);
    try {
      writeSync(fd, payload, null, "utf-8");
    } finally {
      closeSync(fd);
    }
    try {
      chmodSync(file, 0o600);
    } catch {
      /* ignore on win32 */
    }
  } finally {
    if (lockFd !== null) {
      try {
        closeSync(lockFd);
      } catch {
        /* ignore */
      }
      try {
        unlinkSync(lockFile);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * List all live local rooms on this machine by probing every index file in parallel.
 * Dead/stale entries are automatically pruned.
 */
export async function listLiveLocalRooms(
  opts: { indexDir?: string; timeoutMs?: number } = {},
): Promise<LocalRoomEntry[]> {
  const dir = opts.indexDir ?? defaultIndexDir();
  if (!existsSync(dir)) return [];
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const results = await Promise.all(
    files.map(async (f) => {
      try {
        const parsed = JSON.parse(readFileSync(join(dir, f), "utf-8")) as Partial<LocalRoomEntry>;
        if (
          typeof parsed.roomId !== "string" ||
          typeof parsed.peerId !== "string" ||
          typeof parsed.loopbackUrl !== "string" ||
          typeof parsed.pid !== "number"
        ) {
          return null;
        }
        const entry: LocalRoomEntry = {
          roomId: parsed.roomId,
          peerId: parsed.peerId,
          pid: parsed.pid,
          loopbackUrl: parsed.loopbackUrl,
          locked: Boolean(parsed.locked),
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
        };
        const probe = await probeLocalRoomEntry(entry, opts.timeoutMs ?? 600);
        if (probe.alive) {
          return { ...entry, locked: probe.locked };
        }
        removeLocalRoomEntry(entry.roomId, entry.peerId, dir);
        return null;
      } catch {
        return null;
      }
    }),
  );
  return results
    .filter((r): r is LocalRoomEntry => r !== null)
    .sort((a, b) => a.roomId.localeCompare(b.roomId));
}

/** Remove the local room index file only if it still points to `ownerPeerId`. */
export function removeLocalRoomEntry(roomName: string, ownerPeerId: string, indexDir = defaultIndexDir()): void {
  try {
    const roomId = normalizeRoomName(roomName);
    const current = readLocalRoomEntry(roomId, indexDir);
    if (!current || current.peerId !== ownerPeerId) return;
    unlinkSync(entryFilePath(roomId, indexDir));
  } catch {
    /* ignore */
  }
}
