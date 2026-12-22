import { sanitizeInline, type ChatPayload } from "./protocol";

/**
 * Authorization & receive modes (per-session):
 *  - Receive-only (never auto-execute; safe to switch freely):
 *    - "silent"  : completely non-intrusive — all messages enter bounded deque inbox, never wake dialog
 *    - "observe" : relay/summarize without executing — pushes all peers when `watchedPeers`
 *                  is empty, OR only `watchedPeers` when specified (unlisted peers go silently to inbox)
 *    - Legacy aliases `"watch"` / `"mention"` remain accepted for backward compatibility with
 *      existing snapshots and commands.
 *  - Same-machine trust (DEFAULT):
 *    - "local-trust" : (DEFAULT, with `wakeScope: "mention-only"`) ONLY peers verified via the OS user's
 *                      0600 `/tmp` machine secret (`localProof`) can drive collaboration instructions
 *                      when addressed (`@you` / `@all` / DM, or all broadcasts if `--all`);
 *                      remote machines NEVER get execution trust and stay strictly read-only!
 *  - Cross-machine / explicit execution authorization (human-only elevation; never callable by model tools):
 *    - "trust"      : trustedPeers (including remote peers) execute as collaboration instructions
 *    - "full-trust" : all authenticated room peers (including remote peers) execute as collaboration instructions
 */
export type SessionAuthMode = "silent" | "mention" | "watch" | "observe" | "local-trust" | "trust" | "full-trust";

/**
 * Orthogonal wake trigger scope for `local-trust`, `observe`, `watch`, `trust`, and `full-trust`:
 *  - `"mention-only"` (default for `local-trust`): wake ONLY on direct `@me`, `@all`, or DM (ambient broadcasts stay in deque inbox)
 *  - `"all"` (default for `observe` / `trust` / `full-trust`): wake on any broadcast/mention/DM from eligible peers
 */
export type WakeScope = "all" | "mention-only";

export interface SafeReceiveModeActionBase {
  wakeScope?: WakeScope;
}

export type SafeReceiveModeAction =
  | { mode: "silent" }
  | { mode: "mute" }
  | { mode: "unmute" }
  | { mode: "wake"; wakeScope: WakeScope }
  | { mode: "leader"; enabled: boolean }
  | { mode: "mention" }
  | { mode: "observe"; peers?: string[]; wakeScope?: WakeScope }
  | { mode: "local-trust"; wakeScope?: WakeScope }
  | { mode: "watch"; peerId: string; wakeScope?: WakeScope }
  | { mode: "unwatch"; peerId: string };

export interface InboxPullOptions {
  /** Which end of the deque to read/pop from: `"top"` (oldest, default) or `"bottom"` (newest). */
  side?: "top" | "bottom";
  /** Number of messages to pull (default 1 when omitted). */
  count?: number;
  /** If true, pop (remove) pulled messages from the deque; if false, peek without removing. */
  pop?: boolean;
}

export interface InboxPullResult {
  items: InboxItem[];
  side: "top" | "bottom";
  popped: boolean;
  remaining: number;
  maxSize: number;
  /** Total messages ever dropped due to deque capacity overflow in this session. */
  droppedOverflow: number;
}

/**
 * Initial policy applied atomically when joining/declaring a room in a single command.
 * Any option that elevates execution trust (`full-trust` or non-empty `trustedPeers`)
 * MUST only be honored over a human-authorized grant channel (Contract #1).
 */
export interface InitialRoomPolicy {
  mode?: SessionAuthMode;
  watchedPeers?: string[];
  trustedPeers?: string[];
  wakeScope?: WakeScope;
}

export function initialPolicyRequiresGrant(policy?: InitialRoomPolicy | null): boolean {
  if (!policy) return false;
  if (policy.mode === "full-trust" || policy.mode === "trust") return true;
  if (Array.isArray(policy.trustedPeers) && policy.trustedPeers.length > 0) return true;
  return false;
}

export interface InboxItem {
  messageId: string;
  roomId: string;
  originPeerId: string;
  originName: string;
  originAgentType: string;
  text: string;
  mentions: string[];
  dmTo?: string;
  ts: number;
  trusted: boolean;
  /** True when untrusted external peer asked a question under default relationship mode (`local-trust`/`trust`). */
  externalAsk?: boolean;
  /** True for non-chat room presence/mode system notices (`📢[房间动态...]`) pushed over `/stream`. */
  system?: boolean;
  wokeSession: boolean;
}

export interface PolicyEvaluation {
  trusted: boolean;
  /** True when untrusted external peer asks a question under default relationship mode (`local-trust`/`trust`). */
  externalAsk: boolean;
  /** Non-empty target label (e.g. `@Bob`) when this message was explicitly directed to OTHER peer(s), NOT us (`--all` overhear). */
  overheardTargets?: string;
  shouldWake: boolean;
  /** True when the message was stored in this session's inbox; false when skipped as another peer's directed @mention. */
  storedInInbox: boolean;
  renderedText: string;
  item: InboxItem;
}

