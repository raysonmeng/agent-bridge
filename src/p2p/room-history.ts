import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson } from "../atomic-json";
import { StateDirResolver } from "../state-dir";
import { normalizeRoomName, type P2PAgentType } from "./protocol";

export type RoomVisitLeaveReason = "leave" | "window_closed" | "kicked" | "timeout" | "offline_expired";

export interface RoomVisitRecord {
  peerId: string;
  displayName: string;
  agentType: P2PAgentType | string;
  joinNumber?: number;
  sessionKey?: string;
  firstJoinedAt: number;
  lastJoinedAt: number;
  leftAt?: number;
  leaveReason?: RoomVisitLeaveReason;
  joinCount: number;
}

interface RoomHistoryFile {
  version: 1;
  roomId: string;
  updatedAt: number;
  /** Monotonic high-water mark for `#NN` join numbers in this room (never shrinks until room is destroyed/reset). */
  highestJoinNumber?: number;
  records: RoomVisitRecord[];
}

const MAX_HISTORY_RECORDS_PER_ROOM = 200;

export function defaultHistoryDir(): string {
  const override = process.env.AGENTBRIDGE_P2P_HISTORY_DIR?.trim();
  if (override) return override;
  return join(StateDirResolver.platformBaseDir(), "p2p-history");
}

function historyFilePath(roomId: string, dir = defaultHistoryDir()): string {
  let norm = roomId;
  try {
    norm = normalizeRoomName(roomId);
  } catch {
    /* keep raw */
  }
  const hash = createHash("sha256").update(norm).digest("hex").slice(0, 20);
  const slug = norm.replace(/[^a-z0-9_-]/gi, "_").slice(0, 32) || "room";
  return join(dir, `${slug}-${hash}.json`);
}

function readHistoryFile(roomId: string, dir = defaultHistoryDir()): RoomHistoryFile {
  const file = historyFilePath(roomId, dir);
  if (!existsSync(file)) {
    return { version: 1, roomId, updatedAt: 0, records: [] };
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<RoomHistoryFile>;
    if (raw && Array.isArray(raw.records)) {
      return {
        version: 1,
        roomId: typeof raw.roomId === "string" && raw.roomId ? raw.roomId : roomId,
        updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
        ...(typeof raw.highestJoinNumber === "number" &&
        Number.isInteger(raw.highestJoinNumber) &&
        raw.highestJoinNumber >= 1
          ? { highestJoinNumber: raw.highestJoinNumber }
          : {}),
        records: raw.records.filter(
          (r): r is RoomVisitRecord => Boolean(r && typeof r.peerId === "string" && r.peerId),
        ),
      };
    }
  } catch {
    /* ignore corrupt history file */
  }
  return { version: 1, roomId, updatedAt: 0, records: [] };
}

function extractJoinNumberFromRecord(r: Pick<RoomVisitRecord, "joinNumber" | "displayName">): number {
  if (typeof r.joinNumber === "number" && Number.isInteger(r.joinNumber) && r.joinNumber >= 1) {
    return r.joinNumber;
  }
  const m = /^#0*(\d{1,4})\b/.exec(r.displayName || "");
  return m ? Number.parseInt(m[1]!, 10) : 0;
}

function computeHistoryHighWater(data: RoomHistoryFile): number {
  let maxNum =
    typeof data.highestJoinNumber === "number" && Number.isInteger(data.highestJoinNumber) && data.highestJoinNumber >= 1
      ? data.highestJoinNumber
      : 0;
  for (const r of data.records) {
    const n = extractJoinNumberFromRecord(r);
    if (n > maxNum) maxNum = n;
  }
  return maxNum;
}

function writeHistoryFile(data: RoomHistoryFile, dir = defaultHistoryDir()): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* ignore on win32 */
    }
    const highestJoinNumber = computeHistoryHighWater(data);
    const trimmed = data.records
      .sort((a, b) => Math.max(b.leftAt ?? 0, b.lastJoinedAt) - Math.max(a.leftAt ?? 0, a.lastJoinedAt))
      .slice(0, MAX_HISTORY_RECORDS_PER_ROOM);
    const file = historyFilePath(data.roomId, dir);
    atomicWriteJson(
      file,
      {
        version: 1,
        roomId: data.roomId,
        updatedAt: Date.now(),
        ...(highestJoinNumber >= 1 ? { highestJoinNumber } : {}),
        records: trimmed,
      },
      { mode: 0o600 },
    );
  } catch {
    /* best effort — history recording must never break room operations */
  }
}

export function getRoomHighestJoinNumber(roomId: string, dir = defaultHistoryDir()): number {
  if (!roomId) return 0;
  return computeHistoryHighWater(readHistoryFile(roomId, dir));
}

export function resetRoomHighestJoinNumber(roomId: string, dir = defaultHistoryDir()): void {
  if (!roomId) return;
  const data = readHistoryFile(roomId, dir);
  if (data.records.length === 0 && !data.highestJoinNumber) return;
  // When a room is completely destroyed and recreated fresh from scratch, reset its join counter
  // by starting a clean history sequence so the recreated room begins at #01 again.
  writeHistoryFile({ version: 1, roomId: data.roomId, updatedAt: Date.now(), highestJoinNumber: 0, records: [] }, dir);
}

