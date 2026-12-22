import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSessionContext } from "../cli/p2p";
import { P2PGatewayServer } from "../p2p/p2p-gateway";
import type { P2PControlAction, P2PControlResponse } from "../p2p/p2p-daemon";
import { defaultDisplayName, generatePeerId, isP2PAgentType } from "../p2p/protocol";
import { loadRoomSnapshot, saveRoomSnapshot, type P2PRoomSnapshot } from "../p2p/room-snapshot";
import { renderGatewayUiHtml } from "../p2p/ui-html";

const gateways: P2PGatewayServer[] = [];
const tempDirs: string[] = [];

function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("waitFor timed out");
}

async function gwControl(
  gw: P2PGatewayServer,
  sessionKey: string,
  action: P2PControlAction,
  opts: {
    agentType?: "claude" | "codex" | "agy" | "tcoder" | "cli";
    sessionToken?: string | null;
  } = {},
): Promise<P2PControlResponse & { sessionToken?: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-ABG-Gateway-Secret": gw.secret,
  };
  if (opts.sessionToken) {
    headers["X-ABG-Session-Token"] = opts.sessionToken;
  }
  const res = await fetch(`http://127.0.0.1:${gw.controlPort}/control`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      sessionKey,
      agentType: opts.agentType ?? "tcoder",
      action,
    }),
  });
  return (await res.json()) as P2PControlResponse & { sessionToken?: string };
}

