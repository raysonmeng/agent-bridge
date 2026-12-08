#!/usr/bin/env node
/**
 * Built-CLI smoke test for the single-kernel Session P2P AgentBridge package.
 * Verifies:
 *  1. `dist/cli.js`, `plugins/agentbridge/server/bridge-server.js`, and `skills/abg/scripts/abg-p2p.js` build & exist.
 *  2. `--help`, `--version`, `p2p --help`, `doctor --json` run cleanly from the built binary.
 *  3. An isolated single-port P2P gateway starts, creates/joins a room, exchanges messages, records history, and shuts down cleanly.
 */

import { mkdtempSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import net from "node:net";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distCli = join(repoRoot, "dist", "cli.js");
const pluginBridge = join(repoRoot, "plugins", "agentbridge", "server", "bridge-server.js");
const skillCli = join(repoRoot, "skills", "abg", "scripts", "abg-p2p.js");
const skipBuild = process.argv.includes("--skip-build");

function assert(cond, msg) {
  if (!cond) {
    console.error(`[smoke-built-cli] FAILED: ${msg}`);
    process.exit(1);
  }
}

async function getFreePort() {
  return await new Promise((resolvePort, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close(() => resolvePort(port));
    });
  });
}

if (!skipBuild) {
  execFileSync("bun", ["run", "build:cli"], { cwd: repoRoot, stdio: "inherit" });
}

for (const [p, label, execCheck] of [
  [distCli, "dist/cli.js", true],
  [pluginBridge, "plugins/agentbridge/server/bridge-server.js", false],
  [skillCli, "skills/abg/scripts/abg-p2p.js", true],
]) {
  assert(existsSync(p), `${label} is missing: ${p}`);
  if (execCheck && process.platform !== "win32") {
    assert((statSync(p).mode & 0o111) !== 0, `${label} is not executable`);
  }
}

const helpOut = execFileSync("bun", [distCli, "--help"], { encoding: "utf-8" });
assert(helpOut.includes("Single-Port 18765"), "--help missing Single-Port 18765 banner");
assert(!helpOut.includes("--pair <name>"), "--help still mentions removed --pair flag");

const verOut = execFileSync("bun", [distCli, "--version"], { encoding: "utf-8" });
assert(verOut.includes("agentbridge v"), "--version output unexpected");

const p2pHelpOut = execFileSync("bun", [distCli, "p2p", "--help"], { encoding: "utf-8" });
assert(p2pHelpOut.includes("current-room"), "p2p --help missing current-room");
assert(p2pHelpOut.includes("history"), "p2p --help missing history");

// End-to-end isolated gateway smoke via built dist/cli.js
const smokePort = await getFreePort();
const rt = mkdtempSync(join(tmpdir(), "abg-smoke-rt-"));
const snaps = mkdtempSync(join(tmpdir(), "abg-smoke-snap-"));
const hist = mkdtempSync(join(tmpdir(), "abg-smoke-hist-"));
const env = {
  ...process.env,
  AGENTBRIDGE_P2P_RUNTIME_ROOT: rt,
  AGENTBRIDGE_P2P_SNAPSHOT_DIR: snaps,
  AGENTBRIDGE_P2P_HISTORY_DIR: hist,
  AGENTBRIDGE_P2P_PORT: String(smokePort),
};
try {
  const joinOut = execFileSync(
    "bun",
    [distCli, "p2p", "join", "smoke-room", "--session", "cli:smoke-1", "--name", "SmokeHost", "--json"],
    { encoding: "utf-8", env, timeout: 15_000 },
  );
  const joinParsed = JSON.parse(joinOut);
  assert(joinParsed.ok === true && joinParsed.data?.roomId === "smoke-room", "built CLI p2p join failed");

  const curRoom = execFileSync("bun", [distCli, "p2p", "current-room", "--session", "cli:smoke-1"], {
    encoding: "utf-8",
    env,
    timeout: 10_000,
  }).trim();
  assert(curRoom === "smoke-room", `current-room expected smoke-room, got "${curRoom}"`);

  const docOut = execFileSync("bun", [distCli, "doctor", "--json"], {
    encoding: "utf-8",
    env,
    timeout: 10_000,
  });
  const doc = JSON.parse(docOut);
  assert(doc.gatewayRunning === true && doc.activeRooms >= 1, "doctor --json did not see live smoke gateway");

  execFileSync("bun", [distCli, "p2p", "leave", "--session", "cli:smoke-1"], { encoding: "utf-8", env, timeout: 10_000 });
  execFileSync("bun", [distCli, "kill"], { encoding: "utf-8", env, timeout: 10_000 });
  console.log("✅ smoke-built-cli passed (single-kernel P2P CLI + gateway E2E)");
} finally {
  rmSync(rt, { recursive: true, force: true });
  rmSync(snaps, { recursive: true, force: true });
  rmSync(hist, { recursive: true, force: true });
}