export function recordRoomJoin(
  params: {
    roomId: string;
    peerId: string;
    displayName: string;
    agentType: P2PAgentType | string;
    joinNumber?: number;
    sessionKey?: string;
    now?: number;
  },
  dir = defaultHistoryDir(),
): void {
  if (!params.roomId || !params.peerId) return;
  const now = params.now ?? Date.now();
  const data = readHistoryFile(params.roomId, dir);
  const parsedNum =
    typeof params.joinNumber === "number" && Number.isInteger(params.joinNumber) && params.joinNumber >= 1
      ? params.joinNumber
      : extractJoinNumberFromRecord({ displayName: params.displayName });
  if (parsedNum > (data.highestJoinNumber ?? 0)) {
    data.highestJoinNumber = parsedNum;
  }
  const existing = data.records.find((r) => r.peerId === params.peerId);
  if (existing) {
    existing.displayName = params.displayName || existing.displayName;
    existing.agentType = params.agentType || existing.agentType;
    if (parsedNum >= 1) existing.joinNumber = parsedNum;
    if (params.sessionKey) existing.sessionKey = params.sessionKey;
    existing.lastJoinedAt = Math.max(existing.lastJoinedAt, now);
    existing.leftAt = undefined;
    existing.leaveReason = undefined;
    existing.joinCount = (existing.joinCount || 1) + 1;
  } else {
    data.records.push({
      peerId: params.peerId,
      displayName: params.displayName || params.peerId,
      agentType: params.agentType || "cli",
      ...(parsedNum >= 1 ? { joinNumber: parsedNum } : {}),
      ...(params.sessionKey ? { sessionKey: params.sessionKey } : {}),
      firstJoinedAt: now,
      lastJoinedAt: now,
      joinCount: 1,
    });
  }
  writeHistoryFile(data, dir);
}

export function recordRoomLeave(
  params: {
    roomId: string;
    peerId: string;
    displayName?: string;
    agentType?: P2PAgentType | string;
    sessionKey?: string;
    reason: RoomVisitLeaveReason;
    now?: number;
  },
  dir = defaultHistoryDir(),
): void {
  if (!params.roomId || !params.peerId) return;
  const now = params.now ?? Date.now();
  const data = readHistoryFile(params.roomId, dir);
  const existing = data.records.find((r) => r.peerId === params.peerId);
  if (existing) {
    if (params.displayName) existing.displayName = params.displayName;
    if (params.agentType) existing.agentType = params.agentType;
    if (params.sessionKey) existing.sessionKey = params.sessionKey;
    existing.leftAt = now;
    existing.leaveReason = params.reason;
  } else {
    data.records.push({
      peerId: params.peerId,
      displayName: params.displayName || params.peerId,
      agentType: params.agentType || "cli",
      ...(params.sessionKey ? { sessionKey: params.sessionKey } : {}),
      firstJoinedAt: now,
      lastJoinedAt: now,
      leftAt: now,
      leaveReason: params.reason,
      joinCount: 1,
    });
  }
  writeHistoryFile(data, dir);
}

export function readRoomHistory(
  roomId: string,
  opts: { dir?: string; limit?: number } = {},
): { roomId: string; total: number; records: RoomVisitRecord[] } {
  const data = readHistoryFile(roomId, opts.dir ?? defaultHistoryDir());
  const sorted = [...data.records].sort(
    (a, b) => Math.max(b.leftAt ?? 0, b.lastJoinedAt) - Math.max(a.leftAt ?? 0, a.lastJoinedAt),
  );
  const limit = Math.max(1, Math.min(MAX_HISTORY_RECORDS_PER_ROOM, opts.limit ?? 30));
  return {
    roomId: data.roomId,
    total: sorted.length,
    records: sorted.slice(0, limit),
  };
}

function fmtShortTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "?";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatRoomHistoryText(
  roomId: string,
  records: RoomVisitRecord[],
  total: number,
  activePeerIds?: Set<string>,
): string {
  if (records.length === 0) {
    return `📜 房间「${roomId}」暂无历史来访记录。`;
  }
  const reasonLabel = (r?: RoomVisitLeaveReason): string => {
    switch (r) {
      case "window_closed":
        return "关窗退出";
      case "kicked":
        return "被移出";
      case "timeout":
        return "掉线移出";
      case "offline_expired":
        return "离线超24h移出";
      case "leave":
      default:
        return "主动退房";
    }
  };
  const lines = [`📜 房间「${roomId}」来访记录（展示最近 ${records.length} / 共 ${total} 条，不占 32 人在线名额）：`];
  for (const r of records) {
    const isOnline = activePeerIds ? activePeerIds.has(r.peerId) : !r.leftAt;
    const status = isOnline
      ? "🟢 在线"
      : `⚪ 已退（${reasonLabel(r.leaveReason)}${r.leftAt ? ` · ${fmtShortTime(r.leftAt)}` : ""}）`;
    const joins = r.joinCount > 1 ? ` · 来过 ${r.joinCount} 次` : "";
    lines.push(
      `  - ${r.displayName} (${r.peerId}) [${r.agentType}] · ${status} · 最近入房 ${fmtShortTime(r.lastJoinedAt)}${joins}`,
    );
  }
  return lines.join("\n");
}
