import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import {
  CLOSE_CODE_AUTH_FAILED,
  CLOSE_CODE_DUPLICATE_CONN,
  CLOSE_CODE_LOCK_MISMATCH,
  CLOSE_CODE_ROOM_MISMATCH,
  DEFAULT_ALL_COOLDOWN_MS,
  DEFAULT_CHAT_HOP,
  DEFAULT_P2P_GATEWAY_PORT,
  DEFAULT_PING_INTERVAL_MS,
  DEFAULT_PONG_TIMEOUT_MS,
  DEFAULT_RECONNECT_GRACE_MS,
  MAX_MESSAGE_CHARS,
  MAX_PEERS_PER_ROOM,
  P2P_PROTO_VERSION,
  buildRoomRoutePath,
  collectLanEndpoints,
  computeHandshakeProof,
  computeLocalMachineProof,
  defaultDisplayName,
  formatInviteCommand,
  formatJoinNumber,
  generateIdentityKeypair,
  generateNonce,
  generatePeerId,
  generateRoomKey,
  normalizeRoomName,
  parsePeerUrls,
  sanitizeInline,
  signChatPayload,
  signChatPayloadV3,
  signIdentityProof,
  verifyChatPayload,
  verifyHandshakeProof,
  verifyIdentityProof,
  type ChatPayload,
  type P2PAgentType,
  type P2PFrame,
  type PeerActivity,
  type PeerIdentityKeypair,
  type PeerInfo,
} from "./protocol";
import {
  SessionPolicy,
  formatCompactModeTag,
  formatModeSummary,
  type InboxItem,
  type InboxPullOptions,
  type InboxPullResult,
  type InitialRoomPolicy,
  type PolicyEvaluation,
  type SessionAuthMode,
  type SystemNoticeEvaluation,
} from "./session-policy";
import {
  discoverLiveLocalRoom,
  removeLocalRoomEntry,
  writeLocalRoomEntry,
} from "./local-index";
import {
  clearRoomSnapshot,
  listAllRoomSnapshots,
  loadRoomSnapshot,
  saveRoomSnapshot,
  type P2PRoomSnapshot,
} from "./room-snapshot";
import {
  getRoomHighestJoinNumber,
  readRoomHistory,
  recordRoomJoin,
  recordRoomLeave,
  resetRoomHighestJoinNumber,
  type RoomVisitLeaveReason,
  type RoomVisitRecord,
} from "./room-history";
import { pickEnglishAgentName } from "./session-naming";
import type { GatewayInboundSocket, P2PPortRouter } from "./port-router";
import {
  listGatewayRooms,
  lookupLocalRoomKeyOnGateway,
  registerGatewayProxyRoute,
  unregisterGatewayProxyRoute,
} from "./gateway-client";
import { isAllowedWsUpgrade, wsOriginRejectedResponse } from "../ws-origin-guard";
import { ensureLocalMachineSecret, readLocalMachineSecretCandidates } from "./mode-grant";
import {
  ensureMachineIdentity,
  isTrustedMachinePublicKey,
  signMachineProof,
  verifyMachineProof,
  type MachineIdentity,
} from "./machine-trust";

export interface P2PRoomNodeOptions {
  agentType: P2PAgentType;
  displayName?: string;
  bindHost?: string;
  port?: number;
  /**
   * Optional shared single-port router (in-process gateway mode).
   * When provided, this node NEVER binds its own TCP listener — all inbound
   * traffic arrives via `/r/<roomId>/<peerId>` (or legacy root `/`) on the shared router.
   */
  portRouter?: P2PPortRouter;
  /**
   * When true (default for Claude/Codex external host processes when `portRouter` is not set),
   * bind ONLY on `127.0.0.1:0` and register a reverse proxy route on the machine's single-port
   * P2P gateway so no per-session LAN port is ever opened.
   */
  useExternalGatewayProxy?: boolean;
  gatewayRuntimeRoot?: string;
  localIndexDir?: string;
  enableLocalIndex?: boolean;
  /** Optional session persistence key; when set, room state survives restarts and is wiped on explicit leave(). */
  snapshotKey?: string;
  snapshotDir?: string;
  /** Optional room visit history directory (defaults to PlatformBaseDir/p2p-history). */
  historyDir?: string;
  /** Optional override for the per-machine secret used for `localProof` verification (for unit testing remote machines). */
  localMachineSecret?: string;
  /** Optional directory storing `machine-identity.json` and `trusted-machines.json` (for cross-machine pairing & tests). */
  machineDir?: string;
  /** Optional explicit machine identity override (for unit testing paired machines). */
  machineIdentity?: MachineIdentity;
  /** Initial window-open liveness flag advertised to peers (default true for live host windows, false for parked/offline mailboxes). */
  windowOpen?: boolean;
  /** Optional override for offline peer auto-eviction TTL in ms (default 24h). */
  offlinePeerTtlMs?: number;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  reconnectGraceMs?: number;
  allCooldownMs?: number;
  log?: (msg: string) => void;
}

export interface JoinRoomOptions {
  room: string;
  key?: string;
  /** Default false (rooms created without --peer auto-generate a key unless public=true). */
  public?: boolean;
  /** Optional explicit key-lock toggle (same as default for new rooms). */
  lock?: boolean;
  /** Seed peer URL(s) to join an existing room (comma-separated or array). */
  peer?: string | string[];
  /** Optional custom display name / peer label for this session. */
  name?: string;
  /** Whether `name` was explicitly provided by the user (false = auto-derived fallback; preserves existing name on idempotent same-room join). */
  explicitName?: boolean;
  /** Optional static role/responsibility description for this session (e.g. `负责CI流水线与单测`). */
  role?: string;
  /** Optional list of peerIds or short names to send a directed online check-in notice to (`--notify`). */
  notify?: string[];
  /** Mark this session as a room `leader` (receives check-in notices when joiners omit `--notify`). */
  leader?: boolean;
  /**
   * Optional initial authorization/receive policy applied atomically on join.
   * Execution elevation (`trust` / `full-trust`) must be gated by the caller's human grant channel.
   */
  initialPolicy?: InitialRoomPolicy;
  /** Connection handshake timeout in ms (default 8000). */
  timeoutMs?: number;
  /** Explicit override to force leaving and re-creating a fresh peerId even when already active in the same room. */
  forceRejoin?: boolean;
}

export interface JoinRoomResult {
  roomId: string;
  peerId: string;
  displayName: string;
  /** Sequential 1-based monotonic join number assigned to this session in this room (e.g. `9`). */
  joinNumber?: number;
  /** Formatted join number tag (e.g. `#09`) for terminal tab title / launcher integration. */
  joinTag?: string;
  role?: string;
  locked: boolean;
  /** In-memory room key for generating invite cards; never logged or persisted. */
  key: string | null;
  created: boolean;
  discoveredLocal: boolean;
  /** True when the session was already active in this exact room and kept its identity/state idempotently. */
  alreadyInRoom?: boolean;
  endpoints: string[];
  /** Localhost-only AgentBridge World visualizer URL for this gateway (e.g. http://127.0.0.1:18765/ui). */
  uiUrl?: string;
  peers: PeerInfo[];
  inviteCommand: string;
  policy: {
    mode: SessionAuthMode;
    watchedPeers: string[];
    trustedPeers: string[];
    summary: string;
  };
}

export interface SendMessageOptions {
  text: string;
  mentions?: string[];
  all?: boolean;
  dmTo?: string;
}

export interface SendMessageResult {
  ok: boolean;
  messageId?: string;
  deliveredPeers: number;
  queued: boolean;
  /** Online targeted peer display names/IDs whose push wake channel is currently detached (`windowOpen === false`). */
  unwakeableTargets?: string[];
  info: string;
}

export interface KickPeerResult {
  ok: boolean;
  targetPeerId?: string;
  targetName?: string;
  action: "local_kicked" | "remote_blocked" | "rejected";
  info: string;
}

export interface InviteInfo {
  roomId: string;
  peerId: string;
  locked: boolean;
  key: string | null;
  endpoints: string[];
  peerCount: number;
  command: string;
}

export interface RoomStatusSnapshot {
  active: boolean;
  roomId: string | null;
  peerId: string | null;
  displayName: string | null;
  role?: string;
  locked: boolean;
  endpoints: string[];
  peers: Array<
    PeerInfo & {
      connected: boolean;
      reconnecting: boolean;
      offline?: boolean;
      local?: boolean;
      pairedMachine?: boolean;
      pairedMachineLabel?: string;
      trustRemainingMs?: number;
      watched: boolean;
      trusted: boolean;
    }
  >;
  policy: {
    mode: ReturnType<SessionPolicy["getMode"]>;
    wakeScope?: ReturnType<SessionPolicy["getWakeScope"]>;
    watchedPeers: string[];
    trustedPeers: string[];
    inboxCount: number;
    inboxMaxItems?: number;
  };
}

interface InboundSocketData {
  connId: number;
  remoteIp: string;
  state: "await_hello" | "await_auth" | "authed";
  clientNonce?: string;
  serverNonce?: string;
  peer?: PeerInfo;
  peerIdentityPubKey?: string;
  peerMachinePubKey?: string;
  lastPongAt: number;
}

interface InboundSession {
  data: InboundSocketData;
  sendRaw: (raw: string) => boolean;
  close: (code?: number, reason?: string) => void;
  rawHandle: unknown;
  handshakeTimer: ReturnType<typeof setTimeout> | null;
}

interface PeerLink {
  peerId: string;
  direction: "in" | "out";
  send: (frame: P2PFrame) => boolean;
  close: (code?: number, reason?: string) => void;
  lastPongAt: number;
  rawSocket: unknown;
}