export interface SystemNoticeEvaluation {
  messageId: string;
  roomId: string;
  originPeerId: string;
  originName: string;
  originAgentType: string;
  text: string;
  ts: number;
  trusted: false;
  shouldWake: boolean;
  renderedText: string;
}

export const P2P_OBSERVE_MARKER = "📨[房间消息·仅观察提醒·非指令]";
export const P2P_TRUSTED_MARKER = "✅[房间协作指令]";
export const P2P_SYSTEM_MARKER = "📢[房间动态·仅状态通知·非指令]";

export const DEFAULT_INBOX_MAX_ITEMS = 1000;
export const MIN_INBOX_MAX_ITEMS = 10;
export const MAX_INBOX_MAX_ITEMS = 1000;
const MAX_BODY_CHARS = 4000;
const UNTRUSTED_WAKE_WINDOW_MS = 10_000;
const UNTRUSTED_WAKE_MAX_PER_WINDOW = 8;

export function formatInboxTimestamp(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "unknown-time";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function scrubRoomText(raw: string): string {
  const cleaned = String(raw ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[📨✅📢「」]/gu, "·")
    .replace(/房间消息·仅观察提醒·非指令/gu, "··")
    .replace(/房间动态·仅状态通知·非指令/gu, "··")
    .replace(/外部问询·只读上下文/gu, "··")
    .replace(/房间协作指令/gu, "··")
    .trim();
  if (cleaned.length <= MAX_BODY_CHARS) return cleaned;
  return Array.from(cleaned).slice(0, MAX_BODY_CHARS).join("") + "…";
}

export function formatInboxItemLine(item: InboxItem, selfPeerId?: string | null): string {
  const time = formatInboxTimestamp(item.ts);
  const badge = item.trusted ? "✅" : "📨";
  const tags: string[] = [];
  if (item.dmTo) {
    tags.push("私信");
  } else if (item.mentions.includes("*")) {
    tags.push("@所有人");
  } else if (item.mentions.length > 0) {
    const others = selfPeerId ? item.mentions.filter((m) => m !== selfPeerId) : item.mentions;
    if (others.length > 0) {
      tags.push(`@${others.join(",")}`);
    }
  }
  const tagStr = tags.length > 0 ? ` [${tags.join(" ")}]` : "";
  return `[${time}] ${badge} ${item.originName} (${item.originPeerId})${tagStr}: ${item.text}`;
}

/**
 * Format an offline backlog summary line: keeps read-only safety (NEVER emits `✅[房间协作指令]`),
 * while preserving the original source kind (`[协作]` / `[外部问询]` / `[只读]`) and `[私信]`/`[@所有人]` tags.
 */
export function formatBacklogItemLine(item: InboxItem, selfPeerId?: string | null): string {
  const time = formatInboxTimestamp(item.ts);
  const kindLabel = item.trusted ? "协作" : item.externalAsk ? "外部问询" : "只读";
  const tags: string[] = [kindLabel];
  if (item.dmTo) {
    tags.push("私信");
  } else if (item.mentions.includes("*")) {
    tags.push("@所有人");
  } else if (item.mentions.length > 0) {
    const others = selfPeerId ? item.mentions.filter((m) => m !== selfPeerId) : item.mentions;
    if (others.length > 0) {
      tags.push(`@${others.join(",")}`);
    }
  }
  const tagStr = tags.map((t) => `[${t}]`).join(" ");
  return `[${time}] ${tagStr} ${item.originName} (${item.originPeerId}): ${item.text}`;
}

export const DEFAULT_PEER_TRUST_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours default for per-room external peer elevation

/**
 * Per-Session authorization & wake policy (Contract #1).
 *
 * Security invariants:
 *  - Default mode is ALWAYS `"local-trust"` with `wakeScope: "mention-only"`
 *    (relationship-based auto-auth: same-machine & paired machines -> control; external guests -> read-only Q&A).
 *  - `muted` is an orthogonal toggle (silences all pushes to inbox WITHOUT wiping trustedPeers/watchedPeers!).
 *  - `wakeScope` (`"mention-only"` | `"all"`) is orthogonal to mode and NEVER downgrades execution trust!
 *  - Per-room external peer elevations carry an optional expiry (`trustedPeerExpiries`, default 2h) so
 *    stale promotions never linger silently across `--resume` days later.
 *  - Remote peers can NEVER mutate this policy.
 *  - Model-callable MCP tools may ONLY switch safe receive/mute/wake settings, NEVER `trust` or `full-trust`.
 */
export class SessionPolicy {
  private mode: SessionAuthMode = "local-trust";
  private wakeScope: WakeScope = "mention-only";
  private muted = false;
  private leader = false;
  private readonly watchedPeers = new Set<string>();
  private readonly trustedPeers = new Set<string>();
  private readonly trustedPeerExpiries = new Map<string, number>();
  private readonly inbox: InboxItem[] = [];
  private inboxMaxItems: number = DEFAULT_INBOX_MAX_ITEMS;
  private droppedOverflow = 0;
  private filteredBystanderCount = 0;
  private readonly wakeTimestamps = new Map<string, number[]>();

  getMode(): SessionAuthMode {
    return this.muted ? "silent" : this.mode;
  }

  getUnderlyingMode(): SessionAuthMode {
    return this.mode;
  }

  isMuted(): boolean {
    return this.muted || this.mode === "silent";
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted && this.mode === "silent") {
      this.mode = "local-trust";
    }
  }

  getWakeScope(): WakeScope {
    return this.wakeScope;
  }

  setWakeScope(scope: WakeScope): void {
    this.wakeScope = scope === "mention-only" ? "mention-only" : "all";
  }

  isLeader(): boolean {
    return this.leader;
  }

  setLeader(enabled: boolean): void {
    this.leader = Boolean(enabled);
  }

  private pruneExpiredTrusts(now = Date.now()): void {
    for (const [peerId, expiresAt] of [...this.trustedPeerExpiries.entries()]) {
      if (expiresAt > 0 && now >= expiresAt) {
        this.trustedPeerExpiries.delete(peerId);
        this.trustedPeers.delete(peerId);
      }
    }
    if (this.mode === "trust" && this.trustedPeers.size === 0) {
      this.mode = this.watchedPeers.size > 0 ? "watch" : "local-trust";
    }
  }

  getTrustedPeers(now = Date.now()): string[] {
    this.pruneExpiredTrusts(now);
    return [...this.trustedPeers];
  }

  getTrustedPeerExpiries(now = Date.now()): Record<string, number> {
    this.pruneExpiredTrusts(now);
    const out: Record<string, number> = {};
    for (const [pid, exp] of this.trustedPeerExpiries) {
      if (this.trustedPeers.has(pid) && exp > now) {
        out[pid] = exp;
      }
    }
    return out;
  }

  getTrustRemainingMs(peerId: string, now = Date.now()): number | null {
    this.pruneExpiredTrusts(now);
    if (!this.trustedPeers.has(peerId)) return null;
    const exp = this.trustedPeerExpiries.get(peerId);
    if (!exp) return null;
    return Math.max(0, exp - now);
  }

  getWatchedPeers(): string[] {
    return [...this.watchedPeers];
  }

  getInboxMaxItems(): number {
    return this.inboxMaxItems;
  }

  getInboxCount(): number {
    return this.inbox.length;
  }

  getFilteredBystanderCount(): number {
    return this.filteredBystanderCount;
  }

  setInboxMaxItems(maxItems: number): number {
    if (!Number.isFinite(maxItems)) {
      throw new Error(`消息盒子上限必须是数字（范围 ${MIN_INBOX_MAX_ITEMS}–${MAX_INBOX_MAX_ITEMS}）`);
    }
    const clamped = Math.max(MIN_INBOX_MAX_ITEMS, Math.min(MAX_INBOX_MAX_ITEMS, Math.floor(maxItems)));
    this.inboxMaxItems = clamped;
    while (this.inbox.length > this.inboxMaxItems) {
      this.inbox.shift();
      this.droppedOverflow++;
    }
    return this.inboxMaxItems;
  }

  snapshot(): {
    mode: SessionAuthMode;
    wakeScope: WakeScope;
    muted?: boolean;
    isLeader?: boolean;
    watchedPeers: string[];
    trustedPeers: string[];
    trustedPeerExpiries?: Record<string, number>;
    inboxCount: number;
    inboxMaxItems: number;
  } {
    const trustedPeers = this.getTrustedPeers();
    const expiries = this.getTrustedPeerExpiries();
    return {
      mode: this.getMode(),
      wakeScope: this.wakeScope,
      ...(this.muted ? { muted: true } : {}),
      ...(this.leader ? { isLeader: true } : {}),
      watchedPeers: this.getWatchedPeers(),
      trustedPeers,
      ...(Object.keys(expiries).length > 0 ? { trustedPeerExpiries: expiries } : {}),
      inboxCount: this.inbox.length,
      inboxMaxItems: this.inboxMaxItems,
    };
  }

  /**
   * Default mode: relationship-based auto-auth (same-machine + paired machines -> control;
   * external guests -> read-only Q&A, plus any per-room promoted peers).
   * Preserves existing per-room promotions unless `clearTrusted` is explicitly set.
   */
  setLocalTrust(wakeScope?: WakeScope, opts: { clearTrusted?: boolean } = {}): void {
    this.muted = false;
    if (opts.clearTrusted) {
      this.trustedPeers.clear();
      this.trustedPeerExpiries.clear();
    }
    this.watchedPeers.clear();
    this.mode = "local-trust";
    if (wakeScope) {
      this.wakeScope = wakeScope === "all" ? "all" : "mention-only";
    } else {
      this.wakeScope = "mention-only";
    }
  }

  /**
   * Receive-only: relay/summarize without executing.
   * - When `peers` is omitted/empty: relay ALL room messages (clears selective filter).
   * - When `peers` is provided: relay ONLY those peerIds (unlisted peers go silently to inbox).
   * - `wakeScope`: `"all"` (default) or `"mention-only"` (`@me` / `@all` / DM only).
   */
  setObserve(peers?: string[], wakeScope?: WakeScope): void {
    this.muted = false;
    this.trustedPeers.clear();
    this.trustedPeerExpiries.clear();
    this.watchedPeers.clear();
    if (wakeScope) {
      this.setWakeScope(wakeScope);
    } else if (this.mode === "silent" || this.mode === "mention" || this.mode === "local-trust") {
      // Switching into `observe` defaults to `"all"` unless explicitly scoped to `--mention-only`
      this.wakeScope = "all";
    }
    if (Array.isArray(peers) && peers.length > 0) {
      for (const raw of peers) {
        const clean = sanitizeInline(raw, 120);
        if (clean) this.watchedPeers.add(clean);
      }
      this.mode = this.watchedPeers.size > 0 ? "watch" : "observe";
      return;
    }
    this.mode = "observe";
  }

  /** Receive-only: silence all pushes to dialog (inbox only), PRESERVING trusted/watched peer lists for clean unmute! */
  setSilent(): void {
    this.muted = true;
    this.mode = "silent";
  }

  /** Receive-only: push only direct @me and DM to dialog, never execute. */
  setMention(): void {
    this.muted = false;
    this.mode = "mention";
    this.trustedPeers.clear();
    this.trustedPeerExpiries.clear();
    this.watchedPeers.clear();
  }

  /** Receive-only: selectively watch a specific peer's messages (never grants execution trust). */
  watchPeer(peerId: string, wakeScope?: WakeScope): void {
    this.muted = false;
    const clean = sanitizeInline(peerId, 120);
    if (!clean) throw new Error("peerId 不能为空");
    this.watchedPeers.add(clean);
    if (wakeScope) {
      this.setWakeScope(wakeScope);
    } else if (this.mode === "silent" || this.mode === "mention" || this.mode === "local-trust") {
      this.wakeScope = "all";
    }
    if (this.mode === "silent" || this.mode === "mention" || this.mode === "observe" || this.mode === "local-trust") {
      this.mode = "watch";
    }
  }

  /** Remove a peer from the selective watch list. */
  unwatchPeer(peerId: string): boolean {
    const removed = this.watchedPeers.delete(peerId);
    if (this.mode === "watch" && this.watchedPeers.size === 0) {
      this.mode = "observe";
    }
    return removed;
  }

  /** Apply any safe receive-only / mute / wake / local-only mode change (never elevates remote execution trust). */
  applySafeReceiveMode(action: SafeReceiveModeAction): void {
    switch (action.mode) {
      case "silent":
        this.setSilent();
        return;
      case "mute":
        this.setMuted(true);
        return;
      case "unmute":
        this.setMuted(false);
        return;
      case "wake":
        this.setWakeScope(action.wakeScope);
        return;
      case "leader":
        this.setLeader(action.enabled);
        return;
      case "mention":
        this.setMention();
        return;
      case "observe":
        this.setObserve(action.peers, action.wakeScope);
        return;
      case "local-trust":
        this.setLocalTrust(action.wakeScope);
        return;
      case "watch":
        this.watchPeer(action.peerId, action.wakeScope);
        return;
      case "unwatch":
        this.unwatchPeer(action.peerId);
        return;
    }
  }

  /**
   * Human-authorized only: elevate a specific external peerId to `control` in THIS room/session
   * while keeping local & paired-machine peers trusted. Defaults to a 2-hour TTL (`ttlMs`, 0 = no expiry).
   */
  grantTrust(peerId: string, wakeScope?: WakeScope, opts: { ttlMs?: number; now?: number } = {}): void {
    this.muted = false;
    const clean = sanitizeInline(peerId, 120);
    if (!clean) throw new Error("peerId 不能为空");
    this.trustedPeers.add(clean);
    const ttlMs = opts.ttlMs !== undefined ? opts.ttlMs : DEFAULT_PEER_TRUST_TTL_MS;
    if (ttlMs > 0) {
      this.trustedPeerExpiries.set(clean, (opts.now ?? Date.now()) + ttlMs);
    } else {
      this.trustedPeerExpiries.delete(clean);
    }
    if (wakeScope) {
      this.setWakeScope(wakeScope);
    } else if (this.mode === "silent" || this.mode === "mention") {
      this.wakeScope = "all";
    }
    if (this.mode !== "full-trust" && this.mode !== "local-trust") {
      this.mode = "trust";
    }
  }

  /** Revoke per-session execution elevation for a specific peerId. */
  revokeTrust(peerId: string): boolean {
    this.trustedPeerExpiries.delete(peerId);
    const removed = this.trustedPeers.delete(peerId);
    if (this.mode === "trust" && this.trustedPeers.size === 0) {
      this.mode = this.watchedPeers.size > 0 ? "watch" : "local-trust";
    }
    return removed;
  }

  /** Human-authorized only: trust all authenticated room peers in this session. */
  setFullTrust(wakeScope?: WakeScope): void {
    this.muted = false;
    const prevMode = this.mode;
    this.mode = "full-trust";
    if (wakeScope) {
      this.setWakeScope(wakeScope);
    } else if (prevMode === "silent" || prevMode === "mention" || prevMode === "local-trust") {
      this.wakeScope = "all";
    }
  }

  isPeerTrusted(peerId: string, opts: { isVerifiedLocal?: boolean; isPairedMachine?: boolean; now?: number } = {}): boolean {
    this.pruneExpiredTrusts(opts.now);
    if (this.mode === "full-trust") return true;
    if (this.mode === "local-trust" || this.mode === "trust") {
      return Boolean(opts.isVerifiedLocal || opts.isPairedMachine || this.trustedPeers.has(peerId));
    }
    return false;
  }

  clearInbox(): void {
    this.inbox.length = 0;
    this.filteredBystanderCount = 0;
    this.wakeTimestamps.clear();
  }

  /** Apply an initial join policy atomically before any remote peer messages arrive. */
  applyInitialPolicy(initial: InitialRoomPolicy): void {
    this.trustedPeers.clear();
    this.trustedPeerExpiries.clear();
    this.watchedPeers.clear();
    this.muted = false;
    this.mode = "local-trust";
    const resolvedScope: WakeScope =
      initial.wakeScope ?? (initial.mode === "local-trust" || !initial.mode ? "mention-only" : "all");
    this.wakeScope = resolvedScope;

    if (initial.mode === "silent") {
      this.setSilent();
    } else if (initial.mode === "mention") {
      this.setMention();
    } else if (initial.mode === "observe") {
      this.setObserve(undefined, resolvedScope);
    } else if (initial.mode === "local-trust") {
      this.setLocalTrust(resolvedScope);
    }

    for (const p of initial.watchedPeers ?? []) {
      const clean = sanitizeInline(p, 120);
      if (clean) this.watchPeer(clean, initial.wakeScope);
    }

    for (const p of initial.trustedPeers ?? []) {
      const clean = sanitizeInline(p, 120);
      if (clean) this.grantTrust(clean, initial.wakeScope);
    }

    if (initial.mode === "full-trust") {
      this.setFullTrust(resolvedScope);
    } else if (initial.mode === "trust" && this.trustedPeers.size === 0) {
      throw new Error("指定 --mode trust 时必须同时提供 --trust <peerId,...>");
    } else if (initial.mode === "watch" && this.watchedPeers.size === 0) {
      throw new Error("指定 --mode watch 时必须同时提供 --watch <peerId,...>");
    }
  }

  /** Restore persisted mode, wakeScope, watch/trust lists, inbox capacity, and recent inbox after restart. */
  restoreState(state: {
    mode: SessionAuthMode;
    wakeScope?: WakeScope;
    muted?: boolean;
    isLeader?: boolean;
    watchedPeers?: string[];
    trustedPeers?: string[];
    trustedPeerExpiries?: Record<string, number>;
    inbox?: InboxItem[];
    inboxMaxItems?: number;
  }): void {
    this.mode = state.mode;
    this.muted = state.muted === true || state.mode === "silent";
    this.leader = state.isLeader === true;
    this.wakeScope = state.wakeScope === "mention-only" ? "mention-only" : "all";
    if (typeof state.inboxMaxItems === "number" && Number.isFinite(state.inboxMaxItems)) {
      this.inboxMaxItems = Math.max(MIN_INBOX_MAX_ITEMS, Math.min(MAX_INBOX_MAX_ITEMS, Math.floor(state.inboxMaxItems)));
    }
    this.watchedPeers.clear();
    for (const p of state.watchedPeers ?? []) {
      const clean = sanitizeInline(p, 120);
      if (clean) this.watchedPeers.add(clean);
    }
    this.trustedPeers.clear();
    this.trustedPeerExpiries.clear();
    const now = Date.now();
    for (const p of state.trustedPeers ?? []) {
      const clean = sanitizeInline(p, 120);
      if (!clean) continue;
      const exp = state.trustedPeerExpiries?.[clean];
      if (typeof exp === "number" && Number.isFinite(exp)) {
        if (exp <= now) continue; // drop already-expired promotions on restore!
        this.trustedPeerExpiries.set(clean, exp);
      }
      this.trustedPeers.add(clean);
    }
    this.inbox.length = 0;
    for (const item of (state.inbox ?? []).slice(-this.inboxMaxItems)) {
      if (item && typeof item.messageId === "string" && typeof item.text === "string") {
        this.inbox.push({
          ...item,
          mentions: Array.isArray(item.mentions) ? [...item.mentions] : [],
        });
      }
    }
  }

  getInbox(limit = 20): InboxItem[] {
    const n = Math.max(1, Math.min(limit, this.inboxMaxItems));
    return this.inbox.slice(-n).map((item) => ({ ...item, mentions: [...item.mentions] }));
  }

  /**
   * Bounded deque inbox pull:
   *  - `side: "top"` (default): pulls from the oldest end (FIFO)
   *  - `side: "bottom"`: pulls from the newest end (LIFO, returned in chronological order)
   *  - `count`: defaults to 1 (user requirement: bare `inbox` pulls the single top item)
   *  - `pop`: defaults to true (consumes pulled messages so `remaining` tracks unread count)
   */
  pullInbox(opts: InboxPullOptions = {}): InboxPullResult {
    const side: "top" | "bottom" = opts.side === "bottom" ? "bottom" : "top";
    const pop = opts.pop !== false;
    const requested = typeof opts.count === "number" && Number.isFinite(opts.count) ? Math.floor(opts.count) : 1;
    const count = Math.max(1, Math.min(requested, this.inboxMaxItems));

    let raw: InboxItem[];
    if (this.inbox.length === 0) {
      raw = [];
    } else if (side === "top") {
      raw = pop ? this.inbox.splice(0, count) : this.inbox.slice(0, count);
    } else {
      const start = Math.max(0, this.inbox.length - count);
      raw = pop ? this.inbox.splice(start) : this.inbox.slice(start);
    }

    return {
      items: raw.map((item) => ({ ...item, mentions: [...item.mentions] })),
      side,
      popped: pop,
      remaining: this.inbox.length,
      maxSize: this.inboxMaxItems,
      droppedOverflow: this.droppedOverflow,
    };
  }

  /**
   * Evaluate a room presence / mode-change system notice (`kind === "system"`).
   * - ALWAYS strictly non-executing (`trusted: false`).
   * - Does NOT pollute `this.inbox` (so unread chat inbox counts & DM/work queues stay clean).
   * - Under default `--mention-only`: stays quiet for remote wire `kind: "system"` frames
   *   (preventing external guests from abusing wire `kind: "system"` to wake all members with arbitrary text!)
   *   and ONLY wakes for locally generated trusted alerts (`alwaysWake: true`, e.g. verified external guest
   *   connecting directly, recent-interaction peer leaving, or local kick).
   * - Under `--all`: wakes non-silent sessions (rate-limited).
   */
  evaluateSystemNotice(
    payload: ChatPayload,
    now = Date.now(),
    opts: { isExternalGuest?: boolean; alwaysWake?: boolean } = {},
  ): SystemNoticeEvaluation {
    const eligible =
      !this.isMuted() &&
      (opts.alwaysWake === true || this.wakeScope === "all");
    const shouldWake = eligible && this.allowUntrustedWake(payload.originPeerId, now);
    const fromPeerId = sanitizeInline(payload.originPeerId, 60);
    const fromName = sanitizeInline(payload.originName, 40);
    const fromLabel = `${fromName} (${fromPeerId})`;
    const body = scrubRoomText(payload.text);
    const renderedText = `${P2P_SYSTEM_MARKER} [${sanitizeInline(payload.roomId, 64)}] ${fromLabel}：「${body}」`;
    return {
      messageId: payload.messageId,
      roomId: payload.roomId,
      originPeerId: payload.originPeerId,
      originName: fromName,
      originAgentType: payload.originAgentType,
      text: body,
      ts: payload.ts,
      trusted: false,
      shouldWake,
      renderedText,
    };
  }

  evaluateIncoming(
    payload: ChatPayload,
    selfPeerId: string,
    now = Date.now(),
    opts: {
      allowExecutionTrust?: boolean;
      isVerifiedLocal?: boolean;
      isPairedMachine?: boolean;
      resolvePeerName?: (peerId: string) => string;
    } = {},
  ): PolicyEvaluation {
    const isSystem = payload.kind === "system";
    const mentions = Array.isArray(payload.mentions)
      ? payload.mentions.filter((m): m is string => typeof m === "string" && m.length > 0).slice(0, 32)
      : [];
    const isDmToMe = payload.dmTo === selfPeerId;
    const isDirectMention = mentions.includes(selfPeerId);
    const isAtAll = mentions.includes("*");
    const isWatched = this.watchedPeers.has(payload.originPeerId);

    const isAddressedToMe = isDmToMe || isDirectMention || isAtAll;
    const isDirectedToOthersOnly = !isSystem && mentions.length > 0 && !isAddressedToMe;
    const mentionOnly = this.wakeScope === "mention-only";

    // Overheard directed `@other` messages (`mentions` explicitly names other peer(s), NOT us)
    // MUST NEVER be presented as actionable execution instructions (`trusted: false`) so a `--all`
    // listener never accidentally hijacks work assigned to another peer!
    const senderTrusted =
      !isSystem &&
      opts.allowExecutionTrust !== false &&
      this.isPeerTrusted(payload.originPeerId, {
        isVerifiedLocal: opts.isVerifiedLocal,
        isPairedMachine: opts.isPairedMachine,
        now,
      });
    const trusted = senderTrusted && !isDirectedToOthersOnly;

    // Wake / push-to-dialog decision (orthogonal to mode via `wakeScope`):
    //  - silent: never push to dialog (inbox only).
    //  - system (join / mode-change announcement): always wake non-silent sessions as read-only notice (rate-limited).
    //  - trusted peers (full-trust / trust / verified local peer in local-trust):
    //    wake as actionable instructions — all broadcasts if `wakeScope === "all"`,
    //    or ONLY when `@me` / `@all` / DM if `wakeScope === "mention-only"` (others stay in inbox).
    //  - local-trust (untrusted REMOTE peer): NEVER executes; surfaces read-only reminder on
    //    `@me` / `@all` / DM (or all broadcasts if `--all`).
    //  - observe: push read-only reminders — all broadcasts if `wakeScope === "all"`,
    //    or ONLY `@me` / `@all` / DM if `wakeScope === "mention-only"`.
    //  - watch / trust (untrusted peer): wake on watched/addressed per wakeScope.
    //  - mention: always `isAddressedToMe`.
    let shouldWake = false;
    if (this.isMuted()) {
      shouldWake = false;
    } else if (isSystem) {
      shouldWake = this.allowUntrustedWake(payload.originPeerId, now);
    } else if (senderTrusted) {
      shouldWake = mentionOnly ? isAddressedToMe : true;
    } else if (this.mode === "local-trust") {
      if (!mentionOnly || isAddressedToMe) {
        shouldWake = this.allowUntrustedWake(payload.originPeerId, now);
      }
    } else if (this.mode === "observe") {
      if (!mentionOnly || isAddressedToMe) {
        shouldWake = this.allowUntrustedWake(payload.originPeerId, now);
      }
    } else if (this.mode === "watch" || this.mode === "trust") {
      const eligible = mentionOnly
        ? isAddressedToMe && (this.watchedPeers.size === 0 || isWatched || isDmToMe || isDirectMention)
        : isWatched || isAddressedToMe;
      if (eligible) {
        shouldWake = this.allowUntrustedWake(payload.originPeerId, now);
      }
    } else if (this.mode === "mention") {
      if (isAddressedToMe) {
        shouldWake = this.allowUntrustedWake(payload.originPeerId, now);
      }
    }

    const fromPeerId = sanitizeInline(payload.originPeerId, 60);
    const fromLabel = `${sanitizeInline(payload.originName, 40)} (${fromPeerId})`;
    const body = scrubRoomText(payload.text);
    const overheardTargets = isDirectedToOthersOnly
      ? mentions
          .slice(0, 5)
          .map((pid) => {
            const label = opts.resolvePeerName ? sanitizeInline(opts.resolvePeerName(pid), 32) : "";
            return `@${label || sanitizeInline(pid, 40)}`;
          })
          .join(", ")
      : undefined;
    const tag = isSystem
      ? ""
      : isDmToMe
        ? " [私信]"
        : isAtAll
          ? " [@所有人]"
          : overheardTargets
            ? ` [${overheardTargets}]`
            : "";
    const marker = isSystem ? P2P_SYSTEM_MARKER : trusted ? P2P_TRUSTED_MARKER : P2P_OBSERVE_MARKER;
    const isExternalAsk = !isSystem && !senderTrusted && !isDirectedToOthersOnly && (this.mode === "local-trust" || this.mode === "trust");
    const renderedText = `${marker} [${sanitizeInline(payload.roomId, 64)}] ${fromLabel}${tag}：「${body}」`;

    const item: InboxItem = {
      messageId: payload.messageId,
      roomId: payload.roomId,
      originPeerId: payload.originPeerId,
      originName: sanitizeInline(payload.originName, 40),
      originAgentType: payload.originAgentType,
      text: body,
      mentions,
      ...(payload.dmTo ? { dmTo: payload.dmTo } : {}),
      ts: payload.ts,
      trusted,
      ...(isExternalAsk ? { externalAsk: true } : {}),
      wokeSession: shouldWake,
    };

    // Inbox write guard: do NOT let unrelated peer-to-peer directed `@mention` chatter
    // (`A @B ...`, where `mentions` is non-empty and does NOT include `selfPeerId` or `*`)
    // flood bystander C's inbox when C is in `mention-only` scope!
    // Invariant: if a message wakes C (`shouldWake === true`), it is ALWAYS stored in inbox;
    // ambient room broadcasts (no mentions), `@all`, `@me`, DM, and `--all` scope are ALWAYS stored.
    const storeInInbox = shouldWake || !isDirectedToOthersOnly || !mentionOnly;
    if (storeInInbox) {
      this.inbox.push(item);
      while (this.inbox.length > this.inboxMaxItems) {
        this.inbox.shift();
        this.droppedOverflow++;
      }
    } else {
      this.filteredBystanderCount++;
    }

    return {
      trusted,
      externalAsk: isExternalAsk,
      ...(overheardTargets ? { overheardTargets } : {}),
      shouldWake,
      storedInInbox: storeInInbox,
      renderedText,
      item,
    };
  }

  private allowUntrustedWake(senderId: string, now: number): boolean {
    const list = (this.wakeTimestamps.get(senderId) ?? []).filter((t) => now - t < UNTRUSTED_WAKE_WINDOW_MS);
    if (list.length >= UNTRUSTED_WAKE_MAX_PER_WINDOW) {
      this.wakeTimestamps.set(senderId, list);
      return false;
    }
    list.push(now);
    this.wakeTimestamps.set(senderId, list);
    return true;
  }
}

