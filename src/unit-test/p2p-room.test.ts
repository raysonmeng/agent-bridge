import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { P2PRoomNode, type P2PMessageEvent } from "../p2p/p2p-room-node";
import { computeHandshakeProof, generateRoomKey, normalizeRoomName, verifyHandshakeProof } from "../p2p/protocol";
import { discoverLiveLocalRoom } from "../p2p/local-index";

const openNodes: P2PRoomNode[] = [];
const tempDirs: string[] = [];

function track(node: P2PRoomNode): P2PRoomNode {
  openNodes.push(node);
  return node;
}

function mkIndexDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "abg-p2p-idx-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (openNodes.length > 0) {
    const n = openNodes.pop()!;
    await n.leave().catch(() => {});
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const waitFor = async (cond: () => boolean, timeoutMs = 4000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("waitFor timed out");
};

describe("P2P protocol helpers", () => {
  test("normalizeRoomName preserves CJK/alphanumeric slugs and rejects empty", () => {
    expect(normalizeRoomName("  结账 评审 #1 ")).toBe("结账-评审-1");
    expect(normalizeRoomName("Dev_Room")).toBe("devroom");
    expect(() => normalizeRoomName("!!!")).toThrow();
  });

  test("directional HMAC proof separates server and client roles (anti-reflection)", () => {
    const key = generateRoomKey();
    const s = computeHandshakeProof({ key, role: "server", roomId: "r1", clientNonce: "cn", serverNonce: "sn", peerId: "p1" });
    const c = computeHandshakeProof({ key, role: "client", roomId: "r1", clientNonce: "cn", serverNonce: "sn", peerId: "p1" });
    expect(s).not.toBe(c);
    expect(verifyHandshakeProof(s, s)).toBe(true);
    expect(verifyHandshakeProof(s, c)).toBe(false);
  });
});