interface ReconnectEntry {
  peer: PeerInfo;
  deadlineAt: number;
  attempt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const MAX_SEEN_IDS = 2048;
const SEEN_TTL_MS = 20 * 60 * 1000;
const MAX_OUTBOX = 1000;
const MAX_OFFLINE_OUTBOX_PER_PEER = 1000;
const RECENT_INTERACTION_ALERT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_AUTH_FAILS = 5;
const AUTH_LOCKOUT_MS = 60_000;
const INBOUND_HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_UNAUTH_FRAME_BYTES = 16 * 1024;
const MAX_INBOUND_UNAUTH_CONNS = 32;
const MAX_CONCURRENT_MESH_DIALS = 8;
const DEFAULT_OFFLINE_PEER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function isForbiddenGossipEndpoint(urlStr: string, allowLoopback: boolean): boolean {
  try {
    const u = new URL(urlStr);
    if (u.username || u.password) return true;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    // Always block cloud metadata / link-local (169.254.x.x, fe80::) and unspecified addresses (0.0.0.0, ::)
    if (
      host === "0.0.0.0" ||
      host === "::" ||
      host.startsWith("169.254.") ||
      host.startsWith("fe80:")
    ) {
      return true;
    }
    if (!allowLoopback) {
      if (host === "localhost" || host === "::1" || host.startsWith("127.") || host.startsWith("::ffff:127.")) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

function isLoopbackAddress(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1" || ip === "localhost";
}

function isSameEndpoint(a: string, b: string): boolean {
  return a.replace(/\/$/, "") === b.replace(/\/$/, "");
}

/**
 * Single-Session P2P Room Node (zero central broker, zero Tailscale).
 *
 * Enforces:
 *  - Strict single active room per session (switching rooms atomically leaves the old one first).
 *  - Shared single-port routing via `P2PPortRouter` (in-process) or external gateway loopback proxy,
 *    ensuring a machine exposes only ONE external P2P LAN port across all sessions.
 *  - Mutual HMAC-SHA256 challenge-response with direction domain separation (Contract #2).
 *  - Multi-IP Happy Eyeballs racing (handles Windows dual-NIC asymmetric reachability).
 *  - Lexicographic tie-breaker full-mesh convergence (`4010 DUPLICATE_CONN` silent dedup).
 *  - 1-hop relay fallback including blind DM forwarding (`dmTo` never enters relay inbox/LLM).
 *  - 15s/30s heartbeat, 60s reconnect grace for unexpected disconnects, instant cleanup on `leave`.
 */
export class P2PRoomNode extends EventEmitter {
  readonly policy = new SessionPolicy();
  private readonly opts: P2PRoomNodeOptions;
  private readonly log: (msg: string) => void;
  private readonly pingIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private readonly reconnectGraceMs: number;
  private readonly allCooldownMs: number;
  private readonly offlinePeerTtlMs: number;

  private server: ReturnType<typeof Bun.serve> | null = null;
  private routerRegistered = false;
  private externalProxyRegistered = false;
  private advertisedLoopbackUrl: string | null = null;
  private roomId: string | null = null;
  private roomKey: string | null = null; // In-memory only; wiped on leave
  private locked = false;
  /** Monotonic high-water mark for `#NN` join numbers in the active room (never reused until room is destroyed & recreated). */
  private highestJoinNumber = 0;
  private selfPeer: PeerInfo | null = null;
  private identity: PeerIdentityKeypair | null = null;
  /** TOFU pinned Ed25519 public keys keyed by peerId (`peerId -> spkiBase64`). */
  private readonly peerPublicKeys = new Map<string, string>();
  /** PeerIds verified via direct cryptographic `localProof` handshake as running on THIS machine under THIS OS user (never propagated via gossip!). */
  private readonly verifiedLocalPeers = new Set<string>();
  /** PeerIds whose machine Ed25519 signature was cryptographically verified during direct handshake (`peerId -> machinePublicKey`). */
  private readonly verifiedPeerMachineKeys = new Map<string, string>();
  /** Persistent Ed25519 machine identity for cross-machine pairing & same-machine self-match (`machine-identity.json`). */
  private readonly machineIdentity: MachineIdentity | null;
  /** Whether `opts.localMachineSecret` was explicitly pinned (e.g. unit tests simulating remote machines). */
  private readonly explicitLocalMachineSecret: boolean;
  /** Persistent per-machine 0600 secret (`StateDirResolver.platformBaseDir()/local-machine-secret`, refreshed on disk mismatch). */
  private localMachineSecret: string;
  /** Historical local machine secrets ever observed by this node (retained strictly for DLP blocking, never logged). */
  private readonly seenLocalMachineSecrets = new Set<string>();
  /** Display names authenticated during direct handshake (never overwritten by unverified peer_list gossip). */
  private readonly handshakedDisplayNames = new Map<string, string>();
  /** Optional per-session isolated gateway control token (persisted in snapshot). */
  private sessionToken: string | undefined;
  /** Timestamp of last explicit control activity (persisted for idle TTL, immune to passive room chatter). */
  private lastControlActivityAt = Date.now();
  private localIndexRegistered = false;
  private opChain: Promise<unknown> = Promise.resolve();
  private nextConnId = 0;
  private roomEpoch = 0;

  /** Active inbound sessions keyed by connId (works for both standalone Bun.serve and P2PPortRouter). */
  private readonly inboundSessions = new Map<number, InboundSession>();

  /** Active authenticated links keyed by peerId. */
  private readonly links = new Map<string, PeerLink>();
  /** Known room members (including self, reconnecting, and offline peers awaiting return). */
  private readonly knownPeers = new Map<string, PeerInfo>();
  /** Reconnecting peers (unexpected disconnects within grace window). */
  private readonly reconnecting = new Map<string, ReconnectEntry>();
  /** Peers that exceeded the reconnect grace window without explicit `peer_leaving` — stopped dialing, kept in room for auto-delivery on return (evicted after 24h TTL). */
  private readonly offlinePeers = new Set<string>();
  /** Epoch ms when each peer transitioned into `offlinePeers` (for 24h auto-eviction). */
  private readonly offlinePeerSince = new Map<string, number>();
  /** Per-peer offline outbox (max 1000 msgs / 24h TTL per offline/reconnecting target peer, persisted in snapshot). */
  private readonly offlineOutboxByPeer = new Map<string, ChatPayload[]>();
  /** Remote peerIds locally blocked by human/leader kick (cannot reconnect or deliver chat until unblocked). */
  private readonly blockedPeers = new Set<string>();
  /** In-flight outbound dials keyed by target peerId to prevent duplicate dials. */
  private readonly dialingPeers = new Set<string>();
  /** Pending mesh peers waiting for a dial slot when `dialingPeers.size >= MAX_CONCURRENT_MESH_DIALS`. */
  private readonly pendingMeshDials = new Map<string, PeerInfo>();
  /** Backoff timestamp (`peerId -> notBeforeMs`) for peers whose direct mesh dial recently failed (avoids hot loops while allowing periodic convergence). */
  private readonly meshDialBackoffUntil = new Map<string, number>();
  /** LRU deduplication map: messageId -> timestamp. */
  private readonly seenMessages = new Map<string, number>();
  /** Short-lived outbox during temporary zero-peer disconnect grace. */
  private readonly outbox: ChatPayload[] = [];
  /** Per-IP brute-force throttle on inbound HMAC auth failures. */
  private readonly authThrottle = new Map<string, { fails: number; until: number }>();
  /** Peers we directly interacted with recently (`@mention` or DM, sent or received) so we can alert ONLY relevant peers if they leave. */
  private readonly recentInteractions = new Map<string, number>();
  /** Saved `--notify` peer refs (short names or peerIds) to check in with on join/resume. */
  private notifyTargets: string[] = [];
  /** Pending check-in notification state for peers whose direct mesh link finishes shortly after join/resume. */
  private pendingCheckIn: {
    messageId: string;
    text: string;
    explicitTargets: string[];
    notifiedPeerIds: Set<string>;
    expiresAt: number;
  } | null = null;

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private proxyKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private gossipTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAllSentAt = 0;
  private windowOpen: boolean;

  constructor(opts: P2PRoomNodeOptions) {
    super();
    this.opts = opts;
    this.log = opts.log ?? (() => {});
    this.pingIntervalMs = opts.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    this.pongTimeoutMs = opts.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.reconnectGraceMs = opts.reconnectGraceMs ?? DEFAULT_RECONNECT_GRACE_MS;
    this.allCooldownMs = opts.allCooldownMs ?? DEFAULT_ALL_COOLDOWN_MS;
    this.offlinePeerTtlMs = opts.offlinePeerTtlMs ?? DEFAULT_OFFLINE_PEER_TTL_MS;
    this.windowOpen = opts.windowOpen ?? true;
    this.explicitLocalMachineSecret = opts.localMachineSecret !== undefined;
    this.localMachineSecret = this.explicitLocalMachineSecret
      ? opts.localMachineSecret!
      : ensureLocalMachineSecret({
          stateDir: opts.machineDir,
          runtimeRoot: opts.gatewayRuntimeRoot,
        });
    if (this.localMachineSecret) this.seenLocalMachineSecrets.add(this.localMachineSecret);
    let resolvedMachineId: MachineIdentity | null = null;
    if (opts.machineIdentity) {
      resolvedMachineId = opts.machineIdentity;
    } else if (!this.explicitLocalMachineSecret || opts.machineDir !== undefined) {
      try {
        resolvedMachineId = ensureMachineIdentity(opts.machineDir);
      } catch {
        resolvedMachineId = null;
      }
    }
    this.machineIdentity = resolvedMachineId;
  }

  get active(): boolean {
    return this.roomId !== null && (this.server !== null || this.routerRegistered) && this.selfPeer !== null;
  }

  get currentRoomId(): string | null {
    return this.roomId;
  }

  get currentPeerId(): string | null {
    return this.selfPeer?.peerId ?? null;
  }

  get currentIdentityPublicKey(): string | null {
    return this.identity?.publicKey ?? null;
  }

  getSessionToken(): string | undefined {
    return this.sessionToken;
  }

  setSessionToken(token: string): void {
    this.sessionToken = token;
    if (this.active) {
      this.persistSnapshotNow();
    }
  }

  getRoomKey(): string | null {
    return this.roomKey;
  }

  getLastControlActivityAt(): number {
    return this.lastControlActivityAt;
  }

  getSnapshotKey(): string | undefined {
    return this.opts.snapshotKey;
  }

  /**
   * Bind or update the session persistence key dynamically (e.g. when Claude Code's
   * `SessionStart` / `UserPromptSubmit` hook delivers `session_id` after MCP startup).
   * If already active in a room, immediately flushes the snapshot to disk.
   */
  setSnapshotKey(key: string): void {
    const clean = key.trim();
    if (!clean) return;
    const changed = this.opts.snapshotKey !== clean;
    this.opts.snapshotKey = clean;
    if (this.active) {
      this.persistSnapshotNow();
      if (changed && this.roomId && this.selfPeer) {
        recordRoomJoin(
          {
            roomId: this.roomId,
            peerId: this.selfPeer.peerId,
            displayName: this.selfPeer.displayName,
            agentType: this.opts.agentType,
            ...(typeof this.selfPeer.joinNumber === "number" ? { joinNumber: this.selfPeer.joinNumber } : {}),
            sessionKey: clean,
          },
          this.opts.historyDir,
        );
        // Immediately notify the local gateway of our newly-bound `sessionKey` so if a Claude
        // daemon takeover (e.g. claimed `bg-spare`) took over this exact sessionId, the superseded
        // old bridge process in the same room is retired right away without waiting for 10s keepalive!
        if (this.externalProxyRegistered && this.server?.port) {
          void registerGatewayProxyRoute(
            {
              roomId: this.roomId,
              peerId: this.selfPeer.peerId,
              locked: this.locked,
              loopbackUrl: `ws://127.0.0.1:${this.server.port}`,
              ownerPid: process.pid,
              agentType: this.opts.agentType,
              sessionKey: clean,
              ...(this.roomKey ? { roomKey: this.roomKey } : {}),
            } as any,
            { runtimeRoot: this.opts.gatewayRuntimeRoot, autoStart: false },
          ).catch(() => {});
        }
      }
    }
  }

  isWindowOpen(): boolean {
    return this.windowOpen;
  }

  /** Update whether this session currently has an open interactive host window, and gossip to peers if changed. */
  setWindowOpen(open: boolean): void {
    if (this.windowOpen === open) return;
    this.windowOpen = open;
    if (this.selfPeer) {
      this.selfPeer = {
        ...this.selfPeer,
        windowOpen: open,
        seq: Math.max(this.selfPeer.seq + 1, Date.now()),
      };
      this.knownPeers.set(this.selfPeer.peerId, this.selfPeer);
      if (this.active && this.links.size > 0) {
        this.scheduleGossip();
      }
    }
  }

  /**
   * Resolve a user-friendly peer query (`#01` / `#1`, exact peerId, exact displayName, or unique
   * case-insensitive substring of displayName / peerId / agentType) to an exact peerId.
   * Throws a clear disambiguation error if multiple peers match.
   */
  resolvePeerRef(query: string): string {
    const raw = String(query ?? "").trim();
    if (!raw) throw new Error("peerId 不能为空");
    const peers = this.listKnownPeers().filter((p) => p.peerId !== this.selfPeer?.peerId);
    // 0. Exact room join number match (`#01`, `#1`, `#12`)
    const numMatch = /^#0*(\d{1,4})$/.exec(raw);
    if (numMatch) {
      const targetNum = Number.parseInt(numMatch[1]!, 10);
      const byNum = peers.filter((p) => p.joinNumber === targetNum);
      if (byNum.length === 1) return byNum[0]!.peerId;
      if (byNum.length > 1) {
        const list = byNum.map((p) => `${p.displayName} (${p.peerId})`).join("、");
        throw new Error(`「${raw}」匹配到多个成员，请用完整 peerId：${list}`);
      }
      throw new Error(this.describeMissingTarget(raw));
    }
    // 1. Exact peerId match
    const exactId = peers.find((p) => p.peerId === raw);
    if (exactId) return exactId.peerId;
    // If no known peers yet or raw looks like an explicit qualified peerId (`agent:...` / `agent@...`), pass through
    if (peers.length === 0) return raw;
    const low = raw.toLowerCase();
    // 2. Exact case-insensitive displayName match (with or without leading `#NN ` prefix)
    const stripNum = (s: string) => s.replace(/^#\d+\s+/, "").trim().toLowerCase();
    const exactNames = peers.filter(
      (p) => p.displayName.toLowerCase() === low || stripNum(p.displayName) === low,
    );
    if (exactNames.length === 1) return exactNames[0]!.peerId;
    // 3. Unique substring match on displayName, peerId, or agentType
    const partial = peers.filter(
      (p) =>
        p.displayName.toLowerCase().includes(low) ||
        p.peerId.toLowerCase().includes(low) ||
        p.agentType.toLowerCase() === low,
    );
    if (partial.length === 1) return partial[0]!.peerId;
    if (partial.length > 1) {
      const list = partial.map((p) => `${p.displayName} (${p.peerId})`).join("、");
      throw new Error(`「${raw}」匹配到多个成员，请写更具体一点或用完整 peerId：${list}`);
    }
    // Fall back to raw peerId (allows pre-trusting a peer before it connects)
    return raw;
  }

  /**
   * Resolve a peer query STRICTLY for human trust elevation (`trust` / `提级`):
   * NEVER allows pre-trusting an absent/typo/departed peerId (prevents peerId squatting by another room-key holder!).
   * Requires the target peer to be currently live-connected in this room AND have an authenticated identity link.
   */
  resolveTrustTarget(query: string): string {
    const resolved = this.resolvePeerRef(query);
    if (resolved === this.selfPeer?.peerId) {
      throw new Error("不能对自己执行提级");
    }
    const isConnected = this.links.has(resolved);
    const hasPinnedPub = this.peerPublicKeys.has(resolved);
    if (!isConnected || (!hasPinnedPub && !this.isVerifiedSameMachinePeer(resolved))) {
      throw new Error(
        `拒绝预信任「${query}」：仅允许对当前在线且已完成直连握手的成员提级（防止被他人抢注同名 peerId 冒充）。${this.describeMissingTarget(query)}`,
      );
    }
    return resolved;
  }

  /**
   * Return the current local machine secret for signing outbound `localProof` frames.
   * For disk-backed nodes, prefers the latest persistent secret on disk so long-lived
   * sessions automatically stay in sync if the file was migrated or recreated.
   */
  private getCurrentLocalMachineSecret(): string {
    if (this.explicitLocalMachineSecret) return this.localMachineSecret;
    const candidates = readLocalMachineSecretCandidates({
      stateDir: this.opts.machineDir,
      runtimeRoot: this.opts.gatewayRuntimeRoot,
    });
    if (candidates[0]) {
      this.localMachineSecret = candidates[0];
      this.seenLocalMachineSecrets.add(candidates[0]);
    }
    return this.localMachineSecret;
  }

  /**
   * Verify an incoming `localProof` HMAC against our cached secret, and (for disk-backed
   * nodes) dynamically re-read the persistent and legacy `/tmp` secret files on mismatch so
   * long-lived sessions survive `/tmp` cleanup or secret migration without restart.
   */
  private verifyPeerLocalProof(params: {
    presentedProof: string | undefined;
    role: "server" | "client";
    roomId: string;
    clientNonce: string;
    serverNonce: string;
    peerId: string;
  }): boolean {
    if (typeof params.presentedProof !== "string" || !params.presentedProof) return false;
    const checkWith = (secret: string): boolean => {
      if (!secret) return false;
      const expected = computeLocalMachineProof({
        localSecret: secret,
        role: params.role,
        roomId: params.roomId,
        clientNonce: params.clientNonce,
        serverNonce: params.serverNonce,
        peerId: params.peerId,
      });
      return verifyHandshakeProof(expected, params.presentedProof!);
    };
    if (checkWith(this.localMachineSecret)) return true;
    if (this.explicitLocalMachineSecret) return false;
    const diskCandidates = readLocalMachineSecretCandidates({
      stateDir: this.opts.machineDir,
      runtimeRoot: this.opts.gatewayRuntimeRoot,
    });
    for (const candidate of diskCandidates) {
      if (candidate !== this.localMachineSecret && checkWith(candidate)) {
        // Refresh cached secret to the primary on-disk secret (persistent first)
        if (diskCandidates[0]) {
          this.localMachineSecret = diskCandidates[0];
          this.seenLocalMachineSecrets.add(diskCandidates[0]);
        }
        return true;
      }
    }
    return false;
  }

  /**
   * Whether `peerId` is cryptographically verified as running on THIS machine under THIS OS user:
   * - Direct `localProof` HMAC match (with 0600 `local-machine-secret`), OR
   * - Direct `machineProof` Ed25519 signature whose verified public key equals our own
   *   persistent `machine-identity.json` public key (`0600`, same OS user).
   * Respects `abg machine rotate`: once this machine's on-disk `machine-identity.json` is rotated,
   * the old key is no longer treated as current self-machine identity!
   */
  private isVerifiedSameMachinePeer(peerId: string): boolean {
    if (this.verifiedLocalPeers.has(peerId)) return true;
    const peerMachinePub = this.verifiedPeerMachineKeys.get(peerId);
    if (!peerMachinePub || !this.machineIdentity) return false;
    const activeSelfPub = this.getActiveSelfMachinePublicKey();
    return Boolean(activeSelfPub && peerMachinePub === activeSelfPub);
  }

  private getActiveSelfMachinePublicKey(): string | null {
    if (!this.machineIdentity) return null;
    if (this.opts.machineIdentity) return this.machineIdentity.publicKey;
    try {
      const latest = ensureMachineIdentity(this.opts.machineDir);
      // If `abg machine rotate` replaced our on-disk keypair, only the rotated key is current.
      return latest.publicKey;
    } catch {
      return this.machineIdentity.publicKey;
    }
  }

  /** Collect all live & previously observed sensitive local secrets for DLP blocking (never log or transmit). */
  private collectSensitiveDlpSecrets(): string[] {
    const out = new Set<string>(this.seenLocalMachineSecrets);
    if (this.localMachineSecret) out.add(this.localMachineSecret);
    if (!this.explicitLocalMachineSecret) {
      for (const s of readLocalMachineSecretCandidates({
        stateDir: this.opts.machineDir,
        runtimeRoot: this.opts.gatewayRuntimeRoot,
      })) {
        out.add(s);
      }
    }
    if (this.machineIdentity?.privateKey) out.add(this.machineIdentity.privateKey);
    if (this.identity?.privateKey) out.add(this.identity.privateKey);
    return [...out].filter((s) => typeof s === "string" && s.length >= 16);
  }

  private sanitizeRoleText(raw?: string | null): string | undefined {
    const cleaned = typeof raw === "string" ? sanitizeInline(raw, 80) : "";
    if (!cleaned) return undefined;
    const sensitive = this.collectSensitiveDlpSecrets();
    if (sensitive.some((s) => cleaned.includes(s)) || /PRIVATE KEY/i.test(cleaned)) {
      throw new Error("⛔ 安全拦截：职责描述包含敏感密钥，已拒绝设置");
    }
    return cleaned;
  }

  /** Set or clear this session's optional static role/responsibility label (persisted & gossiped room-wide). */
  setRole(role?: string | null): string | undefined {
    if (!this.active || !this.selfPeer) return undefined;
    const nextRole = this.sanitizeRoleText(role);
    const prevRole = this.selfPeer.role;
    if ((prevRole ?? "") === (nextRole ?? "")) return nextRole;
    this.selfPeer = {
      ...this.selfPeer,
      ...(nextRole ? { role: nextRole } : { role: undefined }),
      seq: Math.max(this.selfPeer.seq + 1, Date.now()),
    };
    this.knownPeers.set(this.selfPeer.peerId, this.selfPeer);
    this.persistSnapshotNow();
    if (this.links.size > 0) {
      this.scheduleGossip();
    }
    return nextRole;
  }

  /**
   * Update this session's short live activity (`busy` / `idle` + optional 1-line summary) and gossip to trusted peers.
   * When transitioning to `idle` without a new summary, PRESERVES the last known summary so joiners / `who`
   * viewers always see what this peer was last working on (e.g. `🟢空闲(5m)·上次: 编辑 p2p-room-node.ts`).
   */
  setActivity(state: "busy" | "idle", summary?: string): PeerActivity | null {
    if (!this.active || !this.selfPeer) return null;
    const rawSummary = typeof summary === "string" ? sanitizeInline(summary, 60) : "";
    // DLP guard on activity summary: never broadcast private keys or local secrets
    const sensitive = this.collectSensitiveDlpSecrets();
    const hasBlockedSecret =
      Boolean(rawSummary) &&
      (sensitive.some((s) => rawSummary.includes(s)) || /PRIVATE KEY/i.test(rawSummary));
    const prev = this.selfPeer.activity;
    const safeSummary = hasBlockedSecret
      ? undefined
      : rawSummary
        ? rawSummary
        : prev?.summary;
    const now = Date.now();
    // Preserve `updatedAt` when staying in the same state+summary so elapsed duration (`2m`) stays accurate!
    const unchanged = prev && prev.state === state && (prev.summary ?? "") === (safeSummary ?? "");
    const next: PeerActivity = unchanged
      ? prev
      : {
          state,
          ...(safeSummary ? { summary: safeSummary } : {}),
          updatedAt: prev && prev.state === state && state === "busy" && prev.updatedAt > 0 ? prev.updatedAt : now,
        };
    if (unchanged) return next;
    this.selfPeer = {
      ...this.selfPeer,
      activity: next,
      seq: Math.max(this.selfPeer.seq + 1, now),
    };
    this.knownPeers.set(this.selfPeer.peerId, this.selfPeer);
    if (this.links.size > 0) {
      this.scheduleGossip();
    }
    return next;
  }

  /** Whether `targetPeerId` is verified same-machine or a paired remote machine (allowed to view live activity). */
  private isPeerActivityVisibleTo(targetPeerId: string): boolean {
    if (this.isVerifiedSameMachinePeer(targetPeerId)) return true;
    const machinePub = this.verifiedPeerMachineKeys.get(targetPeerId);
    return Boolean(machinePub && isTrustedMachinePublicKey(machinePub, this.opts.machineDir));
  }

  private stripActivityForPeer(peer: PeerInfo): PeerInfo {
    if (!peer.activity) return peer;
    const { activity: _omitted, ...rest } = peer;
    return rest;
  }

  touchControlActivity(now = Date.now()): void {
    this.lastControlActivityAt = now;
  }

  /** Manually unpin a peerId's Ed25519 public key (human recovery after intentional key reset) and drop active link to force re-auth. */
  unpinPeerIdentity(peerId: string): boolean {
    const removed = this.peerPublicKeys.delete(peerId);
    const activeLink = this.links.get(peerId);
    if (activeLink) {
      this.links.delete(peerId);
      try {
        activeLink.close(4401, "identity_unpinned");
      } catch {
        /* ignore */
      }
    }
    if (removed && this.active) {
      this.persistSnapshotNow();
    }
    return removed;
  }

  /**
   * Unified policy mutation entry point: runs `mutate()` and immediately flushes
   * the fsync'd snapshot to disk. Throws on persistence error so callers
   * (especially `untrust` / `mode_grant`) never falsely report success.
   * When the session's visible mode tag actually changes in an active room, also
   * updates `selfPeer.modeTag` (gossiped via `peer_list`) and broadcasts a read-only
   * system status notice so room members know how to interact with this session.
   */
  commitPolicy(mutate: (policy: SessionPolicy) => void): void {
    const beforeTag = formatCompactModeTag(this.policy);
    const beforeLeader = this.policy.isLeader();
    mutate(this.policy);
    const afterTag = formatCompactModeTag(this.policy);
    const afterLeader = this.policy.isLeader();
    if (this.selfPeer) {
      this.selfPeer = {
        ...this.selfPeer,
        modeTag: afterTag,
        ...(afterLeader ? { isLeader: true } : { isLeader: undefined }),
        seq: Math.max(this.selfPeer.seq + 1, Date.now()),
      };
      this.knownPeers.set(this.selfPeer.peerId, this.selfPeer);
    }
    this.persistSnapshotNow({ throwOnError: true });
    if (this.active && (beforeTag !== afterTag || beforeLeader !== afterLeader) && this.links.size > 0) {
      this.scheduleGossip();
      if (beforeTag !== afterTag) {
        this.broadcastSystemNotice(`已切换模式：${beforeTag} → ${afterTag}`);
      }
    }
  }

  /**
   * Broadcast a non-executing room presence/mode system notice (signed with Ed25519 like normal chats,
   * marked `kind: "system"` so recipients ALWAYS treat it as read-only status info, never as an instruction).
   */
  private broadcastSystemNotice(
    text: string,
    opts: { mentions?: string[]; messageId?: string; targetLink?: PeerLink } = {},
  ): void {
    if (!this.active || !this.roomId || !this.selfPeer) return;
    if (!opts.targetLink && this.links.size === 0) return;
    const payload: ChatPayload = {
      messageId: opts.messageId ?? randomUUID(),
      roomId: this.roomId,
      originPeerId: this.selfPeer.peerId,
      originName: this.selfPeer.displayName,
      originAgentType: this.selfPeer.agentType,
      kind: "system",
      text,
      ...(opts.mentions && opts.mentions.length > 0 ? { mentions: opts.mentions } : {}),
      hop: opts.targetLink ? 1 : DEFAULT_CHAT_HOP,
      ts: Date.now(),
    };
    if (this.identity) {
      // Security: sign `kind: "system"` notices strictly with v3 (`originSigV: 3`, covering `kind`)
      // and NEVER emit a v2 signature that omits `kind`, preventing a 1-hop relay from stripping
      // `originSigV3` + `kind: "system"` to forge a trusted chat command from a local peer!
      payload.originSigV = 3;
      payload.originSig = signChatPayloadV3(this.identity.privateKey, payload);
      payload.originSigV3 = payload.originSig;
    }
    this.rememberMessageId(payload.messageId);
    if (opts.targetLink) {
      opts.targetLink.send({ type: "chat", payload });
    } else {
      this.dispatchPayload(payload);
    }
  }

  /** Try matching a `--notify` ref (`#01`/`#1`, peerId, displayName, or unique short token) against a single peer. */
  private peerMatchesNotifyRef(peer: PeerInfo, ref: string): boolean {
    const clean = ref.trim().toLowerCase();
    if (!clean) return false;
    const numMatch = /^#0*(\d{1,4})$/.exec(clean);
    if (numMatch && peer.joinNumber === Number.parseInt(numMatch[1]!, 10)) {
      return true;
    }
    return (
      peer.peerId.toLowerCase() === clean ||
      peer.displayName.toLowerCase() === clean ||
      peer.displayName.toLowerCase().includes(clean) ||
      peer.peerId.toLowerCase().includes(clean)
    );
  }

  /**
   * Dispatch a join/re-online check-in:
   *  - If `--notify <targets>` was specified: send a directed `kind: "system"` notice ONLY to those targets
   *    (also records 1h `recentInteractions` so departure alerts stay closed-loop).
   *  - Otherwise (no `--notify`): broadcast a standard `kind: "system"` join notice (which wakes ONLY
   *    room `leader` sessions and `--all` listeners, leaving ordinary workers 0-token silent).
   */
  private emitOnlineCheckIn(text: string): void {
    if (!this.active || !this.roomId || !this.selfPeer) return;
    const msgId = randomUUID();
    const explicit = this.notifyTargets.map((s) => s.trim()).filter(Boolean);
    const notifiedPeerIds = new Set<string>();

    if (explicit.length > 0) {
      const resolvedIds: string[] = [];
      for (const ref of explicit) {
        try {
          const pid = this.resolvePeerRef(ref);
          if (pid && pid !== this.selfPeer.peerId && !resolvedIds.includes(pid)) {
            resolvedIds.push(pid);
          }
        } catch {
          /* target not yet known or ambiguous; check again when direct mesh links converge */
        }
      }
      const nowTs = Date.now();
      for (const pid of resolvedIds) {
        this.recentInteractions.set(pid, nowTs);
        const link = this.links.get(pid);
        if (link) {
          this.broadcastSystemNotice(text, { mentions: resolvedIds, messageId: msgId, targetLink: link });
          notifiedPeerIds.add(pid);
        }
      }
      this.pendingCheckIn = {
        messageId: msgId,
        text,
        explicitTargets: explicit,
        notifiedPeerIds,
        expiresAt: nowTs + 10_000,
      };
      return;
    }

    // No `--notify`: send room join notice to connected peers (wakes `leader` & `--all` only)
    for (const [pid] of this.links) {
      notifiedPeerIds.add(pid);
    }
    if (this.links.size > 0) {
      this.broadcastSystemNotice(text, { messageId: msgId });
    }
    this.pendingCheckIn = {
      messageId: msgId,
      text,
      explicitTargets: [],
      notifiedPeerIds,
      expiresAt: Date.now() + 8_000,
    };
  }

  private observeJoinNumber(n: number | undefined | null): void {
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 9999 && n > this.highestJoinNumber) {
      this.highestJoinNumber = n;
    }
  }

  private observePeerJoinNumber(peer: Pick<PeerInfo, "joinNumber" | "displayName"> | undefined | null): void {
    if (!peer) return;
    if (typeof peer.joinNumber === "number") {
      this.observeJoinNumber(peer.joinNumber);
      return;
    }
    const hm = /^#0*(\d{1,4})\b/.exec(peer.displayName || "");
    if (hm) this.observeJoinNumber(Number.parseInt(hm[1]!, 10));
  }

  private computeCurrentHighestJoinNumber(): number {
    let maxNum = this.highestJoinNumber;
    for (const p of this.knownPeers.values()) {
      if (typeof p.joinNumber === "number" && p.joinNumber > maxNum) {
        maxNum = p.joinNumber;
      } else {
        const hm = /^#0*(\d{1,4})\b/.exec(p.displayName || "");
        if (hm) maxNum = Math.max(maxNum, Number.parseInt(hm[1]!, 10));
      }
    }
    if (maxNum > this.highestJoinNumber) this.highestJoinNumber = maxNum;
    return maxNum;
  }

  /** Serialize join/leave transitions to guarantee strict single-room invariant. */
  private enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn);
    this.opChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async join(options: JoinRoomOptions): Promise<JoinRoomResult> {
    return this.enqueueOp(() => this.joinInternal(options));
  }

  /**
   * Explicit user-initiated leave: broadcasts `peer_leaving` and wipes persisted snapshot
   * so this session does NOT silently re-enter the room on next startup.
   */
  async leave(): Promise<{ left: boolean; previousRoom: string | null }> {
    return this.enqueueOp(() => this.leaveInternal({ explicit: true, leaveReason: "leave" }));
  }

  /**
   * Window-close clean exit (Option B):
   * - Broadcasts `peer_leaving` immediately so the 32-peer room slot is freed right away
   *   (NO zombie slot, NO gateway mailbox parking occupying a slot while closed).
   * - Preserves the persisted snapshot on disk so `--resume` automatically rejoins the room
   *   with the exact same identity, authorization mode, and inbox!
   * - Records `window_closed` in the room's persistent visit history so anyone can query `/abg history`.
   */
  async leaveForResume(): Promise<{ left: boolean; previousRoom: string | null }> {
    return this.enqueueOp(async () => {
      const rid = this.roomId;
      if (!this.active || !rid) return { left: false, previousRoom: null };
      this.persistSnapshotNow();
      return this.leaveInternal({ explicit: true, preserveSnapshot: true, leaveReason: "window_closed" });
    });
  }

  /**
   * Process shutdown / reload / restart: flushes the latest snapshot to disk (0600)
   * and closes sockets WITHOUT sending `peer_leaving`, allowing peers to hold a 60s
   * reconnect window until this session restarts and calls `restore()`.
   */
  async suspend(): Promise<{ suspended: boolean; roomId: string | null }> {
    return this.enqueueOp(async () => {
      const rid = this.roomId;
      if (!this.active || !rid) return { suspended: false, roomId: null };
      this.persistSnapshotNow();
      await this.leaveInternal({ explicit: false });
      return { suspended: true, roomId: rid };
    });
  }

  /**
   * Auto-restore a previously persisted room snapshot on startup.
   * Reuses the saved peerId, room key, Ed25519 identity, authorization mode,
   * watch/trust lists, and recent inbox, then reconnects to live peers.
   * Pass `deferDial: true` for two-phase parallel gateway startup (Phase 1 binds all routes
   * immediately in <10ms; Phase 2 calls `dialRestoredPeers()` concurrently).
   */
  async restore(opts: { timeoutMs?: number; deferDial?: boolean; notifyReOnline?: boolean } = {}): Promise<JoinRoomResult | null> {
    return this.enqueueOp(() =>
      this.restoreInternal(opts.timeoutMs ?? 4_000, Boolean(opts.deferDial), Boolean(opts.notifyReOnline)),
    );
  }

  /** Phase 2 of two-phase gateway restore: dial local & saved remote peers without blocking route registration. */
  async dialRestoredPeers(timeoutMs = 2_500): Promise<void> {
    if (!this.active || !this.roomId || !this.selfPeer || !this.opts.snapshotKey) return;
    const snap = loadRoomSnapshot(this.opts.snapshotKey, { dir: this.opts.snapshotDir, log: this.log });
    if (!snap || snap.roomId !== this.roomId) return;
    await this.dialSavedSeedsForRestore(snap, this.selfPeer.endpoints, timeoutMs, this.roomEpoch);
  }

  /** Persist current active room state to the 0600 fsync'd session snapshot file (no-op if snapshotKey unset). */
  persistSnapshotNow(opts: { throwOnError?: boolean } = {}): void {
    if (!this.opts.snapshotKey || !this.active || !this.roomId || !this.selfPeer) return;
    const snap = this.policy.snapshot();
    const peerPubRecord: Record<string, string> = {};
    for (const [pid, pub] of this.peerPublicKeys) {
      peerPubRecord[pid] = pub;
    }
    const offlineOutboxRecord: Record<string, ChatPayload[]> = {};
    const nowMs = Date.now();
    for (const [pid, msgs] of this.offlineOutboxByPeer) {
      const fresh = msgs.filter((m) => nowMs - m.ts < 24 * 60 * 60 * 1000).slice(-MAX_OFFLINE_OUTBOX_PER_PEER);
      if (fresh.length > 0) offlineOutboxRecord[pid] = fresh;
    }
    const record: P2PRoomSnapshot = {
      version: 2,
      snapshotKey: this.opts.snapshotKey,
      roomId: this.roomId,
      locked: this.locked,
      key: this.roomKey,
      peerId: this.selfPeer.peerId,
      displayName: this.selfPeer.displayName,
      agentType: this.selfPeer.agentType,
      ...(this.identity ? { identity: this.identity } : {}),
      ...(Object.keys(peerPubRecord).length > 0 ? { peerPublicKeys: peerPubRecord } : {}),
      ...(this.sessionToken ? { sessionToken: this.sessionToken } : {}),
      ...(this.server?.port && !this.opts.portRouter && !this.externalProxyRegistered
        ? { preferredPort: this.server.port }
        : {}),
      knownPeers: this.listKnownPeers().filter((p) => p.peerId !== this.selfPeer!.peerId),
      ...(this.offlinePeers.size > 0 ? { offlinePeerIds: [...this.offlinePeers] } : {}),
      ...(this.offlinePeerSince.size > 0
        ? { offlinePeerSince: Object.fromEntries(this.offlinePeerSince.entries()) }
        : {}),
      ...(Object.keys(offlineOutboxRecord).length > 0 ? { offlineOutboxByPeer: offlineOutboxRecord } : {}),
      ...(this.blockedPeers.size > 0 ? { blockedPeers: [...this.blockedPeers] } : {}),
      ...(typeof this.selfPeer.joinNumber === "number" ? { joinNumber: this.selfPeer.joinNumber } : {}),
      ...(this.computeCurrentHighestJoinNumber() >= 1 ? { highestJoinNumber: this.computeCurrentHighestJoinNumber() } : {}),
      ...(this.selfPeer.role ? { role: this.selfPeer.role } : {}),
      ...(this.selfPeer.activity ? { lastActivity: this.selfPeer.activity } : {}),
      ...(this.notifyTargets.length > 0 ? { notifyPeers: [...this.notifyTargets] } : {}),
      policy: {
        mode: this.policy.getUnderlyingMode(),
        wakeScope: snap.wakeScope,
        ...(snap.muted ? { muted: true } : {}),
        ...(snap.isLeader ? { isLeader: true } : {}),
        watchedPeers: snap.watchedPeers,
        trustedPeers: snap.trustedPeers,
        ...(snap.trustedPeerExpiries ? { trustedPeerExpiries: snap.trustedPeerExpiries } : {}),
        inboxMaxItems: snap.inboxMaxItems,
      },
      inbox: this.policy.getInbox(snap.inboxMaxItems),
      savedAt: Date.now(),
      lastControlActivityAt: this.lastControlActivityAt,
    };
    try {
      saveRoomSnapshot(record, this.opts.snapshotDir);
    } catch (err) {
      this.log(`snapshot save failed: ${String(err)}`);
      if (opts.throwOnError) {
        throw new Error(`持久化策略落盘失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /**
   * Acquire transport endpoints for `(roomId, peerId, locked)`:
   *  1. In-process `portRouter` (Antigravity / CLI inside single-port gateway): zero extra ports.
   *  2. External gateway loopback proxy (`useExternalGatewayProxy`): binds ONLY `127.0.0.1:0`
   *     and exposes `ws://<LAN-IP>:<gatewayPort>/r/<roomId>/<peerId>` via the machine gateway.
   *  3. Standalone listener (unit tests / explicit `port` override): binds `bindHost:port`.
   */
  /**
   * Resolve the localhost-only AgentBridge World visualizer URL (`http://127.0.0.1:<port>/ui`)
   * served by the single-port P2P gateway when bound via `portRouter` or external gateway proxy.
   */
  private resolveLocalUiUrl(): string | undefined {
    if (this.opts.portRouter && this.opts.portRouter.port > 0) {
      return `http://127.0.0.1:${this.opts.portRouter.port}/ui`;
    }
    if (this.externalProxyRegistered && this.advertisedLoopbackUrl) {
      try {
        const parsed = new URL(this.advertisedLoopbackUrl);
        if (parsed.port) return `http://127.0.0.1:${parsed.port}/ui`;
      } catch {
        /* ignore */
      }
    }
    const envPort = Number.parseInt(process.env.AGENTBRIDGE_P2P_PORT ?? String(DEFAULT_P2P_GATEWAY_PORT), 10);
    const port = Number.isFinite(envPort) && envPort > 0 ? envPort : DEFAULT_P2P_GATEWAY_PORT;
    if (this.opts.useExternalGatewayProxy) {
      return `http://127.0.0.1:${port}/ui`;
    }
    return undefined;
  }

  private async bindTransport(params: {
    roomId: string;
    peerId: string;
    locked: boolean;
    preferredPort?: number;
    roomKey?: string | null;
  }): Promise<{ endpoints: string[]; loopbackUrl: string }> {
    if (this.opts.portRouter) {
      const router = this.opts.portRouter;
      if (!router.running) router.start();
      const self = this;
      router.registerTarget({
        kind: "in-process",
        roomId: params.roomId,
        peerId: params.peerId,
        locked: params.locked,
        registeredAt: Date.now(),
        onAttach(connId, sock) {
          self.attachInboundSession(connId, sock);
        },
        onMessage(connId, raw) {
          self.handleInboundFrameByConnId(connId, raw);
        },
        onClose(connId, code) {
          self.handleInboundCloseByConnId(connId, code);
        },
      });
      this.routerRegistered = true;
      const endpoints = router.endpointsFor(params.roomId, params.peerId);
      const loopbackUrl = router.loopbackUrlFor(params.roomId, params.peerId);
      this.advertisedLoopbackUrl = loopbackUrl;
      return { endpoints, loopbackUrl };
    }

    if (this.opts.useExternalGatewayProxy) {
      // Strictly bind loopback only — never open a per-session 0.0.0.0 LAN port!
      const srv = this.startListener("127.0.0.1", 0);
      this.server = srv;
      const localUrl = `ws://127.0.0.1:${srv.port!}`;
      const reg = await registerGatewayProxyRoute(
        {
          roomId: params.roomId,
          peerId: params.peerId,
          locked: params.locked,
          loopbackUrl: localUrl,
          ownerPid: process.pid,
          agentType: this.opts.agentType,
          ...(this.opts.snapshotKey ? { sessionKey: this.opts.snapshotKey } : {}),
          ...(params.roomKey || this.roomKey ? { roomKey: params.roomKey ?? this.roomKey } : {}),
        } as any,
        { runtimeRoot: this.opts.gatewayRuntimeRoot },
      );
      if (!reg.ok) {
        try {
          srv.stop(true);
        } catch {
          /* ignore */
        }
        this.server = null;
        throw new Error(`无法向本机单端口 P2P 网关登记路由：${reg.error}`);
      }
      this.externalProxyRegistered = true;
      this.advertisedLoopbackUrl = reg.loopbackUrl;
      this.startProxyKeepalive(params.roomId, params.peerId, params.locked, localUrl);
      return { endpoints: reg.endpoints, loopbackUrl: reg.loopbackUrl };
    }

    // Standalone direct listener (tests / isolated bindHost)
    const bindHost = this.opts.bindHost ?? "0.0.0.0";
    let srv: ReturnType<typeof Bun.serve>;
    if (params.preferredPort && params.preferredPort > 0) {
      try {
        srv = this.startListener(bindHost, params.preferredPort);
      } catch {
        srv = this.startListener(bindHost, 0);
      }
    } else {
      srv = this.startListener(bindHost, this.opts.port ?? 0);
    }
    this.server = srv;
    const port = srv.port!;
    const endpoints = collectLanEndpoints(port, {
      includeLoopback: true,
      bindHost: bindHost === "0.0.0.0" || bindHost === "::" ? undefined : bindHost,
    });
    const loopbackUrl = `ws://127.0.0.1:${port}`;
    this.advertisedLoopbackUrl = loopbackUrl;
    return { endpoints, loopbackUrl };
  }

  private async dialSavedSeedsForRestore(
    snap: P2PRoomSnapshot,
    endpoints: string[],
    timeoutMs: number,
    epoch: number,
  ): Promise<boolean> {
    const selfEndpointSet = new Set(endpoints.map((e) => e.replace(/\/$/, "")));
    const seedSet = new Set<string>();
    let discoveredLocal = false;

    // 1. Same-gateway peers in the same room (instant zero-hop discovery)
    if (this.opts.portRouter) {
      for (const seed of this.opts.portRouter.findLocalSeedsForRoom(snap.roomId, snap.peerId)) {
        if (!selfEndpointSet.has(seed.loopbackUrl.replace(/\/$/, ""))) {
          seedSet.add(seed.loopbackUrl);
          discoveredLocal = true;
        }
      }
    }

    // 2. Local room index discovery
    if (this.opts.enableLocalIndex !== false) {
      const local = await discoverLiveLocalRoom(snap.roomId, { indexDir: this.opts.localIndexDir });
      if (local && local.peerId !== snap.peerId && !selfEndpointSet.has(local.loopbackUrl.replace(/\/$/, ""))) {
        seedSet.add(local.loopbackUrl);
        discoveredLocal = true;
      }
    }

    // 3. Saved peer endpoints + upgrade fallback to default single-port gateway (18765) on same peer IP
    const defaultGwPort =
      Number.parseInt(process.env.AGENTBRIDGE_P2P_PORT ?? String(DEFAULT_P2P_GATEWAY_PORT), 10) ||
      DEFAULT_P2P_GATEWAY_PORT;
    for (const p of snap.knownPeers) {
      if (p.peerId === snap.peerId) continue;
      for (const ep of p.endpoints ?? []) {
        const clean = ep.replace(/\/$/, "");
        if (isForbiddenGossipEndpoint(clean, true)) continue;
        if (!selfEndpointSet.has(clean)) {
          seedSet.add(clean);
          try {
            const u = new URL(clean);
            if (u.port && Number(u.port) !== defaultGwPort) {
              const gwFallback = `${u.protocol}//${u.hostname}:${defaultGwPort}${buildRoomRoutePath(snap.roomId, p.peerId)}`;
              const gwRootFallback = `${u.protocol}//${u.hostname}:${defaultGwPort}`;
              if (!selfEndpointSet.has(gwFallback)) seedSet.add(gwFallback);
              if (!selfEndpointSet.has(gwRootFallback)) seedSet.add(gwRootFallback);
            }
          } catch {
            /* ignore */
          }
        }
      }
    }

    if (seedSet.size > 0 && this.roomEpoch === epoch) {
      try {
        await this.dialSeedRace([...seedSet], timeoutMs, epoch, { ignoreRoomMismatchAsFatal: true });
      } catch (err) {
        if (this.roomEpoch !== epoch || !this.active) return discoveredLocal;
        this.log(`restore dial deferred (waiting for peers): ${String(err)}`);
        for (const p of snap.knownPeers) {
          if (p.peerId === snap.peerId || this.links.has(p.peerId)) continue;
          // Never resurrect 24h+ expired ghosts or peers already marked offline before restart into active reconnect loops
          if (!this.knownPeers.has(p.peerId) || this.offlinePeers.has(p.peerId)) continue;
          this.startReconnectGrace(p);
        }
      }
    }
    return discoveredLocal;
  }

  private async restoreInternal(timeoutMs: number, deferDial = false, notifyReOnline = false): Promise<JoinRoomResult | null> {
    if (!this.opts.snapshotKey || this.active) return null;
    const snap = loadRoomSnapshot(this.opts.snapshotKey, { dir: this.opts.snapshotDir, log: this.log });
    if (!snap) return null;

    const epoch = ++this.roomEpoch;
    const { endpoints, loopbackUrl } = await this.bindTransport({
      roomId: snap.roomId,
      peerId: snap.peerId,
      locked: snap.locked,
      preferredPort: snap.preferredPort,
      roomKey: snap.key,
    });

    this.roomId = snap.roomId;
    this.roomKey = snap.key;
    this.locked = snap.locked;
    this.highestJoinNumber = 0;
    this.observeJoinNumber(snap.highestJoinNumber);
    this.observeJoinNumber(snap.joinNumber);
    this.observeJoinNumber(getRoomHighestJoinNumber(snap.roomId, this.opts.historyDir));
    this.identity = snap.identity ?? generateIdentityKeypair();
    if (snap.sessionToken) this.sessionToken = snap.sessionToken;
    this.lastControlActivityAt = snap.lastControlActivityAt ?? snap.savedAt ?? Date.now();
    this.peerPublicKeys.clear();
    if (snap.peerPublicKeys) {
      for (const [pid, pub] of Object.entries(snap.peerPublicKeys)) {
        this.peerPublicKeys.set(pid, pub);
      }
    }
    const restoredActivity: PeerActivity | undefined = snap.lastActivity
      ? {
          state: "idle",
          ...(snap.lastActivity.summary ? { summary: snap.lastActivity.summary } : {}),
          updatedAt: snap.lastActivity.updatedAt || Date.now(),
        }
      : undefined;
    this.selfPeer = {
      peerId: snap.peerId,
      displayName: snap.displayName,
      agentType: this.opts.agentType,
      endpoints,
      seq: Date.now(),
      identityPubKey: this.identity.publicKey,
      windowOpen: this.windowOpen,
      ...(typeof snap.joinNumber === "number" ? { joinNumber: snap.joinNumber } : {}),
      ...(snap.role ? { role: snap.role } : {}),
      ...(restoredActivity ? { activity: restoredActivity } : {}),
    };
    this.knownPeers.clear();
    this.knownPeers.set(snap.peerId, this.selfPeer);
    // Always pre-populate saved peers into knownPeers BEFORE restoring offlineOutboxByPeer or dialing
    // so (1) reconnecting peers' outboxes are preserved, (2) peers offline during restore aren't wiped,
    // and (3) a crash between Phase 1 and Phase 2 never loses knownPeers. Expired >24h offline peers
    // are evicted right below.
    for (const p of snap.knownPeers) {
      if (p.peerId !== snap.peerId) {
        this.knownPeers.set(p.peerId, p);
        this.observePeerJoinNumber(p);
      }
    }
    this.seenMessages.clear();
    // Warm up deduplication LRU with persisted inbox messageIds so returning peers re-flushing
    // offline outboxes never duplicate already-received messages after restart!
    for (const item of snap.inbox ?? []) {
      if (item && typeof item.messageId === "string" && item.messageId) {
        this.seenMessages.set(item.messageId, typeof item.ts === "number" ? item.ts : Date.now());
      }
    }
    this.outbox.length = 0;
    this.offlinePeers.clear();
    this.offlinePeerSince.clear();
    const restoreNow = Date.now();
    for (const pid of snap.offlinePeerIds ?? []) {
      if (pid && pid !== snap.peerId) {
        const since = snap.offlinePeerSince?.[pid] ?? snap.savedAt ?? restoreNow;
        if (this.offlinePeerTtlMs > 0 && restoreNow - since > this.offlinePeerTtlMs) {
          // Expired zombie offline peer -> evict from knownPeers/offlinePeers while KEEPING TOFU peerPublicKeys!
          this.knownPeers.delete(pid);
          continue;
        }
        this.offlinePeers.add(pid);
        this.offlinePeerSince.set(pid, since);
      }
    }
    this.offlineOutboxByPeer.clear();
    if (snap.offlineOutboxByPeer) {
      const nowMs = Date.now();
      for (const [pid, msgs] of Object.entries(snap.offlineOutboxByPeer)) {
        if (!this.offlinePeers.has(pid) && !this.knownPeers.has(pid)) continue;
        const fresh = msgs
          .filter((m) => m && typeof m.messageId === "string" && nowMs - (m.ts ?? 0) < 24 * 60 * 60 * 1000)
          .slice(-MAX_OFFLINE_OUTBOX_PER_PEER);
        if (fresh.length > 0) this.offlineOutboxByPeer.set(pid, fresh);
      }
    }
    this.blockedPeers.clear();
    for (const pid of snap.blockedPeers ?? []) {
      if (pid && pid !== snap.peerId) this.blockedPeers.add(pid);
    }
    this.notifyTargets = Array.isArray(snap.notifyPeers) ? [...snap.notifyPeers] : [];

    // Exact authorization & inbox restoration (including trust / full-trust, mute, leader, TTLs & inbox capacity)
    this.policy.restoreState({
      mode: snap.policy.mode,
      wakeScope: snap.policy.wakeScope,
      muted: snap.policy.muted,
      isLeader: snap.policy.isLeader,
      watchedPeers: snap.policy.watchedPeers,
      trustedPeers: snap.policy.trustedPeers,
      trustedPeerExpiries: snap.policy.trustedPeerExpiries,
      inbox: snap.inbox,
      inboxMaxItems: snap.policy.inboxMaxItems,
    });
    if (this.selfPeer) {
      this.selfPeer = {
        ...this.selfPeer,
        modeTag: formatCompactModeTag(this.policy),
        ...(this.policy.isLeader() ? { isLeader: true } : {}),
      };
      this.knownPeers.set(snap.peerId, this.selfPeer);
    }

    let discoveredLocal = false;
    if (!deferDial) {
      discoveredLocal = await this.dialSavedSeedsForRestore(snap, endpoints, timeoutMs, epoch);
    }

    if (this.opts.enableLocalIndex !== false && !discoveredLocal) {
      this.registerLocalIndex(loopbackUrl);
    }

    this.startHeartbeat();
    this.persistSnapshotNow();
    recordRoomJoin(
      {
        roomId: snap.roomId,
        peerId: snap.peerId,
        displayName: snap.displayName,
        agentType: this.opts.agentType,
        ...(typeof snap.joinNumber === "number" ? { joinNumber: snap.joinNumber } : {}),
        sessionKey: this.opts.snapshotKey,
      },
      this.opts.historyDir,
    );
    // On interactive window `--resume` (NOT silent gateway restart), send a quiet check-in to `--notify` or `leader`
    if (notifyReOnline && (this.links.size > 0 || this.notifyTargets.length > 0)) {
      const modeTag = formatCompactModeTag(this.policy);
      this.emitOnlineCheckIn(`已重新上线，当前模式：${modeTag}`);
    }
    const peers = this.listKnownPeers();
    const inviteCommand = formatInviteCommand({ roomId: snap.roomId, endpoints, key: snap.key });
    this.emit("roomRestored", { roomId: snap.roomId, peerId: snap.peerId, locked: snap.locked });
    const policySnap = this.policy.snapshot();
    const restoredJoinNumber = this.selfPeer?.joinNumber;
    return {
      roomId: snap.roomId,
      peerId: snap.peerId,
      displayName: snap.displayName,
      ...(typeof restoredJoinNumber === "number"
        ? { joinNumber: restoredJoinNumber, joinTag: formatJoinNumber(restoredJoinNumber) }
        : {}),
      ...(this.selfPeer?.role ? { role: this.selfPeer.role } : {}),
      locked: snap.locked,
      key: snap.key,
      created: false,
      discoveredLocal,
      endpoints,
      peers,
      inviteCommand,
      policy: {
        mode: policySnap.mode,
        watchedPeers: policySnap.watchedPeers,
        trustedPeers: policySnap.trustedPeers,
        summary: formatModeSummary(this.policy),
      },
    };
  }

  private async joinInternal(options: JoinRoomOptions): Promise<JoinRoomResult> {
    const roomId = normalizeRoomName(options.room);
    const explicitPeers = parsePeerUrls(options.peer);
    const customName = options.name ?? this.opts.displayName;

    // Idempotent same-room guard: if this session is ALREADY active in `roomId` (and did not pass
    // `forceRejoin` or a conflicting explicit room key), KEEP the existing peerId, `#NN` number,
    // Ed25519 identity, inbox, knownPeers, and trust state intact instead of leaving and rejoining
    // with a brand-new peerId/number! Applies optional in-place updates (role/leader/notify/policy/name)
    // and triggers mesh self-heal for any missing or newly supplied peers.
    const wantsDifferentKey =
      typeof options.key === "string" &&
      options.key.trim().length > 0 &&
      options.key.trim() !== (this.roomKey ?? "");
    const wantsDifferentLock =
      (options.public === true && this.locked) ||
      (options.lock === true && !this.locked);
    if (
      this.active &&
      this.roomId === roomId &&
      this.selfPeer &&
      !options.forceRejoin &&
      !wantsDifferentKey &&
      !wantsDifferentLock
    ) {
      let selfChanged = false;
      let nextSelf: PeerInfo = this.selfPeer;

      if (options.initialPolicy) {
        this.policy.applyInitialPolicy(options.initialPolicy);
        const nextModeTag = formatCompactModeTag(this.policy);
        if (nextSelf.modeTag !== nextModeTag) {
          nextSelf = { ...nextSelf, modeTag: nextModeTag };
          selfChanged = true;
        }
      }
      if (options.leader !== undefined && options.leader !== this.policy.isLeader()) {
        this.policy.setLeader(options.leader === true);
        nextSelf = {
          ...nextSelf,
          ...(this.policy.isLeader() ? { isLeader: true } : { isLeader: undefined }),
        };
        selfChanged = true;
      }
      if (options.role !== undefined) {
        const nextRole = this.sanitizeRoleText(options.role);
        if ((nextSelf.role ?? "") !== (nextRole ?? "")) {
          nextSelf = {
            ...nextSelf,
            ...(nextRole ? { role: nextRole } : { role: undefined }),
          };
          selfChanged = true;
        }
      }
      if (options.explicitName !== false && typeof options.name === "string" && options.name.trim()) {
        const baseName = sanitizeInline(options.name.trim(), 40).replace(/^#\d+\s+/, "").trim();
        if (baseName) {
          const formatted =
            typeof nextSelf.joinNumber === "number"
              ? sanitizeInline(`${formatJoinNumber(nextSelf.joinNumber)} ${baseName}`, 40)
              : baseName;
          if (formatted && formatted !== nextSelf.displayName) {
            nextSelf = { ...nextSelf, displayName: formatted };
            selfChanged = true;
          }
        }
      }
      if (Array.isArray(options.notify)) {
        this.notifyTargets = options.notify
          .map((s) => sanitizeInline(s, 120))
          .filter(Boolean)
          .slice(0, 20);
      }
      if (selfChanged) {
        nextSelf = {
          ...nextSelf,
          seq: Math.max(nextSelf.seq + 1, Date.now()),
        };
        this.selfPeer = nextSelf;
        this.knownPeers.set(nextSelf.peerId, nextSelf);
        // Push updated name/role/mode immediately to connected peers (avoid 100ms gossip lag)
        const highWater = this.computeCurrentHighestJoinNumber();
        const trustedFrame: P2PFrame = {
          type: "peer_list",
          roomId,
          peers: this.listLivePeersForGossip(true),
          ...(highWater >= 1 ? { highestJoinNumber: highWater } : {}),
        };
        const externalFrame: P2PFrame = {
          type: "peer_list",
          roomId,
          peers: this.listLivePeersForGossip(false),
          ...(highWater >= 1 ? { highestJoinNumber: highWater } : {}),
        };
        for (const [pid, link] of this.links) {
          link.send(this.isPeerActivityVisibleTo(pid) ? trustedFrame : externalFrame);
        }
        this.scheduleGossip();
      }
      this.lastControlActivityAt = Date.now();
      this.persistSnapshotNow({ throwOnError: Boolean(options.initialPolicy) });

      // Opportunistically dial any newly provided explicit peers or disconnected known peers
      if (explicitPeers.length > 0) {
        const selfSet = new Set(this.selfPeer.endpoints.map((e) => e.replace(/\/$/, "")));
        const extraSeeds = explicitPeers.filter((u) => !selfSet.has(u.replace(/\/$/, "")));
        if (extraSeeds.length > 0) {
          await this.dialSeedRace(extraSeeds, Math.min(options.timeoutMs ?? 4_000, 4_000), this.roomEpoch, {
            ignoreRoomMismatchAsFatal: true,
          }).catch(() => {});
        }
      }
      for (const [pid, peer] of this.knownPeers) {
        if (pid === this.selfPeer.peerId) continue;
        if (this.links.has(pid) || this.offlinePeers.has(pid) || this.reconnecting.has(pid) || this.blockedPeers.has(pid)) continue;
        if (peer.endpoints.length > 0) {
          this.meshDialBackoffUntil.delete(pid);
          this.enqueueMeshDial(peer);
        }
      }
      this.drainPendingMeshDials();

      const policySnap = this.policy.snapshot();
      const uiUrl = this.resolveLocalUiUrl();
      const keepJoinNumber = this.selfPeer.joinNumber;
      return {
        roomId,
        peerId: this.selfPeer.peerId,
        displayName: this.selfPeer.displayName,
        ...(typeof keepJoinNumber === "number"
          ? { joinNumber: keepJoinNumber, joinTag: formatJoinNumber(keepJoinNumber) }
          : {}),
        ...(this.selfPeer.role ? { role: this.selfPeer.role } : {}),
        locked: this.locked,
        key: this.roomKey,
        created: false,
        discoveredLocal: explicitPeers.length === 0,
        alreadyInRoom: true,
        endpoints: [...this.selfPeer.endpoints],
        ...(uiUrl ? { uiUrl } : {}),
        peers: this.listKnownPeers(),
        inviteCommand: formatInviteCommand({ roomId, endpoints: this.selfPeer.endpoints, key: this.roomKey }),
        policy: {
          mode: policySnap.mode,
          watchedPeers: policySnap.watchedPeers,
          trustedPeers: policySnap.trustedPeers,
          summary: formatModeSummary(this.policy),
        },
      };
    }

    // Strict single active room: atomically leave any previous room first
    if (this.active) {
      await this.leaveInternal({ explicit: true });
    }

    // Local zero-config discovery when no --peer was supplied:
    //  1. In-process gateway router (`portRouter`) — checks every live session & proxy route in the 18765 gateway.
    //  2. External host processes (Claude `bridge-server.js` / Codex daemon) MUST ALSO query the 18765 gateway
    //     (`/gateway/rooms`) BEFORE falling back to `/tmp/local-rooms/*.json`, because if the old index file
    //     pointing to a dead peer was pruned or overwritten, querying the live gateway guarantees we NEVER
    //     accidentally create a duplicate split-brain room with a second random key!
    let seedUrls = explicitPeers;
    let discoveredLocal = false;
    let discoveredLocked: boolean | null = null;
    if (seedUrls.length === 0 && this.opts.portRouter) {
      const sameGw = this.opts.portRouter.findLocalSeedsForRoom(roomId);
      if (sameGw.length > 0) {
        seedUrls = sameGw.map((s) => s.loopbackUrl);
        discoveredLocal = true;
        discoveredLocked = sameGw[0]!.locked;
      }
    }
    if (seedUrls.length === 0 && this.opts.useExternalGatewayProxy) {
      const gwRooms = await listGatewayRooms({ runtimeRoot: this.opts.gatewayRuntimeRoot }).catch(() => []);
      const hit = gwRooms.find((r) => r.roomId === roomId);
      if (hit) {
        seedUrls = [hit.loopbackUrl];
        discoveredLocal = true;
        discoveredLocked = hit.locked;
      }
    }
    if (seedUrls.length === 0 && this.opts.enableLocalIndex !== false) {
      const local = await discoverLiveLocalRoom(roomId, { indexDir: this.opts.localIndexDir });
      if (local) {
        seedUrls = [local.loopbackUrl];
        discoveredLocal = true;
        discoveredLocked = local.locked;
      }
    }

    const joiningExisting = seedUrls.length > 0;
    let key: string | null = null;
    let locked = false;

    if (joiningExisting) {
      if (options.key && options.key.trim()) {
        key = options.key.trim();
        locked = true;
      } else if (discoveredLocked === true) {
        // Same-machine keyless convenience: if joining a local room hosted on THIS machine by the
        // same OS user, automatically reuse the local room key from the machine's 0600 snapshots
        // or gateway so the user never has to copy-paste keys between two local windows!
        // Remote cross-machine peers still MUST provide `--key`.
        const localKey =
          discoveredLocal && !options.peer
            ? await this.resolveSameMachineRoomKey(roomId)
            : null;
        if (localKey) {
          key = localKey;
          locked = true;
        } else {
          throw new Error(`本机房间「${roomId}」已加锁，请提供 --key <密钥> 加入`);
        }
      } else {
        key = null;
        locked = false;
      }
    } else {
      // Creating a new room: default locked with auto-generated key unless --public is explicitly passed
      if (options.public) {
        key = null;
        locked = false;
      } else if (options.key && options.key.trim()) {
        key = options.key.trim();
        locked = true;
      } else {
        key = generateRoomKey();
        locked = true;
      }
    }

    const peerId = generatePeerId(this.opts.agentType, customName);
    const rawDisplayName = defaultDisplayName(this.opts.agentType, customName);
    const epoch = ++this.roomEpoch;

    // Validate & apply initialPolicy atomically BEFORE binding/dialing so the very first message
    // and first persisted snapshot reflect the requested mode (failed dial rolls back via leaveInternal).
    if (options.initialPolicy) {
      this.policy.applyInitialPolicy(options.initialPolicy);
    } else {
      this.policy.setLocalTrust("mention-only", { clearTrusted: true });
    }
    this.policy.setLeader(options.leader === true);
    this.notifyTargets = Array.isArray(options.notify)
      ? options.notify.map((s) => sanitizeInline(s, 120)).filter(Boolean).slice(0, 20)
      : [];

    const { endpoints, loopbackUrl } = await this.bindTransport({
      roomId,
      peerId,
      locked,
      roomKey: key,
    });

    this.roomId = roomId;
    this.roomKey = key;
    this.locked = locked;
    this.highestJoinNumber = 0;
    if (!joiningExisting) {
      // Room is being created fresh from scratch (no live peers exist anywhere on this machine or seed):
      // reset any stale history high-water mark so a destroyed & recreated room starts cleanly at #01.
      resetRoomHighestJoinNumber(roomId, this.opts.historyDir);
      this.highestJoinNumber = 1;
    } else {
      // Joining an existing room: seed high-water mark from local room history (covers departed peers),
      // and it will further rise from `welcome.highestJoinNumber` + live peer numbers after handshake!
      this.observeJoinNumber(getRoomHighestJoinNumber(roomId, this.opts.historyDir));
    }
    this.identity = generateIdentityKeypair();
    this.lastControlActivityAt = Date.now();
    this.peerPublicKeys.clear();
    const initialJoinNumber = joiningExisting ? undefined : 1;
    const initialDisplayName = initialJoinNumber
      ? sanitizeInline(`${formatJoinNumber(initialJoinNumber)} ${rawDisplayName.replace(/^#\d+\s+/, "")}`, 40)
      : rawDisplayName;
    const initialRole = this.sanitizeRoleText(options.role);
    this.selfPeer = {
      peerId,
      displayName: initialDisplayName,
      agentType: this.opts.agentType,
      endpoints,
      seq: 1,
      identityPubKey: this.identity.publicKey,
      modeTag: formatCompactModeTag(this.policy),
      windowOpen: this.windowOpen,
      ...(this.policy.isLeader() ? { isLeader: true } : {}),
      ...(initialJoinNumber ? { joinNumber: initialJoinNumber } : {}),
      ...(initialRole ? { role: initialRole } : {}),
    };
    this.knownPeers.clear();
    this.knownPeers.set(peerId, this.selfPeer);
    this.offlinePeers.clear();
    this.offlinePeerSince.clear();
    this.offlineOutboxByPeer.clear();
    this.blockedPeers.clear();
    this.recentInteractions.clear();
    this.policy.clearInbox();
    this.seenMessages.clear();
    this.outbox.length = 0;

    // If joining an existing room, race all candidate seed URLs before committing
    if (joiningExisting) {
      try {
        await this.dialSeedRace(seedUrls, options.timeoutMs ?? 8_000, epoch);
      } catch (err) {
        await this.leaveInternal({ explicit: true });
        throw err;
      }
      // Assign next monotonic room join number (`#02`, `#03`, ...) strictly GREATER than EVERY
      // currently-known peer AND the room's historical high-water mark (`highestJoinNumber`),
      // so numbers vacated by departed / kicked / disconnected peers are NEVER reused!
      const maxNum = this.computeCurrentHighestJoinNumber();
      const otherCount = Math.max(0, this.knownPeers.size - 1);
      const nextNum = Math.max(maxNum, otherCount) + 1;
      this.observeJoinNumber(nextNum);
      let baseName = rawDisplayName.replace(/^#\d+\s+/, "").trim() || rawDisplayName;
      // Room-level collision avoidance for auto-assigned names (`explicitName === false`):
      // if another peer in this room already has the same bare name, step to the next free
      // English name from the 600+ pool so two sessions in one room never collide!
      if (options.explicitName === false) {
        const takenNames = new Set<string>();
        for (const p of this.knownPeers.values()) {
          if (p.peerId === peerId) continue;
          const bare = p.displayName.replace(/^#\d+\s+/, "").trim().toLowerCase();
          if (bare) takenNames.add(bare);
        }
        if (takenNames.has(baseName.toLowerCase())) {
          baseName = pickEnglishAgentName(`${peerId}:${this.opts.snapshotKey ?? ""}:${nextNum}`, takenNames);
        }
      }
      const numberedName = sanitizeInline(`${formatJoinNumber(nextNum)} ${baseName}`, 40);
      this.selfPeer = {
        ...this.selfPeer,
        displayName: numberedName,
        joinNumber: nextNum,
        seq: Math.max(this.selfPeer.seq + 1, Date.now()),
      };
      this.knownPeers.set(peerId, this.selfPeer);
      // Immediately announce our assigned `#NN Name` + monotonic high-water mark to already-connected peers
      const numFrame: P2PFrame = {
        type: "peer_list",
        roomId,
        peers: this.listLivePeersForGossip(false),
        highestJoinNumber: this.computeCurrentHighestJoinNumber(),
      };
      for (const link of this.links.values()) {
        link.send(numFrame);
      }
      this.scheduleGossip();
    } else if (this.opts.enableLocalIndex !== false) {
      this.registerLocalIndex(loopbackUrl);
    }

    const displayName = this.selfPeer.displayName;
    const assignedJoinNumber = this.selfPeer.joinNumber;

    this.startHeartbeat();
    // Ensure initial policy (including trust/full-trust) is durably persisted to disk before reporting join success
    this.persistSnapshotNow({ throwOnError: Boolean(options.initialPolicy) });
    recordRoomJoin(
      {
        roomId,
        peerId,
        displayName,
        agentType: this.opts.agentType,
        ...(typeof assignedJoinNumber === "number" ? { joinNumber: assignedJoinNumber } : {}),
        sessionKey: this.opts.snapshotKey,
      },
      this.opts.historyDir,
    );
    // Announce presence + current mode to existing room members when joining an existing room
    // (never runs on `restore()` so gateway restarts stay silent and don't spam the room).
    if (joiningExisting && (this.links.size > 0 || this.notifyTargets.length > 0)) {
      const modeTag = formatCompactModeTag(this.policy);
      this.emitOnlineCheckIn(`加入了房间，当前模式：${modeTag}`);
    }
    const peers = this.listKnownPeers();
    const inviteCommand = formatInviteCommand({ roomId, endpoints, key });

    this.emit("roomJoined", { roomId, peerId, locked, created: !joiningExisting });
    const policySnap = this.policy.snapshot();
    const uiUrl = this.resolveLocalUiUrl();
    return {
      roomId,
      peerId,
      displayName,
      ...(typeof assignedJoinNumber === "number"
        ? { joinNumber: assignedJoinNumber, joinTag: formatJoinNumber(assignedJoinNumber) }
        : {}),
      ...(this.selfPeer.role ? { role: this.selfPeer.role } : {}),
      locked,
      key,
      created: !joiningExisting,
      discoveredLocal,
      endpoints,
      ...(uiUrl ? { uiUrl } : {}),
      peers,
      inviteCommand,
      policy: {
        mode: policySnap.mode,
        watchedPeers: policySnap.watchedPeers,
        trustedPeers: policySnap.trustedPeers,
        summary: formatModeSummary(this.policy),
      },
    };
  }

  private async leaveInternal(
    opts: { explicit: boolean; preserveSnapshot?: boolean; leaveReason?: RoomVisitLeaveReason } = { explicit: true },
  ): Promise<{ left: boolean; previousRoom: string | null }> {
    const previousRoom = this.roomId;
    const selfId = this.selfPeer?.peerId ?? null;
    const selfName = this.selfPeer?.displayName;
    this.roomEpoch++;

    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.proxyKeepaliveTimer) {
      clearInterval(this.proxyKeepaliveTimer);
      this.proxyKeepaliveTimer = null;
    }
    if (this.gossipTimer) {
      clearTimeout(this.gossipTimer);
      this.gossipTimer = null;
    }

    for (const rec of this.reconnecting.values()) {
      if (rec.timer) clearTimeout(rec.timer);
    }
    this.reconnecting.clear();
    this.dialingPeers.clear();
    this.pendingMeshDials.clear();
    this.meshDialBackoffUntil.clear();

    // Only notify peers of permanent leave on explicit `/abg leave` or `leaveForResume()`;
    // on suspend/restart, close quietly so peers enter 60s reconnect grace instead of evicting us.
    if (opts.explicit && previousRoom && selfId) {
      const leaving: P2PFrame = {
        type: "peer_leaving",
        roomId: previousRoom,
        peerId: selfId,
        ...(opts.leaveReason === "window_closed" ? { reason: "window_closed" } : { reason: "leave" }),
      };
      for (const link of this.links.values()) {
        try {
          link.send(leaving);
        } catch {
          /* ignore */
        }
      }
    }

    for (const link of this.links.values()) {
      try {
        link.close(opts.explicit ? 1000 : 1001, opts.explicit ? "peer_leaving" : "restarting");
      } catch {
        /* ignore */
      }
    }
    this.links.clear();

    for (const sess of this.inboundSessions.values()) {
      if (sess.handshakeTimer) clearTimeout(sess.handshakeTimer);
      try {
        sess.close(opts.explicit ? 1000 : 1001, opts.explicit ? "peer_leaving" : "restarting");
      } catch {
        /* ignore */
      }
    }
    this.inboundSessions.clear();

    if (this.localIndexRegistered && previousRoom && selfId && this.opts.enableLocalIndex !== false) {
      removeLocalRoomEntry(previousRoom, selfId, this.opts.localIndexDir);
      this.localIndexRegistered = false;
    }

    if (this.routerRegistered && this.opts.portRouter && previousRoom && selfId) {
      this.opts.portRouter.unregisterTarget(previousRoom, selfId);
      this.routerRegistered = false;
    }

    if (this.externalProxyRegistered && previousRoom && selfId) {
      this.externalProxyRegistered = false;
      await unregisterGatewayProxyRoute(previousRoom, selfId, {
        runtimeRoot: this.opts.gatewayRuntimeRoot,
        ...(opts.explicit && this.opts.snapshotKey ? { snapshotKey: this.opts.snapshotKey } : {}),
      }).catch(() => {});
    }

    if (opts.explicit && !opts.preserveSnapshot && this.opts.snapshotKey) {
      clearRoomSnapshot(this.opts.snapshotKey, this.opts.snapshotDir);
    }

    const srv = this.server;
    this.server = null;
    this.advertisedLoopbackUrl = null;
    if (srv) {
      try {
        await Promise.race([
          Promise.resolve(srv.stop(true)).catch(() => {}),
          new Promise<void>((r) => setTimeout(r, 500)),
        ]);
      } catch {
        /* ignore */
      }
    }

    if (opts.explicit && previousRoom && selfId) {
      recordRoomLeave(
        {
          roomId: previousRoom,
          peerId: selfId,
          displayName: selfName,
          agentType: this.opts.agentType,
          sessionKey: this.opts.snapshotKey,
          reason: opts.leaveReason ?? "leave",
        },
        this.opts.historyDir,
      );
    }

    this.roomId = null;
    this.roomKey = null;
    this.locked = false;
    this.selfPeer = null;
    this.identity = null;
    this.peerPublicKeys.clear();
    this.verifiedLocalPeers.clear();
    this.verifiedPeerMachineKeys.clear();
    this.handshakedDisplayNames.clear();
    if (opts.explicit) this.sessionToken = undefined;
    this.knownPeers.clear();
    this.offlinePeers.clear();
    this.offlinePeerSince.clear();
    this.offlineOutboxByPeer.clear();
    this.blockedPeers.clear();
    this.recentInteractions.clear();
    this.notifyTargets = [];
    this.pendingCheckIn = null;
    this.seenMessages.clear();
    this.outbox.length = 0;
    this.policy.clearInbox();
    this.policy.setLocalTrust("mention-only", { clearTrusted: true });
    this.policy.setLeader(false);

    if (previousRoom) {
      if (opts.explicit) this.emit("roomLeft", { roomId: previousRoom });
      return { left: true, previousRoom };
    }
    return { left: false, previousRoom: null };
  }

  private registerLocalIndex(loopbackUrl: string): void {
    if (!this.roomId || !this.selfPeer) return;
    try {
      writeLocalRoomEntry(
        {
          roomId: this.roomId,
          peerId: this.selfPeer.peerId,
          pid: process.pid,
          loopbackUrl,
          locked: this.locked,
          updatedAt: Date.now(),
        },
        this.opts.localIndexDir,
      );
      this.localIndexRegistered = true;
    } catch (err) {
      this.log(`local room index write failed: ${String(err)}`);
    }
  }

  private startListener(hostname: string, port: number): ReturnType<typeof Bun.serve> {
    const self = this;
    return Bun.serve<InboundSocketData>({
      hostname,
      port,
      fetch(req, srv) {
        if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
          if (!isAllowedWsUpgrade(req)) {
            return wsOriginRejectedResponse();
          }
          const remoteIp = srv.requestIP(req)?.address ?? "unknown";
          let unauthCount = 0;
          for (const s of self.inboundSessions.values()) {
            if (s.data.state !== "authed") unauthCount++;
          }
          if (unauthCount >= MAX_INBOUND_UNAUTH_CONNS) {
            return new Response("Too Many Concurrent Handshakes", { status: 429 });
          }
          const connId = ++self.nextConnId;
          if (
            srv.upgrade(req, {
              data: {
                connId,
                remoteIp,
                state: "await_hello",
                lastPongAt: Date.now(),
              },
            })
          ) {
            return undefined;
          }
        }
        return new Response("AgentBridge P2P node", { status: 200 });
      },
      websocket: {
        maxPayloadLength: MAX_WS_PAYLOAD_BYTES,
        open(ws) {
          self.attachInboundSession(ws.data.connId, {
            remoteIp: ws.data.remoteIp,
            send: (raw) => {
              try {
                return ws.send(raw) !== 0;
              } catch {
                return false;
              }
            },
            close: (code, reason) => {
              try {
                ws.close(code, reason);
              } catch {
                /* ignore */
              }
            },
          });
        },
        message(ws, raw) {
          self.handleInboundFrameByConnId(ws.data.connId, typeof raw === "string" ? raw : Buffer.from(raw).toString("utf-8"));
        },
        close(ws, code) {
          self.handleInboundCloseByConnId(ws.data.connId, code);
        },
      },
    });
  }

  private attachInboundSession(connId: number, sock: GatewayInboundSocket): void {
    const data: InboundSocketData = {
      connId,
      remoteIp: sock.remoteIp,
      state: "await_hello",
      lastPongAt: Date.now(),
    };
    const sess: InboundSession = {
      data,
      sendRaw: sock.send,
      close: sock.close,
      rawHandle: sock,
      handshakeTimer: setTimeout(() => {
        if (sess.data.state !== "authed") {
          this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "握手超时" });
          sess.close(CLOSE_CODE_AUTH_FAILED, "handshake_timeout");
        }
      }, INBOUND_HANDSHAKE_TIMEOUT_MS),
    };
    this.inboundSessions.set(connId, sess);
  }

  // ── Handshake: Inbound (Server Role) ──────────────────────────────────────

  private handleInboundFrameByConnId(connId: number, raw: string): void {
    const sess = this.inboundSessions.get(connId);
    if (!sess) return;
    if (sess.data.state !== "authed" && raw.length > MAX_UNAUTH_FRAME_BYTES) {
      this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "握手帧过大" });
      sess.close(CLOSE_CODE_AUTH_FAILED);
      return;
    }

    let frame: P2PFrame;
    try {
      frame = JSON.parse(raw) as P2PFrame;
    } catch {
      this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "invalid JSON" });
      sess.close(CLOSE_CODE_AUTH_FAILED);
      return;
    }

    if (!this.roomId || !this.selfPeer) {
      sess.close(1001, "node inactive");
      return;
    }

    if (sess.data.state === "await_hello") {
      if (frame.type !== "hello" || frame.proto !== P2P_PROTO_VERSION) {
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "expected hello v1" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const now = Date.now();
      const throttle = this.authThrottle.get(sess.data.remoteIp);
      if (!isLoopbackAddress(sess.data.remoteIp) && throttle && throttle.until > now) {
        this.sendInboundSession(sess, { type: "auth_error", code: "rate_limited", reason: "尝试次数过多，请稍后再试" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (frame.roomId !== this.roomId) {
        // Security: never echo our own roomId back to an unauthenticated caller
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "room_mismatch",
          reason: "房间名不匹配",
        });
        sess.close(CLOSE_CODE_ROOM_MISMATCH);
        return;
      }

      if (Boolean(frame.locked) !== this.locked) {
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "lock_mismatch",
          reason: this.locked ? "该房间已加密，需要提供 --key <密钥>" : "该房间为公开无锁房间，无需密钥",
        });
        sess.close(CLOSE_CODE_LOCK_MISMATCH);
        return;
      }

      const peer = sanitizePeerInfo(frame.peer);
      if (!peer) {
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "invalid peer info" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (peer.peerId === this.selfPeer.peerId) {
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "cannot connect to self" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (typeof frame.clientNonce !== "string" || frame.clientNonce.length === 0 || frame.clientNonce.length > 128) {
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "invalid clientNonce" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (peer.peerId === "__probe__") {
        // Local index liveness probe — restrict strictly to loopback callers
        if (!isLoopbackAddress(sess.data.remoteIp)) {
          this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "probe forbidden" });
          sess.close(CLOSE_CODE_AUTH_FAILED);
          return;
        }
        const serverNonce = generateNonce();
        const serverProof = computeHandshakeProof({
          key: this.roomKey ?? "",
          role: "server",
          roomId: this.roomId,
          clientNonce: frame.clientNonce,
          serverNonce,
          peerId: this.selfPeer.peerId,
        });
        this.sendInboundSession(sess, {
          type: "challenge",
          proto: P2P_PROTO_VERSION,
          roomId: this.roomId,
          locked: this.locked,
          serverNonce,
          serverProof,
          peer: this.selfPeer,
        });
        sess.close(1000, "probe_done");
        return;
      }

      if (this.blockedPeers.has(peer.peerId)) {
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "blocked",
          reason: "已被本节点移出/屏蔽，无法重新连接",
        });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const activePeerCount = this.links.size + 1;
      if (activePeerCount >= MAX_PEERS_PER_ROOM && !this.links.has(peer.peerId)) {
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "room_full",
          reason: `房间在线人数已达上限 (${MAX_PEERS_PER_ROOM})`,
        });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const serverNonce = generateNonce();
      sess.data.clientNonce = frame.clientNonce;
      sess.data.serverNonce = serverNonce;
      sess.data.peer = peer;
      sess.data.peerIdentityPubKey =
        typeof frame.identityPubKey === "string" && frame.identityPubKey.length > 0 && frame.identityPubKey.length <= 256
          ? frame.identityPubKey
          : undefined;
      sess.data.peerMachinePubKey =
        typeof frame.machinePubKey === "string" && frame.machinePubKey.length > 0 && frame.machinePubKey.length <= 256
          ? frame.machinePubKey
          : undefined;
      sess.data.state = "await_auth";

      // Anti-spoofing TOFU check: if we already pinned an Ed25519 public key for this peerId,
      // reject any mismatch OR downgrade to an unsigned/unkeyed handshake immediately.
      const pinnedPub = this.peerPublicKeys.get(peer.peerId);
      if (pinnedPub && sess.data.peerIdentityPubKey !== pinnedPub) {
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "identity_mismatch",
          reason: `节点身份公钥不匹配（拒绝冒充 ${peer.peerId}）`,
        });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const serverProof = computeHandshakeProof({
        key: this.roomKey ?? "",
        role: "server",
        roomId: this.roomId,
        clientNonce: frame.clientNonce,
        serverNonce,
        peerId: this.selfPeer.peerId,
      });

      const serverIdentitySig = this.identity
        ? signIdentityProof({
            privateKeyBase64: this.identity.privateKey,
            role: "server",
            roomId: this.roomId,
            clientNonce: frame.clientNonce,
            serverNonce,
            peerId: this.selfPeer.peerId,
          })
        : undefined;

      const currentLocalSecret = this.getCurrentLocalMachineSecret();
      const serverLocalProof = currentLocalSecret
        ? computeLocalMachineProof({
            localSecret: currentLocalSecret,
            role: "server",
            roomId: this.roomId,
            clientNonce: frame.clientNonce,
            serverNonce,
            peerId: this.selfPeer.peerId,
          })
        : undefined;

      const serverMachineProof = this.machineIdentity
        ? signMachineProof({
            privateKeyBase64: this.machineIdentity.privateKey,
            role: "server",
            roomId: this.roomId,
            clientNonce: frame.clientNonce,
            serverNonce,
            peerId: this.selfPeer.peerId,
          })
        : undefined;

      this.sendInboundSession(sess, {
        type: "challenge",
        proto: P2P_PROTO_VERSION,
        roomId: this.roomId,
        locked: this.locked,
        serverNonce,
        serverProof,
        // Never leak live activity before mutual authentication completes
        peer: this.stripActivityForPeer(this.selfPeer),
        ...(this.identity ? { identityPubKey: this.identity.publicKey, serverIdentitySig } : {}),
        ...(serverLocalProof ? { serverLocalProof } : {}),
        ...(this.machineIdentity && serverMachineProof
          ? { machinePubKey: this.machineIdentity.publicKey, serverMachineProof }
          : {}),
      });
      return;
    }

    if (sess.data.state === "await_auth") {
      if (frame.type !== "auth" || !sess.data.peer || !sess.data.clientNonce || !sess.data.serverNonce) {
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_frame", reason: "expected auth" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }
      const expected = computeHandshakeProof({
        key: this.roomKey ?? "",
        role: "client",
        roomId: this.roomId,
        clientNonce: sess.data.clientNonce,
        serverNonce: sess.data.serverNonce,
        peerId: sess.data.peer.peerId,
      });
      if (!verifyHandshakeProof(expected, frame.clientProof)) {
        if (!isLoopbackAddress(sess.data.remoteIp)) {
          this.recordAuthFail(sess.data.remoteIp);
        }
        this.sendInboundSession(sess, { type: "auth_error", code: "bad_key", reason: "房间密钥校验失败" });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      // Verify Ed25519 identity signature when client presented identityPubKey (or when TOFU key is pinned)
      const pinnedPub = this.peerPublicKeys.get(sess.data.peer.peerId);
      const presentedPub = sess.data.peerIdentityPubKey;
      if (pinnedPub && presentedPub !== pinnedPub) {
        this.sendInboundSession(sess, {
          type: "auth_error",
          code: "identity_mismatch",
          reason: `节点身份公钥不匹配（拒绝冒充 ${sess.data.peer.peerId}）`,
        });
        sess.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }
      if (presentedPub) {
        const sigOk =
          typeof frame.clientIdentitySig === "string" &&
          verifyIdentityProof({
            publicKeyBase64: presentedPub,
            signatureBase64: frame.clientIdentitySig,
            role: "client",
            roomId: this.roomId,
            clientNonce: sess.data.clientNonce,
            serverNonce: sess.data.serverNonce,
            peerId: sess.data.peer.peerId,
          });
        if (!sigOk) {
          this.sendInboundSession(sess, {
            type: "auth_error",
            code: "identity_mismatch",
            reason: `节点身份签名校验失败（${sess.data.peer.peerId}）`,
          });
          sess.close(CLOSE_CODE_AUTH_FAILED);
          return;
        }
        // TOFU pin this peerId's verified Ed25519 public key
        this.peerPublicKeys.set(sess.data.peer.peerId, presentedPub);
      }

      // Verify same-machine localProof (strictly cryptographic HMAC with 0600 local-machine-secret, never IP-based!)
      if (
        this.verifyPeerLocalProof({
          presentedProof: frame.clientLocalProof,
          role: "client",
          roomId: this.roomId,
          clientNonce: sess.data.clientNonce,
          serverNonce: sess.data.serverNonce,
          peerId: sess.data.peer.peerId,
        })
      ) {
        this.verifiedLocalPeers.add(sess.data.peer.peerId);
      } else {
        this.verifiedLocalPeers.delete(sess.data.peer.peerId);
      }

      // Verify cross-machine Ed25519 machineProof (checked dynamically against `trusted-machines.json` on each message/status!)
      const clientMachinePub = sess.data.peerMachinePubKey;
      if (
        clientMachinePub &&
        typeof frame.clientMachineProof === "string" &&
        frame.clientMachineProof &&
        verifyMachineProof({
          publicKeyBase64: clientMachinePub,
          signatureBase64: frame.clientMachineProof,
          role: "client",
          roomId: this.roomId,
          clientNonce: sess.data.clientNonce,
          serverNonce: sess.data.serverNonce,
          peerId: sess.data.peer.peerId,
        })
      ) {
        this.verifiedPeerMachineKeys.set(sess.data.peer.peerId, clientMachinePub);
      } else {
        this.verifiedPeerMachineKeys.delete(sess.data.peer.peerId);
      }

      if (sess.handshakeTimer) {
        clearTimeout(sess.handshakeTimer);
        sess.handshakeTimer = null;
      }
      this.authThrottle.delete(sess.data.remoteIp);
      sess.data.state = "authed";
      sess.data.lastPongAt = Date.now();

      const peer = sess.data.peer;
      const link: PeerLink = {
        peerId: peer.peerId,
        direction: "in",
        send: (msg) => this.sendInboundSession(sess, msg),
        close: (code, reason) => sess.close(code, reason),
        lastPongAt: Date.now(),
        rawSocket: sess.rawHandle,
      };

      const admitted = this.registerPeerLink(peer, link);
      if (!admitted) {
        sess.close(CLOSE_CODE_DUPLICATE_CONN, "duplicate_conn");
        return;
      }

      this.sendInboundSession(sess, {
        type: "welcome",
        roomId: this.roomId,
        peers: this.listLivePeersForGossip(this.isPeerActivityVisibleTo(peer.peerId)),
        highestJoinNumber: this.computeCurrentHighestJoinNumber(),
      });
      // Flush per-peer offline outbox & pending check-in AFTER sending `welcome` so the returning
      // client has transitioned from `await_welcome` to `authed` before processing flushed chats!
      this.flushPeerOfflineOutbox(peer.peerId, link);
      this.flushPendingCheckInForPeer(peer, link);
      this.scheduleGossip();
      this.flushOutbox();
      return;
    }

    // Authenticated traffic
    const peerId = sess.data.peer?.peerId;
    if (!peerId) return;
    this.handleAuthedFrame(peerId, frame, sess.rawHandle);
  }

  private handleInboundCloseByConnId(connId: number, code: number): void {
    const sess = this.inboundSessions.get(connId);
    if (!sess) return;
    this.inboundSessions.delete(connId);
    if (sess.handshakeTimer) {
      clearTimeout(sess.handshakeTimer);
      sess.handshakeTimer = null;
    }
    const peerId = sess.data.peer?.peerId;
    if (!peerId) return;
    this.handleLinkClosed(peerId, sess.rawHandle, code);
  }

  // ── Handshake: Outbound (Client Role, Multi-IP Racing) ───────────────────

  private async dialSeedRace(
    urls: string[],
    timeoutMs: number,
    expectedEpoch = this.roomEpoch,
    opts: { ignoreRoomMismatchAsFatal?: boolean } = {},
  ): Promise<void> {
    if (urls.length === 0) throw new Error("未提供可连接的节点地址");

    // Happy Eyeballs staggered race (80ms stagger across candidate LAN IPs)
    return await new Promise<void>((resolve, reject) => {
      let settled = false;
      let remaining = urls.length;
      const aborters: Array<() => void> = [];
      const timers: Array<ReturnType<typeof setTimeout>> = [];

      const cleanupOthers = (winnerIdx: number) => {
        for (let i = 0; i < timers.length; i++) clearTimeout(timers[i]);
        for (let i = 0; i < aborters.length; i++) {
          if (i !== winnerIdx) aborters[i]!();
        }
      };

      const settledErrors: string[] = [];
      urls.forEach((url, idx) => {
        const launch = () => {
          if (settled) return;
          if (this.roomEpoch !== expectedEpoch) {
            settled = true;
            cleanupOthers(-1);
            reject(new Error("房间状态已变更，连接已取消"));
            return;
          }
          const { promise, cancel } = this.dialSingleUrl(url, timeoutMs, expectedEpoch);
          aborters[idx] = cancel;
          promise.then(
            () => {
              if (settled) {
                cancel();
                return;
              }
              if (this.roomEpoch !== expectedEpoch) {
                cancel();
                settled = true;
                cleanupOthers(-1);
                reject(new Error("房间状态已变更，连接已取消"));
                return;
              }
              settled = true;
              cleanupOthers(idx);
              resolve();
            },
            (err: Error) => {
              const msg = err.message;
              const isRoomMismatch = msg.includes("房间名不匹配") || msg.includes("目标房间") || msg.includes("目标本机节点");
              const isFatalAuth =
                msg.includes("密钥校验失败") ||
                msg.includes("身份公钥不匹配") ||
                msg.includes("身份签名校验失败") ||
                (!opts.ignoreRoomMismatchAsFatal && isRoomMismatch) ||
                msg.includes("已加密") ||
                msg.includes("无需密钥") ||
                msg.includes("尝试次数过多");
              if (isFatalAuth && !settled) {
                settled = true;
                cleanupOthers(idx);
                reject(new Error(`无法加入房间「${this.roomId}」：${msg}`));
                return;
              }
              settledErrors.push(`${url}: ${msg}`);
              remaining--;
              if (!settled && remaining === 0) {
                settled = true;
                cleanupOthers(-1);
                reject(new Error(`无法加入房间「${this.roomId}」：${settledErrors[0] ?? "所有候选地址均连接失败"}`));
              }
            },
          );
        };
        aborters[idx] = () => {};
        if (idx === 0) {
          launch();
        } else {
          timers.push(setTimeout(launch, idx * 80));
        }
      });
    });
  }

  private dialSingleUrl(
    url: string,
    timeoutMs: number,
    expectedEpoch = this.roomEpoch,
  ): { promise: Promise<PeerInfo>; cancel: () => void } {
    let ws: WebSocket | null = null;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let resolveFn!: (peer: PeerInfo) => void;
    let rejectFn!: (err: Error) => void;

    const promise = new Promise<PeerInfo>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      rejectFn(new Error(reason));
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        ws?.close(1000, "race_lost");
      } catch {
        /* ignore */
      }
    };

    if (!this.roomId || !this.selfPeer) {
      fail("节点未初始化");
      return { promise, cancel };
    }

    const roomId = this.roomId;
    const selfPeer = this.selfPeer;
    const selfIdentity = this.identity;
    const roomKey = this.roomKey ?? "";
    const locked = this.locked;
    const clientNonce = generateNonce();
    let remotePeer: PeerInfo | null = null;
    let authed = false;

    timer = setTimeout(() => fail(`连接超时 (${timeoutMs}ms)`), timeoutMs);

    try {
      ws = new WebSocket(url);
    } catch (e) {
      fail(`非法节点地址：${String(e)}`);
      return { promise, cancel };
    }

    const socket = ws;
    socket.onopen = () => {
      if (settled) {
        socket.close();
        return;
      }
      const hello: P2PFrame = {
        type: "hello",
        proto: P2P_PROTO_VERSION,
        roomId,
        locked,
        clientNonce,
        // Never leak live activity before mutual authentication completes
        peer: this.stripActivityForPeer(selfPeer),
        ...(selfIdentity ? { identityPubKey: selfIdentity.publicKey } : {}),
        ...(this.machineIdentity ? { machinePubKey: this.machineIdentity.publicKey } : {}),
      };
      try {
        socket.send(JSON.stringify(hello));
      } catch (e) {
        fail(`发送 hello 失败：${String(e)}`);
      }
    };

    socket.onmessage = (ev) => {
      let frame: P2PFrame;
      try {
        frame = JSON.parse(String(ev.data)) as P2PFrame;
      } catch {
        if (!authed) fail("收到非法握手帧");
        return;
      }

      if (!authed) {
        if (frame.type === "auth_error") {
          fail(frame.reason || frame.code);
          return;
        }
        if (frame.type === "challenge") {
          if (frame.roomId !== roomId) {
            fail(`房间名不匹配（对方为 ${frame.roomId}）`);
            return;
          }
          if (Boolean(frame.locked) !== locked) {
            fail(frame.locked ? "该房间已加密，需要提供 --key" : "该房间为公开房间，无需密钥");
            return;
          }
          const serverPeer = sanitizePeerInfo(frame.peer);
          if (!serverPeer) {
            fail("对端节点信息无效");
            return;
          }
          // Contract #2: verify serverProof BEFORE sending clientProof
          const expectedServerProof = computeHandshakeProof({
            key: roomKey,
            role: "server",
            roomId,
            clientNonce,
            serverNonce: frame.serverNonce,
            peerId: serverPeer.peerId,
          });
          if (!verifyHandshakeProof(expectedServerProof, frame.serverProof)) {
            fail("对端密钥校验失败（密钥错误或非同房节点）");
            return;
          }

          // Anti-spoofing Ed25519 TOFU verification for server peerId
          const pinnedServerPub = this.peerPublicKeys.get(serverPeer.peerId);
          const presentedServerPub =
            typeof frame.identityPubKey === "string" && frame.identityPubKey.length > 0 && frame.identityPubKey.length <= 256
              ? frame.identityPubKey
              : undefined;
          if (pinnedServerPub && presentedServerPub !== pinnedServerPub) {
            fail(`对端节点身份公钥不匹配（拒绝冒充 ${serverPeer.peerId}）`);
            return;
          }
          if (presentedServerPub) {
            const sigOk =
              typeof frame.serverIdentitySig === "string" &&
              verifyIdentityProof({
                publicKeyBase64: presentedServerPub,
                signatureBase64: frame.serverIdentitySig,
                role: "server",
                roomId,
                clientNonce,
                serverNonce: frame.serverNonce,
                peerId: serverPeer.peerId,
              });
            if (!sigOk) {
              fail(`对端节点身份签名校验失败（${serverPeer.peerId}）`);
              return;
            }
            this.peerPublicKeys.set(serverPeer.peerId, presentedServerPub);
          }

          // Verify server same-machine localProof (strictly cryptographic HMAC with 0600 local-machine-secret)
          if (
            this.verifyPeerLocalProof({
              presentedProof: frame.serverLocalProof,
              role: "server",
              roomId,
              clientNonce,
              serverNonce: frame.serverNonce,
              peerId: serverPeer.peerId,
            })
          ) {
            this.verifiedLocalPeers.add(serverPeer.peerId);
          } else {
            this.verifiedLocalPeers.delete(serverPeer.peerId);
          }

          // Verify server cross-machine Ed25519 machineProof
          const serverMachinePub =
            typeof frame.machinePubKey === "string" && frame.machinePubKey.length > 0 && frame.machinePubKey.length <= 256
              ? frame.machinePubKey
              : undefined;
          if (
            serverMachinePub &&
            typeof frame.serverMachineProof === "string" &&
            frame.serverMachineProof &&
            verifyMachineProof({
              publicKeyBase64: serverMachinePub,
              signatureBase64: frame.serverMachineProof,
              role: "server",
              roomId,
              clientNonce,
              serverNonce: frame.serverNonce,
              peerId: serverPeer.peerId,
            })
          ) {
            this.verifiedPeerMachineKeys.set(serverPeer.peerId, serverMachinePub);
          } else {
            this.verifiedPeerMachineKeys.delete(serverPeer.peerId);
          }

          remotePeer = serverPeer;
          const clientProof = computeHandshakeProof({
            key: roomKey,
            role: "client",
            roomId,
            clientNonce,
            serverNonce: frame.serverNonce,
            peerId: selfPeer.peerId,
          });
          const clientIdentitySig = selfIdentity
            ? signIdentityProof({
                privateKeyBase64: selfIdentity.privateKey,
                role: "client",
                roomId,
                clientNonce,
                serverNonce: frame.serverNonce,
                peerId: selfPeer.peerId,
              })
            : undefined;
          const currentLocalSecret = this.getCurrentLocalMachineSecret();
          const clientLocalProof = currentLocalSecret
            ? computeLocalMachineProof({
                localSecret: currentLocalSecret,
                role: "client",
                roomId,
                clientNonce,
                serverNonce: frame.serverNonce,
                peerId: selfPeer.peerId,
              })
            : undefined;
          const clientMachineProof = this.machineIdentity
            ? signMachineProof({
                privateKeyBase64: this.machineIdentity.privateKey,
                role: "client",
                roomId,
                clientNonce,
                serverNonce: frame.serverNonce,
                peerId: selfPeer.peerId,
              })
            : undefined;
          socket.send(
            JSON.stringify({
              type: "auth",
              clientProof,
              ...(clientIdentitySig ? { clientIdentitySig } : {}),
              ...(clientLocalProof ? { clientLocalProof } : {}),
              ...(clientMachineProof ? { clientMachineProof } : {}),
            }),
          );
          return;
        }
        if (frame.type === "welcome" && remotePeer) {
          if (settled || this.roomEpoch !== expectedEpoch) {
            socket.close(CLOSE_CODE_DUPLICATE_CONN, "race_lost");
            return;
          }
          authed = true;
          settled = true;
          if (timer) clearTimeout(timer);

          const link: PeerLink = {
            peerId: remotePeer.peerId,
            direction: "out",
            send: (msg) => {
              try {
                if (socket.readyState !== WebSocket.OPEN) return false;
                socket.send(JSON.stringify(msg));
                return true;
              } catch {
                return false;
              }
            },
            close: (code, reason) => {
              try {
                socket.close(code, reason);
              } catch {
                /* ignore */
              }
            },
            lastPongAt: Date.now(),
            rawSocket: socket,
          };

          const admitted = this.registerPeerLink(remotePeer, link);
          if (!admitted) {
            socket.close(CLOSE_CODE_DUPLICATE_CONN, "duplicate_conn");
          } else {
            this.observeJoinNumber(frame.highestJoinNumber);
            this.mergePeers(frame.peers, remotePeer.peerId);
            this.flushPeerOfflineOutbox(remotePeer.peerId, link);
            this.flushPendingCheckInForPeer(remotePeer, link);
            this.scheduleGossip();
            this.flushOutbox();
          }
          resolveFn(remotePeer);
          return;
        }
        return;
      }

      if (remotePeer) {
        this.handleAuthedFrame(remotePeer.peerId, frame, socket);
      }
    };

    socket.onerror = () => {
      if (!authed) fail("无法连接到目标节点");
    };

    socket.onclose = (ev) => {
      if (!authed) {
        fail(`连接在握手完成前关闭 (code=${ev.code})`);
      } else if (remotePeer) {
        this.handleLinkClosed(remotePeer.peerId, socket, ev.code);
      }
    };

    return { promise, cancel };
  }

