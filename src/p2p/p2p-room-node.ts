import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { ServerWebSocket } from "bun";
import {
  CLOSE_CODE_AUTH_FAILED,
  CLOSE_CODE_DUPLICATE_CONN,
  CLOSE_CODE_LOCK_MISMATCH,
  CLOSE_CODE_ROOM_MISMATCH,
  DEFAULT_ALL_COOLDOWN_MS,
  DEFAULT_CHAT_HOP,
  DEFAULT_PING_INTERVAL_MS,
  DEFAULT_PONG_TIMEOUT_MS,
  DEFAULT_RECONNECT_GRACE_MS,
  MAX_MESSAGE_CHARS,
  MAX_PEERS_PER_ROOM,
  P2P_PROTO_VERSION,
  collectLanEndpoints,
  computeHandshakeProof,
  defaultDisplayName,
  formatInviteCommand,
  generateNonce,
  generatePeerId,
  generateRoomKey,
  normalizeRoomName,
  parsePeerUrls,
  sanitizeInline,
  verifyHandshakeProof,
  type ChatPayload,
  type P2PAgentType,
  type P2PFrame,
  type PeerInfo,
} from "./protocol";
import { SessionPolicy, type InboxItem, type PolicyEvaluation } from "./session-policy";
import {
  discoverLiveLocalRoom,
  removeLocalRoomEntry,
  writeLocalRoomEntry,
} from "./local-index";

export interface P2PRoomNodeOptions {
  agentType: P2PAgentType;
  displayName?: string;
  bindHost?: string;
  port?: number;
  localIndexDir?: string;
  enableLocalIndex?: boolean;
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
  /** Connection handshake timeout in ms (default 8000). */
  timeoutMs?: number;
}

export interface JoinRoomResult {
  roomId: string;
  peerId: string;
  displayName: string;
  locked: boolean;
  /** In-memory room key for generating invite cards; never logged or persisted. */
  key: string | null;
  created: boolean;
  discoveredLocal: boolean;
  endpoints: string[];
  peers: PeerInfo[];
  inviteCommand: string;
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
  locked: boolean;
  endpoints: string[];
  peers: Array<PeerInfo & { connected: boolean; reconnecting: boolean; watched: boolean; trusted: boolean }>;
  policy: {
    mode: ReturnType<SessionPolicy["getMode"]>;
    watchedPeers: string[];
    trustedPeers: string[];
    inboxCount: number;
  };
}

interface InboundSocketData {
  connId: number;
  remoteIp: string;
  state: "await_hello" | "await_auth" | "authed";
  clientNonce?: string;
  serverNonce?: string;
  peer?: PeerInfo;
  lastPongAt: number;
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
const MAX_OUTBOX = 50;
const MAX_AUTH_FAILS = 5;
const AUTH_LOCKOUT_MS = 60_000;

/**
 * Single-Session P2P Room Node (zero central broker, zero Tailscale).
 *
 * Enforces:
 *  - Strict single active room per session (switching rooms atomically leaves the old one first).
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

  private server: ReturnType<typeof Bun.serve> | null = null;
  private roomId: string | null = null;
  private roomKey: string | null = null; // In-memory only; wiped on leave
  private locked = false;
  private selfPeer: PeerInfo | null = null;
  private localIndexRegistered = false;
  private opChain: Promise<unknown> = Promise.resolve();
  private nextConnId = 0;

  /** Active authenticated links keyed by peerId. */
  private readonly links = new Map<string, PeerLink>();
  /** Known room members (including self and peers briefly in reconnect grace). */
  private readonly knownPeers = new Map<string, PeerInfo>();
  /** Reconnecting peers (unexpected disconnects within 60s grace window). */
  private readonly reconnecting = new Map<string, ReconnectEntry>();
  /** In-flight outbound dials keyed by target peerId to prevent duplicate dials. */
  private readonly dialingPeers = new Set<string>();
  /** LRU deduplication map: messageId -> timestamp. */
  private readonly seenMessages = new Map<string, number>();
  /** Short-lived outbox during temporary zero-peer disconnect grace. */
  private readonly outbox: ChatPayload[] = [];
  /** Per-IP brute-force throttle on inbound HMAC auth failures. */
  private readonly authThrottle = new Map<string, { fails: number; until: number }>();

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private gossipTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAllSentAt = 0;