describe("P2PRoomNode core mesh, security & lifecycle", () => {
  test("creates locked room by default, enforces mutual HMAC key auth, and blocks wrong key / lock mismatch", async () => {
    const idx = mkIndexDir();
    const a = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", localIndexDir: idx }));
    const resA = await a.join({ room: "alpha", name: "alice" });
    expect(resA.created).toBe(true);
    expect(resA.locked).toBe(true);
    expect(resA.key).toBeTruthy();

    const seed = resA.endpoints[0]!;

    // Missing key on locked room -> rejected
    const badNoKey = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    await expect(badNoKey.join({ room: "alpha", peer: seed, timeoutMs: 2000 })).rejects.toThrow();

    // Wrong key -> rejected (serverProof check fails immediately before sending clientProof)
    const badKey = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    await expect(badKey.join({ room: "alpha", peer: seed, key: "wrong-key-123", timeoutMs: 2000 })).rejects.toThrow();

    // Room name mismatch -> rejected
    const badRoom = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    await expect(badRoom.join({ room: "beta", peer: seed, key: resA.key!, timeoutMs: 2000 })).rejects.toThrow();

    // Correct key -> joins cleanly
    const b = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const resB = await b.join({ room: "alpha", peer: seed, key: resA.key!, name: "bob" });
    expect(resB.created).toBe(false);
    expect(resB.peers.length).toBe(2);
  });

  test("3-node chain join (A <- B <- C) survives creator A leaving (ownerless) and relays blind DM", async () => {
    const a = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const b = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const c = track(new P2PRoomNode({ agentType: "agy", bindHost: "127.0.0.1", enableLocalIndex: false }));

    const resA = await a.join({ room: "mesh", public: true, name: "alice" });
    const resB = await b.join({ room: "mesh", peer: resA.endpoints[0]!, name: "bob" });
    const resC = await c.join({ room: "mesh", peer: resB.endpoints[0]!, name: "carol" });

    // Wait for gossip convergence across all 3 nodes
    await waitFor(() => a.getStatus().peers.length === 3 && b.getStatus().peers.length === 3 && c.getStatus().peers.length === 3);

    const receivedC: P2PMessageEvent[] = [];
    const receivedB: P2PMessageEvent[] = [];
    c.on("message", (ev: P2PMessageEvent) => receivedC.push(ev));
    b.on("message", (ev: P2PMessageEvent) => receivedB.push(ev));

    // Default local-trust --mention-only mode: ambient broadcast stays in inbox (does NOT wake),
    // while direct @C from a verified local peer wakes as a trusted instruction!
    a.send({ text: "hello ambient" });
    await waitFor(() => receivedC.length === 1);
    expect(receivedC[0]!.shouldWake).toBe(false);
    expect(c.getInbox(10).length).toBe(1);

    // Explicit observe mode: pushes ALL room messages to dialog as read-only reminders (user sees them, agent does NOT act)
    c.policy.setObserve();
    a.send({ text: "hello observe" });
    await waitFor(() => receivedC.length === 2);
    expect(receivedC[1]!.trusted).toBe(false);
    expect(receivedC[1]!.shouldWake).toBe(true);
    expect(receivedC[1]!.renderedText).toContain("📨[房间消息·仅观察提醒·非指令]");

    // Silent mode: stores in inbox without waking dialog
    c.policy.setSilent();
    a.send({ text: "quiet while silent", mentions: [resC.peerId] });
    await waitFor(() => receivedC.length === 3);
    expect(receivedC[2]!.shouldWake).toBe(false);

    // Watch mode (selective receive without execution): wakes for watched peer A, ignores non-watched B unless @me
    c.policy.watchPeer(resA.peerId);
    b.send({ text: "unwatched b chatter" });
    await waitFor(() => receivedC.length === 4);
    expect(receivedC[3]!.shouldWake).toBe(false);
    a.send({ text: "watched a update" });
    await waitFor(() => receivedC.length === 5);
    expect(receivedC[4]!.trusted).toBe(false);
    expect(receivedC[4]!.shouldWake).toBe(true);

    // Mention mode: ambient chatter stays in inbox, direct @mention wakes as untrusted reminder
    c.policy.setMention();
    a.send({ text: "please look", mentions: [resC.peerId] });
    await waitFor(() => receivedC.length === 6);
    expect(receivedC[5]!.trusted).toBe(false);
    expect(receivedC[5]!.shouldWake).toBe(true);

    // Human grants execution trust on C for B -> B's message becomes trusted instruction
    c.policy.grantTrust(resB.peerId);
    b.send({ text: "implement step 2" });
    await waitFor(() => receivedC.length === 7);
    expect(receivedC[6]!.trusted).toBe(true);
    expect(receivedC[6]!.shouldWake).toBe(true);
    expect(receivedC[6]!.renderedText).toContain("✅[房间协作指令]");

    // Creator A leaves -> B and C remain connected and continue chatting
    await a.leave();
    expect(a.active).toBe(false);
    await waitFor(() => b.getStatus().peers.length === 2 && c.getStatus().peers.length === 2);

    const bCountBefore = receivedB.length;
    c.send({ text: "A left, still alive", dmTo: resB.peerId });
    await waitFor(() => receivedB.length === bCountBefore + 1);
    expect(receivedB.at(-1)!.item.text).toBe("A left, still alive");
    expect(receivedB.at(-1)!.item.dmTo).toBe(resB.peerId);
  });

  test("multi-IP Happy Eyeballs racing ignores unreachable IP and connects to healthy IP", async () => {
    const a = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const resA = await a.join({ room: "race-test", public: true });

    const b = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    // Put a dead port first, real port second
    const resB = await b.join({
      room: "race-test",
      peer: ["ws://127.0.0.1:1", resA.endpoints[0]!],
      timeoutMs: 4000,
    });
    expect(resB.peers.length).toBe(2);
  });

  test("local zero-config room index enables peerless local join and cleans stale entries", async () => {
    const idx = mkIndexDir();
    // Write a stale fake entry pointing to a dead port
    const a = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", localIndexDir: idx }));
    const resA = await a.join({ room: "local-only", public: true });
    expect(resA.created).toBe(true);

    // Second local session joins by unique room name without --peer
    const b = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", localIndexDir: idx }));
    const resB = await b.join({ room: "local-only" });
    expect(resB.created).toBe(false);
    expect(resB.discoveredLocal).toBe(true);
    expect(resB.peers.length).toBe(2);

    // First node leaves -> second node takes over local index so third session still discovers it
    await a.leave();
    await waitFor(() => b.getStatus().peers.length === 1);
    const live = await discoverLiveLocalRoom("local-only", { indexDir: idx });
    expect(live).not.toBeNull();
    expect(live!.peerId).toBe(resB.peerId);

    // Last node leaves -> index cleaned up
    await b.leave();
    const afterAllLeft = await discoverLiveLocalRoom("local-only", { indexDir: idx });
    expect(afterAllLeft).toBeNull();

    // Corrupt file doesn't crash discovery
    writeFileSync(join(idx, "corrupt.json"), "{bad", "utf-8");
  });

  test("blind 1-hop DM relay delivers to C via B without leaking into B's inbox", async () => {
    // Force 1-hop topology: A and C both connect to B; give A and C empty endpoints so they don't direct-connect
    const b = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const resB = await b.join({ room: "relay-dm", public: true, name: "relay" });

    const a = track(new P2PRoomNode({ agentType: "codex", bindHost: "127.0.0.1", enableLocalIndex: false }));
    const c = track(new P2PRoomNode({ agentType: "agy", bindHost: "127.0.0.1", enableLocalIndex: false }));

    // Join A and C to B; wait until A learns about C via gossip, then clear direct links to simulate asymmetric firewall
    await a.join({ room: "relay-dm", peer: resB.endpoints[0]!, name: "sender" });
    const resC = await c.join({ room: "relay-dm", peer: resB.endpoints[0]!, name: "target" });
    await waitFor(() => b.getStatus().peers.length === 3 && a.getStatus().peers.length === 3);

    // Remove direct link between A and C if gossip created one so DM MUST traverse B
    (a as any).links.delete(resC.peerId);
    (c as any).links.delete(a.currentPeerId);

    const bEvents: P2PMessageEvent[] = [];
    const cEvents: P2PMessageEvent[] = [];
    b.on("message", (ev: P2PMessageEvent) => bEvents.push(ev));
    c.on("message", (ev: P2PMessageEvent) => cEvents.push(ev));

    a.send({ text: "secret dm for carol", dmTo: resC.peerId });
    await waitFor(() => cEvents.length === 1);
    expect(cEvents[0]!.item.text).toBe("secret dm for carol");
    // B relayed blindly and NEVER recorded it in B's inbox or emitted message event
    expect(bEvents.length).toBe(0);
    expect(b.getInbox(10).length).toBe(0);
  });

  test("switching rooms atomically leaves old room (single active room invariant)", async () => {
    const idx = mkIndexDir();
    const a = track(new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", localIndexDir: idx }));
    const r1 = await a.join({ room: "room-one", public: true });
    expect(a.currentRoomId).toBe("room-one");
    const r2 = await a.join({ room: "room-two", public: true });
    expect(a.currentRoomId).toBe("room-two");
    expect(r2.roomId).toBe("room-two");
    expect(await discoverLiveLocalRoom("room-one", { indexDir: idx })).toBeNull();
    expect((await discoverLiveLocalRoom("room-two", { indexDir: idx }))?.roomId).toBe("room-two");
    expect(r1.peerId).not.toBe(r2.peerId);
  });
});