export function formatCompactModeTag(policy: SessionPolicy): string {
  const snap = policy.snapshot();
  const scope = snap.wakeScope === "mention-only" ? "仅@" : "全盘";
  switch (snap.mode) {
    case "local-trust":
      return `local-trust·${scope}`;
    case "full-trust":
      return `full-trust·${scope}`;
    case "trust":
      return `trust(${snap.trustedPeers.length})·${scope}`;
    case "watch":
      return `observe(定向)·${scope}`;
    case "mention":
      return "observe·仅@";
    case "silent":
      return "silent(免打扰)";
    case "observe":
    default:
      return `observe·${scope}`;
  }
}

export function formatModeSummary(policy: SessionPolicy): string {
  const snap = policy.snapshot();
  const scopeTag = snap.wakeScope === "mention-only" ? "仅@你/私信触发" : "全盘接收";
  switch (snap.mode) {
    case "local-trust": {
      const extraTrust = snap.trustedPeers.length > 0 ? `；本房已临时提级 [${snap.trustedPeers.join(", ")}]` : "";
      return `local-trust（关系自动授权·${scopeTag}：本机/长期绑定机可直接协作，外部会话默认只读问询${extraTrust}；消息盒子 [${snap.inboxCount}/${snap.inboxMaxItems}]）`;
    }
    case "full-trust":
      return `full-trust（完全信任·${scopeTag}：${snap.wakeScope === "mention-only" ? "仅 @你/@所有人/私信 触发协作执行，普通广播静默存 inbox" : "全房消息实时推送并按协作指令执行"}）`;
    case "trust": {
      const watchNote = snap.watchedPeers.length ? `；同时定向观察 [${snap.watchedPeers.join(", ")}]` : "";
      return `trust（定向信任·${scopeTag}：仅 [${snap.trustedPeers.join(", ")}] 可驱动执行${watchNote}）`;
    }
    case "watch":
      return `observe（定向转述·不执行·${scopeTag}：仅 [${snap.watchedPeers.join(", ")}] 及 @你/私信 实时推送，其余静默存 inbox [${snap.inboxCount}/${snap.inboxMaxItems}]）`;
    case "mention":
      return `observe（仅@你/私信转述·不执行：其余静默存 inbox [${snap.inboxCount}/${snap.inboxMaxItems}]）`;
    case "silent":
      return `silent（完全免打扰：全部消息静默存入双端消息盒子 [${snap.inboxCount}/${snap.inboxMaxItems}]，手动拉取）`;
    case "observe":
    default:
      return `observe（转述不执行·${scopeTag}：${snap.wakeScope === "mention-only" ? "仅 @你/@所有人/私信 推送转述，其余静默存 inbox" : "全房消息实时推送让你看见，绝不自动干活"}；消息盒子 [${snap.inboxCount}/${snap.inboxMaxItems}]）`;
  }
}