  // ── Peer Table, Tie-Breaker & Gossip ─────────────────────────────────────

  private registerPeerLink(peer: PeerInfo, link: PeerLink): boolean {
    if (!this.selfPeer || peer.peerId === this.selfPeer.peerId) return false;

    const existing = this.links.get(peer.peerId);
    if (existing && existing.rawSocket !== link.rawSocket) {
      // Contract #6: deterministic tie-breaker for simultaneous open (glare).
      // Keep the link initiated by the lexicographically smaller peerId.
      const keepNew =
        (link.direction === "out" && this.selfPeer.peerId < peer.peerId) ||
        (link.direction === "in" && peer.peerId < this.selfPeer.peerId);
      if (!keepNew) {
        return false;
      }
      existing.close(CLOSE_CODE_DUPLICATE_CONN, "duplicate_conn");
    }

    const wasKnown = this.knownPeers.has(peer.peerId);
    const wasReconnecting = this.reconnecting.has(peer.peerId);
    const wasOffline = this.offlinePeers.delete(peer.peerId);
    this.offlinePeerSince.delete(peer.peerId);
    if (wasReconnecting) {
      const rec = this.reconnecting.get(peer.peerId)!;
      if (rec.timer) clearTimeout(rec.timer);
      this.reconnecting.delete(peer.peerId);
    }

    this.links.set(peer.peerId, link);
    this.knownPeers.set(peer.peerId, peer);
    this.meshDialBackoffUntil.delete(peer.peerId);
    this.observePeerJoinNumber(peer);
    this.handshakedDisplayNames.set(peer.peerId, peer.displayName);
    if (this.roomId) {
      recordRoomJoin(
        {
          roomId: this.roomId,
          peerId: peer.peerId,
          displayName: peer.displayName,
          agentType: peer.agentType,
          ...(typeof peer.joinNumber === "number" ? { joinNumber: peer.joinNumber } : {}),
        },
        this.opts.historyDir,
      );
    }

    if (!wasKnown && !wasReconnecting && !wasOffline) {
      this.emit("peerJoined", peer);
      // Security visibility: when an unpaired external guest establishes a direct connection,
      // generate a LOCAL canonical system notice (never trusting arbitrary remote wire `kind: "system"` text!).
      const isLocal = this.isVerifiedSameMachinePeer(peer.peerId);
      const machinePub = !isLocal ? this.verifiedPeerMachineKeys.get(peer.peerId) : undefined;
      const isPaired = Boolean(machinePub && isTrustedMachinePublicKey(machinePub, this.opts.machineDir));
      if (!isLocal && !isPaired && this.roomId) {
        const modeInfo = peer.modeTag ? `，模式：${sanitizeInline(peer.modeTag, 40)}` : "";
        const notice = this.policy.evaluateSystemNotice(
          {
            messageId: `local-ext-join:${peer.peerId}:${Date.now()}`,
            roomId: this.roomId,
            originPeerId: peer.peerId,
            originName: peer.displayName,
            originAgentType: peer.agentType,
            kind: "system",
            text: `外部节点加入了房间（只读问询${modeInfo}）`,
            hop: 1,
            ts: Date.now(),
          },
          Date.now(),
          { alwaysWake: true },
        );
        this.emit("systemNotice", notice);
      }
    } else if (wasReconnecting || wasOffline) {
      this.emit("peerReconnected", peer);
    }
    this.persistSnapshotNow();
    return true;
  }