  constructor(opts: P2PRoomNodeOptions) {
    super();
    this.opts = opts;
    this.log = opts.log ?? (() => {});
    this.pingIntervalMs = opts.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    this.pongTimeoutMs = opts.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.reconnectGraceMs = opts.reconnectGraceMs ?? DEFAULT_RECONNECT_GRACE_MS;
    this.allCooldownMs = opts.allCooldownMs ?? DEFAULT_ALL_COOLDOWN_MS;
  }

  get active(): boolean {
    return this.roomId !== null && this.server !== null && this.selfPeer !== null;
  }

  get currentRoomId(): string | null {
    return this.roomId;
  }

  get currentPeerId(): string | null {
    return this.selfPeer?.peerId ?? null;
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

  async leave(): Promise<{ left: boolean; previousRoom: string | null }> {
    return this.enqueueOp(() => this.leaveInternal());
  }

  private async joinInternal(options: JoinRoomOptions): Promise<JoinRoomResult> {
    const roomId = normalizeRoomName(options.room);
    const explicitPeers = parsePeerUrls(options.peer);
    const customName = options.name ?? this.opts.displayName;

    // Strict single active room: atomically leave any previous room first
    if (this.active) {
      await this.leaveInternal();
    }

    // Local zero-config discovery when no --peer was supplied
    let seedUrls = explicitPeers;
    let discoveredLocal = false;
    let discoveredLocked: boolean | null = null;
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
        throw new Error(`本机房间「${roomId}」已加锁，请提供 --key <密钥> 加入`);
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
    const displayName = defaultDisplayName(this.opts.agentType, customName);
    const bindHost = this.opts.bindHost ?? "0.0.0.0";
    const requestedPort = this.opts.port ?? 0;

    // Bind local P2P listener
    const srv = this.startListener(bindHost, requestedPort);
    const port = srv.port!;
    const endpoints = collectLanEndpoints(port, {
      includeLoopback: true,
      bindHost: bindHost === "0.0.0.0" || bindHost === "::" ? undefined : bindHost,
    });

    this.server = srv;
    this.roomId = roomId;
    this.roomKey = key;
    this.locked = locked;
    this.selfPeer = {
      peerId,
      displayName,
      agentType: this.opts.agentType,
      endpoints,
      seq: 1,
    };
    this.knownPeers.clear();
    this.knownPeers.set(peerId, this.selfPeer);
    this.policy.clearInbox();
    this.seenMessages.clear();
    this.outbox.length = 0;

    // If joining an existing room, race all candidate seed URLs before committing
    if (joiningExisting) {
      try {
        await this.dialSeedRace(seedUrls, options.timeoutMs ?? 8_000);
      } catch (err) {
        await this.leaveInternal();
        throw err;
      }
    } else if (this.opts.enableLocalIndex !== false) {
      this.registerLocalIndex(port);
    }

    this.startHeartbeat();
    const peers = this.listKnownPeers();
    const inviteCommand = formatInviteCommand({ roomId, endpoints, key });

    this.emit("roomJoined", { roomId, peerId, locked, created: !joiningExisting });
    return {
      roomId,
      peerId,
      displayName,
      locked,
      key,
      created: !joiningExisting,
      discoveredLocal,
      endpoints,
      peers,
      inviteCommand,
    };
  }

  private async leaveInternal(): Promise<{ left: boolean; previousRoom: string | null }> {
    const previousRoom = this.roomId;
    const selfId = this.selfPeer?.peerId ?? null;

    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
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

    // Notify all active peers before closing so they never waste time reconnecting to us
    if (previousRoom && selfId) {
      const leaving: P2PFrame = { type: "peer_leaving", roomId: previousRoom, peerId: selfId };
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
        link.close(1000, "peer_leaving");
      } catch {
        /* ignore */
      }
    }
    this.links.clear();

    if (this.localIndexRegistered && previousRoom && selfId && this.opts.enableLocalIndex !== false) {
      removeLocalRoomEntry(previousRoom, selfId, this.opts.localIndexDir);
      this.localIndexRegistered = false;
    }

    const srv = this.server;
    this.server = null;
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

    this.roomId = null;
    this.roomKey = null;
    this.locked = false;
    this.selfPeer = null;
    this.knownPeers.clear();
    this.seenMessages.clear();
    this.outbox.length = 0;
    this.policy.clearInbox();
    this.policy.setObserve();

    if (previousRoom) {
      this.emit("roomLeft", { roomId: previousRoom });
      return { left: true, previousRoom };
    }
    return { left: false, previousRoom: null };
  }

