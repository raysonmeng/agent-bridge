import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import { hostname, networkInterfaces, userInfo } from "node:os";

export const P2P_PROTO_VERSION = 1;
export const DEFAULT_P2P_GATEWAY_PORT = 18765;
export const MAX_PEERS_PER_ROOM = 32;
export const MAX_MESSAGE_CHARS = 4000;
export const DEFAULT_CHAT_HOP = 2;
export const DEFAULT_PING_INTERVAL_MS = 15_000;
export const DEFAULT_PONG_TIMEOUT_MS = 30_000;
export const DEFAULT_RECONNECT_GRACE_MS = 60_000;
export const DEFAULT_ALL_COOLDOWN_MS = 30_000;
export const CLOSE_CODE_AUTH_FAILED = 4401;
export const CLOSE_CODE_DUPLICATE_CONN = 4010;
export const CLOSE_CODE_LOCK_MISMATCH = 4403;
export const CLOSE_CODE_ROOM_MISMATCH = 4404;

export type P2PAgentType = "claude" | "codex" | "agy" | "tcoder" | "tdesk" | "cli";

export function isP2PAgentType(value: unknown): value is P2PAgentType {
  return (
    value === "claude" ||
    value === "codex" ||
    value === "agy" ||
    value === "tcoder" ||
    value === "tdesk" ||
    value === "cli"
  );
}

export interface PeerActivity {
  /** Current execution state (`busy` = running tools/turn; `idle` = waiting for input). */
  state: "busy" | "idle";
  /** Optional short, DLP-scrubbed 1-line summary (e.g. `编辑 p2p-room-node.ts` / `跑测试`, max 60 chars). */
  summary?: string;
  /** Epoch ms when this activity state started/updated (for elapsed duration display like `2m`). */
  updatedAt: number;
}

export interface PeerInfo {
  peerId: string;
  displayName: string;
  agentType: P2PAgentType;
  endpoints: string[];
  seq: number;
  /** Optional Ed25519 SPKI public key (base64) propagated over authenticated peer_list / welcome frames. */
  identityPubKey?: string;
  /** Optional compact self-advertised mode tag (e.g. `local-trust·仅@`, `full-trust·全盘`, `observe·仅@`, `silent`). Purely informational! */
  modeTag?: string;
  /** Whether this peer currently has a live interactive host window open (true = open window; false = parked/offline/headless). */
  windowOpen?: boolean;
  /** Optional presence subscription flag: when true, receives room member join/leave check-ins when joiners omit `--notify`. Purely informational, grants ZERO extra trust! */
  isLeader?: boolean;
  /** Optional sequential 1-based join number in this room (formatted as `#01`, `#02`, ... for fast `@#01` / `#1` targeting). */
  joinNumber?: number;
  /** Optional static responsibility/role label (e.g. `负责CI流水线与单测`, max 80 chars, room-visible, DLP-scrubbed). */
  role?: string;
  /** Optional short live activity status (ONLY sent to verified same-machine & paired-machine peers; stripped for external guests!). */
  activity?: PeerActivity;
}

export interface ChatPayload {
  messageId: string;
  roomId: string;
  originPeerId: string;
  originName: string;
  originAgentType: P2PAgentType;
  text: string;
  /** Optional system presence/mode announcement kind (`join` | `mode`). Never executes as an instruction (`trusted: false`). */
  kind?: "chat" | "system";
  mentions?: string[];
  dmTo?: string;
  hop: number;
  ts: number;
  /** Optional Ed25519 signature by originPeerId over immutable message fields (v2 for full rolling-upgrade compat). */
  originSig?: string;
  /** Signature transcript version for `originSig`: 2 (rolling-upgrade default) or 3 (single-sig v3 nodes); absent = legacy v1. */
  originSigV?: 2 | 3;
  /** Optional Ed25519 v3 signature additionally binding `payload.kind` (protects 1-hop relay `chat` <-> `system` tampering while staying 100% readable by older v2 nodes!). */
  originSigV3?: string;
}

export interface PeerIdentityKeypair {
  /** Base64-encoded SPKI DER Ed25519 public key. */
  publicKey: string;
  /** Base64-encoded PKCS8 DER Ed25519 private key (stored only in 0600 local snapshot). */
  privateKey: string;
}