afterEach(async () => {
  while (gateways.length > 0) await gateways.pop()!.shutdown("test_cleanup").catch(() => {});
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("First-class tcoder agentType support", () => {
  test("protocol helpers recognize tcoder, format display name and peerId prefix", () => {
    expect(isP2PAgentType("tcoder")).toBe(true);
    expect(isP2PAgentType("claude")).toBe(true);
    expect(isP2PAgentType("codex")).toBe(true);
    expect(isP2PAgentType("agy")).toBe(true);
    expect(isP2PAgentType("cli")).toBe(true);
    expect(isP2PAgentType("unknown")).toBe(false);
    expect(isP2PAgentType(undefined)).toBe(false);

    expect(defaultDisplayName("tcoder")).toMatch(/\/T-Coder$/);

    const peerId = generatePeerId("tcoder", "Elvis");
    expect(peerId).toMatch(/^tcoder:elvis-[0-9a-f]{6}$/);
  });

  test("CLI resolveSessionContext infers tcoder from session prefix, env, and explicit --agent-type", () => {
    const byPrefix = resolveSessionContext("tcoder:thread-abc", { env: {} });
    expect(byPrefix.sessionKey).toBe("tcoder:thread-abc");
    expect(byPrefix.agentType).toBe("tcoder");

    const byEnv = resolveSessionContext("custom:slot-1", {
      env: { AGENTBRIDGE_AGENT_TYPE: "tcoder" },
    });
    expect(byEnv.sessionKey).toBe("custom:slot-1");
    expect(byEnv.agentType).toBe("tcoder");

    const byFlag = resolveSessionContext("custom:slot-2", {
      explicitAgentType: "tcoder",
      env: { AGENTBRIDGE_AGENT_TYPE: "cli" },
    });
    expect(byFlag.sessionKey).toBe("custom:slot-2");
    expect(byFlag.agentType).toBe("tcoder");

    const byFlagWithCustomSession = resolveSessionContext("custom:slot-3", {
      explicitAgentType: "tcoder",
      env: {},
    });
    expect(byFlagWithCustomSession.sessionKey).toBe("custom:slot-3");
    expect(byFlagWithCustomSession.agentType).toBe("tcoder");
  });

  test("room snapshot persists and restores agentType: tcoder intact", () => {
    const dir = mkTemp("abg-tcoder-snap-");
    const snap: P2PRoomSnapshot = {
      version: 2,
      snapshotKey: "tcoder:thr-01",
      roomId: "tcoder-room",
      locked: false,
      key: null,
      peerId: "tcoder:maya-a1b2c3",
      displayName: "Maya",
      agentType: "tcoder",
      knownPeers: [],
      policy: {
        mode: "local-trust",
        watchedPeers: [],
        trustedPeers: [],
      },
      inbox: [],
      savedAt: Date.now(),
    };
    saveRoomSnapshot(snap, dir);
    const loaded = loadRoomSnapshot("tcoder:thr-01", { dir });
    expect(loaded).not.toBeNull();
    expect(loaded!.agentType).toBe("tcoder");
    expect(loaded!.peerId).toBe("tcoder:maya-a1b2c3");
  });

  test("gateway hosts tcoder session, restores windowOpen=false without stream, and toggles windowOpen with /stream", async () => {
    const runtimeRoot = mkTemp("abg-tcoder-rt-");
    const snapshotDir = mkTemp("abg-tcoder-snap-");
    const indexDir = mkTemp("abg-tcoder-idx-");

    const gw1 = new P2PGatewayServer({
      bindHost: "127.0.0.1",
      lanPort: 0,
      controlPort: 0,
      runtimeRoot,
      snapshotDir,
      localIndexDir: indexDir,
      enableLocalIndex: true,
      awaitRestoreOnStart: true,
      sessionIdleTtlMs: 0,
    });
    gateways.push(gw1);
    await gw1.start();

    const sessionKey = "tcoder:thread-live-1";
    const joined = await gwControl(
      gw1,
      sessionKey,
      { action: "join", options: { room: "tcoder-collab", public: true, name: "Nova" } },
      { agentType: "tcoder" },
    );
    expect(joined.ok).toBe(true);
    const tok = joined.sessionToken!;
    expect(tok).toBeTruthy();
    const joinData = joined.data as { peerId: string; roomId: string };
    expect(joinData.peerId).toMatch(/^tcoder:nova-[0-9a-f]{6}$/);

    // Verify /ui/state exposes agentType: "tcoder" and surface: "cli"
    const uiRes1 = await fetch(`http://127.0.0.1:${gw1.lanPort}/ui/state`);
    const uiSnap1 = (await uiRes1.json()) as {
      rooms: Array<{ roomId: string; peers: Array<{ peerId: string; agentType: string; surface?: string; windowOpen?: boolean }> }>;
    };
    const room1 = uiSnap1.rooms.find((r) => r.roomId === "tcoder-collab");
    expect(room1).toBeTruthy();
    const peer1 = room1!.peers.find((p) => p.peerId === joinData.peerId);
    expect(peer1?.agentType).toBe("tcoder");
    expect(peer1?.surface).toBe("cli");

    // Restart gateway: restored tcoder session with no /stream listener MUST start with windowOpen=false
    await gw1.shutdown("restart_test");
    gateways.pop();

    const gw2 = new P2PGatewayServer({
      bindHost: "127.0.0.1",
      lanPort: 0,
      controlPort: 0,
      runtimeRoot,
      snapshotDir,
      localIndexDir: indexDir,
      enableLocalIndex: true,
      awaitRestoreOnStart: true,
      sessionIdleTtlMs: 0,
    });
    gateways.push(gw2);
    await gw2.start();

    const statusAfterRestore = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tcoder", sessionToken: tok });
    expect(statusAfterRestore.ok).toBe(true);
    const restoredPeers = (statusAfterRestore.data as { peers: Array<{ peerId: string; agentType: string; windowOpen?: boolean }> }).peers;
    const restoredSelf = restoredPeers.find((p) => p.peerId === joinData.peerId);
    expect(restoredSelf?.agentType).toBe("tcoder");
    expect(restoredSelf?.windowOpen).toBe(false);

    // Attach /stream -> windowOpen MUST flip to true
    const ac = new AbortController();
    const streamRes = await fetch(
      `http://127.0.0.1:${gw2.controlPort}/stream?sessionKey=${encodeURIComponent(sessionKey)}`,
      {
        headers: {
          "X-ABG-Gateway-Secret": gw2.secret,
          "X-ABG-Session-Token": tok,
        },
        signal: ac.signal,
      },
    );
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    // Read initial header-flush newline chunk so server start() has completed
    await reader.read();

    await waitFor(async () => {
      const st = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tcoder", sessionToken: tok });
      const self = (st.data as { peers: Array<{ peerId: string; windowOpen?: boolean }> }).peers.find(
        (p) => p.peerId === joinData.peerId,
      );
      return self?.windowOpen === true;
    });

    // Disconnect /stream -> windowOpen MUST flip back to false
    await reader.cancel().catch(() => {});
    ac.abort();

    await waitFor(async () => {
      const st = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tcoder", sessionToken: tok });
      const self = (st.data as { peers: Array<{ peerId: string; windowOpen?: boolean }> }).peers.find(
        (p) => p.peerId === joinData.peerId,
      );
      return self?.windowOpen === false;
    });
  });

  test("visualizer UI includes tcoder legend and valid inline JS", () => {
    const html = renderGatewayUiHtml();
    expect(html).toContain("T-Coder");
    expect(html).toContain("tcoder:");
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    expect(() => new Function(match![1]!)).not.toThrow();
  });
});
