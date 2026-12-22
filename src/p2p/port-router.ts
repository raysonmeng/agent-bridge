import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";
import { atomicWriteJson } from "../atomic-json";
import { isAllowedWsUpgrade, wsOriginRejectedResponse } from "../ws-origin-guard";
import { p2pRuntimeRoot } from "./mode-grant";
import {
  CLOSE_CODE_AUTH_FAILED,
  CLOSE_CODE_ROOM_MISMATCH,
  DEFAULT_P2P_GATEWAY_PORT,
  P2P_PROTO_VERSION,
  buildRoomRoutePath,
  collectLanEndpoints,
  parseRoomRoutePath,
  type P2PAgentType,
  type P2PFrame,
} from "./protocol";

export interface GatewayRecord {
  version: 1;
  pid: number;
  lanPort: number;
  controlPort: number;
  controlSecret: string;
  startedAt: number;
}

export interface GatewayInboundSocket {
  remoteIp: string;
  send: (raw: string) => boolean;
  close: (code?: number, reason?: string) => void;
}

export interface InProcessRouteTarget {
  kind: "in-process";
  roomId: string;
  peerId: string;
  locked: boolean;
  registeredAt: number;
  onAttach: (connId: number, sock: GatewayInboundSocket) => void;
  onMessage: (connId: number, raw: string) => void;
  onClose: (connId: number, code: number) => void;
}

export interface LoopbackProxyTarget {
  kind: "loopback-proxy";
  roomId: string;
  peerId: string;
  locked: boolean;
  loopbackUrl: string;
  ownerPid: number;
  registeredAt: number;
}

export type GatewayRouteTarget = InProcessRouteTarget | LoopbackProxyTarget;

export interface GatewaySocketData {
  connId: number;
  remoteIp: string;
  /** Pre-resolved route from URL `/r/<roomId>/<peerId>`, or null when legacy client connects to `/`. */
  route: { roomId: string; peerId: string } | null;
  attachedTarget: InProcessRouteTarget | null;
  proxyUpstream: WebSocket | null;
  proxyBuffer: string[];
  proxyReady: boolean;
  challengeSent: boolean;
  authFailRecorded: boolean;
  isProbe: boolean;
  authenticated: boolean;
  handshakeTimer: ReturnType<typeof setTimeout> | null;
  resolved: boolean;
}

const MAX_AUTH_FAILS_PER_IP = 10;
const AUTH_WINDOW_MS = 60_000;
const AUTH_LOCKOUT_MS = 60_000;
const MAX_UNAUTH_CONNS_PER_IP = 16;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_UNAUTH_FRAME_BYTES = 16 * 1024;

export function isValidLoopbackWsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "ws:" && u.protocol !== "wss:") return false;
    if (u.username || u.password) return false;
    if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost" && u.hostname !== "::1" && u.hostname !== "[::1]") {
      return false;
    }
    const port = Number(u.port);
    return Number.isInteger(port) && port >= 1 && port <= 65535;
  } catch {
    return false;
  }
}

export function sanitizeWsCloseCode(code: number | undefined): number {
  if (typeof code !== "number" || !Number.isInteger(code)) return 1000;
  // RFC 6455: only 1000 and 3000–4999 are valid to pass to client WebSocket.close()
  if (code === 1000 || (code >= 3000 && code <= 4999)) return code;
  return 1000;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

export function resolveGatewayPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AGENTBRIDGE_P2P_PORT?.trim();
  if (!raw) return DEFAULT_P2P_GATEWAY_PORT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`无效的 AGENTBRIDGE_P2P_PORT="${raw}"（必须为 1–65535 之间的端口）`);
  }
  return parsed;
}

export function gatewayRecordPath(runtimeRoot = p2pRuntimeRoot()): string {
  return join(runtimeRoot, "gateway.json");
}