export type P2PFrame =
  | {
      type: "hello";
      proto: number;
      roomId: string;
      locked: boolean;
      clientNonce: string;
      peer: PeerInfo;
      /** Optional Ed25519 SPKI public key (base64) for anti-spoofing peerId binding (TOFU). */
      identityPubKey?: string;
      /** Optional persistent Ed25519 machine public key (base64) for cross-machine paired trust (`[绑定机]`). */
      machinePubKey?: string;
    }
  | {
      type: "challenge";
      proto: number;
      roomId: string;
      locked: boolean;
      serverNonce: string;
      serverProof: string;
      peer: PeerInfo;
      /** Optional Ed25519 SPKI public key (base64) of the server peer. */
      identityPubKey?: string;
      /** Optional Ed25519 signature over the server handshake transcript (base64). */
      serverIdentitySig?: string;
      /** Optional same-machine proof (HMAC with owner-only 0600 local machine secret). */
      serverLocalProof?: string;
      /** Optional persistent Ed25519 machine public key (base64) of the server machine. */
      machinePubKey?: string;
      /** Optional Ed25519 signature by the server's machine key over the handshake transcript. */
      serverMachineProof?: string;
    }
  | {
      type: "auth";
      clientProof: string;
      /** Optional Ed25519 signature over the client handshake transcript (base64). */
      clientIdentitySig?: string;
      /** Optional same-machine proof (HMAC with owner-only 0600 local machine secret). */
      clientLocalProof?: string;
      /** Optional Ed25519 signature by the client's machine key over the handshake transcript. */
      clientMachineProof?: string;
    }
  | {
      type: "welcome";
      roomId: string;
      peers: PeerInfo[];
      /** Highest monotonic join number ever issued in this room so new joiners never reuse numbers of departed peers. */
      highestJoinNumber?: number;
    }
  | {
      type: "auth_error";
      code:
        | "room_mismatch"
        | "lock_mismatch"
        | "bad_key"
        | "identity_mismatch"
        | "blocked"
        | "rate_limited"
        | "room_full"
        | "bad_frame";
      reason: string;
    }
  | {
      type: "peer_list";
      roomId: string;
      peers: PeerInfo[];
      /** Highest monotonic join number ever issued in this room (propagated over gossip so every node stays monotonic). */
      highestJoinNumber?: number;
    }
  | {
      type: "chat";
      payload: ChatPayload;
    }
  | {
      type: "peer_leaving";
      roomId: string;
      peerId: string;
      reason?: "leave" | "window_closed" | "kicked";
    }
  | {
      type: "peer_kick";
      roomId: string;
      targetPeerId: string;
      kickerPeerId: string;
      kickerName: string;
      reason?: string;
      /** Explicit human `--force` override (never exposed to AI tools). */
      force?: boolean;
    }
  | {
      type: "ping";
      ts: number;
    }
  | {
      type: "pong";
      ts: number;
    };

/**
 * Normalize a human room name into a unique room identifier.
 * Keeps Unicode letters/numbers (Chinese supported) and dashes.
 */
export function normalizeRoomName(name: string): string {
  const slug = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug === "") {
    throw new Error(`无效的房间名称「${name}」（需包含字母、数字或中文字符）`);
  }
  if (slug.length > 64) {
    return slug.slice(0, 64);
  }
  return slug;
}

