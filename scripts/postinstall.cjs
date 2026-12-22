#!/usr/bin/env node

/**
 * postinstall: verify Bun, register marketplace, install plugin.
 * Runs after `npm install -g @raysonmeng/agentbridge`.
 *
 * All steps are best-effort — a failure here does not block the npm install.
 * Users can always fall back to `abg init` for manual setup.
 */

const { execFileSync } = require("child_process");
const { existsSync, readFileSync, writeFileSync } = require("fs");
const os = require("os");
const path = require("path");
const { stopRunningAgentBridge } = require("./install-safety.cjs");

const PACKAGE_ROOT = path.resolve(__dirname, "..");
const MARKETPLACE_NAME = "agentbridge";
const PLUGIN_NAME = "agentbridge";
// Every external command gets a hard timeout: postinstall runs inside the
// user's `npm install`, and a hung `claude` CLI (auth prompt, broken update)
// previously hung the whole install with it. Timeouts fall through to the
// existing warn-and-continue paths (`abg init` is always the fallback).
const VERSION_PROBE_TIMEOUT_MS = 10_000;
const PLUGIN_STEP_TIMEOUT_MS = 30_000;

/**
 * Declarative opt-out of the marketplace/plugin registration steps (CI image
 * builds, air-gapped installs) — symmetric with AGENTBRIDGE_POSTINSTALL_STOP.
 */
function skipPluginRegistration(env = process.env) {
  return env.AGENTBRIDGE_POSTINSTALL_PLUGIN === "0";
}

function skipSkillInstall(env = process.env) {
  return env.AGENTBRIDGE_POSTINSTALL_SKILL === "0";
}

function installGlobalSkillBestEffort() {
  if (skipSkillInstall()) return;
  const installer = path.join(PACKAGE_ROOT, "skills", "abg", "scripts", "install.mjs");
  if (!existsSync(installer)) return;
  try {
    execFileSync(process.execPath, [installer], {
      stdio: "pipe",
      timeout: VERSION_PROBE_TIMEOUT_MS,
    });
    console.log(`\x1b[32m✔\x1b[0m AgentBridge: Global \`/abg\` P2P skill installed for Claude Code, Codex, and Antigravity.`);
  } catch {
    console.log(`\x1b[33m⚠\x1b[0m AgentBridge: Global \`/abg\` skill install skipped — run \`abg skill install\` to retry.`);
  }
}
/**
 * Decide whether postinstall should stop ALL running AgentBridge pairs.
 *
 * Stop-the-world is destructive (it kills every running daemon/TUI), so it is
 * gated to INTENTIONAL global self-installs only. The intentional installer
 * (scripts/install-global.mjs) already calls install-safety stop-running
 * directly, so postinstall only needs to react to an explicit global signal.
 *
 * Pure + injectable for unit testing.
 *
 * @param {{ env?: NodeJS.ProcessEnv, hasSourceCli?: boolean }} [opts]
 * @returns {boolean}
 */
function shouldStopRunningDaemons({
  env = process.env,
  hasSourceCli = existsSync(path.join(PACKAGE_ROOT, "src", "cli.ts")),
} = {}) {
  // hasSourceCli is accepted for symmetry/future use; intentionally unused so
  // that a packed (no-src) install no longer triggers stop-the-world on its own.
  void hasSourceCli;
  if (env.AGENTBRIDGE_POSTINSTALL_STOP === "0") return false;
  if (env.AGENTBRIDGE_POSTINSTALL_STOP === "1") return true;
  if (env.npm_config_global === "true") return true;
  if (env.npm_config_location === "global") return true;
  return false;
}

const PATH_BLOCK_START = "# >>> agentbridge PATH >>>";
const PATH_BLOCK_END = "# <<< agentbridge PATH <<<";