export function readGatewayRecord(runtimeRoot = p2pRuntimeRoot()): GatewayRecord | null {
  const file = gatewayRecordPath(runtimeRoot);
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<GatewayRecord>;
    if (
      raw.version !== 1 ||
      typeof raw.pid !== "number" ||
      typeof raw.lanPort !== "number" ||
      typeof raw.controlPort !== "number" ||
      typeof raw.controlSecret !== "string" ||
      !raw.controlSecret
    ) {
      return null;
    }
    return {
      version: 1,
      pid: raw.pid,
      lanPort: raw.lanPort,
      controlPort: raw.controlPort,
      controlSecret: raw.controlSecret,
      startedAt: typeof raw.startedAt === "number" ? raw.startedAt : 0,
    };
  } catch (err: any) {
    if (err?.code === "EPERM" || err?.code === "EACCES") {
      throw new Error(`无权读取常驻网关状态（被沙盒拦截：${file}），请使用 BypassSandbox: true 重试`);
    }
    return null;
  }
}

export function writeGatewayRecord(record: GatewayRecord, runtimeRoot = p2pRuntimeRoot()): void {
  mkdirSync(runtimeRoot, { recursive: true, mode: 0o700 });
  try {
    chmodSync(runtimeRoot, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const file = gatewayRecordPath(runtimeRoot);
  atomicWriteJson(file, record, { mode: 0o600, fsync: true });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

export function removeGatewayRecord(pid: number, runtimeRoot = p2pRuntimeRoot()): void {
  try {
    const cur = readGatewayRecord(runtimeRoot);
    if (!cur || cur.pid !== pid) return;
    rmSync(gatewayRecordPath(runtimeRoot), { force: true });
  } catch {
    /* ignore */
  }
}

export function verifyGatewaySecret(expected: string, provided: string | null): boolean {
  if (!provided || provided.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected, "utf-8"), Buffer.from(provided, "utf-8"));
  } catch {
    return false;
  }
}

/** Acquire a short-lived lock file when spawning the single machine gateway to avoid concurrent bind races. */
export function tryAcquireGatewaySpawnLock(runtimeRoot = p2pRuntimeRoot()): (() => void) | null {
  mkdirSync(runtimeRoot, { recursive: true, mode: 0o700 });
  const lockFile = join(runtimeRoot, "gateway.spawn.lock");
  const acquire = (): number | null => {
    try {
      const fd = openSync(lockFile, "wx", 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }));
      return fd;
    } catch {
      return null;
    }
  };
  let fd = acquire();
  if (fd === null) {
    try {
      const raw = JSON.parse(readFileSync(lockFile, "utf-8")) as { ts?: number };
      if (!raw.ts || Date.now() - raw.ts > 10_000) {
        rmSync(lockFile, { force: true });
        fd = acquire();
      }
    } catch {
      try {
        rmSync(lockFile, { force: true });
        fd = acquire();
      } catch {
        /* ignore */
      }
    }
  }
  if (fd === null) return null;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      closeSync(fd!);
    } catch {
      /* ignore */
    }
    try {
      rmSync(lockFile, { force: true });
    } catch {
      /* ignore */
    }
  };
}

function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1" || ip === "localhost";
}

/**
 * Single-Port P2P WebSocket Router (L4 path-routed demultiplexer + legacy hello.roomId fallback).
 *
 * Binds ONE external TCP/WebSocket port for the entire machine (default 0.0.0.0:18765):
 *  - Path-addressed clients (`ws://<ip>:18765/r/<roomId>/<peerId>`) are routed deterministically
 *    to either an in-process `P2PRoomNode` (Antigravity / CLI) or a loopback proxy target
 *    (Claude MCP bridge / Codex daemon) without ever inspecting or holding room secrets.
 *  - Legacy clients connecting to root `/` without a path have their first `hello` frame peeked
 *    for `roomId` and are deterministically routed to the earliest-registered live node in that room.
 *  - Enforces WebSocket Origin guard (CSWSH defense), per-IP unauthenticated connection caps,
 *    per-IP handshake deadline (10s), and gateway-level auth-failure throttling.
 */
export class P2PPortRouter {
  private server: ReturnType<typeof Bun.serve<GatewaySocketData>> | null = null;
  private readonly bindHost: string;
  private readonly requestedPort: number;
  private readonly log: (msg: string) => void;
  private nextConnId = 0;

