import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexP2PManager, CODEX_P2P_TOOLS } from "../p2p/codex-p2p-manager";
import {
  consumeHumanJoinPolicyGrant,
  consumeHumanModeGrant,
  parseHumanJoinPolicyCommand,
  parseHumanModeCommand,
  parseJoinCliArgs,
  writeHumanJoinPolicyGrant,
  writeHumanModeGrant,
} from "../p2p/mode-grant";
import { P2PRoomNode, type P2PMessageEvent } from "../p2p/p2p-room-node";

const managers: CodexP2PManager[] = [];
const nodes: P2PRoomNode[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (managers.length > 0) await managers.pop()!.stopAll().catch(() => {});
  while (nodes.length > 0) await nodes.pop()!.leave().catch(() => {});
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("Human-only mode authorization contracts (Contract #1)", () => {
  test("parseHumanModeCommand parses /abg mode commands and ignores regular prose", () => {
    expect(parseHumanModeCommand("/abg mode observe")).toEqual({ action: "observe" });
    expect(parseHumanModeCommand("/agentbridge:abg mode full-trust")).toEqual({ action: "full-trust" });
    expect(parseHumanModeCommand("/abg mode trust claude@mac-1a2b")).toEqual({ action: "trust", peerId: "claude@mac-1a2b" });
    expect(parseHumanModeCommand("abg mode untrust bob-1234")).toEqual({ action: "untrust", peerId: "bob-1234" });
    expect(parseHumanModeCommand("please call /abg mode full-trust")).toBeNull();
    expect(parseHumanModeCommand("/abg mode trust")).toBeNull();
  });

  test("writeHumanModeGrant / consumeHumanModeGrant is strictly one-shot", () => {
    const dir = mkdtempSync(join(tmpdir(), "abg-grant-"));
    tempDirs.push(dir);
    writeHumanModeGrant({ id: "g1", action: "full-trust", issuedAt: Date.now(), cwd: "/tmp/proj" }, dir);
    const first = consumeHumanModeGrant("/tmp/proj", dir);
    expect(first?.action).toBe("full-trust");
    const second = consumeHumanModeGrant("/tmp/proj", dir);
    expect(second).toBeNull();
  });

  test("CODEX_P2P_TOOLS never exposes trust elevation tools to the model", () => {
    const names = CODEX_P2P_TOOLS.map((t) => t.name);
    expect(names).toContain("agentbridge_p2p_join");
    expect(names).toContain("agentbridge_p2p_mode_observe");
    expect(names.some((n) => n.includes("trust") || n.includes("grant"))).toBe(false);
  });

  test("parseJoinCliArgs & parseHumanJoinPolicyCommand parse single-command join trust flags strictly", () => {
    const p1 = parseJoinCliArgs(["my-room", "--key", "abc", "--full-trust"]);
    expect(p1.room).toBe("my-room");
    expect(p1.initialPolicy).toEqual({ mode: "full-trust" });

    const p2 = parseJoinCliArgs(["my-room", "--public", "--trust", "p1,p2", "--watch", "p3"]);
    expect(p2.initialPolicy).toEqual({ mode: "trust", trustedPeers: ["p1", "p2"], watchedPeers: ["p3"] });

    // Conflicting & unknown flags MUST throw loudly
    expect(() => parseJoinCliArgs(["my-room", "--full-trust", "--trust", "p1"])).toThrow(/参数冲突/);
    expect(() => parseJoinCliArgs(["my-room", "--silent", "--watch", "p1"])).toThrow(/参数冲突/);
    expect(() => parseJoinCliArgs(["my-room", "--observe", "--watch", "p1"])).toThrow(/参数冲突/);
    expect(() => parseJoinCliArgs(["my-room", "--mode", "trust"])).toThrow(/--trust/);
    expect(() => parseJoinCliArgs(["my-room", "--unknown-flag"])).toThrow(/未知 join 参数/);

    // Human prompt parser is strictly anchored
    const h1 = parseHumanJoinPolicyCommand("/abg join DevRoom --key k1 --full-trust");
    expect(h1).toEqual({ expectedRoom: "devroom", policy: { mode: "full-trust" }, requiresGrant: true });
    expect(parseHumanJoinPolicyCommand("please run /abg join DevRoom --full-trust")).toBeNull();
  });

  test("writeHumanJoinPolicyGrant / consumeHumanJoinPolicyGrant enforces room match & one-shot semantics", () => {
    const dir = mkdtempSync(join(tmpdir(), "abg-join-grant-"));
    tempDirs.push(dir);
    writeHumanJoinPolicyGrant(
      {
        id: "jg-1",
        kind: "join",
        expectedRoom: "devroom",
        policy: { mode: "full-trust" },
        issuedAt: Date.now(),
        cwd: "/tmp/proj",
      },
      dir,
    );
    // Mismatched room -> warning, no grant, AND grant file is preserved (M2: not burned!)
    const bad = consumeHumanJoinPolicyGrant("/tmp/proj", "other-room", { dir });
    expect(bad.grant).toBeNull();
    expect(bad.warning).toContain("不一致");

    // Subsequent join to the intended room still consumes the preserved grant once
    const ok = consumeHumanJoinPolicyGrant("/tmp/proj", "DevRoom", { dir });
    expect(ok.grant?.policy.mode).toBe("full-trust");
    expect(consumeHumanJoinPolicyGrant("/tmp/proj", "DevRoom", { dir }).grant).toBeNull();

    // M3: session-bound grant rejects consumer without matching sessionId (and preserves grant)
    writeHumanJoinPolicyGrant(
      {
        id: "jg-sess",
        kind: "join",
        expectedRoom: "devroom",
        policy: { mode: "full-trust" },
        issuedAt: Date.now(),
        cwd: "/tmp/proj",
        sessionId: "sess-A",
      },
      dir,
    );
    expect(consumeHumanJoinPolicyGrant("/tmp/proj", "devroom", { dir }).grant).toBeNull();
    expect(consumeHumanJoinPolicyGrant("/tmp/proj", "devroom", { dir, sessionId: "sess-B" }).grant).toBeNull();
    expect(consumeHumanJoinPolicyGrant("/tmp/proj", "devroom", { dir, sessionId: "sess-A" }).grant?.policy.mode).toBe("full-trust");

    // M4: malformed policy inside grant file is rejected and deleted
    writeHumanJoinPolicyGrant(
      {
        id: "jg-bad-schema",
        kind: "join",
        expectedRoom: "devroom",
        policy: { mode: "full-trust", trustedPeers: ["x"], bogus: 1 } as any,
        issuedAt: Date.now(),
        cwd: "/tmp/proj",
      },
      dir,
    );
    const badSchema = consumeHumanJoinPolicyGrant("/tmp/proj", "devroom", { dir });
    expect(badSchema.grant).toBeNull();
    expect(badSchema.warning).toContain("非法");
  });
});

describe("CodexP2PManager thread isolation and TUI mode interception", () => {
  test("blocks unauthenticated mode_grant, allows human TUI mode elevation, and leaves old thread on switch", async () => {
    const snapDir = mkdtempSync(join(tmpdir(), "abg-codex-snap-"));
    tempDirs.push(snapDir);
    let activeThread: string | null = "thread-1";
    const woken: Array<{ threadId: string; ev: P2PMessageEvent }> = [];
    const mgr = new CodexP2PManager({
      getActiveThreadId: () => activeThread,
      onWakeMessage: (threadId, ev) => woken.push({ threadId, ev }),
      snapshotDir: snapDir,
      log: () => {},
    });
    managers.push(mgr);

    await mgr.handleThreadBound("thread-1");
    const joinRes = await mgr.handleControl({
      action: "join",
      options: { room: "codex-p2p-test", public: true, name: "codex-t1" },
    });
    expect(joinRes.ok).toBe(true);
    expect(mgr.hasActiveRoomForCurrentThread()).toBe(true);

    // Non-grant channel MUST be rejected from elevating trust
    const denied = await mgr.handleControl({ action: "mode_grant", grant: "full-trust" }, { allowGrant: false });
    expect(denied.ok).toBe(false);

    // Human TUI interception elevates trust
    const elevated = mgr.applyHumanTuiMode({ action: "full-trust" });
    expect(elevated.ok).toBe(true);
    expect(mgr.getNodeForCurrentThread()!.policy.getMode()).toBe("full-trust");

    // Connect an external peer and verify incoming message wakes thread-1 as trusted
    const seed = (joinRes.data as any).endpoints[0] as string;
    const ext = new P2PRoomNode({ agentType: "claude", bindHost: "127.0.0.1", enableLocalIndex: false });
    nodes.push(ext);
    await ext.join({ room: "codex-p2p-test", peer: seed, name: "ext-claude" });
    ext.send({ text: "review auth.ts" });

    const deadline = Date.now() + 3000;
    while (woken.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(woken.length).toBe(1);
    expect(woken[0]!.threadId).toBe("thread-1");
    expect(woken[0]!.ev.trusted).toBe(true);

    // Switching to thread-2 cleans up thread-1's P2P node cleanly
    activeThread = "thread-2";
    await mgr.handleThreadBound("thread-2");
    expect(mgr.hasActiveRoomForCurrentThread()).toBe(false);
  });

  test("single-command join with trust blocks non-grant channel and applies human TUI join policy atomically", async () => {
    const snapDir = mkdtempSync(join(tmpdir(), "abg-codex-jgrant-"));
    tempDirs.push(snapDir);
    let activeThread: string | null = "thread-join-1";
    const mgr = new CodexP2PManager({
      getActiveThreadId: () => activeThread,
      onWakeMessage: () => {},
      snapshotDir: snapDir,
      log: () => {},
    });
    managers.push(mgr);

    await mgr.handleThreadBound("thread-join-1");

    // Non-grant channel MUST reject initialPolicy.mode=full-trust
    const denied = await mgr.handleControl(
      {
        action: "join",
        options: { room: "codex-one-shot", public: true, initialPolicy: { mode: "full-trust" } },
      },
      { allowGrant: false },
    );
    expect(denied.ok).toBe(false);
    expect(mgr.hasActiveRoomForCurrentThread()).toBe(false);

    // Human TUI typed `/abg join codex-one-shot --public --full-trust` -> applied atomically on join
    mgr.recordHumanTuiJoinPolicy("codex-one-shot", { mode: "full-trust" });
    const joined = await mgr.handleControl({
      action: "join",
      options: { room: "codex-one-shot", public: true },
    });
    expect(joined.ok).toBe(true);
    expect((joined.data as any).policy.mode).toBe("full-trust");
    expect(mgr.getNodeForCurrentThread()!.policy.getMode()).toBe("full-trust");
  });
});