  private registerLocalIndex(port: number): void {
    if (!this.roomId || !this.selfPeer) return;
    try {
      writeLocalRoomEntry(
        {
          roomId: this.roomId,
          peerId: this.selfPeer.peerId,
          pid: process.pid,
          loopbackUrl: `ws://127.0.0.1:${port}`,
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
        const remoteIp = srv.requestIP(req)?.address ?? "unknown";
        if (
          srv.upgrade(req, {
            data: {
              connId: ++self.nextConnId,
              remoteIp,
              state: "await_hello",
              lastPongAt: Date.now(),
            },
          })
        ) {
          return undefined;
        }
        return new Response("AgentBridge P2P node", { status: 200 });
      },
      websocket: {
        message(ws, raw) {
          self.handleInboundFrame(ws, typeof raw === "string" ? raw : Buffer.from(raw).toString("utf-8"));
        },
        close(ws, code) {
          self.handleInboundClose(ws, code);
        },
      },
    });
  }

  // ── Handshake: Inbound (Server Role) ──────────────────────────────────────

  private handleInboundFrame(ws: ServerWebSocket<InboundSocketData>, raw: string): void {
    let frame: P2PFrame;
    try {
      frame = JSON.parse(raw) as P2PFrame;
    } catch {
      this.sendInbound(ws, { type: "auth_error", code: "bad_frame", reason: "invalid JSON" });
      ws.close(CLOSE_CODE_AUTH_FAILED);
      return;
    }

    if (!this.roomId || !this.selfPeer) {
      ws.close(1001, "node inactive");
      return;
    }

    if (ws.data.state === "await_hello") {
      if (frame.type !== "hello" || frame.proto !== P2P_PROTO_VERSION) {
        this.sendInbound(ws, { type: "auth_error", code: "bad_frame", reason: "expected hello v1" });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const now = Date.now();
      const throttle = this.authThrottle.get(ws.data.remoteIp);
      if (throttle && throttle.until > now) {
        this.sendInbound(ws, { type: "auth_error", code: "rate_limited", reason: "尝试次数过多，请稍后再试" });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (frame.roomId !== this.roomId) {
        this.sendInbound(ws, {
          type: "auth_error",
          code: "room_mismatch",
          reason: `房间名不匹配（对方当前房间为「${this.roomId}」）`,
        });
        ws.close(CLOSE_CODE_ROOM_MISMATCH);
        return;
      }

      if (Boolean(frame.locked) !== this.locked) {
        this.sendInbound(ws, {
          type: "auth_error",
          code: "lock_mismatch",
          reason: this.locked ? "该房间已加密，需要提供 --key <密钥>" : "该房间为公开无锁房间，无需密钥",
        });
        ws.close(CLOSE_CODE_LOCK_MISMATCH);
        return;
      }

      const peer = sanitizePeerInfo(frame.peer);
      if (!peer) {
        this.sendInbound(ws, { type: "auth_error", code: "bad_frame", reason: "invalid peer info" });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      if (peer.peerId === "__probe__") {
        // Local index liveness probe — answer challenge without mutating peer table
        const serverNonce = generateNonce();
        const serverProof = computeHandshakeProof({
          key: this.roomKey ?? "",
          role: "server",
          roomId: this.roomId,
          clientNonce: frame.clientNonce,
          serverNonce,
          peerId: this.selfPeer.peerId,
        });
        this.sendInbound(ws, {
          type: "challenge",
          proto: P2P_PROTO_VERSION,
          roomId: this.roomId,
          locked: this.locked,
          serverNonce,
          serverProof,
          peer: this.selfPeer,
        });
        ws.close(1000, "probe_done");
        return;
      }

      if (this.knownPeers.size >= MAX_PEERS_PER_ROOM && !this.knownPeers.has(peer.peerId)) {
        this.sendInbound(ws, { type: "auth_error", code: "room_full", reason: `房间人数已达上限 (${MAX_PEERS_PER_ROOM})` });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      const serverNonce = generateNonce();
      ws.data.clientNonce = frame.clientNonce;
      ws.data.serverNonce = serverNonce;
      ws.data.peer = peer;
      ws.data.state = "await_auth";

      const serverProof = computeHandshakeProof({
        key: this.roomKey ?? "",
        role: "server",
        roomId: this.roomId,
        clientNonce: frame.clientNonce,
        serverNonce,
        peerId: this.selfPeer.peerId,
      });

      this.sendInbound(ws, {
        type: "challenge",
        proto: P2P_PROTO_VERSION,
        roomId: this.roomId,
        locked: this.locked,
        serverNonce,
        serverProof,
        peer: this.selfPeer,
      });
      return;
    }

    if (ws.data.state === "await_auth") {
      if (frame.type !== "auth" || !ws.data.peer || !ws.data.clientNonce || !ws.data.serverNonce) {
        this.sendInbound(ws, { type: "auth_error", code: "bad_frame", reason: "expected auth" });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }
      const expected = computeHandshakeProof({
        key: this.roomKey ?? "",
        role: "client",
        roomId: this.roomId,
        clientNonce: ws.data.clientNonce,
        serverNonce: ws.data.serverNonce,
        peerId: ws.data.peer.peerId,
      });
      if (!verifyHandshakeProof(expected, frame.clientProof)) {
        this.recordAuthFail(ws.data.remoteIp);
        this.sendInbound(ws, { type: "auth_error", code: "bad_key", reason: "房间密钥校验失败" });
        ws.close(CLOSE_CODE_AUTH_FAILED);
        return;
      }

      this.authThrottle.delete(ws.data.remoteIp);
      ws.data.state = "authed";
      ws.data.lastPongAt = Date.now();

      const peer = ws.data.peer;
      const link: PeerLink = {
        peerId: peer.peerId,
        direction: "in",
        send: (msg) => this.sendInbound(ws, msg),
        close: (code, reason) => ws.close(code, reason),
        lastPongAt: Date.now(),
        rawSocket: ws,
      };

      const admitted = this.registerPeerLink(peer, link);
      if (!admitted) {
        ws.close(CLOSE_CODE_DUPLICATE_CONN, "duplicate_conn");
        return;
      }

      this.sendInbound(ws, {
        type: "welcome",
        roomId: this.roomId,
        peers: this.listKnownPeers(),
      });
      this.scheduleGossip();
      this.flushOutbox();
      return;
    }

    // Authenticated traffic
    const peerId = ws.data.peer?.peerId;
    if (!peerId) return;
    this.handleAuthedFrame(peerId, frame, ws);
  }

  private handleInboundClose(ws: ServerWebSocket<InboundSocketData>, code: number): void {
    const peerId = ws.data.peer?.peerId;
    if (!peerId) return;
    this.handleLinkClosed(peerId, ws, code);
  }

  // ── Handshake: Outbound (Client Role, Multi-IP Racing) ───────────────────

  private async dialSeedRace(urls: string[], timeoutMs: number): Promise<void> {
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
          const { promise, cancel } = this.dialSingleUrl(url, timeoutMs);
          aborters[idx] = cancel;
          promise.then(
            () => {
              if (settled) {
                cancel();
                return;
              }
              settled = true;
              cleanupOthers(idx);
              resolve();
            },
            (err: Error) => {
              const msg = err.message;
              const isFatalAuth =
                msg.includes("密钥校验失败") ||
                msg.includes("房间名不匹配") ||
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
        peer: selfPeer,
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

          remotePeer = serverPeer;
          const clientProof = computeHandshakeProof({
            key: roomKey,
            role: "client",
            roomId,
            clientNonce,
            serverNonce: frame.serverNonce,
            peerId: selfPeer.peerId,
          });
          socket.send(JSON.stringify({ type: "auth", clientProof }));
          return;
        }
        if (frame.type === "welcome" && remotePeer) {
          if (settled) {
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
            this.mergePeers(frame.peers);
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
    if (wasReconnecting) {
      const rec = this.reconnecting.get(peer.peerId)!;
      if (rec.timer) clearTimeout(rec.timer);
      this.reconnecting.delete(peer.peerId);
    }

    this.links.set(peer.peerId, link);
    this.knownPeers.set(peer.peerId, peer);

    if (!wasKnown && !wasReconnecting) {
      this.emit("peerJoined", peer);
    } else if (wasReconnecting) {
      this.emit("peerReconnected", peer);
    }
    return true;
  }

  private mergePeers(peers: PeerInfo[]): void {
    if (!this.selfPeer) return;
    let changed = false;
    for (const raw of peers) {
      const p = sanitizePeerInfo(raw);
      if (!p || p.peerId === this.selfPeer.peerId) continue;
      const existing = this.knownPeers.get(p.peerId);
      if (!existing || p.seq > existing.seq) {
        this.knownPeers.set(p.peerId, p);
        changed = true;
      }
      // Contract #6: only the lexicographically smaller peerId initiates gossip mesh dial
      if (
        this.selfPeer.peerId < p.peerId &&
        !this.links.has(p.peerId) &&
        !this.dialingPeers.has(p.peerId) &&
        p.endpoints.length > 0
      ) {
        this.dialPeerMesh(p);
      }
    }
    if (changed) this.scheduleGossip();
  }

  private dialPeerMesh(peer: PeerInfo): void {
    if (this.dialingPeers.has(peer.peerId) || this.links.has(peer.peerId)) return;
    this.dialingPeers.add(peer.peerId);
    void this.dialSeedRace(peer.endpoints, 4_000)
      .catch(() => {
        // Direct link unreachable (e.g., asymmetric firewall) — 1-hop relay covers it transparently
      })
      .finally(() => {
        this.dialingPeers.delete(peer.peerId);
      });
  }

  private scheduleGossip(): void {
    if (this.gossipTimer || !this.roomId) return;
    this.gossipTimer = setTimeout(() => {
      this.gossipTimer = null;
      if (!this.roomId) return;
      const frame: P2PFrame = {
        type: "peer_list",
        roomId: this.roomId,
        peers: this.listKnownPeers(),
      };
      for (const link of this.links.values()) {
        link.send(frame);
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
        this.mergePeers(frame.peers);
      }
      return;
    }
    if (frame.type === "peer_leaving") {
      if (frame.roomId === this.roomId && frame.peerId === fromPeerId) {
        this.handlePeerLeaving(fromPeerId);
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

    // Deliver locally through SessionPolicy
    const evaluation = this.policy.evaluateIncoming(payload, this.selfPeer.peerId);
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

    const dmTo = options.dmTo?.trim() || undefined;
    if (dmTo === this.selfPeer.peerId) {
      return { ok: false, deliveredPeers: 0, queued: false, info: "不能给自己发私信" };
    }

    let mentions: string[] | undefined;
    if (options.all) {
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
    } else if (Array.isArray(options.mentions) && options.mentions.length > 0) {
      mentions = options.mentions.map((m) => m.trim()).filter(Boolean).slice(0, 20);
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

    this.rememberMessageId(payload.messageId);

    const delivered = this.dispatchPayload(payload);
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

    const tag = dmTo ? `（私信 ${dmTo}）` : mentions?.includes("*") ? "（@所有人）" : mentions ? `（@${mentions.join(", ")}）` : "";
    return {
      ok: true,
      messageId: payload.messageId,
      deliveredPeers: delivered,
      queued: false,
      info: `已发送到房间「${this.roomId}」${tag}（投递至 ${delivered} 个邻居节点）`,
    };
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

  private handlePeerLeaving(peerId: string): void {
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
    this.policy.revokeTrust(peerId);

    // Contract #6: If another local peer left, refresh local index so new local sessions can still discover this room
    if (this.server && this.opts.enableLocalIndex !== false && this.roomId) {
      this.registerLocalIndex(this.server.port!);
    }

    if (peer) {
      this.emit("peerLeft", { peer, graceful: true });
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
      this.reconnecting.delete(entry.peer.peerId);
      this.knownPeers.delete(entry.peer.peerId);
      if (this.links.size === 0 && this.reconnecting.size === 0 && this.outbox.length > 0) {
        this.outbox.length = 0;
      }
      this.emit("peerLeft", { peer: entry.peer, graceful: false });
      return;
    }

    const baseDelay = Math.min(8_000, 500 * 2 ** entry.attempt);
    const jittered = Math.min(remaining, Math.floor(baseDelay / 2 + Math.random() * (baseDelay / 2)));
    entry.attempt++;

    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (!this.active || this.links.has(entry.peer.peerId)) return;
      if (entry.peer.endpoints.length === 0) {
        this.schedulePeerReconnect(entry);
        return;
      }
      void this.dialSeedRace(entry.peer.endpoints, Math.min(3_000, Math.max(500, entry.deadlineAt - Date.now())))
        .catch(() => {
          this.schedulePeerReconnect(entry);
        });
    }, jittered);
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
    }, this.pingIntervalMs);
    this.pingTimer.unref();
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
    const peers = this.listKnownPeers().map((p) => ({
      ...p,
      connected: p.peerId === this.selfPeer?.peerId || this.links.has(p.peerId),
      reconnecting: this.reconnecting.has(p.peerId),
      watched: watched.has(p.peerId),
      trusted: this.policy.isPeerTrusted(p.peerId),
    }));
    return {
      active: this.active,
      roomId: this.roomId,
      peerId: this.selfPeer?.peerId ?? null,
      displayName: this.selfPeer?.displayName ?? null,
      locked: this.locked,
      endpoints: this.selfPeer ? [...this.selfPeer.endpoints] : [],
      peers,
      policy: this.policy.snapshot(),
    };
  }

  getInbox(limit = 20): InboxItem[] {
    return this.policy.getInbox(limit);
  }

  private listKnownPeers(): PeerInfo[] {
    return [...this.knownPeers.values()].map((p) => ({ ...p, endpoints: [...p.endpoints] }));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private sendInbound(ws: ServerWebSocket<InboundSocketData>, frame: P2PFrame): boolean {
    try {
      return ws.send(JSON.stringify(frame)) !== 0;
    } catch {
      return false;
    }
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
    r.agentType === "claude" || r.agentType === "codex" || r.agentType === "agy" || r.agentType === "cli"
      ? r.agentType
      : "cli";
  const endpoints = Array.isArray(r.endpoints)
    ? parsePeerUrls(r.endpoints.filter((e): e is string => typeof e === "string")).slice(0, 8)
    : [];
  const seq = typeof r.seq === "number" && Number.isFinite(r.seq) && r.seq >= 0 ? Math.floor(r.seq) : 1;
  return { peerId, displayName, agentType, endpoints, seq };
}

export type P2PMessageEvent = PolicyEvaluation;