  /** Primary route index: `${roomId}\0${peerId}` -> target */
  private readonly routes = new Map<string, GatewayRouteTarget>();
  /** Room index: roomId -> ordered peerIds (deterministic registration order) */
  private readonly roomPeers = new Map<string, string[]>();
  /** Per-IP active unauthenticated connection counter */
  private readonly unauthByIp = new Map<string, number>();
  /** Per-IP auth failure throttle (locks out ONLY once fails >= MAX_AUTH_FAILS_PER_IP) */
  private readonly authThrottle = new Map<string, { fails: number; windowUntil: number; lockedUntil: number }>();
  private readonly handshakeTimeoutMs: number;
  private readonly maxAuthFailsPerIp: number;
  private readonly throttleLoopback: boolean;
  private httpHandler:
    | ((req: Request, remoteIp: string) => Response | Promise<Response> | null | Promise<Response | null>)
    | null = null;

  constructor(
    opts: {
      bindHost?: string;
      port?: number;
      handshakeTimeoutMs?: number;
      maxAuthFailsPerIp?: number;
      throttleLoopback?: boolean;
      httpHandler?: (req: Request, remoteIp: string) => Response | Promise<Response> | null | Promise<Response | null>;
      log?: (msg: string) => void;
    } = {},
  ) {
    this.bindHost = opts.bindHost ?? "0.0.0.0";
    this.requestedPort = opts.port ?? DEFAULT_P2P_GATEWAY_PORT;
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
    this.maxAuthFailsPerIp = opts.maxAuthFailsPerIp ?? MAX_AUTH_FAILS_PER_IP;
    this.throttleLoopback = opts.throttleLoopback ?? false;
    this.httpHandler = opts.httpHandler ?? null;
    this.log = opts.log ?? (() => {});
  }

  setHttpHandler(
    handler:
      | ((req: Request, remoteIp: string) => Response | Promise<Response> | null | Promise<Response | null>)
      | null,
  ): void {
    this.httpHandler = handler;
  }

  get port(): number {
    return this.server?.port ?? 0;
  }

  get running(): boolean {
    return this.server !== null;
  }

  get routeCount(): number {
    return this.routes.size;
  }

