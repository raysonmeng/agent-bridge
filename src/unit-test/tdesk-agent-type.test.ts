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
    agentType?: "claude" | "codex" | "agy" | "tcoder" | "tdesk" | "cli";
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
      agentType: opts.agentType ?? "tdesk",
      action,
    }),
  });
  return (await res.json()) as P2PControlResponse & { sessionToken?: string };
}

afterEach(async () => {
  while (gateways.length > 0) await gateways.pop()!.shutdown("test_cleanup").catch(() => {});
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("First-class tdesk agentType support", () => {
  test("protocol helpers recognize tdesk, format display name and peerId prefix", () => {
    expect(isP2PAgentType("tdesk")).toBe(true);
    expect(defaultDisplayName("tdesk")).toMatch(/\/T-Desk$/);

    const peerId = generatePeerId("tdesk", "Ken");
    expect(peerId).toMatch(/^tdesk:ken-[0-9a-f]{6}$/);
  });

  test("CLI resolveSessionContext infers tdesk from session prefix, env, and explicit --agent-type", () => {
    const byPrefix = resolveSessionContext("tdesk:chat-001", { env: {} });
    expect(byPrefix.sessionKey).toBe("tdesk:chat-001");
    expect(byPrefix.agentType).toBe("tdesk");

    const byEnv = resolveSessionContext("custom:slot-1", {
      env: { AGENTBRIDGE_AGENT_TYPE: "tdesk" },
    });
    expect(byEnv.sessionKey).toBe("custom:slot-1");
    expect(byEnv.agentType).toBe("tdesk");

    const byFlag = resolveSessionContext("custom:slot-2", {
      explicitAgentType: "tdesk",
      env: { AGENTBRIDGE_AGENT_TYPE: "cli" },
    });
    expect(byFlag.sessionKey).toBe("custom:slot-2");
    expect(byFlag.agentType).toBe("tdesk");
  });

  test("room snapshot persists and restores agentType: tdesk intact", () => {
    const dir = mkTemp("abg-tdesk-snap-");
    const snap: P2PRoomSnapshot = {
      version: 2,
      snapshotKey: "tdesk:chat-01",
      roomId: "tdesk-room",
      locked: false,
      key: null,
      peerId: "tdesk:ken-a1b2c3",
      displayName: "Ken",
      agentType: "tdesk",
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
    const loaded = loadRoomSnapshot("tdesk:chat-01", { dir });
    expect(loaded).not.toBeNull();
    expect(loaded!.agentType).toBe("tdesk");
    expect(loaded!.peerId).toBe("tdesk:ken-a1b2c3");
  });

  test("gateway hosts tdesk as surface=gui, links windowOpen to /stream, and tags system notices with system: true", async () => {
    const runtimeRoot = mkTemp("abg-tdesk-rt-");
    const snapshotDir = mkTemp("abg-tdesk-snap-");
    const indexDir = mkTemp("abg-tdesk-idx-");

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

    const sessionKey = "tdesk:chat-live-1";
    const joined = await gwControl(
      gw1,
      sessionKey,
      { action: "join", options: { room: "tdesk-collab", public: true, name: "Ken" } },
      { agentType: "tdesk" },
    );
    expect(joined.ok).toBe(true);
    const tok = joined.sessionToken!;
    expect(tok).toBeTruthy();
    const joinData = joined.data as { peerId: string; roomId: string };
    expect(joinData.peerId).toMatch(/^tdesk:ken-[0-9a-f]{6}$/);

    // Verify /ui/state exposes agentType: "tdesk" and surface: "gui"
    const uiRes1 = await fetch(`http://127.0.0.1:${gw1.lanPort}/ui/state`);
    const uiSnap1 = (await uiRes1.json()) as {
      rooms: Array<{ roomId: string; peers: Array<{ peerId: string; agentType: string; surface?: string; windowOpen?: boolean }> }>;
    };
    const room1 = uiSnap1.rooms.find((r) => r.roomId === "tdesk-collab");
    expect(room1).toBeTruthy();
    const peer1 = room1!.peers.find((p) => p.peerId === joinData.peerId);
    expect(peer1?.agentType).toBe("tdesk");
    expect(peer1?.surface).toBe("gui");

    // Restart gateway: restored tdesk session with no /stream listener MUST start with windowOpen=false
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

    const statusAfterRestore = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tdesk", sessionToken: tok });
    expect(statusAfterRestore.ok).toBe(true);
    const restoredPeers = (statusAfterRestore.data as { peers: Array<{ peerId: string; agentType: string; windowOpen?: boolean }> }).peers;
    const restoredSelf = restoredPeers.find((p) => p.peerId === joinData.peerId);
    expect(restoredSelf?.agentType).toBe("tdesk");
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
    const decoder = new TextDecoder();
    await reader.read();

    await waitFor(async () => {
      const st = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tdesk", sessionToken: tok });
      const self = (st.data as { peers: Array<{ peerId: string; windowOpen?: boolean }> }).peers.find(
        (p) => p.peerId === joinData.peerId,
      );
      return self?.windowOpen === true;
    });

    // Make Ken leader so peer2 joining emits a systemNotice to Ken's /stream with `item.system === true`
    await gwControl(gw2, sessionKey, { action: "mode_receive", receive: { mode: "leader", enabled: true } }, { agentType: "tdesk", sessionToken: tok });

    const peer2Join = await gwControl(
      gw2,
      "cli:peer2",
      { action: "join", options: { room: "tdesk-collab", public: true, name: "PeerTwo" } },
      { agentType: "cli" },
    );
    expect(peer2Join.ok).toBe(true);

    // Read NDJSON lines from stream until we see the system notice item with `system: true`
    let sawSystemNotice = false;
    let buf = "";
    const readDeadline = Date.now() + 3000;
    while (!sawSystemNotice && Date.now() < readDeadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), 500)),
      ]);
      if (chunk.value) {
        buf += decoder.decode(chunk.value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) {
            const parsed = JSON.parse(line) as { type?: string; item?: { system?: boolean; trusted?: boolean; originName?: string } };
            if (parsed.type === "message" && parsed.item?.system === true && parsed.item?.trusted === false) {
              sawSystemNotice = true;
              break;
            }
          }
          nl = buf.indexOf("\n");
        }
      }
    }
    expect(sawSystemNotice).toBe(true);

    // Disconnect /stream -> windowOpen MUST flip back to false
    await reader.cancel().catch(() => {});
    ac.abort();

    await waitFor(async () => {
      const st = await gwControl(gw2, sessionKey, { action: "status" }, { agentType: "tdesk", sessionToken: tok });
      const self = (st.data as { peers: Array<{ peerId: string; windowOpen?: boolean }> }).peers.find(
        (p) => p.peerId === joinData.peerId,
      );
      return self?.windowOpen === false;
    });
  });

  test("visualizer UI includes tdesk ocean-cyan legend/style and valid inline JS", () => {
    const html = renderGatewayUiHtml();
    expect(html).toContain("T-Desk");
    expect(html).toContain("tdesk:");
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    expect(() => new Function(match![1]!)).not.toThrow();
  });
});