/** Generate an easy-to-share, high-entropy room key like `k9x7-2m4p-8q3n`. */
export function generateRoomKey(): string {
  const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
  const bytes = randomBytes(12);
  let raw = "";
  for (let i = 0; i < 12; i++) {
    raw += alphabet[bytes[i]! % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function generateNonce(): string {
  return randomBytes(16).toString("hex");
}

export function generatePeerId(agentType: P2PAgentType, customName?: string): string {
  const suffix = randomBytes(3).toString("hex");
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 20);
  const label = customName ? clean(customName) : "";
  if (label) return `${agentType}:${label}-${suffix}`;
  let host = "host";
  try {
    host = clean(hostname().split(".")[0] || "host") || "host";
  } catch {
    /* ignore */
  }
  return `${agentType}@${host}-${suffix}`;
}

export function defaultDisplayName(agentType: P2PAgentType, customName?: string): string {
  const trimmed = customName?.trim();
  if (trimmed) return sanitizeInline(trimmed, 40);
  let user = "";
  try {
    user = userInfo().username;
  } catch {
    /* ignore */
  }
  const tag =
    agentType === "claude"
      ? "Claude"
      : agentType === "codex"
        ? "Codex"
        : agentType === "agy"
          ? "Antigravity"
          : agentType === "tcoder"
            ? "T-Coder"
            : agentType === "tdesk"
              ? "T-Desk"
              : "ABG";
  return user ? `${user}/${tag}` : tag;
}

/** Strip control chars, format/bidi chars, and newlines. */
export function sanitizeInline(value: unknown, maxLen = 200): string {
  const cleaned = String(value ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return Array.from(cleaned).slice(0, maxLen).join("");
}

/**
 * Compute directional HMAC-SHA256 handshake proof (Contract #2).
 * Role separation ("server" vs "client") prevents reflection attacks.
 * For unlocked/public rooms (key === ""), returns a fixed domain-separated marker.
 */
export function computeHandshakeProof(params: {
  key: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): string {
  const msg = `abg-p2p-v${P2P_PROTO_VERSION}|${params.role}|${params.roomId}|${params.clientNonce}|${params.serverNonce}|${params.peerId}`;
  if (!params.key) {
    return createHmac("sha256", "abg-p2p-public-room").update(msg).digest("hex");
  }
  return createHmac("sha256", params.key).update(msg).digest("hex");
}

export function verifyHandshakeProof(expectedHex: string, presentedHex: string): boolean {
  if (typeof presentedHex !== "string" || presentedHex.length !== expectedHex.length) return false;
  try {
    const a = Buffer.from(expectedHex, "hex");
    const b = Buffer.from(presentedHex, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Compute a directional same-machine proof (`localProof`) using this OS user's 0600
 * ephemeral `/tmp` machine secret. Remote machines cannot forge this proof even if
 * they know the room key or connect via a loopback reverse proxy!
 */
export function computeLocalMachineProof(params: {
  localSecret: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): string {
  const msg = `abg-p2p-local-v${P2P_PROTO_VERSION}|${params.role}|${params.roomId}|${params.clientNonce}|${params.serverNonce}|${params.peerId}`;
  return createHmac("sha256", params.localSecret).update(msg).digest("hex");
}

/** Generate a fresh Ed25519 identity keypair for anti-spoofing peerId authentication. */
export function generateIdentityKeypair(): PeerIdentityKeypair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

function identityTranscript(params: {
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): Buffer {
  return Buffer.from(
    `abg-p2p-id-v${P2P_PROTO_VERSION}|${params.role}|${params.roomId}|${params.clientNonce}|${params.serverNonce}|${params.peerId}`,
    "utf-8",
  );
}

export function signIdentityProof(params: {
  privateKeyBase64: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): string {
  const keyObj = createPrivateKey({
    key: Buffer.from(params.privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return cryptoSign(null, identityTranscript(params), keyObj).toString("base64");
}

export function verifyIdentityProof(params: {
  publicKeyBase64: string;
  signatureBase64: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): boolean {
  if (typeof params.publicKeyBase64 !== "string" || !params.publicKeyBase64) return false;
  if (typeof params.signatureBase64 !== "string" || !params.signatureBase64) return false;
  try {
    const pubDer = Buffer.from(params.publicKeyBase64, "base64");
    const sig = Buffer.from(params.signatureBase64, "base64");
    if (pubDer.length < 32 || pubDer.length > 128 || sig.length !== 64) return false;
    const keyObj = createPublicKey({ key: pubDer, format: "der", type: "spki" });
    return cryptoVerify(null, identityTranscript(params), keyObj, sig);
  } catch {
    return false;
  }
}

function chatSignatureTranscriptV3(payload: ChatPayload): Buffer {
  const mentions = Array.isArray(payload.mentions) ? payload.mentions.join(",") : "";
  const dmTo = payload.dmTo ?? "";
  const kind = payload.kind === "system" ? "system" : "chat";
  return Buffer.from(
    `abg-p2p-chat-v3|${payload.roomId}|${payload.messageId}|${payload.originPeerId}|${payload.originName}|${payload.originAgentType}|${kind}|${payload.ts}|${dmTo}|${mentions}|${payload.text}`,
    "utf-8",
  );
}

/** Legacy v2 signature transcript (covered originName/originAgentType, before `kind` was signed). */
function chatSignatureTranscriptV2(payload: ChatPayload): Buffer {
  const mentions = Array.isArray(payload.mentions) ? payload.mentions.join(",") : "";
  const dmTo = payload.dmTo ?? "";
  return Buffer.from(
    `abg-p2p-chat-v${P2P_PROTO_VERSION}|${payload.roomId}|${payload.messageId}|${payload.originPeerId}|${payload.originName}|${payload.originAgentType}|${payload.ts}|${dmTo}|${mentions}|${payload.text}`,
    "utf-8",
  );
}

/** Legacy v1 signature transcript (before originName/originAgentType were added in 79a9f45). */
function chatSignatureTranscriptV1(payload: ChatPayload): Buffer {
  const mentions = Array.isArray(payload.mentions) ? payload.mentions.join(",") : "";
  const dmTo = payload.dmTo ?? "";
  return Buffer.from(
    `abg-p2p-chat-v${P2P_PROTO_VERSION}|${payload.roomId}|${payload.messageId}|${payload.originPeerId}|${payload.ts}|${dmTo}|${mentions}|${payload.text}`,
    "utf-8",
  );
}

export function signChatPayload(privateKeyBase64: string, payload: ChatPayload): string {
  const keyObj = createPrivateKey({
    key: Buffer.from(privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const transcript = payload.originSigV === 2 ? chatSignatureTranscriptV2(payload) : chatSignatureTranscriptV3(payload);
  return cryptoSign(null, transcript, keyObj).toString("base64");
}

/** Sign with v3 transcript (covering `kind`) for the dual-signature `originSigV3` field. */
export function signChatPayloadV3(privateKeyBase64: string, payload: ChatPayload): string {
  const keyObj = createPrivateKey({
    key: Buffer.from(privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return cryptoSign(null, chatSignatureTranscriptV3(payload), keyObj).toString("base64");
}

export function verifyChatPayload(publicKeyBase64: string, payload: ChatPayload): "v3" | "v2" | "v1" | false {
  if (typeof publicKeyBase64 !== "string" || !publicKeyBase64) return false;
  if (typeof payload.originSig !== "string" || !payload.originSig) return false;
  try {
    const pubDer = Buffer.from(publicKeyBase64, "base64");
    const sig = Buffer.from(payload.originSig, "base64");
    if (pubDer.length < 32 || pubDer.length > 128 || sig.length !== 64) return false;
    const keyObj = createPublicKey({ key: pubDer, format: "der", type: "spki" });

    // Dual-signature path (rolling-upgrade safe): if `originSigV3` is present, it MUST verify against v3!
    if (typeof payload.originSigV3 === "string" && payload.originSigV3.length > 0) {
      const sig3 = Buffer.from(payload.originSigV3, "base64");
      if (sig3.length !== 64) return false;
      return cryptoVerify(null, chatSignatureTranscriptV3(payload), keyObj, sig3) ? "v3" : false;
    }

    // Single-signature v3 path (nodes that put v3 directly in `originSig`)
    if (cryptoVerify(null, chatSignatureTranscriptV3(payload), keyObj, sig)) {
      return "v3";
    }
    // Compatibility fallback for already-running v2 nodes (did not sign `payload.kind`).
    // Callers MUST NOT allow unsigned `kind: "system"` promotion on a v2/v1 verdict!
    if (payload.originSigV !== 3 && cryptoVerify(null, chatSignatureTranscriptV2(payload), keyObj, sig)) {
      return "v2";
    }
    // Compatibility fallback for already-running pre-79a9f45 nodes (v1 did not cover originName/originAgentType or kind).
    // Callers MUST NOT trust payload.originName/originAgentType or kind on a "v1" verdict!
    if (payload.originSigV !== 3 && payload.originSigV !== 2 && cryptoVerify(null, chatSignatureTranscriptV1(payload), keyObj, sig)) {
      return "v1";
    }
    return false;
  } catch {
    return false;
  }
}

function isLinkLocal(ip: string): boolean {
  return ip.startsWith("169.254.") || ip.startsWith("127.");
}

function isLikelyVirtualOrWsl(ifaceName: string, ip: string): boolean {
  const lower = ifaceName.toLowerCase();
  if (
    lower.includes("vethernet") ||
    lower.includes("wsl") ||
    lower.includes("docker") ||
    lower.includes("utun") ||
    lower.includes("vmnet") ||
    lower.includes("vbox") ||
    lower.includes("bridge")
  ) {
    return true;
  }
  // 172.16.0.0/12 is commonly WSL/Docker virtual bridges; keep as lower priority fallback
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Collect candidate IPv4 addresses sorted by LAN reachability:
 * physical LAN IPs (10.x / 192.168.x / other non-virtual) first,
 * virtual/WSL bridges second, loopback appended last when includeLoopback is true.
 */
export function buildRoomRoutePath(roomId: string, peerId: string): string {
  return `/r/${encodeURIComponent(roomId)}/${encodeURIComponent(peerId)}`;
}

export function parseRoomRoutePath(pathname: string): { roomId: string; peerId: string } | null {
  const m = /^\/r\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    const roomId = decodeURIComponent(m[1]!);
    const peerId = decodeURIComponent(m[2]!);
    if (!roomId || !peerId) return null;
    return { roomId, peerId };
  } catch {
    return null;
  }
}

export function collectLanEndpoints(
  port: number,
  opts: { includeLoopback?: boolean; bindHost?: string; path?: string } = {},
): string[] {
  const physical: string[] = [];
  const secondary: string[] = [];
  const seen = new Set<string>();
  const suffix = opts.path ? (opts.path.startsWith("/") ? opts.path : `/${opts.path}`) : "";

  if (opts.bindHost && opts.bindHost !== "0.0.0.0" && opts.bindHost !== "::") {
    const url = `ws://${opts.bindHost}:${port}${suffix}`;
    return [url];
  }

  try {
    const ifaces = networkInterfaces();
    for (const [name, entries] of Object.entries(ifaces)) {
      for (const entry of entries ?? []) {
        if (entry.internal || entry.family !== "IPv4") continue;
        const ip = entry.address;
        if (!ip || isLinkLocal(ip) || seen.has(ip)) continue;
        seen.add(ip);
        if (isLikelyVirtualOrWsl(name, ip)) {
          secondary.push(`ws://${ip}:${port}${suffix}`);
        } else {
          physical.push(`ws://${ip}:${port}${suffix}`);
        }
      }
    }
  } catch {
    /* ignore */
  }

  const out = [...physical, ...secondary];
  if (opts.includeLoopback !== false) {
    out.push(`ws://127.0.0.1:${port}${suffix}`);
  }
  return out;
}

export function parsePeerUrls(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const parts = Array.isArray(raw) ? raw : raw.split(",");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    let normalized = trimmed;
    if (!/^wss?:\/\//i.test(normalized)) {
      normalized = `ws://${normalized}`;
    }
    try {
      const u = new URL(normalized);
      if (u.protocol !== "ws:" && u.protocol !== "wss:") continue;
      if (u.username || u.password) continue;
      const canonical = u.toString().replace(/\/$/, "");
      if (!seen.has(canonical)) {
        seen.add(canonical);
        out.push(canonical);
      }
    } catch {
      /* ignore malformed URL */
    }
  }
  return out;
}

export function formatJoinNumber(num?: number): string {
  if (typeof num !== "number" || !Number.isInteger(num) || num < 1) return "";
  return num < 10 ? `#0${num}` : `#${num}`;
}

export function formatPeerActivityTag(
  activity?: PeerActivity,
  now = Date.now(),
  opts: { windowOpen?: boolean } = {},
): string {
  if (!activity) return "";
  const elapsedSec = Math.max(0, Math.floor((now - activity.updatedAt) / 1000));
  const dur =
    elapsedSec >= 3600
      ? `${Math.floor(elapsedSec / 3600)}h`
      : elapsedSec >= 60
        ? `${Math.floor(elapsedSec / 60)}m`
        : elapsedSec >= 5
          ? `${elapsedSec}s`
          : "";
  const durStr = dur ? `(${dur})` : "";
  if (opts.windowOpen === false) {
    return activity.summary ? `⏸️待恢复${durStr}·上次: ${activity.summary}` : `⏸️待恢复${durStr}`;
  }
  if (activity.state === "busy") {
    return activity.summary ? `🟡忙碌${durStr}: ${activity.summary}` : `🟡忙碌${durStr}`;
  }
  return activity.summary ? `🟢空闲${durStr}·上次: ${activity.summary}` : `🟢空闲${durStr}`;
}

export function formatInviteCommand(opts: {
  roomId: string;
  endpoints: string[];
  key?: string | null;
  commandPrefix?: string;
}): string {
  const prefix = opts.commandPrefix ?? "/abg";
  const lanOnly = opts.endpoints.filter((e) => !e.includes("127.0.0.1") && !e.includes("localhost"));
  const chosen = lanOnly.length > 0 ? lanOnly.slice(0, 4) : opts.endpoints.slice(0, 2);
  const peerArg = chosen.length > 0 ? ` --peer ${chosen.join(",")}` : "";
  const keyArg = opts.key ? ` --key ${opts.key}` : " --public";
  return `${prefix} join ${opts.roomId}${peerArg}${keyArg}`;
}