  start(): number {
    if (this.server) return this.server.port!;
    const self = this;
    try {
      this.server = Bun.serve<GatewaySocketData>({
        hostname: this.bindHost,
        port: this.requestedPort,
        idleTimeout: 150,
        async fetch(req, srv) {
          const url = new URL(req.url);
          const remoteIp = srv.requestIP(req)?.address ?? "unknown";
          if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
            if (!isAllowedWsUpgrade(req)) {
              return wsOriginRejectedResponse();
            }
            const throttle = self.authThrottle.get(remoteIp);
            if (throttle && throttle.lockedUntil > Date.now()) {
              return new Response("Too Many Auth Failures", { status: 429 });
            }
            const curUnauth = self.unauthByIp.get(remoteIp) ?? 0;
            if (curUnauth >= MAX_UNAUTH_CONNS_PER_IP) {
              return new Response("Too Many Concurrent Handshakes", { status: 429 });
            }
            const route = parseRoomRoutePath(url.pathname);
            if (
              srv.upgrade(req, {
                data: {
                  connId: ++self.nextConnId,
                  remoteIp,
                  route,
                  attachedTarget: null,
                  proxyUpstream: null,
                  proxyBuffer: [],
                  proxyReady: false,
                  challengeSent: false,
                  authFailRecorded: false,
                  isProbe: false,
                  authenticated: false,
                  handshakeTimer: null,
                  resolved: false,
                },
              })
            ) {
              return undefined;
            }
          }
          if (self.httpHandler) {
            const custom = await self.httpHandler(req, remoteIp);
            if (custom) return custom;
          }
          return new Response("AgentBridge P2P Gateway", { status: 200 });
        },
        websocket: {
          maxPayloadLength: MAX_WS_PAYLOAD_BYTES,
          open(ws) {
            self.handleOpen(ws);
          },
          message(ws, raw) {
            const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("utf-8");
            self.handleMessage(ws, text);
          },
          close(ws, code) {
            self.handleClose(ws, code);
          },
        },
      });
    } catch (err: any) {
      const code = err?.code ?? "";
      if (code === "EADDRINUSE" || String(err).includes("EADDRINUSE") || String(err).includes("in use")) {
        throw new Error(
          `P2P 常驻网关端口 ${this.requestedPort} 已被其他进程占用。请关闭占用该端口的程序，或设置环境变量 AGENTBRIDGE_P2P_PORT=<其他端口> 后重试。`,
        );
      }
      throw err;
    }
    return this.server.port!;
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.routes.clear();
    this.roomPeers.clear();
    this.unauthByIp.clear();
    if (srv) {
      await Promise.race([
        Promise.resolve(srv.stop(true)).catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 500)),
      ]);
    }
  }

  private routeKey(roomId: string, peerId: string): string {
    return `${roomId}\0${peerId}`;
  }

  registerTarget(target: GatewayRouteTarget, opts: { allowOverwrite?: boolean } = {}): boolean {
    const key = this.routeKey(target.roomId, target.peerId);
    const existing = this.routes.get(key);
    if (existing && !opts.allowOverwrite) {
      // Allow reclaiming a stale loopback-proxy route whose ownerPid has exited
      const existingDead = existing.kind === "loopback-proxy" && existing.ownerPid > 0 && !isPidAlive(existing.ownerPid);
      if (!existingDead) {
        return false;
      }
    }
    this.routes.set(key, target);
    let list = this.roomPeers.get(target.roomId);
    if (!list) {
      list = [];
      this.roomPeers.set(target.roomId, list);
    }
    if (!list.includes(target.peerId)) {
      list.push(target.peerId);
    }
    return true;
  }

  /** Remove any loopback-proxy routes whose owning process has exited, returning pruned entries. */
  pruneDeadProxyRoutes(): Array<{ roomId: string; peerId: string }> {
    const removed: Array<{ roomId: string; peerId: string }> = [];
    for (const target of [...this.routes.values()]) {
      if (target.kind === "loopback-proxy" && target.ownerPid > 0 && !isPidAlive(target.ownerPid)) {
        this.unregisterTarget(target.roomId, target.peerId);
        removed.push({ roomId: target.roomId, peerId: target.peerId });
      }
    }
    return removed;
  }

  unregisterTarget(roomId: string, peerId: string): void {
    const key = this.routeKey(roomId, peerId);
    this.routes.delete(key);
    const list = this.roomPeers.get(roomId);
    if (list) {
      const idx = list.indexOf(peerId);
      if (idx !== -1) list.splice(idx, 1);
      if (list.length === 0) this.roomPeers.delete(roomId);
    }
  }

  endpointsFor(roomId: string, peerId: string): string[] {
    if (!this.server) return [];
    const path = buildRoomRoutePath(roomId, peerId);
    return collectLanEndpoints(this.server.port!, {
      includeLoopback: true,
      bindHost: this.bindHost === "0.0.0.0" || this.bindHost === "::" ? undefined : this.bindHost,
      path,
    });
  }

  loopbackUrlFor(roomId: string, peerId: string): string {
    const port = this.server?.port ?? this.requestedPort;
    return `ws://127.0.0.1:${port}${buildRoomRoutePath(roomId, peerId)}`;
  }

  /** List all live rooms currently served by this gateway (deterministic order). */
  listRooms(): Array<{
    roomId: string;
    peerId: string;
    peerCount: number;
    locked: boolean;
    loopbackUrl: string;
    endpoints: string[];
  }> {
    this.pruneDeadProxyRoutes();
    const out: Array<{
      roomId: string;
      peerId: string;
      peerCount: number;
      locked: boolean;
      loopbackUrl: string;
      endpoints: string[];
    }> = [];
    for (const [roomId, peers] of this.roomPeers.entries()) {
      const firstId = peers[0];
      if (!firstId) continue;
      const target = this.routes.get(this.routeKey(roomId, firstId));
      if (!target) continue;
      out.push({
        roomId,
        peerId: target.peerId,
        peerCount: peers.length,
        locked: target.locked,
        loopbackUrl: this.loopbackUrlFor(roomId, target.peerId),
        endpoints: this.endpointsFor(roomId, target.peerId),
      });
    }
    return out.sort((a, b) => a.roomId.localeCompare(b.roomId));
  }

  /** List all other live targets in the same room (for instant zero-config local discovery). */
  findLocalSeedsForRoom(roomId: string, excludePeerId?: string): Array<{ peerId: string; loopbackUrl: string; locked: boolean }> {
    this.pruneDeadProxyRoutes();
    const peers = this.roomPeers.get(roomId);
    if (!peers || peers.length === 0) return [];
    const out: Array<{ peerId: string; loopbackUrl: string; locked: boolean }> = [];
    for (const pid of peers) {
      if (excludePeerId && pid === excludePeerId) continue;
      const target = this.routes.get(this.routeKey(roomId, pid));
      if (!target) continue;
      out.push({
        peerId: target.peerId,
        loopbackUrl: this.loopbackUrlFor(roomId, target.peerId),
        locked: target.locked,
      });
    }
    return out;
  }

  private lookupTarget(roomId: string, peerId?: string): GatewayRouteTarget | null {
    this.pruneDeadProxyRoutes();
    if (peerId) {
      return this.routes.get(this.routeKey(roomId, peerId)) ?? null;
    }
    const list = this.roomPeers.get(roomId);
    if (!list || list.length === 0) return null;
    // Deterministic earliest-registered peer in room
    for (const pid of list) {
      const t = this.routes.get(this.routeKey(roomId, pid));
      if (t) return t;
    }
    return null;
  }

  private markAuthenticated(ws: ServerWebSocket<GatewaySocketData>): void {
    if (ws.data.authenticated) return;
    ws.data.authenticated = true;
    if (ws.data.handshakeTimer) {
      clearTimeout(ws.data.handshakeTimer);
      ws.data.handshakeTimer = null;
    }
    const cur = this.unauthByIp.get(ws.data.remoteIp) ?? 0;
    if (cur <= 1) this.unauthByIp.delete(ws.data.remoteIp);
    else this.unauthByIp.set(ws.data.remoteIp, cur - 1);
  }

  private recordAuthFailure(ip: string): void {
    if (!this.throttleLoopback && isLoopbackIp(ip)) return;
    const now = Date.now();
    const cur = this.authThrottle.get(ip);
    const fails = cur && cur.windowUntil > now ? cur.fails + 1 : 1;
    const windowUntil = now + AUTH_WINDOW_MS;
    const lockedUntil = fails >= this.maxAuthFailsPerIp ? now + AUTH_LOCKOUT_MS : cur && cur.lockedUntil > now ? cur.lockedUntil : 0;
    this.authThrottle.set(ip, { fails, windowUntil, lockedUntil });
    if (this.authThrottle.size > 1000) {
      const oldest = this.authThrottle.keys().next().value;
      if (oldest !== undefined) this.authThrottle.delete(oldest);
    }
  }

  private handleOpen(ws: ServerWebSocket<GatewaySocketData>): void {
    const ip = ws.data.remoteIp;
    this.unauthByIp.set(ip, (this.unauthByIp.get(ip) ?? 0) + 1);
    ws.data.handshakeTimer = setTimeout(() => {
      if (!ws.data.authenticated) {
        try {
          ws.send(JSON.stringify({ type: "auth_error", code: "bad_frame", reason: "握手超时" }));
          ws.close(CLOSE_CODE_AUTH_FAILED, "handshake_timeout");
        } catch {
          /* ignore */
        }
      }
    }, this.handshakeTimeoutMs);

    // If URL already specified `/r/<roomId>/<peerId>`, attach eagerly
    if (ws.data.route) {
      const target = this.lookupTarget(ws.data.route.roomId, ws.data.route.peerId);
      if (!target) {
        this.sendErrorAndClose(ws, "room_mismatch", "目标房间或节点不在线", CLOSE_CODE_ROOM_MISMATCH);
        return;
      }
      this.attachToTarget(ws, target);
    }
  }

  private handleMessage(ws: ServerWebSocket<GatewaySocketData>, raw: string): void {
    if (!ws.data.authenticated && raw.length > MAX_UNAUTH_FRAME_BYTES) {
      this.sendErrorAndClose(ws, "bad_frame", "握手帧过大", CLOSE_CODE_AUTH_FAILED);
      return;
    }
    // Track loopback `__probe__` connections and reject non-loopback `__probe__` before routing
    if (!ws.data.authenticated) {
      try {
        const peek = JSON.parse(raw) as { type?: string; peer?: { peerId?: string } };
        if (peek.type === "hello" && peek.peer?.peerId === "__probe__") {
          if (!isLoopbackIp(ws.data.remoteIp)) {
            this.sendErrorAndClose(ws, "bad_frame", "禁止外部探测", CLOSE_CODE_AUTH_FAILED);
            return;
          }
          ws.data.isProbe = true;
        }
      } catch {
        /* let target handle bad JSON */
      }
    }

    // Legacy root path `/`: peek first `hello` frame to find `roomId`
    if (!ws.data.resolved) {
      let frame: Partial<P2PFrame> & { roomId?: string; proto?: number };
      try {
        frame = JSON.parse(raw) as Partial<P2PFrame> & { roomId?: string; proto?: number };
      } catch {
        this.sendErrorAndClose(ws, "bad_frame", "invalid JSON", CLOSE_CODE_AUTH_FAILED);
        return;
      }
      if (frame.type !== "hello" || frame.proto !== P2P_PROTO_VERSION || typeof frame.roomId !== "string" || !frame.roomId) {
        this.sendErrorAndClose(ws, "bad_frame", "expected hello v1", CLOSE_CODE_AUTH_FAILED);
        return;
      }
      const target = this.lookupTarget(frame.roomId);
      if (!target) {
        this.sendErrorAndClose(ws, "room_mismatch", "目标房间不在线或不存在", CLOSE_CODE_ROOM_MISMATCH);
        return;
      }
      this.attachToTarget(ws, target);
    }

    if (ws.data.attachedTarget) {
      ws.data.attachedTarget.onMessage(ws.data.connId, raw);
      return;
    }

    if (ws.data.proxyUpstream) {
      if (ws.data.proxyReady && ws.data.proxyUpstream.readyState === WebSocket.OPEN) {
        try {
          ws.data.proxyUpstream.send(raw);
        } catch {
          try {
            ws.close(1011, "upstream_send_failed");
          } catch {
            /* ignore */
          }
        }
      } else {
        if (ws.data.proxyBuffer.length < 16) {
          ws.data.proxyBuffer.push(raw);
        }
      }
    }
  }

  private attachToTarget(ws: ServerWebSocket<GatewaySocketData>, target: GatewayRouteTarget): void {
    ws.data.resolved = true;
    if (target.kind === "in-process") {
      ws.data.attachedTarget = target;
      const self = this;
      const sock: GatewayInboundSocket = {
        remoteIp: ws.data.remoteIp,
        send(raw: string): boolean {
          self.inspectOutboundAuthFrame(ws, raw);
          try {
            return ws.send(raw) !== 0;
          } catch {
            return false;
          }
        },
        close(code?: number, reason?: string): void {
          try {
            ws.close(code, reason);
          } catch {
            /* ignore */
          }
        },
      };
      target.onAttach(ws.data.connId, sock);
      return;
    }

    // Loopback proxy for external host processes (Claude bridge / Codex daemon)
    let upstream: WebSocket;
    try {
      upstream = new WebSocket(target.loopbackUrl);
    } catch {
      this.sendErrorAndClose(ws, "room_mismatch", "目标本机节点不可达", CLOSE_CODE_ROOM_MISMATCH);
      return;
    }
    ws.data.proxyUpstream = upstream;

    upstream.onopen = () => {
      ws.data.proxyReady = true;
      for (const buffered of ws.data.proxyBuffer.splice(0)) {
        try {
          upstream.send(buffered);
        } catch {
          /* ignore */
        }
      }
    };

    upstream.onmessage = (ev) => {
      const msg = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString("utf-8");
      this.inspectOutboundAuthFrame(ws, msg);
      try {
        ws.send(msg);
      } catch {
        try {
          upstream.close();
        } catch {
          /* ignore */
        }
      }
    };

    upstream.onerror = () => {
      // Prune dead loopback route immediately if owning process died
      if (target.kind === "loopback-proxy" && target.ownerPid > 0 && !isPidAlive(target.ownerPid)) {
        this.unregisterTarget(target.roomId, target.peerId);
      }
      // If upstream loopback listener died before handshake finished, return explicit auth_error immediately
      if (!ws.data.authenticated) {
        this.sendErrorAndClose(ws, "room_mismatch", "目标本机节点已离线", CLOSE_CODE_ROOM_MISMATCH);
        return;
      }
      try {
        ws.close(1011, "upstream_error");
      } catch {
        /* ignore */
      }
    };

    upstream.onclose = (ev) => {
      // Only record auth failure once (avoid double-counting when `inspectOutboundAuthFrame` already recorded bad_key/identity_mismatch)
      // and do not penalize non-auth closes like `room_full` or `blocked`.
      if (ev.code === CLOSE_CODE_AUTH_FAILED && !ws.data.authenticated && !ws.data.authFailRecorded && ws.data.challengeSent) {
        ws.data.authFailRecorded = true;
        this.recordAuthFailure(ws.data.remoteIp);
      }
      try {
        ws.close(sanitizeWsCloseCode(ev.code), ev.reason);
      } catch {
        /* ignore */
      }
    };
  }

  /** Observe server->client handshake completion/rejection to release unauth slot & track brute force. */
  private inspectOutboundAuthFrame(ws: ServerWebSocket<GatewaySocketData>, raw: string): void {
    if (ws.data.authenticated) return;
    try {
      const f = JSON.parse(raw) as { type?: string; code?: string };
      if (f.type === "challenge") {
        ws.data.challengeSent = true;
      } else if (f.type === "welcome") {
        this.markAuthenticated(ws);
      } else if (f.type === "auth_error" && (f.code === "bad_key" || f.code === "identity_mismatch")) {
        if (!ws.data.authFailRecorded) {
          ws.data.authFailRecorded = true;
          this.recordAuthFailure(ws.data.remoteIp);
        }
      }
    } catch {
      /* ignore */
    }
  }

  private handleClose(ws: ServerWebSocket<GatewaySocketData>, code: number): void {
    if (ws.data.handshakeTimer) {
      clearTimeout(ws.data.handshakeTimer);
      ws.data.handshakeTimer = null;
    }
    if (!ws.data.authenticated) {
      const cur = this.unauthByIp.get(ws.data.remoteIp) ?? 0;
      if (cur <= 1) this.unauthByIp.delete(ws.data.remoteIp);
      else this.unauthByIp.set(ws.data.remoteIp, cur - 1);
      // Anti-brute-force: a client with the wrong room key disconnects immediately after receiving
      // `challenge` (before sending `auth`) because serverProof verification fails client-side.
      // Count aborted post-challenge handshakes toward the per-IP throttle so attackers cannot
      // bypass HTTP 429 rate-limiting by disconnecting after `challenge`!
      if (ws.data.challengeSent && !ws.data.authFailRecorded && code !== 4010 && !ws.data.isProbe) {
        ws.data.authFailRecorded = true;
        this.recordAuthFailure(ws.data.remoteIp);
      }
    }
    if (ws.data.attachedTarget) {
      ws.data.attachedTarget.onClose(ws.data.connId, code);
      ws.data.attachedTarget = null;
    }
    if (ws.data.proxyUpstream) {
      try {
        ws.data.proxyUpstream.close(sanitizeWsCloseCode(code));
      } catch {
        /* ignore */
      }
      ws.data.proxyUpstream = null;
    }
  }

  private sendErrorAndClose(
    ws: ServerWebSocket<GatewaySocketData>,
    code: "room_mismatch" | "bad_frame",
    reason: string,
    closeCode: number,
  ): void {
    try {
      ws.send(JSON.stringify({ type: "auth_error", code, reason }));
      ws.close(closeCode, code);
    } catch {
      /* ignore */
    }
  }
}

export function generateGatewaySecret(): string {
  return randomBytes(24).toString("hex");
}

export interface GatewayProxyRegistration {
  roomId: string;
  peerId: string;
  locked: boolean;
  loopbackUrl: string;
  ownerPid: number;
  agentType: P2PAgentType;
  /** Optional host session identity (e.g. `claude:<sessionId>`) for deduping same-session rejoins. */
  sessionKey?: string;
}
