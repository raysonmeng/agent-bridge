import { describe, expect, test } from "bun:test";
import { renderGatewayUiHtml } from "../p2p/ui-html";

describe("UI pathfinding & seated-peer anti-stuck regression", () => {
  test("planRoomPath routes around seated peers and desks without cutting through another peer's seat", () => {
    const html = renderGatewayUiHtml();
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const script = match![1]!;
    expect(() => new Function(script)).not.toThrow();

    // Extract the pure geometry/pathfinding helpers directly from the served UI script
    const startIdx = script.indexOf("function isPointInsideDesk(");
    const endIdx = script.indexOf("function pickWalkablePoint(");
    expect(startIdx).toBeGreaterThan(0);
    expect(endIdx).toBeGreaterThan(startIdx);
    const pathingSource = script.slice(startIdx, endIdx);

    const buildHarness = new Function(
      "actors",
      `
      const ACTOR_RADIUS = 12;
      const DESK_HALF_W = 28;
      const DESK_HALF_H = 16;
      const curfewMode = false;
      ${pathingSource}
      return { isPointInsideDesk, lineClearInZone, planRoomPath, resolveActorStaticCollisions };
    `,
    );

    // Construct a realistic 3x2 room layout matching computeRoomLayoutForPeers (deskStepX=116, deskStepY=98)
    const desks = [
      { x: 100, y: 100 }, // row 0 col 0 (peer A's desk)
      { x: 216, y: 100 }, // row 0 col 1 (seated blocker B's desk)
      { x: 332, y: 100 }, // row 0 col 2
      { x: 100, y: 198 }, // row 1 col 0
      { x: 216, y: 198 }, // row 1 col 1 (seated blocker C's desk right behind B!)
      { x: 332, y: 198 }, // row 1 col 2
    ];
    const zone = {
      id: "room:test",
      x: 20,
      y: 20,
      w: 410,
      h: 320,
      floorY: 42,
      desks,
      visitorArea: null,
    };

    const walker = {
      id: "walker",
      zoneId: zone.id,
      zone,
      trust: "local",
      desk: desks[0],
      state: "idle",
      idleMode: "slack",
      headingToDeskTimer: 0,
      moving: true,
      inCorridor: false,
      x: 332,
      y: 132, // right side, trying to walk back to own seat (100, 130) past seated B (216, 130) & desk behind
      homeX: 100,
      homeY: 130,
    };

    const seatedB = {
      id: "seated-b",
      zoneId: zone.id,
      zone,
      trust: "local",
      desk: desks[1],
      state: "busy",
      idleMode: "roam",
      moving: false,
      inCorridor: false,
      x: 216,
      y: 130, // seated right at desk[1]
    };

    const seatedC = {
      id: "seated-c",
      zoneId: zone.id,
      zone,
      trust: "local",
      desk: desks[4],
      state: "idle",
      idleMode: "slack",
      moving: false,
      inCorridor: false,
      x: 216,
      y: 228, // seated right at desk[4]
    };

    const { planRoomPath } = buildHarness([walker, seatedB, seatedC]);
    const path = planRoomPath(zone, walker.x, walker.y, walker.homeX, walker.homeY, walker);
    expect(Array.isArray(path)).toBe(true);
    expect(path.length).toBeGreaterThan(0);

    // Final waypoint reaches walker's exact home seat
    const last = path[path.length - 1];
    expect(last.x).toBe(walker.homeX);
    expect(last.y).toBe(walker.homeY);

    // Verify NO segment of the planned path clips into seatedB's collision circle (minPairDist = 28)
    let prev = { x: walker.x, y: walker.y };
    for (const wp of path) {
      const steps = Math.max(2, Math.ceil(Math.hypot(wp.x - prev.x, wp.y - prev.y) / 4));
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const px = prev.x + (wp.x - prev.x) * u;
        const py = prev.y + (wp.y - prev.y) * u;
        const dB = Math.hypot(px - seatedB.x, py - seatedB.y);
        expect(dB).toBeGreaterThanOrEqual(24);
      }
      prev = wp;
    }
  });
});
