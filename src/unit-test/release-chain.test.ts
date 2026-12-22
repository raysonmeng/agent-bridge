import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_VERSION } from "../contract-version";

const ROOT = process.cwd();

describe("contract version single source", () => {
  test("build-bundles extracts the same value src/contract-version.ts exports", () => {
    // Locks the two consumers of the single source against each other: the
    // TS import (source-mode fallback) and the build script's regex extract.
    const buildScript = readFileSync(join(ROOT, "scripts/build-bundles.mjs"), "utf-8");
    expect(buildScript).toContain("src/contract-version.ts");
    expect(buildScript).not.toMatch(/const CONTRACT_VERSION = \d+;/);

    const source = readFileSync(join(ROOT, "src/contract-version.ts"), "utf-8");
    const match = source.match(/export const CONTRACT_VERSION = (\d+);/);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBe(CONTRACT_VERSION);
  });
});

describe("bundle-commit shared extractor", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { extractBuildCommit, trackedBundleCommit } = require(join(ROOT, "scripts/bundle-commit.cjs"));

  test("extracts the stamp from bundle text and tolerates absence", () => {
    expect(extractBuildCommit('commit: defineString("abc1234", "source")')).toBe("abc1234");
    expect(extractBuildCommit("no stamp here")).toBeNull();
    expect(extractBuildCommit(null)).toBeNull();
  });

  test("tracked daemon bundle carries an extractable stamp", () => {
    // The release bump rebuild and smoke-pack both depend on this; if the
    // bundle format ever changes the stamp shape, this fails loudly instead
    // of the release chain silently regressing to dirty-tree rebuilds.
    expect(trackedBundleCommit()).toMatch(/^[0-9a-f]{7,40}$/);
  });
});

describe("release chain rebuilds plugin bundles on version bump", () => {
  test("release.sh bumps bundles with the pinned commit stamp and commits them", () => {
    const script = readFileSync(join(ROOT, "scripts/release.sh"), "utf-8");
    expect(script).toContain("AGENTBRIDGE_BUILD_COMMIT_OVERRIDE=");
    expect(script).toContain("bundle-commit.cjs");
    // Per-file assertions (not one concatenated substring) so reformatting
    // the git-add line cannot silently drop a bundle from the bump commit.
    const gitAdd = script.slice(script.indexOf("git add"));
    expect(gitAdd).toContain("plugins/agentbridge/server/bridge-server.js");
  });

  test("release-on-merge workflow does the same", () => {
    const wf = readFileSync(join(ROOT, ".github/workflows/release-on-merge.yml"), "utf-8");
    expect(wf).toContain("AGENTBRIDGE_BUILD_COMMIT_OVERRIDE=");
    expect(wf).toContain("bundle-commit.cjs");
    expect(wf).toContain("plugins/agentbridge/server/bridge-server.js");
  });
});

describe("postinstall hardening", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const {
    skipPluginRegistration,
    isDirOnPath,
    ensureGlobalBinOnShellPath,
  } = require(join(ROOT, "scripts/postinstall.cjs"));

  test("AGENTBRIDGE_POSTINSTALL_PLUGIN=0 opts out of plugin registration", () => {
    expect(skipPluginRegistration({ AGENTBRIDGE_POSTINSTALL_PLUGIN: "0" })).toBe(true);
    expect(skipPluginRegistration({ AGENTBRIDGE_POSTINSTALL_PLUGIN: "1" })).toBe(false);
    expect(skipPluginRegistration({})).toBe(false);
  });

  test("every external command in postinstall carries a timeout", () => {
    const script = readFileSync(join(ROOT, "scripts/postinstall.cjs"), "utf-8");
    const calls = script.match(/execFileSync\([^;]+?\)/gs) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const call of calls) {
      expect(call).toContain("timeout");
    }
  });

  test("ensureGlobalBinOnShellPath adds missing global bin dir idempotently and skips when already on PATH", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const fakeHome = mkdtempSync(join(tmpdir(), "abg-path-test-"));
    try {
      const zshrc = join(fakeHome, ".zshrc");
      writeFileSync(zshrc, "# existing\nexport FOO=1\n", "utf-8");

      expect(isDirOnPath("/opt/custom/bin", "/usr/bin:/opt/custom/bin:/bin", "darwin")).toBe(true);
      expect(isDirOnPath("/opt/custom/bin", "/usr/bin:/bin", "darwin")).toBe(false);

      const skipped = ensureGlobalBinOnShellPath({
        home: fakeHome,
        binDir: "/opt/custom/bin",
        env: { PATH: "/usr/bin:/opt/custom/bin" },
        platform: "darwin",
      });
      expect(skipped.alreadyOnPath).toBe(true);
      expect(skipped.added).toBe(false);

      const r1 = ensureGlobalBinOnShellPath({
        home: fakeHome,
        binDir: "/opt/custom/bin",
        env: { PATH: "/usr/bin:/bin" },
        platform: "darwin",
      });
      const r2 = ensureGlobalBinOnShellPath({
        home: fakeHome,
        binDir: "/opt/custom/bin",
        env: { PATH: "/usr/bin:/bin" },
        platform: "darwin",
      });
      expect(r1.added).toBe(true);
      expect(r2.added).toBe(true);
      const out = readFileSync(zshrc, "utf-8");
      expect(out.match(/# >>> agentbridge PATH >>>/g)?.length).toBe(1);
      expect(out).toContain('export PATH="/opt/custom/bin:$PATH"');
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

describe("headless / remote SSH UI detection", () => {
  test("detects headless Linux and SSH sessions and prints SSH port-forward hint", async () => {
    const { isHeadlessOrRemoteSsh, formatSshTunnelHint } = await import("../cli/ui");
    expect(isHeadlessOrRemoteSsh("linux", {})).toBe(true);
    expect(isHeadlessOrRemoteSsh("linux", { DISPLAY: ":0" })).toBe(false);
    expect(isHeadlessOrRemoteSsh("linux", { DISPLAY: ":0", SSH_CONNECTION: "1.2.3.4 22 5.6.7.8 54321" })).toBe(true);
    expect(isHeadlessOrRemoteSsh("darwin", {})).toBe(false);
    expect(isHeadlessOrRemoteSsh("darwin", { SSH_TTY: "/dev/pts/0" })).toBe(true);

    const hint = formatSshTunnelHint(18765);
    expect(hint).toContain("ssh -L 18766:127.0.0.1:18765");
    expect(hint).toContain("http://127.0.0.1:18766/ui");
  });
});

describe("smoke-pack stays side-effect-free on tracked bundles", () => {
  test("plugin rebuild is pinned to the tracked commit stamp", () => {
    const script = readFileSync(join(ROOT, "scripts/smoke-pack.mjs"), "utf-8");
    expect(script).toContain("trackedBundleCommit");
    expect(script).toContain("AGENTBRIDGE_BUILD_COMMIT_OVERRIDE");
  });
});