function resolveGlobalBinDir({ packageRoot = PACKAGE_ROOT, env = process.env, platform = process.platform } = {}) {
  if (env.npm_config_prefix && env.npm_config_prefix.trim()) {
    const p = env.npm_config_prefix.trim();
    return platform === "win32" ? p : path.join(p, "bin");
  }
  // Standard global layout: <prefix>/lib/node_modules/@raysonmeng/agentbridge -> <prefix>/bin
  const normalized = path.resolve(packageRoot);
  const parts = normalized.split(path.sep);
  const nmIdx = parts.lastIndexOf("node_modules");
  if (nmIdx > 0) {
    const parent = parts.slice(0, nmIdx).join(path.sep) || path.sep;
    if (platform === "win32") return parent;
    const prefix = path.basename(parent) === "lib" ? path.dirname(parent) : parent;
    const candidate = path.join(prefix, "bin");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function isDirOnPath(dir, pathEnv = process.env.PATH || "", platform = process.platform) {
  if (!dir) return true;
  const sep = platform === "win32" ? ";" : ":";
  const norm = (p) => {
    const cleaned = path.resolve(p).replace(/[\\/]+$/, "");
    return platform === "win32" ? cleaned.toLowerCase() : cleaned;
  };
  const target = norm(dir);
  for (const entry of String(pathEnv || "").split(sep)) {
    if (!entry.trim()) continue;
    if (norm(entry.trim()) === target) return true;
  }
  return false;
}

function ensureGlobalBinOnShellPath({
  home = os.homedir(),
  binDir,
  env = process.env,
  platform = process.platform,
} = {}) {
  if (platform === "win32" || !binDir) return { added: false, updatedFiles: [], alreadyOnPath: true };
  if (isDirOnPath(binDir, env.PATH || "", platform)) {
    return { added: false, updatedFiles: [], alreadyOnPath: true };
  }
  const safeDir = binDir.replace(/"/g, '\\"');
  const block = [
    PATH_BLOCK_START,
    `export PATH="${safeDir}:$PATH"`,
    PATH_BLOCK_END,
  ].join("\n");
  const candidates = [path.join(home, ".zshrc"), path.join(home, ".bashrc")];
  const updatedFiles = [];
  for (const rcPath of candidates) {
    if (!existsSync(rcPath)) continue;
    try {
      const content = readFileSync(rcPath, "utf-8");
      let next;
      const s = content.indexOf(PATH_BLOCK_START);
      const e = content.indexOf(PATH_BLOCK_END);
      if (s !== -1 && e !== -1 && e > s) {
        next = content.slice(0, s) + block + content.slice(e + PATH_BLOCK_END.length);
      } else {
        const sep = content.endsWith("\n") ? "\n" : "\n\n";
        next = `${content}${sep}${block}\n`;
      }
      if (next !== content) {
        writeFileSync(rcPath, next, "utf-8");
      }
      updatedFiles.push(rcPath);
    } catch {
      /* ignore */
    }
  }
  return { added: updatedFiles.length > 0, updatedFiles, alreadyOnPath: false };
}

function ensureGlobalBinOnPathBestEffort() {
  if (process.env.AGENTBRIDGE_POSTINSTALL_PATH === "0") return;
  const isGlobal =
    process.env.npm_config_global === "true" ||
    process.env.npm_config_location === "global" ||
    PACKAGE_ROOT.includes(`${path.sep}node_modules${path.sep}`);
  if (!isGlobal) return;
  const binDir = resolveGlobalBinDir();
  if (!binDir) return;
  const res = ensureGlobalBinOnShellPath({ binDir });
  if (res.alreadyOnPath) return;
  const shellRc = res.updatedFiles[0] || "~/.zshrc";
  if (res.added) {
    console.log(
      `\x1b[32m✔\x1b[0m AgentBridge: Added ${binDir} to PATH in ${res.updatedFiles.join(", ")}.`,
    );
    console.log(`  Run \`source ${shellRc}\` (or open a new terminal) if \`abg\` is not found yet.`);
  } else {
    console.log(
      `\x1b[33m⚠\x1b[0m AgentBridge: ${binDir} is not in your current PATH — add \`export PATH="${binDir}:$PATH"\` to your shell profile.`,
    );
  }
}

function runPostinstall() {
  const dryRun = process.argv.includes("--dry-run");

  if (dryRun) {
    stopRunningAgentBridge({ dryRun: true });
    console.log(`$ node ${path.join(PACKAGE_ROOT, "skills", "abg", "scripts", "install.mjs")}`);
    console.log("$ claude --version");
    console.log(`$ claude plugin marketplace add ${PACKAGE_ROOT}`);
    console.log(`$ claude plugin install ${PLUGIN_NAME}@${MARKETPLACE_NAME}`);
    process.exit(0);
  }

  // Step 0a: Ensure global npm bin dir containing `abg` is on user's shell PATH
  ensureGlobalBinOnPathBestEffort();

  // Step 0b: Install self-contained global `/abg` P2P skill (Claude/Codex/Antigravity)
  installGlobalSkillBestEffort();

  // Step 1: Check Bun
  let bunOk = false;
  try {
    const version = execFileSync("bun", ["--version"], { encoding: "utf-8", timeout: VERSION_PROBE_TIMEOUT_MS }).trim();
    console.log(`\x1b[32m✔\x1b[0m AgentBridge: Bun ${version} detected.`);
    bunOk = true;
  } catch (e) {
    // A timeout means bun exists but hung — "install Bun" advice would be
    // misleading there; tell the truth and point at the abg init fallback.
    if (e && e.code === "ETIMEDOUT") {
      console.warn(`\x1b[33m⚠\x1b[0m AgentBridge: \`bun --version\` timed out — run \`abg init\` after the install completes.`);
    } else {
      console.warn(`
\x1b[33m⚠ AgentBridge requires Bun (v1.3.11+) as its runtime.\x1b[0m

The CLI was installed, but it won't work without Bun.
Install Bun with:

  curl -fsSL https://bun.sh/install | bash

Then restart your terminal and run:

  abg init
`);
    }
  }

  // Step 2: Register marketplace + install plugin (requires Claude Code)
  if (bunOk && !skipPluginRegistration()) {
    if (shouldStopRunningDaemons()) {
      try {
        stopRunningAgentBridge({ bestEffort: true });
      } catch {
        console.log(`\x1b[33m⚠\x1b[0m AgentBridge: could not stop running daemons — run \`abg kill --all\` before relying on this install.`);
      }
    } else {
      console.log(`\x1b[33m⚠\x1b[0m AgentBridge: not an explicit global self-install — leaving running daemons untouched (use \`abg kill --all\` or install-global to stop).`);
    }

    try {
      execFileSync("claude", ["--version"], { encoding: "utf-8", timeout: VERSION_PROBE_TIMEOUT_MS });
    } catch {
      console.log(`\x1b[33m⚠\x1b[0m AgentBridge: Claude Code not found — skipping plugin install.`);
      console.log(`  After installing Claude Code, run: abg init`);
      process.exit(0);
    }

    try {
      execFileSync("claude", ["plugin", "marketplace", "add", PACKAGE_ROOT], {
        stdio: "pipe",
        timeout: PLUGIN_STEP_TIMEOUT_MS,
      });
      console.log(`\x1b[32m✔\x1b[0m AgentBridge: Marketplace registered.`);
    } catch (e) {
      console.log(`\x1b[33m⚠\x1b[0m AgentBridge: Marketplace registration failed — run \`abg init\` to retry.`);
      process.exit(0);
    }

    try {
      execFileSync("claude", ["plugin", "install", `${PLUGIN_NAME}@${MARKETPLACE_NAME}`], {
        stdio: "pipe",
        timeout: PLUGIN_STEP_TIMEOUT_MS,
      });
      console.log(`\x1b[32m✔\x1b[0m AgentBridge: Plugin installed. Run \`abg claude\` to start.`);
      // Re-run skill installer once plugin is installed so any legacy `~/.claude/skills/abg` duplicate is cleaned up.
      installGlobalSkillBestEffort();
    } catch (e) {
      console.log(`\x1b[33m⚠\x1b[0m AgentBridge: Plugin install failed — run \`abg init\` to retry.`);
    }
  }
}

module.exports = {
  shouldStopRunningDaemons,
  skipPluginRegistration,
  resolveGlobalBinDir,
  isDirOnPath,
  ensureGlobalBinOnShellPath,
};

// Only run install side effects when invoked directly (not when require()'d
// from a unit test).
if (require.main === module) {
  runPostinstall();
}