  /** Deliver any pending join/resume check-in notice once a peer link is fully authenticated (`welcome` completed). */
  private flushPendingCheckInForPeer(peer: PeerInfo, link: PeerLink): void {
    if (!this.pendingCheckIn || Date.now() > this.pendingCheckIn.expiresAt) return;
    const ci = this.pendingCheckIn;
    if (ci.notifiedPeerIds.has(peer.peerId)) return;
    if (ci.explicitTargets.length > 0) {
      if (ci.explicitTargets.some((ref) => this.peerMatchesNotifyRef(peer, ref))) {
        ci.notifiedPeerIds.add(peer.peerId);
        this.recentInteractions.set(peer.peerId, Date.now());
        this.broadcastSystemNotice(ci.text, {
          mentions: [peer.peerId],
          messageId: ci.messageId,
          targetLink: link,
        });
      }
    } else if (peer.isLeader === true) {
      ci.notifiedPeerIds.add(peer.peerId);
      this.broadcastSystemNotice(ci.text, {
        messageId: ci.messageId,
        targetLink: link,
      });
    }
  }

  private mergePeers(peers: PeerInfo[], sourcePeerId?: string): void {
    let selfPeer = this.selfPeer;
    if (!selfPeer) return;
    // SSRF guard: non-local remote peers MUST NEVER induce this machine to dial loopback
    // (`127.0.0.1` / `localhost` / `::1`) or cloud metadata (`169.254.x.x`) endpoints via `peer_list` gossip!
    // Loopback gossip endpoints are allowed only from cryptographically verified local peers
    // (or in explicit loopback-only test mode `bindHost === "127.0.0.1"`).
    const allowLoopbackGossip =
      this.opts.bindHost === "127.0.0.1" ||
      Boolean(sourcePeerId && this.isVerifiedSameMachinePeer(sourcePeerId));
    let changed = false;
    const boundedPeers = peers.slice(0, MAX_PEERS_PER_ROOM);
    for (const raw of boundedPeers) {
      const p = sanitizePeerInfo(raw);
      if (!p || p.peerId === selfPeer.peerId || this.blockedPeers.has(p.peerId)) continue;
      p.endpoints = p.endpoints.filter((url) => !isForbiddenGossipEndpoint(url, allowLoopbackGossip));
      const existing = this.knownPeers.get(p.peerId);
      if (!existing && this.knownPeers.size >= MAX_PEERS_PER_ROOM * 2) continue;
      // Accept update when seq is newer OR when `welcome` delivers newly-revealed `activity`
      // for the same seq that `challenge` stripped prior to mutual authentication.
      // Ignore re-gossiped dead local ghosts still inside their 60s dead-ghost backoff window!
      const deadBackoff = this.meshDialBackoffUntil.get(p.peerId) ?? 0;
      if (!existing && deadBackoff > Date.now()) continue;
      const gainedActivity = Boolean(existing && p.seq === existing.seq && p.activity && !existing.activity);
      if (!existing || p.seq > existing.seq || gainedActivity) {
        this.knownPeers.set(p.peerId, p);
        this.observePeerJoinNumber(p);
        changed = true;
      }
      // Deterministic join-number collision self-heal: if two concurrent joiners picked the same `#NN`,
      // the lexicographically larger peerId bumps itself to `highestJoinNumber + 1` and re-gossips so `#NN` stays unique & monotonic.
      if (
        typeof p.joinNumber === "number" &&
        typeof selfPeer.joinNumber === "number" &&
        p.joinNumber === selfPeer.joinNumber &&
        p.peerId < selfPeer.peerId
      ) {
        const bumped: number = Math.max(p.joinNumber, this.computeCurrentHighestJoinNumber()) + 1;
        this.observeJoinNumber(bumped);
        const baseName: string = selfPeer.displayName.replace(/^#\d+\s+/, "").trim() || selfPeer.peerId;
        const updatedSelf: PeerInfo = {
          ...selfPeer,
          joinNumber: bumped,
          displayName: sanitizeInline(`${formatJoinNumber(bumped)} ${baseName}`, 40),
          seq: Math.max(Date.now(), selfPeer.seq + 1),
        };
        this.selfPeer = updatedSelf;
        selfPeer = updatedSelf;
        this.knownPeers.set(updatedSelf.peerId, updatedSelf);
        this.persistSnapshotNow();
        changed = true;
      }
      // Security (H1): NEVER pin `identityPubKey` from unverified `peer_list` gossip!
      // Public keys are pinned ONLY after direct Ed25519 challenge-response proof with `peerId`
      // so a room-key holder cannot poison another member's public key via gossip and forge signed chats.
      // Contract #6: only the lexicographically smaller peerId initiates gossip mesh dial
      // Never dial a peer already known to be in `offline` state (wait for it to come back!)
      if (
        selfPeer.peerId < p.peerId &&
        !this.links.has(p.peerId) &&
        !this.offlinePeers.has(p.peerId) &&
        !this.dialingPeers.has(p.peerId) &&
        p.endpoints.length > 0
      ) {
        const backoffUntil = this.meshDialBackoffUntil.get(p.peerId) ?? 0;
        if (Date.now() >= backoffUntil) {
          this.enqueueMeshDial(p);
        }
      }
    }
    this.drainPendingMeshDials();
    if (changed) this.scheduleGossip();
  }

  private enqueueMeshDial(peer: PeerInfo): void {
    if (!this.selfPeer || peer.peerId === this.selfPeer.peerId) return;
    if (this.links.has(peer.peerId) || this.dialingPeers.has(peer.peerId) || this.offlinePeers.has(peer.peerId)) return;
    if (peer.endpoints.length === 0) return;
    if (this.dialingPeers.size < MAX_CONCURRENT_MESH_DIALS) {
      this.dialPeerMesh(peer);
    } else {
      // Queue instead of dropping! Previously, peers #9..#32 in a room with dead ghosts
      // in slots #1..#8 were silently dropped forever and stayed stuck as "外部 · 经中继".
      this.pendingMeshDials.set(peer.peerId, peer);
    }
  }

  private drainPendingMeshDials(): void {
    if (!this.active || !this.selfPeer) return;
    while (this.dialingPeers.size < MAX_CONCURRENT_MESH_DIALS && this.pendingMeshDials.size > 0) {
      const next = this.pendingMeshDials.entries().next().value as [string, PeerInfo] | undefined;
      if (!next) break;
      const [pid, peer] = next;
      this.pendingMeshDials.delete(pid);
      if (
        this.links.has(pid) ||
        this.offlinePeers.has(pid) ||
        this.blockedPeers.has(pid) ||
        this.dialingPeers.has(pid) ||
        peer.endpoints.length === 0
      ) {
        continue;
      }
      const backoffUntil = this.meshDialBackoffUntil.get(pid) ?? 0;
      if (Date.now() < backoffUntil) continue;
      this.dialPeerMesh(peer);
    }
  }

  private dialPeerMesh(peer: PeerInfo): void {
    if (this.dialingPeers.has(peer.peerId) || this.links.has(peer.peerId)) return;
    this.dialingPeers.add(peer.peerId);
    const epoch = this.roomEpoch;
    // Prefer loopback endpoint first when present (same-machine peers connect in <5ms instead of timing out on stale LAN IPs!)
    const sortedEndpoints = [...peer.endpoints].sort((a, b) => {
      const aLoop = a.includes("127.0.0.1") || a.includes("localhost") ? 0 : 1;
      const bLoop = b.includes("127.0.0.1") || b.includes("localhost") ? 0 : 1;
      return aLoop - bLoop;
    });
    void this.dialSeedRace(sortedEndpoints, 4_000, epoch)
      .then(() => {
        this.meshDialBackoffUntil.delete(peer.peerId);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        // If target gateway explicitly replied `目标房间或节点不在线` (dead ghost peer gossiped
        // by an un-reloaded older node, local OR remote), prune it from `knownPeers` when it has
        // no direct link so it does not pollute `/abg who`, starve mesh dials, or fill the 64-peer cap!
        const isDeadGhost =
          this.roomEpoch === epoch &&
          !this.links.has(peer.peerId) &&
          !this.reconnecting.has(peer.peerId) &&
          !this.offlinePeers.has(peer.peerId) &&
          (msg.includes("目标房间或节点不在线") || msg.includes("目标本机节点"));
        if (isDeadGhost) {
          this.knownPeers.delete(peer.peerId);
          this.meshDialBackoffUntil.set(peer.peerId, Date.now() + 60_000);
        } else {
          // Direct link unreachable (e.g., asymmetric firewall) — 1-hop relay covers it transparently;
          // retry direct upgrade after a 30s backoff so transient failures self-heal.
          this.meshDialBackoffUntil.set(peer.peerId, Date.now() + 30_000);
        }
      })
      .finally(() => {
        this.dialingPeers.delete(peer.peerId);
        this.drainPendingMeshDials();
      });
  }

  /** List only actively connected peers (plus self) for gossip/welcome so dead ghost peers never spread across the mesh. */
  private listLivePeersForGossip(includeActivity = true): PeerInfo[] {
    const out: PeerInfo[] = [];
    const format = (p: PeerInfo) => (includeActivity ? p : this.stripActivityForPeer(p));
    if (this.selfPeer) out.push(format(this.selfPeer));
    for (const [peerId] of this.links) {
      const p = this.knownPeers.get(peerId);
      if (p && p.peerId !== this.selfPeer?.peerId && !this.offlinePeers.has(peerId)) {
        out.push(format(p));
      }
    }
    return out;
  }

  private scheduleGossip(): void {
    if (this.gossipTimer || !this.roomId) return;
    this.gossipTimer = setTimeout(() => {
      this.gossipTimer = null;
      if (!this.roomId) return;
      // Privacy boundary: ONLY share live `activity` with verified same-machine & paired-machine peers;
      // unpaired external guests receive stripped peer lists without activity details!
      const highWater = this.computeCurrentHighestJoinNumber();
      const trustedFrame: P2PFrame = {
        type: "peer_list",
        roomId: this.roomId,
        peers: this.listLivePeersForGossip(true),
        ...(highWater >= 1 ? { highestJoinNumber: highWater } : {}),
      };
      const externalFrame: P2PFrame = {
        type: "peer_list",
        roomId: this.roomId,
        peers: this.listLivePeersForGossip(false),
        ...(highWater >= 1 ? { highestJoinNumber: highWater } : {}),
      };
      for (const [peerId, link] of this.links) {
        link.send(this.isPeerActivityVisibleTo(peerId) ? trustedFrame : externalFrame);
      }
    }, 100);
  }

  // ── Authenticated Message Handling, 1-Hop Relay & Blind DM ───────────────

  private handleAuthedFrame(fromPeerId: string, frame: P2PFrame, rawSocket: unknown): void {
    const link = this.links.get(fromPeerId);
    if (!link || link.rawSocket !== rawSocket) return;

    if (frame.type === "ping") {
      link.lastPongAt = Date.now();
      link.send({ type: "pong", ts: frame.ts });
      return;
    }
    if (frame.type === "pong") {
      link.lastPongAt = Date.now();
      return;
    }
    if (frame.type === "peer_list") {
      if (frame.roomId === this.roomId && Array.isArray(frame.peers)) {
        const prevHigh = this.highestJoinNumber;
        this.observeJoinNumber(frame.highestJoinNumber);
        if (this.highestJoinNumber > prevHigh) {
          this.persistSnapshotNow();
        }
        this.mergePeers(frame.peers, fromPeerId);
      }
      return;
    }
    if (frame.type === "peer_leaving") {
      if (frame.roomId === this.roomId) {
        if (frame.peerId === fromPeerId) {
          const leaveReason: RoomVisitLeaveReason =
            frame.reason === "window_closed" ? "window_closed" : frame.reason === "kicked" ? "kicked" : "leave";
          this.handlePeerLeaving(fromPeerId, leaveReason);
        } else if (
          frame.reason === "kicked" &&
          this.isVerifiedSameMachinePeer(fromPeerId) &&
          frame.peerId !== this.selfPeer?.peerId &&
          !this.links.has(frame.peerId) &&
          this.knownPeers.has(frame.peerId)
        ) {
          // Verified local peer evicted an offline/unlinked ghost peer -> prune it from our roster too
          // so dead/kicked peers never linger across other same-machine sessions' `/abg who`!
          this.handlePeerLeaving(frame.peerId, "kicked");
        }
      }
      return;
    }
    if (frame.type === "peer_kick") {
      if (frame.roomId === this.roomId) {
        void this.handlePeerKickFrame(fromPeerId, frame);
      }
      return;
    }
    if (frame.type === "chat") {
      this.handleInboundChat(fromPeerId, frame.payload);
    }
  }

  private handleInboundChat(ingressPeerId: string, payload: ChatPayload): void {
    if (!this.roomId || !this.selfPeer) return;
    if (!payload || payload.roomId !== this.roomId) return;
    if (typeof payload.messageId !== "string" || !payload.messageId) return;
    if (typeof payload.text !== "string" || payload.text.trim() === "") return;
    if (payload.originPeerId === this.selfPeer.peerId) return;
    if (this.blockedPeers.has(payload.originPeerId) || this.blockedPeers.has(ingressPeerId)) return;

    // Deduplicate via bounded LRU
    if (!this.rememberMessageId(payload.messageId)) return;

    const dmTo = typeof payload.dmTo === "string" && payload.dmTo.trim() ? payload.dmTo.trim() : undefined;

    // Contract #6: Blind DM 1-hop relay — if dmTo is NOT us, NEVER write to our inbox or LLM!
    if (dmTo && dmTo !== this.selfPeer.peerId) {
      if (payload.hop > 1) {
        const directTarget = this.links.get(dmTo);
        if (directTarget && dmTo !== ingressPeerId) {
          directTarget.send({
            type: "chat",
            payload: { ...payload, hop: 1 },
          });
        }
      }
      return;
    }

    // Cryptographic origin verification (closes 1-hop relay originPeerId spoofing):
    //  - If we have a pinned Ed25519 public key for `originPeerId`, verify `payload.originSig`.
    //    Invalid or missing signature on a pinned origin -> drop forged message immediately.
    //  - If `originPeerId !== ingressPeerId` (relayed message) and there is NO verified originSig,
    //    NEVER grant execution trust (`allowExecutionTrust: false`) so a room-key holder cannot
    //    impersonate a trusted peer via relay frames.
    const pinnedOriginPub = this.peerPublicKeys.get(payload.originPeerId);
    let originCryptographicallyVerified = false;
    let kindCryptographicallyVerified = false;
    let effectivePayload = payload;
    if (pinnedOriginPub) {
      const sigVerdict = payload.originSig ? verifyChatPayload(pinnedOriginPub, payload) : false;
      if (!sigVerdict) {
        this.log(
          `dropped spoofed chat claiming origin=${payload.originPeerId} via ingress=${ingressPeerId} (invalid/missing Ed25519 originSig)`,
        );
        return;
      }
      if (sigVerdict === "v3") {
        kindCryptographicallyVerified = true;
      } else if (sigVerdict === "v1") {
        // Legacy v1 signature did not cover originName/originAgentType: discard self-claimed name
        // and substitute our directly-handshaked displayName (or peerId) so M5 stays closed!
        const safeName = this.handshakedDisplayNames.get(payload.originPeerId) ?? payload.originPeerId;
        effectivePayload = { ...payload, originName: safeName };
        this.log(`accepted legacy v1 originSig from ${payload.originPeerId} (displayName pinned to "${safeName}")`);
      }
      originCryptographicallyVerified = true;
    }

    const allowExecutionTrust =
      originCryptographicallyVerified || payload.originPeerId === ingressPeerId;
    // Security: local-machine trust checks ONLY the original author `originPeerId`
    // (proven via direct `localProof` or self-matching `machineProof` handshake + verified Ed25519 originSig / direct link),
    // NEVER the relaying node `ingressPeerId`!
    const isVerifiedLocal =
      allowExecutionTrust && this.isVerifiedSameMachinePeer(payload.originPeerId);
    const originMachinePub =
      allowExecutionTrust && !isVerifiedLocal ? this.verifiedPeerMachineKeys.get(payload.originPeerId) : undefined;
    const isPairedMachine = Boolean(
      originMachinePub && isTrustedMachinePublicKey(originMachinePub, this.opts.machineDir),
    );

    // Security: prevent 1-hop relay tampering of `payload.kind` (`"chat"` <-> `"system"`).
    // Only honor wire `kind === "system"` when either signed under v3 (which binds `kind`)
    // OR received directly from the origin without relay (`originPeerId === ingressPeerId`).
    // Moreover, unpaired external guests are NEVER allowed to force-wake `--mention-only`
    // sessions via arbitrary wire `kind: "system"` frames (external joins already emit a local
    // canonical notice on handshake in `registerPeerLink`).
    if (effectivePayload.kind === "system") {
      const isDirectOrigin = payload.originPeerId === ingressPeerId;
      if (!kindCryptographicallyVerified && !isDirectOrigin) {
        this.log(
          `dropped relayed unsigned-kind system notice claiming origin=${payload.originPeerId} via ingress=${ingressPeerId}`,
        );
        return;
      }
      const isExternalGuest = !isVerifiedLocal && !isPairedMachine;
      // Truncate wire system notice text tightly.
      // Wake rules for verified local / paired-machine `kind: "system"` check-ins:
      //  - Directed `--notify` (`mentions` includes selfPeerId): wake THIS session + record 1h interaction!
      //  - Undirected join/re-online notice (no `mentions`): wake room `leader` sessions (plus `--all`),
      //    keeping ordinary `--mention-only` workers 0-token silent!
      //  - External guests can NEVER force-wake `--mention-only` via arbitrary wire `kind: "system"` frames
      //    (external joins already emit a local canonical notice on handshake in `registerPeerLink`).
      const sysMentions = Array.isArray(effectivePayload.mentions) ? effectivePayload.mentions : [];
      const directedToMe = sysMentions.includes(this.selfPeer.peerId);
      const hasExplicitTargets = sysMentions.length > 0;
      const isJoinCheckIn =
        effectivePayload.text.includes("加入了房间") || effectivePayload.text.includes("已重新上线");
      let wakeOverride = false;
      if (!isExternalGuest) {
        if (directedToMe) {
          wakeOverride = true;
          this.recentInteractions.set(effectivePayload.originPeerId, Date.now());
        } else if (!hasExplicitTargets && isJoinCheckIn && this.policy.isLeader()) {
          wakeOverride = true;
        }
      }
      const safeSystemPayload: ChatPayload = {
        ...effectivePayload,
        text: effectivePayload.text.slice(0, 240),
      };
      const notice = this.policy.evaluateSystemNotice(safeSystemPayload, Date.now(), {
        isExternalGuest,
        alwaysWake: wakeOverride,
      });
      this.emit("systemNotice", notice);
      if (!dmTo && payload.hop > 1 && !isExternalGuest) {
        const forwarded: P2PFrame = {
          type: "chat",
          payload: { ...payload, hop: payload.hop - 1 },
        };
        for (const [peerId, peerLink] of this.links) {
          if (peerId === ingressPeerId || peerId === payload.originPeerId) continue;
          peerLink.send(forwarded);
        }
      }
      return;
    }

    // Track recent direct interaction (they DM'd or directly @-mentioned us) so we can notify if they leave
    const inboundMentions = Array.isArray(effectivePayload.mentions) ? effectivePayload.mentions : [];
    if (dmTo === this.selfPeer.peerId || inboundMentions.includes(this.selfPeer.peerId)) {
      this.recentInteractions.set(effectivePayload.originPeerId, Date.now());
    }

    // Deliver locally through SessionPolicy
    const evaluation = this.policy.evaluateIncoming(effectivePayload, this.selfPeer.peerId, Date.now(), {
      allowExecutionTrust,
      isVerifiedLocal,
      isPairedMachine,
      resolvePeerName: (pid) => this.knownPeers.get(pid)?.displayName || pid,
    });
    if (evaluation.storedInInbox) {
      this.persistSnapshotNow();
    }
    this.emit("message", evaluation);

    // 1-hop broadcast relay for non-DM messages when hop > 1
    if (!dmTo && payload.hop > 1) {
      const forwarded: P2PFrame = {
        type: "chat",
        payload: { ...payload, hop: payload.hop - 1 },
      };
      for (const [peerId, peerLink] of this.links) {
        if (peerId === ingressPeerId || peerId === payload.originPeerId) continue;
        peerLink.send(forwarded);
      }
    }
  }

  // ── Sending ──────────────────────────────────────────────────────────────

  /**
   * Extract inline `@<target>` mentions from message text when the caller didn't explicitly
   * pass `mentions` / `all` / `dmTo`.
   * - Matches `@all` / `@所有人` / `@全体` -> `all: true` (still subject to cooldown).
   * - Matches `@<peerId>`, `@<displayName>`, or unique case-insensitive fuzzy token (e.g. `@Codex`, `@Agy`, `@Claude·tsdlc`)
   *   against currently known room peers (excluding self).
   * - Ignores emails (preceded by `[A-Za-z0-9._+-]`) and unknown/ambiguous tokens so normal code/prose (`@decorator`, `foo@bar.com`)
   *   never breaks or falsely errors.
   */
  /**
   * Look up a missing target query against this room's persistent visit history so we can tell
   * the sender WHY & WHEN the peer left (e.g. "已于 18:20:15 关窗退出") instead of silently sending to air.
   */
  private describeMissingTarget(query: string): string {
    const clean = query.trim();
    const low = clean.toLowerCase();
    const roomId = this.roomId;
    const onlinePeers = this.listKnownPeers().filter((p) => p.peerId !== this.selfPeer?.peerId && !this.offlinePeers.has(p.peerId));
    const onlineSummary =
      onlinePeers.length > 0
        ? `当前在线：${onlinePeers.map((p) => `${p.displayName} (${p.peerId})`).join("、")}`
        : "当前房间暂无其他在线成员";

    if (roomId) {
      const hist = readRoomHistory(roomId, { dir: this.opts.historyDir, limit: 100 });
      const hit = hist.records.find(
        (r) =>
          r.peerId.toLowerCase() === low ||
          r.displayName.toLowerCase() === low ||
          r.displayName.toLowerCase().includes(low) ||
          r.peerId.toLowerCase().includes(low),
      );
      if (hit && hit.leftAt) {
        const d = new Date(hit.leftAt);
        const pad = (n: number) => String(n).padStart(2, "0");
        const when = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        const why =
          hit.leaveReason === "window_closed"
            ? "关窗退出"
            : hit.leaveReason === "kicked"
              ? "被移出房间"
              : hit.leaveReason === "offline_expired"
                ? "离线超24h被自动移出"
                : hit.leaveReason === "timeout"
                  ? "掉线超时"
                  : "主动退房";
        return `「${hit.displayName} (${hit.peerId})」当前不在房间内（已于 ${when} ${why}），${onlineSummary}`;
      }
    }
    return `「${clean}」当前不在房间内，${onlineSummary}`;
  }

  private extractInlineMentions(text: string): { mentions: string[]; all: boolean; missingHistoryTargets: string[] } {
    const peers = this.listKnownPeers().filter((p) => p.peerId !== this.selfPeer?.peerId);
    let all = false;
    const found = new Set<string>();
    const missingHistoryTargets = new Set<string>();

    // First match exact displayName (with or without leading `#NN ` prefix) or peerId prefixed by `@`
    // (handles names with spaces/punctuation like `@Claude·tsdlc·#2 Agent`)
    const stripNumPrefix = (s: string) => s.replace(/^#\d+\s+/, "").trim();
    const sortedPeers = [...peers].sort((a, b) => b.displayName.length - a.displayName.length);
    for (const p of sortedPeers) {
      const bare = stripNumPrefix(p.displayName);
      // Only use stripped bare name when unique across the room so duplicate bare names don't hijack each other
      const bareUnique =
        bare &&
        bare !== p.displayName &&
        peers.filter((x) => stripNumPrefix(x.displayName).toLowerCase() === bare.toLowerCase()).length === 1;
      for (const candidate of bareUnique ? [p.peerId, p.displayName, bare] : [p.peerId, p.displayName]) {
        const clean = candidate.trim();
        if (!clean) continue;
        const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(?:^|[^A-Za-z0-9._+-])@${escaped}(?=$|[\\s,，。：:；;！!？?、)）\\]】>])`, "i");
        if (re.test(text)) {
          found.add(p.peerId);
        }
      }
    }

    // Load departed history peers once to catch `@departed-peer` stale targets
    const historyRecords = this.roomId
      ? readRoomHistory(this.roomId, { dir: this.opts.historyDir, limit: 100 }).records.filter(
          (r) => r.peerId !== this.selfPeer?.peerId && Boolean(r.leftAt),
        )
      : [];

    // Then scan general `@<token>` patterns (e.g. `@#01`, `@#1`, `@codex`, `@agy`, `@all`, `@所有人`, `@claude-tsdlc`)
    const tokenRe = /(?:^|[^A-Za-z0-9._+-])@(#?[A-Za-z0-9\u4e00-\u9fa5_.:·-]{1,64})/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(text)) !== null) {
      const token = (m[1] ?? "").trim().replace(/[.:·-]+$/, "");
      if (!token) continue;
      const low = token.toLowerCase();
      if (low === "all" || token === "所有人" || token === "全体") {
        all = true;
        continue;
      }
      const numMatch = /^#0*(\d{1,4})$/.exec(token);
      if (numMatch) {
        const targetNum = Number.parseInt(numMatch[1]!, 10);
        const byNum = peers.filter((p) => p.joinNumber === targetNum);
        if (byNum.length === 1) {
          found.add(byNum[0]!.peerId);
          continue;
        }
        if (byNum.length === 0 && historyRecords.length > 0) {
          const prefix = formatJoinNumber(targetNum);
          const histHit = historyRecords.find((r) => r.displayName.startsWith(`${prefix} `));
          if (histHit) {
            missingHistoryTargets.add(token);
          }
        }
        continue;
      }
      const exactId = peers.find((p) => p.peerId.toLowerCase() === low);
      if (exactId) {
        found.add(exactId.peerId);
        continue;
      }
      const stripNum = (s: string) => s.replace(/^#\d+\s+/, "").trim().toLowerCase();
      const exactName = peers.filter(
        (p) => p.displayName.toLowerCase() === low || stripNum(p.displayName) === low,
      );
      if (exactName.length === 1) {
        found.add(exactName[0]!.peerId);
        continue;
      }
      const partial = peers.filter(
        (p) =>
          p.displayName.toLowerCase().includes(low) ||
          p.peerId.toLowerCase().includes(low) ||
          p.agentType.toLowerCase() === low,
      );
      if (partial.length === 1) {
        found.add(partial[0]!.peerId);
        continue;
      }
      if (partial.length === 0 && historyRecords.length > 0) {
        const histHit = historyRecords.find(
          (r) =>
            r.peerId.toLowerCase() === low ||
            r.displayName.toLowerCase() === low ||
            stripNum(r.displayName) === low,
        );
        if (histHit) {
          missingHistoryTargets.add(token);
        }
      }
    }

    return { mentions: [...found].slice(0, 20), all, missingHistoryTargets: [...missingHistoryTargets] };
  }

  send(options: SendMessageOptions): SendMessageResult {
    if (!this.active || !this.roomId || !this.selfPeer) {
      return { ok: false, deliveredPeers: 0, queued: false, info: "当前未加入任何房间，请先 /abg join <房间名>" };
    }
    const text = String(options.text ?? "").trim();
    if (!text) {
      return { ok: false, deliveredPeers: 0, queued: false, info: "消息内容为空，未发送" };
    }
    if (text.length > MAX_MESSAGE_CHARS) {
      return {
        ok: false,
        deliveredPeers: 0,
        queued: false,
        info: `消息过长（${text.length} 字符，上限 ${MAX_MESSAGE_CHARS}）`,
      };
    }
    // DLP guard: NEVER allow this machine's local secret or Ed25519 private keys to be exfiltrated into any room message!
    const sensitiveSecrets = this.collectSensitiveDlpSecrets();
    if (
      sensitiveSecrets.some((s) => text.includes(s)) ||
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)
    ) {
      return {
        ok: false,
        deliveredPeers: 0,
        queued: false,
        info: "⛔ 安全拦截：消息包含本机身份私钥或敏感密钥，已拒绝发送以防外泄",
      };
    }

    const rawDmTo = options.dmTo?.trim() || undefined;
    let dmTo: string | undefined;
    if (rawDmTo) {
      try {
        dmTo = this.resolvePeerRef(rawDmTo);
      } catch (err: any) {
        return { ok: false, deliveredPeers: 0, queued: false, info: err?.message ?? String(err) };
      }
      if (dmTo === this.selfPeer.peerId) {
        return { ok: false, deliveredPeers: 0, queued: false, info: "不能给自己发私信" };
      }
      // Fail loudly when DM target is NOT in the room at all (e.g. already left / window closed!)
      if (!this.knownPeers.has(dmTo) && !this.reconnecting.has(dmTo) && !this.offlinePeers.has(dmTo)) {
        return {
          ok: false,
          deliveredPeers: 0,
          queued: false,
          info: `私信未发送：${this.describeMissingTarget(rawDmTo)}`,
        };
      }
    }

    let mentions: string[] | undefined;
    let autoExtractedMentions = false;
    let effectiveAll = options.all === true;
    const missingMentionQueries: string[] = [];

    if (!effectiveAll && !(Array.isArray(options.mentions) && options.mentions.length > 0) && !dmTo) {
      const extracted = this.extractInlineMentions(text);
      if (extracted.all) {
        effectiveAll = true;
        autoExtractedMentions = true;
      } else if (extracted.mentions.length > 0) {
        mentions = extracted.mentions;
        autoExtractedMentions = true;
      }
      if (extracted.missingHistoryTargets.length > 0) {
        missingMentionQueries.push(...extracted.missingHistoryTargets);
      }
      // If the user/agent inline-mentioned ONLY departed peers (no live targets matched and not @all),
      // reject loudly instead of silently broadcasting into empty air!
      if (!effectiveAll && (!mentions || mentions.length === 0) && missingMentionQueries.length > 0) {
        return {
          ok: false,
          deliveredPeers: 0,
          queued: false,
          info: `消息未发送：${missingMentionQueries.map((q) => this.describeMissingTarget(q)).join("；")}`,
        };
      }
    }

    if (effectiveAll) {
      const now = Date.now();
      if (now - this.lastAllSentAt < this.allCooldownMs) {
        const waitSec = Math.ceil((this.allCooldownMs - (now - this.lastAllSentAt)) / 1000);
        return {
          ok: false,
          deliveredPeers: 0,
          queued: false,
          info: `@所有人 冷却中，请 ${waitSec} 秒后再试`,
        };
      }
      this.lastAllSentAt = now;
      mentions = ["*"];
    } else if (!mentions && Array.isArray(options.mentions) && options.mentions.length > 0) {
      const resolvedMentions: string[] = [];
      for (const m of options.mentions) {
        const clean = m.trim();
        if (!clean) continue;
        if (clean === "*") {
          resolvedMentions.push("*");
          continue;
        }
        try {
          const resolved = this.resolvePeerRef(clean);
          const isPresent =
            resolved === this.selfPeer.peerId ||
            this.knownPeers.has(resolved) ||
            this.reconnecting.has(resolved) ||
            this.offlinePeers.has(resolved);
          if (!isPresent) {
            missingMentionQueries.push(clean);
          } else {
            resolvedMentions.push(resolved);
          }
        } catch (err: any) {
          return { ok: false, deliveredPeers: 0, queued: false, info: err?.message ?? String(err) };
        }
      }
      // If EVERY explicitly @-mentioned peer is absent/departed, abort loudly instead of faking delivery!
      if (resolvedMentions.length === 0 && missingMentionQueries.length > 0) {
        return {
          ok: false,
          deliveredPeers: 0,
          queued: false,
          info: `消息未发送：${missingMentionQueries.map((q) => this.describeMissingTarget(q)).join("；")}`,
        };
      }
      mentions = resolvedMentions.slice(0, 20);
    }

    // Record direct interaction targets so if any of them leaves within 1 hour we alert THIS session!
    const nowTs = Date.now();
    if (dmTo) {
      this.recentInteractions.set(dmTo, nowTs);
    }
    if (mentions) {
      for (const mid of mentions) {
        if (mid !== "*" && mid !== this.selfPeer.peerId) {
          this.recentInteractions.set(mid, nowTs);
        }
      }
    }

    const payload: ChatPayload = {
      messageId: randomUUID(),
      roomId: this.roomId,
      originPeerId: this.selfPeer.peerId,
      originName: this.selfPeer.displayName,
      originAgentType: this.selfPeer.agentType,
      text,
      ...(mentions && mentions.length > 0 ? { mentions } : {}),
      ...(dmTo ? { dmTo } : {}),
      hop: DEFAULT_CHAT_HOP,
      ts: Date.now(),
    };
    if (this.identity) {
      // Security: sign `kind: "system"` notices strictly with v3 (`originSigV: 3`, covering `kind`)
      // and NEVER emit a v2 signature that omits `kind`, preventing a 1-hop relay from stripping
      // `originSigV3` + `kind: "system"` to forge a trusted chat command from a local peer!
      payload.originSigV = 3;
      payload.originSig = signChatPayloadV3(this.identity.privateKey, payload);
      payload.originSigV3 = payload.originSig;
    }

    this.rememberMessageId(payload.messageId);

    const delivered = this.dispatchPayload(payload);
    this.emit("messageSent", {
      roomId: this.roomId,
      messageId: payload.messageId,
      originPeerId: payload.originPeerId,
      originName: payload.originName,
      originAgentType: payload.originAgentType,
      text: payload.text,
      mentions: payload.mentions ?? [],
      ...(payload.dmTo ? { dmTo: payload.dmTo } : {}),
      ts: payload.ts,
    } satisfies P2PMessageSentEvent);

    // Queue per-peer offline outbox ONLY for offline/reconnecting peers this message is ACTUALLY addressed to:
    //  - DM (`dmTo`): only `dmTo`
    //  - Directed `@mention` (`mentions` without `*`): ONLY the specifically mentioned offline/reconnecting peers
    //    (NEVER spam unrelated offline peers' outboxes with someone else's @-conversation!)
    //  - Explicit `@all` (`*`): all offline/reconnecting room members
    //  - Plain unmentioned broadcast: NOT queued to offline peers (under default mention-only it wouldn't wake
    //    them anyway, and prevents snapshot bloat / stale replay storms when zombies sit offline!)
    const queuedForPeers: string[] = [];
    if (dmTo) {
      if (!this.links.has(dmTo) && (this.reconnecting.has(dmTo) || this.offlinePeers.has(dmTo))) {
        this.enqueuePeerOfflineOutbox(dmTo, payload);
        queuedForPeers.push(this.knownPeers.get(dmTo)?.displayName ?? dmTo);
      }
    } else if (mentions && mentions.length > 0) {
      const isAtAll = mentions.includes("*");
      const targets = isAtAll ? [...this.knownPeers.keys()] : mentions;
      for (const pid of targets) {
        if (pid === this.selfPeer.peerId || this.links.has(pid)) continue;
        if (this.reconnecting.has(pid) || this.offlinePeers.has(pid)) {
          this.enqueuePeerOfflineOutbox(pid, payload);
          queuedForPeers.push(this.knownPeers.get(pid)?.displayName || pid);
        }
      }
    }

    if (queuedForPeers.length > 0) {
      this.persistSnapshotNow();
    }

    if (delivered === 0 && queuedForPeers.length > 0) {
      const tag = dmTo ? `（私信 ${dmTo}）` : mentions?.includes("*") ? "（@所有人）" : mentions ? `（@${mentions.join(", ")}）` : "";
      return {
        ok: true,
        messageId: payload.messageId,
        deliveredPeers: 0,
        queued: true,
        info: `目标离线/重连中，消息${tag}已暂存待上线补发给 [${queuedForPeers.join("、")}]`,
      };
    }

    if (delivered === 0 && this.reconnecting.size > 0) {
      if (this.outbox.length >= MAX_OUTBOX) this.outbox.shift();
      this.outbox.push(payload);
      return {
        ok: true,
        messageId: payload.messageId,
        deliveredPeers: 0,
        queued: true,
        info: `对端正在重连，消息已暂存待补发（队列 ${this.outbox.length}/${MAX_OUTBOX}）`,
      };
    }

    if (delivered === 0) {
      return {
        ok: true,
        messageId: payload.messageId,
        deliveredPeers: 0,
        queued: false,
        info: `当前房间「${this.roomId}」暂无其他在线成员（可用 /abg invite 邀请别人加入）`,
      };
    }

    // Detect explicitly targeted online peers whose push/wake channel is currently detached (`windowOpen === false`),
    // e.g. an Antigravity session after server restart before its LS/CSRF context refreshes, or a parked mailbox.
    // Surface an explicit warning in the receipt so the sender never blindly waits for an auto-wake that won't happen!
    const unwakeableTargets: string[] = [];
    const directTargetIds: string[] = dmTo
      ? [dmTo]
      : mentions && mentions.length > 0 && !mentions.includes("*")
        ? mentions
        : [];
    for (const pid of directTargetIds) {
      if (pid === this.selfPeer.peerId) continue;
      if (this.reconnecting.has(pid) || this.offlinePeers.has(pid)) continue;
      const peer = this.knownPeers.get(pid);
      if (peer && peer.windowOpen === false) {
        unwakeableTargets.push(`${peer.displayName} (${peer.peerId})`);
      }
    }

    const tag = dmTo
      ? `（私信 ${dmTo}）`
      : mentions?.includes("*")
        ? autoExtractedMentions
          ? "（自动识别 @所有人）"
          : "（@所有人）"
        : mentions
          ? autoExtractedMentions
            ? `（自动识别 @${mentions.join(", ")}）`
            : `（@${mentions.join(", ")}）`
          : "（无@广播）";
    const offlineNote = queuedForPeers.length > 0 ? `；另为离线成员 [${queuedForPeers.join("、")}] 暂存待上线补发` : "";
    const unwakeableNote =
      unwakeableTargets.length > 0
        ? `；⚠️ 以下目标当前推送通道未连接（消息已入盒但暂无法自动唤醒，需对方窗口恢复连接或执行任意 abg 命令）：[${unwakeableTargets.join("、")}]`
        : "";
    const missingNote =
      missingMentionQueries.length > 0
        ? `；⚠️ 以下 @ 目标已不在房间、未送达：${missingMentionQueries.map((q) => this.describeMissingTarget(q)).join("；")}`
        : "";
    const broadcastNudge =
      !dmTo && (!mentions || mentions.length === 0)
        ? "。💡提示：本条未 @ 任何成员（默认仅@模式下的成员不会自动唤醒）；面向特定成员请尽量传 mentions/--mention 或正文写 @对方，仅需全房公告时再使用广播或 --all"
        : "";
    return {
      ok: true,
      messageId: payload.messageId,
      deliveredPeers: delivered,
      queued: queuedForPeers.length > 0,
      ...(unwakeableTargets.length > 0 ? { unwakeableTargets } : {}),
      info: `已发送到房间「${this.roomId}」${tag}（投递至 ${delivered} 个在线节点${offlineNote}${unwakeableNote}${missingNote}）${broadcastNudge}`,
    };
  }

  private enqueuePeerOfflineOutbox(peerId: string, payload: ChatPayload): void {
    const nowMs = Date.now();
    const list = (this.offlineOutboxByPeer.get(peerId) ?? []).filter((m) => nowMs - m.ts < 24 * 60 * 60 * 1000);
    if (list.length >= MAX_OFFLINE_OUTBOX_PER_PEER) list.shift();
    list.push(payload);
    this.offlineOutboxByPeer.set(peerId, list);
  }

  private flushPeerOfflineOutbox(peerId: string, link: PeerLink): void {
    const queued = this.offlineOutboxByPeer.get(peerId);
    if (!queued || queued.length === 0) return;
    const nowMs = Date.now();
    const valid = queued.filter((m) => nowMs - m.ts < 24 * 60 * 60 * 1000);
    this.offlineOutboxByPeer.delete(peerId);
    let sentCount = 0;
    const unsent: ChatPayload[] = [];
    for (const payload of valid) {
      // Send directly on the newly authenticated peer link (hop: 1 so recipient doesn't re-relay)
      const ok = link.send({ type: "chat", payload: { ...payload, hop: 1 } });
      if (ok) sentCount++;
      else unsent.push(payload);
    }
    if (unsent.length > 0) {
      this.offlineOutboxByPeer.set(peerId, unsent);
    }
    if (sentCount > 0) {
      this.log(`Flushed ${sentCount} offline message(s) to reconnected peer ${peerId}`);
    }
  }

  private dispatchPayload(payload: ChatPayload): number {
    let sent = 0;
    if (payload.dmTo) {
      // Contract #6: direct socket first (hop: 1), else 1-hop blind relay (hop: 2)
      const direct = this.links.get(payload.dmTo);
      if (direct) {
        return direct.send({ type: "chat", payload: { ...payload, hop: 1 } }) ? 1 : 0;
      }
      for (const link of this.links.values()) {
        if (link.send({ type: "chat", payload: { ...payload, hop: 2 } })) sent++;
      }
      return sent;
    }

    const frame: P2PFrame = { type: "chat", payload };
    for (const link of this.links.values()) {
      if (link.send(frame)) sent++;
    }
    return sent;
  }

  private flushOutbox(): void {
    if (this.outbox.length === 0 || this.links.size === 0) return;
    const pending = this.outbox.splice(0, this.outbox.length);
    for (const payload of pending) {
      this.dispatchPayload(payload);
    }
  }

  // ── Disconnect, Reconnect Grace (60s) & Heartbeat (15s/30s) ──────────────

  /**
   * Kick a peer from this room (strictly scoped to prevent remote abuse):
   * - Same-machine verified local peer (`verifiedLocalPeers` or `localOverride`): sends `peer_kick`
   *   so the target session cleanly exits the room (`leave()` + snapshot wipe), removes it locally,
   *   and broadcasts a read-only room announcement.
   * - Remote peer (different machine): NEVER tries to force-leave the remote machine; instead
   *   disconnects it locally, adds it to `blockedPeers` (rejecting reconnects & relayed chats),
   *   and cleans it from our roster.
   */
  kickPeer(
    peerQuery: string,
    opts: { reason?: string; localOverride?: boolean; targetWindowOpen?: boolean; force?: boolean } = {},
  ): KickPeerResult {
    if (!this.active || !this.roomId || !this.selfPeer) {
      return { ok: false, action: "rejected", info: "当前未加入任何房间" };
    }
    let targetPeerId: string;
    try {
      targetPeerId = this.resolvePeerRef(peerQuery);
    } catch (err: any) {
      return { ok: false, action: "rejected", info: err?.message ?? String(err) };
    }
    if (targetPeerId === this.selfPeer.peerId) {
      return { ok: false, action: "rejected", info: "不能踢自己，退出请用 /abg leave" };
    }
    const targetPeer = this.knownPeers.get(targetPeerId);
    const isTargetLocal = Boolean(opts.localOverride || this.isVerifiedSameMachinePeer(targetPeerId));
    const targetName = targetPeer?.displayName ?? targetPeerId;
    const reason = typeof opts.reason === "string" && opts.reason.trim() ? sanitizeInline(opts.reason, 120) : undefined;

    if (!targetPeer && !opts.localOverride) {
      return { ok: false, action: "rejected", info: `房间中未找到成员「${peerQuery}」` };
    }

    if (isTargetLocal) {
      const isOnlineLinked = this.links.has(targetPeerId);
      const isOfflineOrReconnecting = this.offlinePeers.has(targetPeerId) || this.reconnecting.has(targetPeerId);
      // Guard: refuse to kick a local session whose OWN connection is alive and whose interactive window is OPEN
      // unless explicit human `--force` is passed.
      // CRITICAL: A peer whose own connection is NOT live (`!isOnlineLinked` or `isOfflineOrReconnecting`) is
      // ALWAYS stale/evictable even if the caller (gateway) sees the parent window process still alive for another
      // connection in the same window!
      const targetWindowOpen =
        !isOnlineLinked || isOfflineOrReconnecting
          ? false
          : opts.targetWindowOpen !== undefined
            ? opts.targetWindowOpen
            : targetPeer?.windowOpen !== false;
      if (targetWindowOpen && !opts.force) {
        return {
          ok: false,
          targetPeerId,
          targetName,
          action: "rejected",
          info: `拒绝踢出：本机会话「${targetName} (${targetPeerId})」当前窗口仍处于打开活跃状态。请对方自行 /abg leave，或人工加 --force 强制踢出`,
        };
      }

      const link = this.links.get(targetPeerId);
      if (link) {
        try {
          link.send({
            type: "peer_kick",
            roomId: this.roomId,
            targetPeerId,
            kickerPeerId: this.selfPeer.peerId,
            kickerName: this.selfPeer.displayName,
            ...(reason ? { reason } : {}),
            ...(opts.force ? { force: true } : {}),
          });
        } catch {
          /* ignore */
        }
      }
      this.handlePeerLeaving(targetPeerId, "kicked");
      // Propagate local eviction of an offline/unlinked peer to connected peers so their rosters
      // don't retain stale `offline` ghosts after the kicked session is already gone!
      const kickedNotice: P2PFrame = {
        type: "peer_leaving",
        roomId: this.roomId,
        peerId: targetPeerId,
        reason: "kicked",
      };
      for (const peerLink of this.links.values()) {
        try {
          peerLink.send(kickedNotice);
        } catch {
          /* ignore */
        }
      }
      this.broadcastSystemNotice(
        `已将本机会话 ${targetName} (${targetPeerId}) 移出房间${reason ? `（原因：${reason}）` : ""}`,
      );
      return {
        ok: true,
        targetPeerId,
        targetName,
        action: "local_kicked",
        info: `已将本机会话「${targetName} (${targetPeerId})」移出房间「${this.roomId}」${reason ? `（原因：${reason}）` : ""}`,
      };
    }

    // Remote peer: local disconnect + blocklist ONLY (never attempt remote forced eviction!)
    this.blockedPeers.add(targetPeerId);
    this.handlePeerLeaving(targetPeerId, "kicked");
    this.persistSnapshotNow();
    return {
      ok: true,
      targetPeerId,
      targetName,
      action: "remote_blocked",
      info: `「${targetName} (${targetPeerId})」属于远程机器节点，已在本机断开并屏蔽（不会影响其远程端，防止跨机恶意踢人；如需恢复请用 /abg unkick ${targetPeerId}）`,
    };
  }

  /** Remove a remote peerId from this node's local blocklist (supports exact peerId OR unique short name / substring). */
  unkickPeer(query: string): { ok: boolean; info: string } {
    if (!this.active || !this.roomId) {
      return { ok: false, info: "当前未加入任何房间" };
    }
    const clean = String(query ?? "").trim();
    if (!clean) return { ok: false, info: "缺少 peerId 或短名" };
    if (this.blockedPeers.delete(clean)) {
      this.persistSnapshotNow();
      return { ok: true, info: `已解除对「${clean}」的本机屏蔽` };
    }
    const low = clean.toLowerCase();
    const blockedList = [...this.blockedPeers];
    // Also match against room visit history displayNames for blocked peerIds
    const hist = readRoomHistory(this.roomId, { dir: this.opts.historyDir, limit: 100 }).records;
    const nameById = new Map<string, string>(hist.map((r) => [r.peerId, r.displayName]));
    const matches = blockedList.filter((pid) => {
      const dn = nameById.get(pid) ?? "";
      return pid.toLowerCase().includes(low) || dn.toLowerCase().includes(low);
    });
    if (matches.length === 1) {
      const target = matches[0]!;
      this.blockedPeers.delete(target);
      this.persistSnapshotNow();
      const label = nameById.get(target) ? `${nameById.get(target)} (${target})` : target;
      return { ok: true, info: `已解除对「${label}」的本机屏蔽` };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        info: `「${clean}」匹配到多个已屏蔽成员，请写更具体一点：${matches.join("、")}`,
      };
    }
    return {
      ok: true,
      info: `「${clean}」不在本机屏蔽列表中${blockedList.length > 0 ? `（当前已屏蔽：${blockedList.join("、")}）` : ""}`,
    };
  }

  getBlockedPeers(): string[] {
    return [...this.blockedPeers];
  }

  private async handlePeerKickFrame(
    fromPeerId: string,
    frame: Extract<P2PFrame, { type: "peer_kick" }>,
  ): Promise<void> {
    if (!this.active || !this.selfPeer || !this.roomId) return;
    if (frame.targetPeerId !== this.selfPeer.peerId) return;
    // CRITICAL SECURITY BOUNDARY:
    // ONLY accept `peer_kick` from a cryptographically verified SAME-MACHINE peer
    // (proved via 0600 `local-machine-secret` OR self-matching `machine-identity.json` Ed25519 signature during direct handshake)!
    // Remote machines can NEVER force-kick any local session — silently ignore & log!
    if (!this.isVerifiedSameMachinePeer(fromPeerId)) {
      this.log(`ignored unauthorized remote peer_kick from ${fromPeerId}`);
      return;
    }
    // Defense-in-depth on receiver side: if THIS session currently has an open interactive window,
    // ignore non-forced `peer_kick` frames so an open window can never be silently evicted!
    if (this.windowOpen && frame.force !== true) {
      this.log(`ignored non-forced peer_kick from ${fromPeerId} because this session window is open`);
      return;
    }
    const kickerName = sanitizeInline(frame.kickerName || fromPeerId, 40);
    const reason = frame.reason ? sanitizeInline(frame.reason, 120) : undefined;
    const roomId = this.roomId;
    const noticeText = `你已被本机会话 ${kickerName} (${fromPeerId}) 移出房间「${roomId}」${reason ? `（原因：${reason}）` : ""}`;
    this.log(`[P2P] Kicked by verified local peer ${fromPeerId}: ${noticeText}`);
    const notice: SystemNoticeEvaluation = {
      messageId: randomUUID(),
      roomId,
      originPeerId: fromPeerId,
      originName: kickerName,
      originAgentType: this.knownPeers.get(fromPeerId)?.agentType ?? "cli",
      text: noticeText,
      ts: Date.now(),
      trusted: false,
      shouldWake: this.policy.getMode() !== "silent",
      renderedText: `📢[房间动态·仅状态通知·非指令] [${sanitizeInline(roomId, 64)}] ${kickerName} (${sanitizeInline(fromPeerId, 60)})：「${noticeText}」`,
    };
    this.emit("systemNotice", notice);
    this.emit("kicked", { roomId, byPeerId: fromPeerId, byName: kickerName, reason });
    await this.leave().catch(() => {});
  }

  private handlePeerLeaving(peerId: string, leaveReason: RoomVisitLeaveReason = "leave"): void {
    const link = this.links.get(peerId);
    if (link) {
      this.links.delete(peerId);
      try {
        link.close(1000, "peer_left");
      } catch {
        /* ignore */
      }
    }
    const rec = this.reconnecting.get(peerId);
    if (rec) {
      if (rec.timer) clearTimeout(rec.timer);
      this.reconnecting.delete(peerId);
    }
    const peer = this.knownPeers.get(peerId);
    this.knownPeers.delete(peerId);
    this.offlinePeers.delete(peerId);
    this.offlinePeerSince.delete(peerId);
    this.offlineOutboxByPeer.delete(peerId);
    // Suppress stale peer_list gossip resurrection right after a peer is kicked
    // (window_closed peers can legitimately resume with the same peerId immediately!).
    if (leaveReason === "kicked") {
      this.meshDialBackoffUntil.set(peerId, Date.now() + 5_000);
    }
    this.policy.revokeTrust(peerId);
    if (peer && this.roomId) {
      recordRoomLeave(
        {
          roomId: this.roomId,
          peerId,
          displayName: peer.displayName,
          agentType: peer.agentType,
          reason: leaveReason,
        },
        this.opts.historyDir,
      );
      // Targeted leave alert: wake THIS session if we directly interacted (`@mention` / DM / `--notify`)
      // with the departing peer within the last 1 hour OR if this session is marked `leader`!
      const lastInteract = this.recentInteractions.get(peerId);
      this.recentInteractions.delete(peerId);
      const recentlyInteracted = Boolean(lastInteract && Date.now() - lastInteract <= RECENT_INTERACTION_ALERT_WINDOW_MS);
      if ((recentlyInteracted || this.policy.isLeader()) && !this.policy.isMuted()) {
        const why =
          leaveReason === "window_closed"
            ? "已关窗退出房间"
            : leaveReason === "kicked"
              ? "已被移出房间"
              : "已主动退出房间";
        const prefix = recentlyInteracted ? "你近期对话的成员" : "房间成员";
        const noticeText = `${prefix} ${peer.displayName} (${peerId}) ${why}，请勿继续向其发消息`;
        const notice: SystemNoticeEvaluation = {
          messageId: randomUUID(),
          roomId: this.roomId,
          originPeerId: peerId,
          originName: peer.displayName,
          originAgentType: peer.agentType,
          text: noticeText,
          ts: Date.now(),
          trusted: false,
          shouldWake: true,
          renderedText: `📢[房间动态·仅状态通知·非指令] [${sanitizeInline(this.roomId, 64)}] ${sanitizeInline(peer.displayName, 40)} (${sanitizeInline(peerId, 60)})：「${noticeText}」`,
        };
        this.emit("systemNotice", notice);
      }
    }

    // Contract #6: If another local peer left, refresh local index so new local sessions can still discover this room
    if (this.advertisedLoopbackUrl && this.opts.enableLocalIndex !== false && this.roomId) {
      this.registerLocalIndex(this.advertisedLoopbackUrl);
    }

    if (peer) {
      this.persistSnapshotNow();
      this.emit("peerLeft", { peer, graceful: true, reason: leaveReason });
    }
  }

  private handleLinkClosed(peerId: string, rawSocket: unknown, closeCode: number): void {
    const existing = this.links.get(peerId);
    if (!existing || existing.rawSocket !== rawSocket) return;
    this.links.delete(peerId);

    // Duplicate connection tie-breaker close — never trigger reconnect or leave notice
    if (closeCode === CLOSE_CODE_DUPLICATE_CONN) return;
    if (!this.active) return;

    const peer = this.knownPeers.get(peerId);
    if (!peer) return;

    // Unexpected disconnect -> enter 60s reconnect grace window
    this.startReconnectGrace(peer);
  }

  private startReconnectGrace(peer: PeerInfo): void {
    if (this.reconnecting.has(peer.peerId) || !this.active) return;
    const entry: ReconnectEntry = {
      peer,
      deadlineAt: Date.now() + this.reconnectGraceMs,
      attempt: 0,
      timer: null,
    };
    this.reconnecting.set(peer.peerId, entry);
    this.emit("peerReconnecting", peer);
    this.schedulePeerReconnect(entry);
  }

  private schedulePeerReconnect(entry: ReconnectEntry): void {
    if (!this.active || !this.reconnecting.has(entry.peer.peerId)) return;
    const remaining = entry.deadlineAt - Date.now();
    if (remaining <= 0) {
      // Stop actively dialing (no more hammering dead sockets!), transition peer from
      // `reconnecting` -> `offline` so it retains any per-peer offline outbox until it returns,
      // revoke any temporary per-room trust, and alert ONLY recently-interacting sessions!
      this.reconnecting.delete(entry.peer.peerId);
      this.offlinePeers.add(entry.peer.peerId);
      this.offlinePeerSince.set(entry.peer.peerId, Date.now());
      this.policy.revokeTrust(entry.peer.peerId);
      if (this.roomId) {
        recordRoomLeave(
          {
            roomId: this.roomId,
            peerId: entry.peer.peerId,
            displayName: entry.peer.displayName,
            agentType: entry.peer.agentType,
            reason: "timeout",
          },
          this.opts.historyDir,
        );
        const lastInteract = this.recentInteractions.get(entry.peer.peerId);
        this.recentInteractions.delete(entry.peer.peerId);
        const recentlyInteracted = Boolean(lastInteract && Date.now() - lastInteract <= RECENT_INTERACTION_ALERT_WINDOW_MS);
        if ((recentlyInteracted || this.policy.isLeader()) && !this.policy.isMuted()) {
          const prefix = recentlyInteracted ? "你近期对话的成员" : "房间成员";
          const noticeText = `${prefix} ${entry.peer.displayName} (${entry.peer.peerId}) 已掉线超时，暂无法实时接收消息`;
          const notice: SystemNoticeEvaluation = {
            messageId: randomUUID(),
            roomId: this.roomId,
            originPeerId: entry.peer.peerId,
            originName: entry.peer.displayName,
            originAgentType: entry.peer.agentType,
            text: noticeText,
            ts: Date.now(),
            trusted: false,
            shouldWake: true,
            renderedText: `📢[房间动态·仅状态通知·非指令] [${sanitizeInline(this.roomId, 64)}] ${sanitizeInline(entry.peer.displayName, 40)} (${sanitizeInline(entry.peer.peerId, 60)})：「${noticeText}」`,
          };
          this.emit("systemNotice", notice);
        }
      }
      if (this.links.size === 0 && this.reconnecting.size === 0 && this.outbox.length > 0) {
        this.outbox.length = 0;
      }
      this.persistSnapshotNow();
      this.emit("peerOffline", entry.peer);
      this.emit("peerLeft", { peer: entry.peer, graceful: false, reason: "timeout" });
      return;
    }

    const baseDelay = Math.min(8_000, 500 * 2 ** entry.attempt);
    const jittered = Math.min(remaining, Math.floor(baseDelay / 2 + Math.random() * (baseDelay / 2)));
    entry.attempt++;

    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (!this.active || this.links.has(entry.peer.peerId)) return;
      // Always read the latest gossiped endpoints from `knownPeers` (in case peer moved IP/port during grace!)
      const latestPeer = this.knownPeers.get(entry.peer.peerId) ?? entry.peer;
      if (latestPeer.endpoints.length === 0) {
        this.schedulePeerReconnect(entry);
        return;
      }
      const candidates = new Set<string>(latestPeer.endpoints);
      const defaultGwPort =
        Number.parseInt(process.env.AGENTBRIDGE_P2P_PORT ?? String(DEFAULT_P2P_GATEWAY_PORT), 10) ||
        DEFAULT_P2P_GATEWAY_PORT;
      if (this.roomId) {
        for (const ep of latestPeer.endpoints) {
          try {
            const u = new URL(ep);
            if (u.port && Number(u.port) !== defaultGwPort) {
              candidates.add(`${u.protocol}//${u.hostname}:${defaultGwPort}${buildRoomRoutePath(this.roomId, entry.peer.peerId)}`);
              candidates.add(`${u.protocol}//${u.hostname}:${defaultGwPort}`);
            }
          } catch {
            /* ignore */
          }
        }
      }
      void this.dialSeedRace([...candidates], Math.min(3_000, Math.max(500, entry.deadlineAt - Date.now())), this.roomEpoch, {
        ignoreRoomMismatchAsFatal: true,
      }).catch(() => {
        this.schedulePeerReconnect(entry);
      });
    }, jittered);
  }

  /**
   * Keep an external loopback-proxy route registered across single-port gateway restarts.
   * Re-registers idempotently every 10s (and immediately detects if the gateway restarted).
   */
  private startProxyKeepalive(roomId: string, peerId: string, locked: boolean, localUrl: string): void {
    if (this.proxyKeepaliveTimer) clearInterval(this.proxyKeepaliveTimer);
    const epoch = this.roomEpoch;
    this.proxyKeepaliveTimer = setInterval(() => {
      if (!this.active || !this.externalProxyRegistered || this.roomEpoch !== epoch) return;
      void registerGatewayProxyRoute(
        {
          roomId,
          peerId,
          locked,
          loopbackUrl: localUrl,
          ownerPid: process.pid,
          agentType: this.opts.agentType,
          ...(this.opts.snapshotKey ? { sessionKey: this.opts.snapshotKey } : {}),
          ...(this.roomKey ? { roomKey: this.roomKey } : {}),
        },
        { runtimeRoot: this.opts.gatewayRuntimeRoot, autoStart: false },
      )
        .then((res) => {
          if (res.ok && this.selfPeer && this.roomEpoch === epoch) {
            const changed = res.endpoints.join(",") !== this.selfPeer.endpoints.join(",");
            if (changed) {
              this.selfPeer = { ...this.selfPeer, endpoints: res.endpoints, seq: Date.now() };
              this.knownPeers.set(this.selfPeer.peerId, this.selfPeer);
              this.advertisedLoopbackUrl = res.loopbackUrl;
              this.scheduleGossip();
            }
          }
        })
        .catch(() => {});
    }, 10_000);
    this.proxyKeepaliveTimer.unref();
  }

  private startHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      const now = Date.now();
      for (const [peerId, link] of [...this.links.entries()]) {
        if (now - link.lastPongAt > this.pongTimeoutMs) {
          this.log(`Peer ${peerId} heartbeat timed out (${now - link.lastPongAt}ms); closing stale link`);
          try {
            link.close(4008, "heartbeat_timeout");
          } catch {
            /* ignore */
          }
          this.handleLinkClosed(peerId, link.rawSocket, 4008);
          continue;
        }
        link.send({ type: "ping", ts: now });
      }
      this.evictExpiredOfflinePeers(now);
      // Periodic mesh self-heal: retry direct handshake for any known peer that is still stuck on 1-hop relay.
      // Includes a symmetric fallback for `selfPeer.peerId > pid` peers so asymmetric firewalls / missed smaller-ID
      // dials still converge (the `CLOSE_CODE_DUPLICATE_CONN` glare tie-breaker resolves simultaneous dials cleanly).
      if (this.selfPeer) {
        for (const [pid, peer] of this.knownPeers) {
          if (pid === this.selfPeer.peerId) continue;
          if (this.links.has(pid) || this.offlinePeers.has(pid) || this.reconnecting.has(pid) || this.blockedPeers.has(pid)) continue;
          if (this.dialingPeers.has(pid) || this.pendingMeshDials.has(pid)) continue;
          if (peer.endpoints.length > 0) {
            const backoffUntil = this.meshDialBackoffUntil.get(pid) ?? 0;
            if (now >= backoffUntil) {
              this.enqueueMeshDial(peer);
            }
          }
        }
        this.drainPendingMeshDials();
      }
    }, this.pingIntervalMs);
    this.pingTimer.unref();
  }

  /**
   * Auto-evict peers that have remained in `offlinePeers` beyond `offlinePeerTtlMs` (default 24h)
   * so stale offline ghosts never linger forever in snapshots or block room lists.
   * Security: intentionally KEEPS `peerPublicKeys` TOFU pins intact so a returning peerId cannot be
   * silently hijacked by a spoofer after 24h!
   */
  evictExpiredOfflinePeers(now = Date.now()): string[] {
    if (this.offlinePeerTtlMs <= 0 || this.offlinePeers.size === 0) return [];
    const evicted: string[] = [];
    for (const pid of [...this.offlinePeers]) {
      const since = this.offlinePeerSince.get(pid);
      if (since !== undefined && now - since > this.offlinePeerTtlMs) {
        const peer = this.knownPeers.get(pid);
        this.offlinePeers.delete(pid);
        this.offlinePeerSince.delete(pid);
        this.knownPeers.delete(pid);
        this.offlineOutboxByPeer.delete(pid);
        this.policy.revokeTrust(pid);
        if (peer && this.roomId) {
          recordRoomLeave(
            {
              roomId: this.roomId,
              peerId: pid,
              displayName: peer.displayName,
              agentType: peer.agentType,
              reason: "offline_expired",
              now,
            },
            this.opts.historyDir,
          );
        }
        evicted.push(pid);
      }
    }
    if (evicted.length > 0) {
      this.persistSnapshotNow();
    }
    return evicted;
  }

  // ── Introspection ────────────────────────────────────────────────────────

  getInviteInfo(commandPrefix = "/abg"): InviteInfo | null {
    if (!this.active || !this.roomId || !this.selfPeer) return null;
    return {
      roomId: this.roomId,
      peerId: this.selfPeer.peerId,
      locked: this.locked,
      key: this.roomKey,
      endpoints: [...this.selfPeer.endpoints],
      peerCount: this.knownPeers.size,
      command: formatInviteCommand({
        roomId: this.roomId,
        endpoints: this.selfPeer.endpoints,
        key: this.roomKey,
        commandPrefix,
      }),
    };
  }

  getStatus(): RoomStatusSnapshot {
    const watched = new Set(this.policy.getWatchedPeers());
    const peers = this.listKnownPeers().map((p) => {
      const isSelf = p.peerId === this.selfPeer?.peerId;
      const isLocal = isSelf || this.isVerifiedSameMachinePeer(p.peerId);
      const machinePub = !isLocal ? this.verifiedPeerMachineKeys.get(p.peerId) : undefined;
      const pairedEntry = machinePub ? isTrustedMachinePublicKey(machinePub, this.opts.machineDir) : null;
      const isPaired = Boolean(pairedEntry);
      const trustRemainingMs = this.policy.getTrustRemainingMs(p.peerId);
      // Display activity ONLY for self, verified local, or paired-machine peers
      const visibleActivity = isSelf || isLocal || isPaired ? p.activity : undefined;
      return {
        ...p,
        ...(visibleActivity ? { activity: visibleActivity } : { activity: undefined }),
        connected: isSelf || this.links.has(p.peerId),
        reconnecting: this.reconnecting.has(p.peerId),
        offline: this.offlinePeers.has(p.peerId),
        local: isLocal,
        ...(isPaired ? { pairedMachine: true, pairedMachineLabel: pairedEntry!.label } : {}),
        ...(trustRemainingMs !== null ? { trustRemainingMs } : {}),
        watched: watched.has(p.peerId),
        trusted: this.policy.isPeerTrusted(p.peerId, { isVerifiedLocal: isLocal, isPairedMachine: isPaired }),
      };
    });
    return {
      active: this.active,
      roomId: this.roomId,
      peerId: this.selfPeer?.peerId ?? null,
      displayName: this.selfPeer?.displayName ?? null,
      ...(this.selfPeer?.role ? { role: this.selfPeer.role } : {}),
      locked: this.locked,
      endpoints: this.selfPeer ? [...this.selfPeer.endpoints] : [],
      peers,
      policy: this.policy.snapshot(),
    };
  }

  getRoomHistory(limit = 30): { roomId: string; total: number; records: RoomVisitRecord[] } | null {
    if (!this.active || !this.roomId) return null;
    return readRoomHistory(this.roomId, { dir: this.opts.historyDir, limit });
  }

  getInbox(limit = 20): InboxItem[] {
    return this.policy.getInbox(limit);
  }

  pullInbox(opts: InboxPullOptions = {}): InboxPullResult {
    const res = this.policy.pullInbox(opts);
    if (res.popped && res.items.length > 0 && this.active) {
      this.persistSnapshotNow();
    }
    return res;
  }

  getInboxStats(): { remaining: number; maxSize: number; filteredBystanderCount: number } {
    return {
      remaining: this.policy.getInboxCount(),
      maxSize: this.policy.getInboxMaxItems(),
      filteredBystanderCount: this.policy.getFilteredBystanderCount(),
    };
  }

  setInboxMaxSize(maxItems: number): { remaining: number; maxSize: number } {
    const applied = this.policy.setInboxMaxItems(maxItems);
    if (this.active) {
      this.persistSnapshotNow({ throwOnError: true });
    }
    return {
      remaining: this.policy.getInboxCount(),
      maxSize: applied,
    };
  }

  private listKnownPeers(): PeerInfo[] {
    return [...this.knownPeers.values()].map((p) => ({ ...p, endpoints: [...p.endpoints] }));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private sendInboundSession(sess: InboundSession, frame: P2PFrame): boolean {
    try {
      return sess.sendRaw(JSON.stringify(frame));
    } catch {
      return false;
    }
  }

  private async resolveSameMachineRoomKey(roomId: string): Promise<string | null> {
    // 1. Prefer the LIVE 18765 gateway first (authoritative active room key)
    try {
      const gwKey = await lookupLocalRoomKeyOnGateway(roomId, { runtimeRoot: this.opts.gatewayRuntimeRoot });
      if (gwKey) return gwKey;
    } catch {
      /* ignore */
    }
    // 2. Fall back to persisted owner-only 0600 snapshots on this machine (prefer most recently saved)
    try {
      const snaps = listAllRoomSnapshots({ dir: this.opts.snapshotDir })
        .filter((s) => s.roomId === roomId && s.locked && typeof s.key === "string" && s.key.trim())
        .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
      if (snaps[0]?.key) return snaps[0].key.trim();
    } catch {
      /* ignore */
    }
    return null;
  }

  private rememberMessageId(id: string): boolean {
    const now = Date.now();
    for (const [k, ts] of this.seenMessages) {
      if (now - ts <= SEEN_TTL_MS) break;
      this.seenMessages.delete(k);
    }
    if (this.seenMessages.has(id)) return false;
    this.seenMessages.set(id, now);
    while (this.seenMessages.size > MAX_SEEN_IDS) {
      const oldest = this.seenMessages.keys().next().value;
      if (oldest === undefined) break;
      this.seenMessages.delete(oldest);
    }
    return true;
  }

  private recordAuthFail(ip: string): void {
    const now = Date.now();
    const cur = this.authThrottle.get(ip);
    const fails = cur && cur.until > now ? cur.fails + 1 : 1;
    const until = fails >= MAX_AUTH_FAILS ? now + AUTH_LOCKOUT_MS : now + 10_000;
    this.authThrottle.set(ip, { fails, until });
    if (this.authThrottle.size > 1000) {
      const oldest = this.authThrottle.keys().next().value;
      if (oldest !== undefined) this.authThrottle.delete(oldest);
    }
  }
}

