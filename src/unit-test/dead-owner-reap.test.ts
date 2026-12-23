import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectAncestorHostPid } from "../cli/p2p";
import { P2PGatewayServer } from "../p2p/p2p-gateway";
import type { P2PControlAction, P2PControlResponse } from "../p2p/p2p-daemon";

const gateways: P2PGatewayServer[] = [];
const tempDirs: string[] = [];

function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function gwControl(
  gw: P2PGatewayServer,
  sessionKey: string,
  action: P2PControlAction,
  opts: {
    agentType?: "claude" | "codex" | "agy" | "tcoder" | "tdesk" | "cli";
    sessionToken?: string | null;
    ownerPid?: number;
    codexQueueContext?: { threadId: string; desktop?: boolean };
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
      agentType: opts.agentType ?? "codex",
      action,
      ...(opts.ownerPid ? { ownerPid: opts.ownerPid } : {}),
      ...(opts.codexQueueContext ? { codexQueueContext: opts.codexQueueContext } : {}),
    }),
  });
  return (await res.json()) as P2PControlResponse & { sessionToken?: string };
}

afterEach(async () => {
  while (gateways.length > 0) await gateways.pop()!.shutdown("test_cleanup").catch(() => {});
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("Codex/CLI dead-owner zombie seat detection & auto-reaping", () => {
  test("detectAncestorHostPid identifies standalone codex CLI PID while ignoring app-server daemons & ChatGPT.app", () => {
    const procTable: Record<number, { ppid: number; command: string }> = {
      500: { ppid: 400, command: "/bin/zsh -c abg p2p join dev-room" },
      400: { ppid: 300, command: "/opt/homebrew/bin/codex --model gpt-6.2-sol" },
      300: { ppid: 1, command: "/Applications/Ghostty.app/Contents/MacOS/ghostty" },
      700: { ppid: 600, command: "/bin/zsh -c abg p2p join dev-room" },
      600: { ppid: 550, command: "/Applications/ChatGPT.app/Contents/Resources/codex app-server" },
      550: { ppid: 1, command: "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT" },
    };

    expect(
      detectAncestorHostPid("codex-queue:11111111-2222-4333-8444-555555555555", {
        startPid: 500,
        readProcess: (pid) => procTable[pid] ?? null,
      }),
    ).toBe(400);

    expect(
      detectAncestorHostPid("codex-queue:11111111-2222-4333-8444-555555555555", {
        startPid: 700,
        readProcess: (pid) => procTable[pid] ?? null,
      }),
    ).toBeUndefined();

    // Never binds ownerPid for non-codex-cli sessions (e.g. agy or codex-desktop)
    expect(
      detectAncestorHostPid("codex-desktop:11111111-2222-4333-8444-555555555555", {
        startPid: 500,
        readProcess: (pid) => procTable[pid] ?? null,
      }),
    ).toBeUndefined();
  });

  test("killed codex-queue worker immediately flips windowOpen=false, allows normal kick, and auto-reaps after grace period", async () => {
    const runtimeRoot = mkTemp("abg-dead-rt-");
    const snapshotDir = mkTemp("abg-dead-snap-");
    const indexDir = mkTemp("abg-dead-idx-");

    const alivePids = new Set<number>([44441, 44442]);
    const gw = new P2PGatewayServer({
      bindHost: "127.0.0.1",
      lanPort: 0,
      controlPort: 0,
      runtimeRoot,
      snapshotDir,
      localIndexDir: indexDir,
      enableLocalIndex: true,
      awaitRestoreOnStart: true,
      sessionIdleTtlMs: 0,
      deadOwnerGraceMs: 2_000,
      pidLivenessChecker: (pid) => alivePids.has(pid),
    });
    gateways.push(gw);
    await gw.start();

    const tid1 = "11111111-2222-4333-8444-555555555501";
    const tid2 = "11111111-2222-4333-8444-555555555502";

    // Join leader (alive) + two codex-queue workers with ownerPid
    const leaderJoin = await gwControl(
      gw,
      "agy:leader-1",
      { action: "join", options: { room: "zombie-room", public: true, name: "Leader" } },
      { agentType: "agy" },
    );
    expect(leaderJoin.ok).toBe(true);
    const leaderTok = leaderJoin.sessionToken!;

    const w1Join = await gwControl(
      gw,
      `codex-queue:${tid1}`,
      { action: "join", options: { room: "zombie-room", public: true, name: "WorkerOne" } },
      { agentType: "codex", ownerPid: 44441, codexQueueContext: { threadId: tid1, desktop: false } },
    );
    expect(w1Join.ok).toBe(true);
    const w1PeerId = (w1Join.data as { peerId: string }).peerId;

    const w2Join = await gwControl(
      gw,
      `codex-queue:${tid2}`,
      { action: "join", options: { room: "zombie-room", public: true, name: "WorkerTwo" } },
      { agentType: "codex", ownerPid: 44442, codexQueueContext: { threadId: tid2, desktop: false } },
    );
    expect(w2Join.ok).toBe(true);
    const w2PeerId = (w2Join.data as { peerId: string }).peerId;

    // Wait briefly for loopback mesh to settle
    await new Promise((r) => setTimeout(r, 120));

    // While WorkerOne is alive, normal non-force kick MUST be blocked (windowOpen=true)
    const kickWhileAlive = await gwControl(
      gw,
      "agy:leader-1",
      { action: "kick", peerId: w1PeerId },
      { agentType: "agy", sessionToken: leaderTok },
    );
    expect(kickWhileAlive.ok).toBe(false);

    // Simulate SIGKILL on both WorkerOne (44441) and WorkerTwo (44442)
    alivePids.delete(44441);
    alivePids.delete(44442);

    // 1. Immediate normal kick on WorkerOne MUST succeed even before grace expires because isHostedSessionWindowOpen checks PID liveness!
    const kickAfterKill = await gwControl(
      gw,
      "agy:leader-1",
      { action: "kick", peerId: w1PeerId },
      { agentType: "agy", sessionToken: leaderTok },
    );
    expect(kickAfterKill.ok).toBe(true);

    // 2. For WorkerTwo (not manually kicked): first reapDeadOwnerSessions marks windowOpen=false; after grace window it auto-reaps!
    const t0 = Date.now();
    const r1 = await gw.reapDeadOwnerSessions(t0);
    expect(r1.markedClosed).toBe(1);
    expect(r1.reaped).toBe(0);

    // Poll briefly until loopback peer_list frame propagates windowOpen=false to Leader
    const deadlineGrace = Date.now() + 2000;
    let w2WindowOpen: boolean | undefined = true;
    while (Date.now() < deadlineGrace && w2WindowOpen !== false) {
      const statusDuringGrace = await gwControl(
        gw,
        "agy:leader-1",
        { action: "status" },
        { agentType: "agy", sessionToken: leaderTok },
      );
      const w2View = (statusDuringGrace.data as { peers: Array<{ peerId: string; windowOpen?: boolean }> }).peers.find(
        (p) => p.peerId === w2PeerId,
      );
      w2WindowOpen = w2View?.windowOpen;
      if (w2WindowOpen !== false) await new Promise((r) => setTimeout(r, 30));
    }
    expect(w2WindowOpen).toBe(false);

    // Advance past deadOwnerGraceMs (2000ms) -> WorkerTwo auto-leaves room & frees slot!
    const r2 = await gw.reapDeadOwnerSessions(t0 + 2_500);
    expect(r2.reaped).toBe(1);

    await new Promise((r) => setTimeout(r, 80));
    const statusAfterReap = await gwControl(
      gw,
      "agy:leader-1",
      { action: "status" },
      { agentType: "agy", sessionToken: leaderTok },
    );
    const remainingIds = (statusAfterReap.data as { peers: Array<{ peerId: string }> }).peers.map((p) => p.peerId);
    expect(remainingIds).not.toContain(w1PeerId);
    expect(remainingIds).not.toContain(w2PeerId);
  });
});
