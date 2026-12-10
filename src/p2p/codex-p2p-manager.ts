import { P2PRoomNode, type JoinRoomOptions, type P2PMessageEvent, type P2PSystemNoticeEvent } from "./p2p-room-node";
import { formatInboxItemLine, formatModeSummary, initialPolicyRequiresGrant, type InitialRoomPolicy } from "./session-policy";
import { resolveSessionDisplayName } from "./session-naming";
import { listLiveLocalRooms } from "./local-index";
import { readRoomHistory } from "./room-history";
import { normalizeRoomName } from "./protocol";
import type { P2PControlAction, P2PControlResponse } from "./p2p-daemon";
import type { ModeCommandGrant } from "./mode-grant";

export const CODEX_P2P_TOOLS = [
  {
    type: "function",
    name: "agentbridge_p2p_join",
    description:
      "Join or declare a Session-scoped ownerless P2P room for this Codex thread without restarting. New rooms are locked with an auto-generated key unless public=true.",
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string", minLength: 1, maxLength: 64 },
        key: { type: "string", minLength: 1, maxLength: 128 },
        public: { type: "boolean" },
        peer: { type: "string", minLength: 1, maxLength: 512 },
        name: { type: "string", minLength: 1, maxLength: 40 },
      },
      required: ["room"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_rooms",
    description: "List live P2P rooms currently active on this local machine.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "function",
    name: "agentbridge_p2p_invite",
    description: "Get the current P2P room invite card (LAN endpoints, room key, and pasteable /abg join command).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "function",
    name: "agentbridge_p2p_say",
    description:
      "Send a message to this Codex thread's P2P room. PREFER passing `mentions` (peerId or unique short name) when replying to or addressing specific peer(s) — default peers run `local-trust --mention-only` and ignore unmentioned broadcasts. Plain broadcast is still allowed for general room-wide announcements (and inline `@peer` in `text` is auto-resolved). Do not forward normal assistant output.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", minLength: 1, maxLength: 4000 },
        mentions: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1 } },
        all: { type: "boolean" },
        dm_to: { type: "string", minLength: 1, maxLength: 128 },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_status",
    description: "Show this Codex thread's current P2P room status, authorization mode, and online peers.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "function",
    name: "agentbridge_p2p_history",
    description:
      "List past and current sessions that have visited a P2P room (persisted across window closes without occupying the 32-peer active slot limit). Defaults to the current room when `room` is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string", minLength: 1, maxLength: 64 },
        limit: { type: "number", minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_inbox",
    description:
      "Read/pop messages from this Codex thread's bounded deque P2P inbox (default: pops 1 oldest message from top; supports side='top'|'bottom', limit, keep=true, count_only=true, set_max_size=10..1000).",
    inputSchema: {
      type: "object",
      properties: {
        side: { type: "string", enum: ["top", "bottom"] },
        limit: { type: "number", minimum: 1, maximum: 1000 },
        keep: { type: "boolean" },
        count_only: { type: "boolean" },
        set_max_size: { type: "number", minimum: 10, maximum: 1000 },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_mode_observe",
    description:
      "Set receive-only mode: `silent` (no push, inbox only) or `observe` (relay without executing; optionally pass `peers` and `wake_scope`: `'all'` or `'mention-only'`). Legacy `watch`/`unwatch`/`mention` supported.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["observe", "silent", "watch", "unwatch", "mention"] },
        peers: { type: "array", items: { type: "string", minLength: 1, maxLength: 128 } },
        wake_scope: { type: "string", enum: ["all", "mention-only"] },
        peer_id: { type: "string", minLength: 1, maxLength: 128 },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_leave",
    description: "Leave this Codex thread's P2P room, close the listening port, and wipe the in-memory room key.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    type: "function",
    name: "agentbridge_p2p_kick",
    description:
      "Remove an offline/parked/closed inactive local session from this P2P room (strictly refuses to kick any peer whose interactive window is currently OPEN; remote peers are ONLY disconnected & blocked locally and can never be remotely force-evicted).",
    inputSchema: {
      type: "object",
      properties: {
        peer_id: { type: "string", minLength: 1, maxLength: 128 },
        reason: { type: "string", maxLength: 120 },
      },
      required: ["peer_id"],
      additionalProperties: false,
    },
  },
];

export const CODEX_P2P_TOOL_NAMES = new Set(CODEX_P2P_TOOLS.map((t) => t.name));

const PENDING_THREAD_KEY = "__pending_active__";
const JOIN_TUI_GRANT_TTL_MS = 120_000;

interface PendingTuiJoinGrant {
  expectedRoom: string;
  policy: InitialRoomPolicy;
  issuedAt: number;
}

/**
 * Manages thread-scoped P2PRoomNode instances for a Codex Daemon (Contract #4).
 *
 *  - Each Codex `threadId` owns at most one active `P2PRoomNode`.
 *  - If a join arrives before `activeThreadId` resolves, it attaches to `__pending_active__`
 *    and migrates automatically when the first thread binds.
 *  - When the user switches to a different thread (`/new` or `/resume`), the previous
 *    thread's P2P node cleanly leaves so it never leaks listening ports or injects into
 *    the wrong thread.
 *  - TUI transient disconnect/reconnect to the SAME `threadId` preserves the P2P room!
 */
export class CodexP2PManager {
  private readonly nodes = new Map<string, P2PRoomNode>();
  private readonly pendingJoinGrants = new Map<string, PendingTuiJoinGrant>();
  private lastBoundThreadId: string | null = null;

  constructor(
    private readonly deps: {
      getActiveThreadId: () => string | null;
      onWakeMessage: (threadId: string, ev: P2PMessageEvent) => void;
      onSystemNotice?: (threadId: string, ev: P2PSystemNoticeEvent) => void;
      onClearPending?: () => void;
      log: (msg: string) => void;
      useExternalGatewayProxy?: boolean;
      snapshotDir?: string;
    },
  ) {}

  private activeKey(): string {
    return this.deps.getActiveThreadId() ?? this.lastBoundThreadId ?? PENDING_THREAD_KEY;
  }

  hasActiveRoomForCurrentThread(): boolean {
    const node = this.nodes.get(this.activeKey());
    return Boolean(node?.active);
  }

  getNodeForCurrentThread(): P2PRoomNode | null {
    return this.nodes.get(this.activeKey()) ?? null;
  }

  private snapshotKeyForThread(key: string): string | undefined {
    if (!key || key === PENDING_THREAD_KEY) return undefined;
    return `codex:${key}`;
  }

  private getOrCreateNode(key: string): P2PRoomNode {
    const existing = this.nodes.get(key);
    if (existing) return existing;
    const node = new P2PRoomNode({
      agentType: "codex",
      useExternalGatewayProxy: this.deps.useExternalGatewayProxy,
      snapshotKey: this.snapshotKeyForThread(key),
      snapshotDir: this.deps.snapshotDir,
      log: (m) => this.deps.log(`[CodexP2P:${key}] ${m}`),
    });
    node.on("message", (ev: P2PMessageEvent) => {
      if (!ev.shouldWake) return;
      const current = this.deps.getActiveThreadId();
      // Only inject into Codex when this node's thread is the active thread
      const mappedKey = this.findKeyForNode(node);
      if (!mappedKey) return;
      if (mappedKey !== PENDING_THREAD_KEY && current && mappedKey !== current) return;
      this.deps.onWakeMessage(current ?? mappedKey, ev);
    });
    node.on("systemNotice", (ev: P2PSystemNoticeEvent) => {
      if (!ev.shouldWake || !this.deps.onSystemNotice) return;
      const current = this.deps.getActiveThreadId();
      const mappedKey = this.findKeyForNode(node);
      if (!mappedKey) return;
      if (mappedKey !== PENDING_THREAD_KEY && current && mappedKey !== current) return;
      this.deps.onSystemNotice(current ?? mappedKey, ev);
    });
    this.nodes.set(key, node);
    return node;
  }

  private findKeyForNode(target: P2PRoomNode): string | null {
    for (const [k, v] of this.nodes) {
      if (v === target) return k;
    }
    return null;
  }

  /** Called on Codex `ready` / `threadChanged`. Preserves same-thread reconnects; suspends old thread on switch and restores new thread's snapshot if any. */
  async handleThreadBound(newThreadId: string): Promise<void> {
    if (!newThreadId) return;
    // Migrate pending node & pending join grant if created before threadId was known
    const pendingGrant = this.pendingJoinGrants.get(PENDING_THREAD_KEY);
    if (pendingGrant) {
      this.pendingJoinGrants.delete(PENDING_THREAD_KEY);
      if (!this.pendingJoinGrants.has(newThreadId)) {
        this.pendingJoinGrants.set(newThreadId, pendingGrant);
      }
    }
    const pending = this.nodes.get(PENDING_THREAD_KEY);
    if (pending) {
      this.nodes.delete(PENDING_THREAD_KEY);
      if (!this.nodes.has(newThreadId)) {
        const sk = this.snapshotKeyForThread(newThreadId);
        if (sk) pending.setSnapshotKey(sk);
        this.nodes.set(newThreadId, pending);
      } else {
        await pending.leave().catch(() => {});
      }
    }

    const prev = this.lastBoundThreadId;
    this.lastBoundThreadId = newThreadId;
    if (prev && prev !== newThreadId) {
      this.pendingJoinGrants.delete(prev);
      const prevNode = this.nodes.get(prev);
      if (prevNode) {
        this.nodes.delete(prev);
        this.deps.onClearPending?.();
        await prevNode.suspend().catch(() => {});
        this.deps.log(`[CodexP2P] Thread switched (${prev} -> ${newThreadId}); suspended previous thread's P2P room`);
      }
    }

    // Attempt to restore a persisted P2P room snapshot for this exact Codex threadId
    if (!this.nodes.has(newThreadId)) {
      const candidate = this.getOrCreateNode(newThreadId);
      const restored = await candidate.restore({ timeoutMs: 2_500 }).catch(() => null);
      if (!restored) {
        this.nodes.delete(newThreadId);
      } else {
        this.deps.log(
          `[CodexP2P] Auto-restored thread ${newThreadId} into room "${restored.roomId}" (mode=${candidate.policy.getMode()})`,
        );
      }
    }
  }

  /** Record a human-typed `/abg join <room> ... --full-trust|--trust|--mode` grant bound to the current Codex thread. */
  recordHumanTuiJoinPolicy(expectedRoom: string, policy: InitialRoomPolicy): void {
    const key = this.activeKey();
    this.pendingJoinGrants.set(key, {
      expectedRoom: normalizeRoomName(expectedRoom),
      policy,
      issuedAt: Date.now(),
    });
    this.deps.log(`[CodexP2P:${key}] Recorded human TUI join policy for room="${expectedRoom}" (mode=${policy.mode ?? "observe"})`);
  }

  private consumePendingTuiJoinPolicy(
    key: string,
    targetRoom: string,
  ): { policy?: InitialRoomPolicy; warning?: string } {
    const pending = this.pendingJoinGrants.get(key);
    if (!pending) return {};
    this.pendingJoinGrants.delete(key);
    if (Date.now() - pending.issuedAt > JOIN_TUI_GRANT_TTL_MS) {
      return {
        warning: `⚠️ 进房附带的授权已超过 ${Math.round(JOIN_TUI_GRANT_TTL_MS / 1000)}s 有效期，本次已按 observe 加入`,
      };
    }
    let normalized = targetRoom;
    try {
      normalized = normalizeRoomName(targetRoom);
    } catch {
      /* keep raw */
    }
    if (pending.expectedRoom !== normalized) {
      return {
        warning: `⚠️ 进房授权目标房间「${pending.expectedRoom}」与实际加入房间「${normalized}」不一致，授权未生效`,
      };
    }
    return { policy: pending.policy };
  }

  /** Apply a human-authorized mode grant intercepted directly from TUI input (Contract #1). */
  applyHumanTuiMode(grant: Omit<ModeCommandGrant, "id" | "issuedAt" | "cwd">): { ok: boolean; summary: string } {
    const node = this.getNodeForCurrentThread();
    if (!node || !node.active) {
      return { ok: false, summary: "当前 Codex 线程未加入任何 P2P 房间" };
    }
    node.commitPolicy((policy) => {
      if (grant.action === "silent") {
        policy.setSilent();
      } else if (grant.action === "mention") {
        policy.setMention();
      } else if (grant.action === "observe") {
        const resolvedPeers = grant.peers?.map((p) => node.resolvePeerRef(p));
        policy.setObserve(resolvedPeers, grant.wakeScope);
      } else if (grant.action === "local-trust") {
        policy.setLocalTrust(grant.wakeScope);
      } else if (grant.action === "watch" && grant.peerId) {
        policy.watchPeer(node.resolvePeerRef(grant.peerId), grant.wakeScope);
      } else if (grant.action === "unwatch" && grant.peerId) {
        policy.unwatchPeer(node.resolvePeerRef(grant.peerId));
      } else if (grant.action === "full-trust") {
        policy.setFullTrust(grant.wakeScope);
      } else if (grant.action === "trust" && grant.peerId) {
        policy.grantTrust(node.resolveTrustTarget(grant.peerId), grant.wakeScope);
      } else if (grant.action === "untrust" && grant.peerId) {
        policy.revokeTrust(node.resolvePeerRef(grant.peerId));
      }
    });
    const summary = formatModeSummary(node.policy);
    this.deps.log(`[CodexP2P] Human TUI authorized mode change: ${summary}`);
    return { ok: true, summary };
  }

  async handleControl(
    action: P2PControlAction,
    opts: { allowGrant?: boolean } = {},
  ): Promise<P2PControlResponse> {
    try {
      const key = this.activeKey();
      switch (action.action) {
        case "join": {
          // Contract #1: reject trust/full-trust in initialPolicy unless authorized via human grant channel
          if (initialPolicyRequiresGrant(action.options.initialPolicy) && !opts.allowGrant) {
            return {
              ok: false,
              error:
                "安全策略拒绝在普通通道提权进房：请直接在 Codex 输入框输入 `/abg join <房间名> ... --full-trust` 或执行 `abg p2p-grant join ...`",
            };
          }
          const consumed = action.options.initialPolicy
            ? {}
            : this.consumePendingTuiJoinPolicy(key, action.options.room);
          const autoNamedOptions: JoinRoomOptions = action.options.name
            ? action.options
            : {
                ...action.options,
                name: resolveSessionDisplayName({
                  agentType: "codex",
                  cwd: process.cwd(),
                  threadId: key !== PENDING_THREAD_KEY ? key : undefined,
                }),
              };
          const mergedOptions: JoinRoomOptions = consumed.policy
            ? { ...autoNamedOptions, initialPolicy: consumed.policy }
            : autoNamedOptions;
          const node = this.getOrCreateNode(key);
          this.deps.onClearPending?.();
          const res = await node.join(mergedOptions);
          if (consumed.warning) {
            return {
              ok: true,
              data: {
                ...res,
                policy: { ...res.policy, summary: `${res.policy.summary}（${consumed.warning}）` },
              },
            };
          }
          return { ok: true, data: res };
        }
        case "leave": {
          const node = this.nodes.get(key);
          this.deps.onClearPending?.();
          if (!node) return { ok: true, data: { left: false, previousRoom: null } };
          const res = await node.leave();
          this.nodes.delete(key);
          return { ok: true, data: res };
        }
        case "invite": {
          const node = this.nodes.get(key);
          const info = node?.getInviteInfo(action.commandPrefix ?? "/abg") ?? null;
          if (!info) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          return { ok: true, data: info };
        }
        case "status":
        case "who": {
          const node = this.nodes.get(key);
          if (!node || !node.active) {
            return {
              ok: true,
              data: {
                active: false,
                roomId: null,
                peerId: null,
                displayName: null,
                locked: false,
                endpoints: [],
                peers: [],
                policy: { mode: "observe", watchedPeers: [], trustedPeers: [], inboxCount: 0 },
              },
            };
          }
          return { ok: true, data: node.getStatus() };
        }
        case "inbox": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          if (typeof action.setMaxSize === "number" && Number.isFinite(action.setMaxSize)) {
            const stats = node.setInboxMaxSize(action.setMaxSize);
            return {
              ok: true,
              data: {
                roomId: node.currentRoomId,
                selfPeerId: node.currentPeerId,
                mode: formatModeSummary(node.policy),
                items: [],
                remaining: stats.remaining,
                maxSize: stats.maxSize,
                updatedMaxSize: true,
              },
            };
          }
          if (action.countOnly) {
            const stats = node.getInboxStats();
            return {
              ok: true,
              data: {
                roomId: node.currentRoomId,
                selfPeerId: node.currentPeerId,
                mode: formatModeSummary(node.policy),
                items: [],
                remaining: stats.remaining,
                maxSize: stats.maxSize,
                countOnly: true,
              },
            };
          }
          if (action.side !== undefined || action.pop !== undefined) {
            const pull = node.pullInbox({
              side: action.side ?? "top",
              count: action.limit ?? 1,
              pop: action.pop !== false,
            });
            return {
              ok: true,
              data: {
                roomId: node.currentRoomId,
                selfPeerId: node.currentPeerId,
                mode: formatModeSummary(node.policy),
                items: pull.items,
                side: pull.side,
                popped: pull.popped,
                remaining: pull.remaining,
                maxSize: pull.maxSize,
              },
            };
          }
          const stats = node.getInboxStats();
          return {
            ok: true,
            data: {
              roomId: node.currentRoomId,
              selfPeerId: node.currentPeerId,
              mode: formatModeSummary(node.policy),
              items: node.getInbox(action.limit ?? 20),
              remaining: stats.remaining,
              maxSize: stats.maxSize,
            },
          };
        }
        case "say": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          const res = node.send({
            text: action.text,
            mentions: action.mentions,
            all: action.all,
            dmTo: action.dmTo,
          });
          return { ok: res.ok, data: res, ...(res.ok ? {} : { error: res.info }) };
        }
        case "mode_read": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "mode_observe": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          node.commitPolicy((p) => p.setObserve());
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "mode_receive": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          const r = action.receive;
          const resolvedReceive =
            r.mode === "watch" || r.mode === "unwatch"
              ? { ...r, peerId: node.resolvePeerRef(r.peerId) }
              : r.mode === "observe" && r.peers
                ? { ...r, peers: r.peers.map((p) => node.resolvePeerRef(p)) }
                : r;
          node.commitPolicy((p) => p.applySafeReceiveMode(resolvedReceive));
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "mode_grant": {
          if (!opts.allowGrant) {
            return { ok: false, error: "安全策略拒绝提权：请直接在 Codex 输入框输入 `/abg mode ...` 或执行 `abg p2p-grant`" };
          }
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          if (action.grant === "full-trust") node.commitPolicy((p) => p.setFullTrust(action.wakeScope));
          else if (action.grant === "trust" && action.peerId) node.commitPolicy((p) => p.grantTrust(node.resolveTrustTarget(action.peerId!), action.wakeScope));
          else if (action.grant === "untrust" && action.peerId) node.commitPolicy((p) => p.revokeTrust(node.resolvePeerRef(action.peerId!)));
          else return { ok: false, error: "缺少 peerId 参数" };
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "kick": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          const force = action.force === true && Boolean(opts.allowGrant);
          if (action.force === true && !opts.allowGrant) {
            return { ok: false, error: "安全策略拒绝强制踢出活跃窗口：仅人工审批通道允许 --force" };
          }
          const res = node.kickPeer(action.peerId, { reason: action.reason, force });
          return { ok: res.ok, data: res, ...(res.ok ? {} : { error: res.info }) };
        }
        case "unkick": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          const res = node.unkickPeer(action.peerId);
          return { ok: res.ok, data: res, ...(res.ok ? {} : { error: res.info }) };
        }
        case "history": {
          const node = this.nodes.get(key);
          const targetRoom = action.room?.trim() || node?.currentRoomId || "";
          if (!targetRoom) return { ok: false, error: "当前未加入房间，请传入 room 参数指定房间名" };
          const limit = typeof action.limit === "number" && Number.isFinite(action.limit) ? Math.max(1, Math.min(200, Math.floor(action.limit))) : 30;
          const hist = readRoomHistory(targetRoom, { limit });
          const activePeerIds =
            node?.active && node.currentRoomId === targetRoom
              ? node.getStatus().peers.filter((p) => p.connected && !p.offline).map((p) => p.peerId)
              : [];
          return { ok: true, data: { ...hist, activePeerIds } };
        }
        default:
          return { ok: false, error: "不支持的 P2P 操作" };
      }
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  }

  async callDynamicTool(
    name: string,
    rawArgs: unknown,
    stillValid: () => boolean,
  ): Promise<{ success: boolean; contentItems: Array<{ type: "inputText"; text: string }> }> {
    const wrap = (ok: boolean, val: unknown) => ({
      success: ok,
      contentItems: [{ type: "inputText" as const, text: typeof val === "string" ? val : JSON.stringify(val) }],
    });
    if (!stillValid()) return wrap(false, "Session changed before P2P tool execution");
    const args = (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>;

    if (name === "agentbridge_p2p_join") {
      const room = typeof args.room === "string" ? args.room.trim() : "";
      if (!room) return wrap(false, "room is required");
      const options: JoinRoomOptions = {
        room,
        key: typeof args.key === "string" ? args.key : undefined,
        public: args.public === true,
        peer: typeof args.peer === "string" ? args.peer : undefined,
        name: typeof args.name === "string" ? args.name : undefined,
      };
      const resp = await this.handleControl({ action: "join", options });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_rooms") {
      const rooms = await listLiveLocalRooms();
      return wrap(true, { rooms });
    }
    if (name === "agentbridge_p2p_invite") {
      const resp = await this.handleControl({ action: "invite" });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_say") {
      const text = typeof args.text === "string" ? args.text : "";
      const mentions = Array.isArray(args.mentions)
        ? args.mentions.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : undefined;
      const resp = await this.handleControl({
        action: "say",
        text,
        mentions,
        all: args.all === true,
        dmTo: typeof args.dm_to === "string" ? args.dm_to : undefined,
      });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_status") {
      const resp = await this.handleControl({ action: "status" });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_history") {
      const room = typeof args.room === "string" && args.room.trim() ? args.room.trim() : undefined;
      const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : undefined;
      const resp = await this.handleControl({ action: "history", ...(room ? { room } : {}), ...(limit ? { limit } : {}) });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_inbox") {
      if (typeof args.set_max_size === "number" && Number.isFinite(args.set_max_size)) {
        const resp = await this.handleControl({ action: "inbox", setMaxSize: args.set_max_size });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      if (args.count_only === true) {
        const resp = await this.handleControl({ action: "inbox", countOnly: true });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      const side: "top" | "bottom" = args.side === "bottom" ? "bottom" : "top";
      const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? Math.floor(args.limit) : 1;
      const pop = args.keep !== true;
      const resp = await this.handleControl({ action: "inbox", side, limit, pop });
      if (resp.ok && resp.data && typeof resp.data === "object") {
        const d = resp.data as { items?: any[]; selfPeerId?: string | null };
        const formatted = Array.isArray(d.items)
          ? d.items.map((item) => formatInboxItemLine(item, d.selfPeerId))
          : [];
        return wrap(true, { ...d, formatted });
      }
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_mode_observe") {
      const mode = typeof args.mode === "string" ? args.mode.toLowerCase() : "observe";
      const peerId = typeof args.peer_id === "string" ? args.peer_id.trim() : "";
      const peers = Array.isArray(args.peers)
        ? args.peers.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : undefined;
      const wakeScope = args.wake_scope === "mention-only" ? "mention-only" : args.wake_scope === "all" ? "all" : undefined;
      if (mode === "watch" || mode === "unwatch") {
        if (!peerId) return wrap(false, `peer_id is required for mode=${mode}`);
        const resp = await this.handleControl({
          action: "mode_receive",
          receive: mode === "watch" ? { mode, peerId, ...(wakeScope ? { wakeScope } : {}) } : { mode, peerId },
        });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      if (mode === "observe") {
        const resp = await this.handleControl({
          action: "mode_receive",
          receive: {
            mode: "observe",
            ...(peers?.length ? { peers } : {}),
            ...(wakeScope ? { wakeScope } : {}),
          },
        });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      if (mode === "silent" || mode === "mention") {
        const resp = await this.handleControl({ action: "mode_receive", receive: { mode } });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      const resp = await this.handleControl({ action: "mode_observe" });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_leave") {
      const resp = await this.handleControl({ action: "leave" });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_kick") {
      const peerId = typeof args.peer_id === "string" ? args.peer_id.trim() : "";
      const reason = typeof args.reason === "string" ? args.reason.trim() : undefined;
      if (!peerId) return wrap(false, "peer_id is required");
      const resp = await this.handleControl({ action: "kick", peerId, ...(reason ? { reason } : {}) });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    return wrap(false, `Unknown P2P tool: ${name}`);
  }

  async stopAll(): Promise<void> {
    const all = [...this.nodes.values()];
    this.nodes.clear();
    await Promise.allSettled(all.map((n) => n.leave()));
  }

  /** Suspend all thread P2P nodes on daemon shutdown so snapshots & authorization survive daemon restart. */
  async suspendAll(): Promise<void> {
    const all = [...this.nodes.values()];
    this.nodes.clear();
    await Promise.allSettled(all.map((n) => n.suspend()));
  }
}