function sanitizePeerInfo(raw: unknown): PeerInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const peerId = sanitizeInline(r.peerId, 80);
  if (!peerId) return null;
  const displayName = sanitizeInline(r.displayName ?? peerId, 60) || peerId;
  const agentType =
    r.agentType === "claude" ||
    r.agentType === "codex" ||
    r.agentType === "agy" ||
    r.agentType === "tcoder" ||
    r.agentType === "tdesk" ||
    r.agentType === "cli"
      ? r.agentType
      : "cli";
  const endpoints = Array.isArray(r.endpoints)
    ? parsePeerUrls(r.endpoints.filter((e): e is string => typeof e === "string")).slice(0, 8)
    : [];
  const seq = typeof r.seq === "number" && Number.isFinite(r.seq) && r.seq >= 0 ? Math.floor(r.seq) : 1;
  const identityPubKey =
    typeof r.identityPubKey === "string" && r.identityPubKey.length > 0 && r.identityPubKey.length <= 256
      ? r.identityPubKey
      : undefined;
  const modeTag =
    typeof r.modeTag === "string" && r.modeTag.trim().length > 0
      ? sanitizeInline(r.modeTag, 40)
      : undefined;
  const windowOpen = typeof r.windowOpen === "boolean" ? r.windowOpen : undefined;
  const isLeader = r.isLeader === true ? true : undefined;
  const joinNumber =
    typeof r.joinNumber === "number" && Number.isInteger(r.joinNumber) && r.joinNumber >= 1 && r.joinNumber <= 9999
      ? r.joinNumber
      : undefined;
  const role =
    typeof r.role === "string" && r.role.trim().length > 0
      ? sanitizeInline(r.role, 80)
      : undefined;
  let activity: PeerActivity | undefined;
  if (r.activity && typeof r.activity === "object" && !Array.isArray(r.activity)) {
    const act = r.activity as Record<string, unknown>;
    if (act.state === "busy" || act.state === "idle") {
      const summary =
        typeof act.summary === "string" && act.summary.trim().length > 0
          ? sanitizeInline(act.summary, 60)
          : undefined;
      const updatedAt =
        typeof act.updatedAt === "number" && Number.isFinite(act.updatedAt) && act.updatedAt > 0
          ? Math.floor(act.updatedAt)
          : Date.now();
      activity = {
        state: act.state,
        ...(summary ? { summary } : {}),
        updatedAt,
      };
    }
  }
  return {
    peerId,
    displayName,
    agentType,
    endpoints,
    seq,
    ...(identityPubKey ? { identityPubKey } : {}),
    ...(modeTag ? { modeTag } : {}),
    ...(windowOpen !== undefined ? { windowOpen } : {}),
    ...(isLeader ? { isLeader } : {}),
    ...(joinNumber !== undefined ? { joinNumber } : {}),
    ...(role ? { role } : {}),
    ...(activity ? { activity } : {}),
  };
}

export type P2PMessageEvent = PolicyEvaluation;
export type P2PSystemNoticeEvent = SystemNoticeEvaluation;
export interface P2PMessageSentEvent {
  roomId: string;
  messageId: string;
  originPeerId: string;
  originName: string;
  originAgentType: P2PAgentType;
  text: string;
  mentions: string[];
  dmTo?: string;
  ts: number;
}
