import { P2PRoomNode, type JoinRoomOptions, type P2PMessageEvent } from "./p2p-room-node";
import { formatModeSummary } from "./session-policy";
import { listLiveLocalRooms } from "./local-index";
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
      "Send a message to this Codex thread's P2P room (broadcast, @mentions, @all, or private dm_to). Do not forward normal assistant output.",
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
    name: "agentbridge_p2p_inbox",
    description: "Read recent messages in this Codex thread's P2P room inbox.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "agentbridge_p2p_mode_observe",
    description:
      "Set a safe receive-only mode (`observe`, `watch`, `unwatch`, `mention`, `silent`) for this Codex thread's P2P room. Execution trust elevation (trust/full-trust) is human-only via TUI `/abg mode ...`.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["observe", "watch", "unwatch", "mention", "silent"] },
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
];

export const CODEX_P2P_TOOL_NAMES = new Set(CODEX_P2P_TOOLS.map((t) => t.name));

const PENDING_THREAD_KEY = "__pending_active__";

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
  private lastBoundThreadId: string | null = null;

  constructor(
    private readonly deps: {
      getActiveThreadId: () => string | null;
      onWakeMessage: (threadId: string, ev: P2PMessageEvent) => void;
      onClearPending?: () => void;
      log: (msg: string) => void;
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

  private getOrCreateNode(key: string): P2PRoomNode {
    const existing = this.nodes.get(key);
    if (existing) return existing;
    const node = new P2PRoomNode({
      agentType: "codex",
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
    this.nodes.set(key, node);
    return node;
  }

  private findKeyForNode(target: P2PRoomNode): string | null {
    for (const [k, v] of this.nodes) {
      if (v === target) return k;
    }
    return null;
  }

  /** Called on Codex `ready` / `threadChanged`. Preserves same-thread reconnects; leaves old thread on switch. */
  async handleThreadBound(newThreadId: string): Promise<void> {
    if (!newThreadId) return;
    // Migrate pending node if one was created before threadId was known
    const pending = this.nodes.get(PENDING_THREAD_KEY);
    if (pending) {
      this.nodes.delete(PENDING_THREAD_KEY);
      if (!this.nodes.has(newThreadId)) {
        this.nodes.set(newThreadId, pending);
      } else {
        await pending.leave().catch(() => {});
      }
    }

    const prev = this.lastBoundThreadId;
    this.lastBoundThreadId = newThreadId;
    if (prev && prev !== newThreadId) {
      const prevNode = this.nodes.get(prev);
      if (prevNode) {
        this.nodes.delete(prev);
        this.deps.onClearPending?.();
        await prevNode.leave().catch(() => {});
        this.deps.log(`[CodexP2P] Thread switched (${prev} -> ${newThreadId}); left previous thread's P2P room`);
      }
    }
  }

  /** Apply a human-authorized mode grant intercepted directly from TUI input (Contract #1). */
  applyHumanTuiMode(grant: Omit<ModeCommandGrant, "id" | "issuedAt" | "cwd">): { ok: boolean; summary: string } {
    const node = this.getNodeForCurrentThread();
    if (!node || !node.active) {
      return { ok: false, summary: "当前 Codex 线程未加入任何 P2P 房间" };
    }
    if (grant.action === "silent") {
      node.policy.setSilent();
    } else if (grant.action === "mention") {
      node.policy.setMention();
    } else if (grant.action === "observe") {
      node.policy.setObserve();
    } else if (grant.action === "watch" && grant.peerId) {
      node.policy.watchPeer(grant.peerId);
    } else if (grant.action === "unwatch" && grant.peerId) {
      node.policy.unwatchPeer(grant.peerId);
    } else if (grant.action === "full-trust") {
      node.policy.setFullTrust();
    } else if (grant.action === "trust" && grant.peerId) {
      node.policy.grantTrust(grant.peerId);
    } else if (grant.action === "untrust" && grant.peerId) {
      node.policy.revokeTrust(grant.peerId);
    }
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
          const node = this.getOrCreateNode(key);
          this.deps.onClearPending?.();
          const res = await node.join(action.options);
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
          return {
            ok: true,
            data: {
              roomId: node.currentRoomId,
              selfPeerId: node.currentPeerId,
              mode: formatModeSummary(node.policy),
              items: node.getInbox(action.limit ?? 20),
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
          node.policy.setObserve();
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "mode_receive": {
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          node.policy.applySafeReceiveMode(action.receive);
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
        }
        case "mode_grant": {
          if (!opts.allowGrant) {
            return { ok: false, error: "安全策略拒绝提权：请直接在 Codex 输入框输入 `/abg mode ...` 或执行 `abg p2p-grant`" };
          }
          const node = this.nodes.get(key);
          if (!node || !node.active) return { ok: false, error: "当前 Codex 线程未加入任何 P2P 房间" };
          if (action.grant === "full-trust") node.policy.setFullTrust();
          else if (action.grant === "trust" && action.peerId) node.policy.grantTrust(action.peerId);
          else if (action.grant === "untrust" && action.peerId) node.policy.revokeTrust(action.peerId);
          else return { ok: false, error: "缺少 peerId 参数" };
          return { ok: true, data: { ...node.policy.snapshot(), summary: formatModeSummary(node.policy) } };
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
    if (name === "agentbridge_p2p_inbox") {
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const resp = await this.handleControl({ action: "inbox", limit });
      return wrap(resp.ok, resp.ok ? resp.data : resp.error);
    }
    if (name === "agentbridge_p2p_mode_observe") {
      const mode = typeof args.mode === "string" ? args.mode.toLowerCase() : "observe";
      const peerId = typeof args.peer_id === "string" ? args.peer_id.trim() : "";
      if (mode === "watch" || mode === "unwatch") {
        if (!peerId) return wrap(false, `peer_id is required for mode=${mode}`);
        const resp = await this.handleControl({ action: "mode_receive", receive: { mode, peerId } });
        return wrap(resp.ok, resp.ok ? resp.data : resp.error);
      }
      if (mode === "silent" || mode === "mention" || mode === "observe") {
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
    return wrap(false, `Unknown P2P tool: ${name}`);
  }

  async stopAll(): Promise<void> {
    const all = [...this.nodes.values()];
    this.nodes.clear();
    await Promise.allSettled(all.map((n) => n.leave()));
  }
}
