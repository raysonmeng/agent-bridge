import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { P2PGatewayServer } from "../p2p/p2p-gateway";
import type { P2PControlAction, P2PControlResponse } from "../p2p/p2p-daemon";
import { renderGatewayUiHtml } from "../p2p/ui-html";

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

describe("UI instant snapshot broadcast, embed postMessage, click-to-command & matrix expansion", () => {
  test("join and activity immediately push fresh /ui/events snapshots with sessionKey before immediate say throw", async () => {
    const runtimeRoot = mkTemp("abg-relay-rt-");
    const snapshotDir = mkTemp("abg-relay-snap-");
    const indexDir = mkTemp("abg-relay-idx-");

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
    });
    gateways.push(gw);
    await gw.start();

    // Join initial T-Desk coordinator session
    const s1Join = await gwControl(
      gw,
      "tdesk:chat-alpha",
      { action: "join", options: { room: "demo-flow", public: true, name: "PlanDesk", role: "方案编排" } },
      { agentType: "tdesk" },
    );
    expect(s1Join.ok).toBe(true);
    const s1Tok = s1Join.sessionToken!;

    // Subscribe to /ui/events SSE
    const ac = new AbortController();
    const sseRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/events`, { signal: ac.signal });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    const receivedEvents: Array<{ event: string; data: any }> = [];
    let buffer = "";
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let sep = buffer.indexOf("\n\n");
          while (sep !== -1) {
            const block = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            let evName = "message";
            let dataStr = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event:")) evName = line.slice("event:".length).trim();
              else if (line.startsWith("data:")) dataStr += line.slice("data:".length).trim();
            }
            if (dataStr) {
              try {
                receivedEvents.push({ event: evName, data: JSON.parse(dataStr) });
              } catch {
                /* ignore */
              }
            }
            sep = buffer.indexOf("\n\n");
          }
        }
      } catch {
        /* aborted */
      }
    })();

    // Wait for initial snapshot
    const deadlineInit = Date.now() + 2000;
    while (!receivedEvents.some((e) => e.event === "snapshot") && Date.now() < deadlineInit) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const initCount = receivedEvents.length;

    // Immediately join new T-Coder relay session -> MUST push snapshot immediately (< 800ms, NOT 3s timer!)
    const t0 = Date.now();
    const s2Join = await gwControl(
      gw,
      "tcoder:thr-beta",
      { action: "join", options: { room: "demo-flow", public: true, name: "CoderOne", role: "编码实现" } },
      { agentType: "tcoder" },
    );
    expect(s2Join.ok).toBe(true);
    const s2Tok = s2Join.sessionToken!;
    const s2PeerId = (s2Join.data as { peerId: string }).peerId;

    // Immediately send handoff say from s1 -> s2
    const handoffSay = await gwControl(
      gw,
      "tdesk:chat-alpha",
      { action: "say", text: "请实现订单重试逻辑", mentions: [s2PeerId] },
      { agentType: "tdesk", sessionToken: s1Tok },
    );
    expect(handoffSay.ok).toBe(true);

    // Immediately report busy activity on s2 -> MUST push snapshot with activity.state === "busy"
    const s2Busy = await gwControl(
      gw,
      "tcoder:thr-beta",
      { action: "activity", state: "busy", summary: "正在编写订单重试逻辑" },
      { agentType: "tcoder", sessionToken: s2Tok },
    );
    expect(s2Busy.ok).toBe(true);

    // Wait briefly (< 1.2s — strictly faster than the 3s periodic timer!) for snapshot containing s2 busy + throw event
    const deadline = Date.now() + 1200;
    let sawS2SnapshotWithSessionKey = false;
    let sawS2BusySnapshot = false;
    let sawThrowEvent = false;
    let firstS2SnapshotIdx = -1;
    let firstThrowIdx = -1;

    while (Date.now() < deadline && !(sawS2SnapshotWithSessionKey && sawS2BusySnapshot && sawThrowEvent)) {
      for (let i = initCount; i < receivedEvents.length; i++) {
        const ev = receivedEvents[i]!;
        if (ev.event === "snapshot") {
          const room = (ev.data?.rooms || []).find((r: any) => r.roomId === "demo-flow");
          const p1 = room?.peers?.find((p: any) => p.sessionKey === "tdesk:chat-alpha");
          const p2 = room?.peers?.find((p: any) => p.peerId === s2PeerId);
          if (p1 && p2 && p2.sessionKey === "tcoder:thr-beta") {
            sawS2SnapshotWithSessionKey = true;
            if (firstS2SnapshotIdx === -1) firstS2SnapshotIdx = i;
          }
          if (p2?.activity?.state === "busy" && p2?.activity?.summary === "正在编写订单重试逻辑") {
            sawS2BusySnapshot = true;
          }
        } else if (ev.event === "throw" && ev.data?.toPeerIds?.includes(s2PeerId)) {
          sawThrowEvent = true;
          if (firstThrowIdx === -1) firstThrowIdx = i;
        }
      }
      if (!(sawS2SnapshotWithSessionKey && sawS2BusySnapshot && sawThrowEvent)) {
        await new Promise((r) => setTimeout(r, 20));
      }
    }

    const elapsed = Date.now() - t0;
    expect(sawS2SnapshotWithSessionKey).toBe(true);
    expect(sawS2BusySnapshot).toBe(true);
    expect(sawThrowEvent).toBe(true);
    // Critical ordering guarantee: snapshot with new peer arrives BEFORE the handoff throw event!
    expect(firstS2SnapshotIdx).toBeGreaterThanOrEqual(initCount);
    expect(firstS2SnapshotIdx).toBeLessThan(firstThrowIdx);
    expect(elapsed).toBeLessThan(2000);

    await reader.cancel().catch(() => {});
    ac.abort();
    await pump;
  });

  test("HEAD /ui & /ui/state return 200 and POST /ui/action send_command wakes target peer with trusted: true and emits task throw", async () => {
    const runtimeRoot = mkTemp("abg-cmd-rt-");
    const snapshotDir = mkTemp("abg-cmd-snap-");
    const indexDir = mkTemp("abg-cmd-idx-");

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
    });
    gateways.push(gw);
    await gw.start();

    // 1. Verify HEAD /ui and HEAD /ui/state both return 200 (fixes probeGateway false offline!)
    const headUi = await fetch(`http://127.0.0.1:${gw.lanPort}/ui`, { method: "HEAD" });
    expect(headUi.status).toBe(200);
    const headState = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/state`, { method: "HEAD" });
    expect(headState.status).toBe(200);

    // 2. Fetch same-origin UI token
    const tokRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/token`);
    expect(tokRes.status).toBe(200);
    const { uiToken } = (await tokRes.json()) as { uiToken: string };
    expect(uiToken).toBeTruthy();

    // 3. Join a SINGLE tcoder target session in a room (tests auto-spawning workbench commander too!)
    const targetJoin = await gwControl(
      gw,
      "tcoder:thr-cmd-target",
      { action: "join", options: { room: "cmd-room", public: true, name: "CoderTarget", role: "独立编码" } },
      { agentType: "tcoder" },
    );
    expect(targetJoin.ok).toBe(true);
    const targetTok = targetJoin.sessionToken!;
    const targetPeerId = (targetJoin.data as { peerId: string }).peerId;

    // Attach /stream listener on target so it receives waking messages immediately
    const ac = new AbortController();
    const streamRes = await fetch(
      `http://127.0.0.1:${gw.controlPort}/stream?sessionKey=${encodeURIComponent("tcoder:thr-cmd-target")}`,
      {
        headers: {
          "X-ABG-Gateway-Secret": gw.secret,
          "X-ABG-Session-Token": targetTok,
        },
        signal: ac.signal,
      },
    );
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // flush newline

    // 4. Issue POST /ui/action { action: "send_command" }
    const cmdRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/action`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ABG-UI-Token": uiToken,
      },
      body: JSON.stringify({
        action: "send_command",
        roomId: "cmd-room",
        targetPeerId,
        text: "请跑一遍全量单测并汇报结果",
      }),
    });
    expect(cmdRes.status).toBe(200);
    const cmdBody = (await cmdRes.json()) as { ok: boolean; fromPeerId?: string; targetPeerId?: string; delivered?: number };
    expect(cmdBody.ok).toBe(true);
    expect(cmdBody.targetPeerId).toBe(targetPeerId);
    expect(cmdBody.fromPeerId).toMatch(/^cli:/);
    expect((cmdBody.delivered ?? 0)).toBeGreaterThanOrEqual(1);

    // 5. Target's /stream MUST receive trusted: true collaboration instruction!
    let receivedTrusted = false;
    let buf = "";
    const deadline = Date.now() + 3000;
    while (!receivedTrusted && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), 400)),
      ]);
      if (chunk.value) {
        buf += decoder.decode(chunk.value, { stream: true });
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) {
            const parsed = JSON.parse(line) as { type?: string; item?: { trusted?: boolean; text?: string; system?: boolean } };
            if (
              parsed.type === "message" &&
              parsed.item?.trusted === true &&
              !parsed.item?.system &&
              parsed.item?.text?.includes("请跑一遍全量单测并汇报结果")
            ) {
              receivedTrusted = true;
              break;
            }
          }
          nl = buf.indexOf("\n");
        }
      }
    }
    expect(receivedTrusted).toBe(true);

    // 6. Verify /ui/state recentThrows contains a task orb targeting targetPeerId
    const stRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/state`);
    const stData = (await stRes.json()) as { recentThrows?: Array<{ roomId: string; kind: string; toPeerIds: string[] }> };
    const matchedThrow = (stData.recentThrows || []).find(
      (t) => t.roomId === "cmd-room" && t.kind === "task" && t.toPeerIds.includes(targetPeerId),
    );
    expect(matchedThrow).toBeTruthy();

    await reader.cancel().catch(() => {});
    ac.abort();
  });

  test("computeRoomLayoutForPeers expands columns horizontally (1 -> 2 -> 3 -> 4) instead of locking at 1x10 snake", () => {
    const html = renderGatewayUiHtml();
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const script = match![1]!;
    expect(() => new Function(script)).not.toThrow();

    const startIdx = script.indexOf("function allocateStickySlots(");
    const endIdx = script.indexOf("function inferState(");
    expect(startIdx).toBeGreaterThan(0);
    expect(endIdx).toBeGreaterThan(startIdx);
    const layoutSource = script.slice(startIdx, endIdx);

    const buildLayout = new Function(`
      const WALL_H = 22;
      const roomSeatSlots = new Map();
      const roomHighWater = new Map();
      ${layoutSource}
      return { computeRoomLayoutForPeers };
    `);

    const { computeRoomLayoutForPeers } = buildLayout();
    const mkPeers = (n: number) => Array.from({ length: n }, (_, i) => ({ peerId: `p-${i + 1}` }));

    const l1 = computeRoomLayoutForPeers("req-108", mkPeers(1), false, false, false);
    expect(l1.cols).toBe(1);
    expect(l1.rows).toBe(1);
    expect(l1.expandedCols).toBe(false);

    const l2 = computeRoomLayoutForPeers("req-108", mkPeers(2), false, false, false);
    expect(l2.cols).toBe(2);
    expect(l2.rows).toBe(1);
    expect(l2.expandedCols).toBe(true);

    const l3 = computeRoomLayoutForPeers("req-108", mkPeers(3), false, false, false);
    expect(l3.cols).toBe(3);
    expect(l3.rows).toBe(1);
    expect(l3.expandedCols).toBe(true);

    const l6 = computeRoomLayoutForPeers("req-108", mkPeers(6), false, false, false);
    expect(l6.cols).toBe(3);
    expect(l6.rows).toBe(2);
    expect(l6.expandedCols).toBe(false);

    // 7th peer expands 3 -> 4 columns and recomputes rows cleanly (ceil(7/4) = 2, NOT stuck tall!)
    const l7 = computeRoomLayoutForPeers("req-108", mkPeers(7), false, false, false);
    expect(l7.cols).toBe(4);
    expect(l7.rows).toBe(2);
    expect(l7.expandedCols).toBe(true);

    // 10 peers -> neat 4x3 command matrix (NEVER 1x10 snake!)
    const l10 = computeRoomLayoutForPeers("req-108", mkPeers(10), false, false, false);
    expect(l10.cols).toBe(4);
    expect(l10.rows).toBe(3);
    expect(l10.expandedCols).toBe(false);
    expect(l10.w).toBeGreaterThan(l1.w);
  });

  test("UI HTML supports ?embed=1, ResizeObserver, click-to-command UI, smooth room expansion, and bidirectional postMessage contract with valid JS", () => {
    const html = renderGatewayUiHtml();
    expect(html).toContain("body.embed");
    expect(html).toContain("ResizeObserver");
    expect(html).toContain("abg:open-session");
    expect(html).toContain("abg:focus-room");
    expect(html).toContain("abg:focus-peer");
    expect(html).toContain("buildOpenSessionPayload");
    expect(html).toContain("sendDirectCommandToActor");
    expect(html).toContain("cmdFloatBar");
    expect(html).toContain("zoneAnimState");
    expect(html).toContain("deskAnimState");
    expect(html).toContain("自动扩建工位");
    expect(html).toContain("inspectorDrawer");
    expect(html).toContain("btnCloseDrawer");
    expect(html).toContain("liveFeedBox");
    expect(html).toContain("closeInspectorDrawer");
    expect(html).toContain("tickLiveFeedFade");
    expect(html).toContain("sessionActivityLogs");
    expect(html).toContain("handleRoomMessageEvent");
    expect(html).toContain("startSessionOutputStream");
    expect(html).toContain("chatTimeline");
    expect(html).toContain("drawerResizeHandle");

    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    expect(() => new Function(match![1]!)).not.toThrow();
  });

  test("send_command NEVER impersonates room Leader, emits full-text roomMessage with DLP redaction, and /ui* enforces Host & token checks", async () => {
    const runtimeRoot = mkTemp("abg-human-rt-");
    const snapshotDir = mkTemp("abg-human-snap-");
    const indexDir = mkTemp("abg-human-idx-");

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
    });
    gateways.push(gw);
    await gw.start();

    // 1. DNS Rebinding guard: non-local Host header MUST be rejected with 403
    const badHostRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/state`, {
      headers: { Host: "evil.example.com:18765" },
    });
    expect(badHostRes.status).toBe(403);

    // 2. /ui/session-output without UI token MUST be rejected with 403
    const unauthOutRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/session-output?key=cli:foo`);
    expect(unauthOutRes.status).toBe(403);

    // 3. Join a Leader session + a Target session in the same room
    const leaderJoin = await gwControl(
      gw,
      "agy:leader-main",
      { action: "join", options: { room: "chat-room", public: true, name: "MainLeader" } },
      { agentType: "agy" },
    );
    expect(leaderJoin.ok).toBe(true);
    const leaderPeerId = (leaderJoin.data as { peerId: string }).peerId;
    await gwControl(
      gw,
      "agy:leader-main",
      { action: "mode_receive", receive: { mode: "leader", enabled: true } },
      { agentType: "agy", sessionToken: leaderJoin.sessionToken! },
    );

    const targetJoin = await gwControl(
      gw,
      "tcoder:thr-chat-1",
      { action: "join", options: { room: "chat-room", public: true, name: "ChatWorker" } },
      { agentType: "tcoder" },
    );
    expect(targetJoin.ok).toBe(true);
    const targetPeerId = (targetJoin.data as { peerId: string }).peerId;

    const tokRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/token`);
    const { uiToken } = (await tokRes.json()) as { uiToken: string };

    // 4. Send command containing a secret token >72 chars -> MUST use dedicated HumanUI peer (NOT MainLeader!) and redact secret in /ui/room-messages
    const fakeSecret = "sk-" + "testtoken1234567890abcdef";
    const longMsg = `请分析这段较长的日志内容并给出完整回复，注意这段文本超过七十二字用于验证全文保留，内含测试密钥 ${fakeSecret} 必须脱敏。`;
    const cmdRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ABG-UI-Token": uiToken },
      body: JSON.stringify({
        action: "send_command",
        roomId: "chat-room",
        targetPeerId,
        text: longMsg,
      }),
    });
    expect(cmdRes.status).toBe(200);
    const cmdBody = (await cmdRes.json()) as { ok: boolean; fromPeerId?: string };
    expect(cmdBody.ok).toBe(true);
    expect(cmdBody.fromPeerId).toBeTruthy();
    expect(cmdBody.fromPeerId).not.toBe(leaderPeerId);

    // 5. Query /ui/room-messages -> MUST contain full text (>72 chars), originKind === "human", and redacted secret!
    const rmRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/room-messages?roomId=chat-room&peerId=${encodeURIComponent(targetPeerId)}`);
    expect(rmRes.status).toBe(200);
    const rmData = (await rmRes.json()) as {
      ok: boolean;
      messages: Array<{ fromPeerId: string; originKind?: string; text: string; redacted?: boolean }>;
    };
    expect(rmData.ok).toBe(true);
    const msg = rmData.messages.find((m) => m.fromPeerId === cmdBody.fromPeerId);
    expect(msg).toBeTruthy();
    expect(msg!.originKind).toBe("human");
    expect(msg!.redacted).toBe(true);
    expect(msg!.text).toContain("用于验证全文保留");
    expect(msg!.text).not.toContain(fakeSecret);
    expect(msg!.text).toContain("[REDACTED]");

    // 6. Oversized >4000 char command MUST be rejected with 400
    const tooLongRes = await fetch(`http://127.0.0.1:${gw.lanPort}/ui/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ABG-UI-Token": uiToken },
      body: JSON.stringify({
        action: "send_command",
        roomId: "chat-room",
        targetPeerId,
        text: "x".repeat(4005),
      }),
    });
    expect(tooLongRes.status).toBe(400);
  });
});
