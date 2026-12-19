import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { cliInvocationName } from "../cli-invocation";
import { MARKETPLACE_NAME, PLUGIN_NAME } from "../cli";
import { compareVersions } from "../version-utils";
import { ensureGatewayRunning } from "../p2p/gateway-client";
import { findPackageRoot, registerMarketplace } from "./pkg-root";
import { isInsideRepoCheckout, MARKETPLACE_STEPS } from "./plugin-cache";

const MIN_CLAUDE_VERSION = "2.1.80";

export { compareVersions };

export interface DepCheck {
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
  hint?: string;
}

export async function runInit() {
  console.log("AgentBridge Init (Single-Kernel P2P)\n");
  const cli = cliInvocationName();

  // Step 1: Check dependencies
  console.log("Checking dependencies...");
  const depChecks = [checkBun(), checkClaude(), checkCodex()];
  for (const line of formatDepChecks(depChecks, cli)) {
    console.log(line);
  }
  if (depChecks.some((check) => check.status === "fail")) {
    process.exit(1);
  }
  console.log("");

  // Step 2: Register marketplace + install Claude plugin first so skill installer can detect it
  // and avoid creating a duplicate `~/.claude/skills/abg` alongside `/agentbridge:abg`.
  console.log("Installing AgentBridge Claude plugin...");
  let pluginInstalled = false;
  try {
    const packageRoot = findPackageRoot();
    registerMarketplace(packageRoot);
    execFileSync("claude", ["plugin", "install", `${PLUGIN_NAME}@${MARKETPLACE_NAME}`], {
      stdio: "inherit",
    });
    console.log("  Plugin installed successfully.");
    pluginInstalled = true;
  } catch {
    console.log("  Plugin install skipped (marketplace registration or install failed).");
    for (const line of pluginInstallFallbackGuidance(detectRepoCheckout(), cli)) {
      console.log(line);
    }
  }
  console.log("");

  // Step 3: Install canonical global `/abg` P2P skill + Codex hook + Claude shell wrapper
  console.log("Installing global /abg P2P skill...");
  try {
    const packageRoot = findPackageRoot();
    const skillInstaller = join(packageRoot, "skills", "abg", "scripts", "install.mjs");
    execFileSync("node", [skillInstaller], { stdio: "inherit" });
  } catch {
    console.log("  Skill install skipped — run `abg skill install` to retry.");
  }
  console.log("");

  // Step 4: Start the single-port 18765 P2P resident gateway
  console.log("Starting single-port 18765 P2P gateway...");
  try {
    const gw = await ensureGatewayRunning();
    console.log(`  ✓ P2P gateway running (PID=${gw.pid}, port=${gw.lanPort})`);
  } catch (err: any) {
    console.log(`  Gateway start skipped: ${err?.message ?? String(err)} (will auto-start on first /abg join)`);
  }
  console.log("");

  if (pluginInstalled) {
    console.log("Setup complete!\n");
  } else {
    console.log("Setup incomplete — Claude plugin not installed.\n");
    process.exitCode = 1;
  }
  console.log("Next steps:");
  console.log(`  1. Start Claude Code:  ${cli} claude   (or plain \`claude\` in a new shell)`);
  console.log(`  2. Start Codex TUI:    ${cli} codex`);
  console.log(`  3. Join a room:        /abg join <room>   (Codex: $abg join <room>)`);
  console.log(`  4. Optional autostart: ${cli} p2p gateway install`);
}

function detectRepoCheckout(): boolean {
  try {
    return isInsideRepoCheckout(findPackageRoot());
  } catch {
    return false;
  }
}

export function pluginInstallFallbackGuidance(
  insideRepo: boolean,
  cli: string = cliInvocationName(),
): string[] {
  if (insideRepo) {
    return [
      "  You can install it later with:",
      `    ${cli} dev   # registers marketplace and installs plugin`,
    ];
  }
  return [
    "  You can install it manually inside Claude Code:",
    ...MARKETPLACE_STEPS.map((step) => `    ${step}`),
  ];
}

export function formatDepChecks(checks: DepCheck[], cli = cliInvocationName()): string[] {
  const lines: string[] = [];
  for (const c of checks) {
    const label = c.status.toUpperCase().padEnd(4);
    lines.push(`  ${label} ${c.name}: ${c.detail}`);
    if (c.status !== "ok" && c.hint) {
      lines.push(`       ↳ ${c.hint}`);
    }
  }
  lines.push(`  验证安装: ${cli} doctor`);
  return lines;
}

function checkBun(): DepCheck {
  try {
    const ver = execFileSync("bun", ["--version"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return { name: "bun", status: "ok", detail: `v${ver}` };
  } catch {
    return { name: "bun", status: "fail", detail: "not found", hint: "Install bun: https://bun.sh" };
  }
}

function checkClaude(): DepCheck {
  try {
    const out = execFileSync("claude", ["--version"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = /(\d+\.\d+\.\d+)/.exec(out);
    if (m?.[1] && compareVersions(m[1], MIN_CLAUDE_VERSION) < 0) {
      return {
        name: "claude",
        status: "fail",
        detail: `${out} (< ${MIN_CLAUDE_VERSION})`,
        hint: "Upgrade Claude Code: npm install -g @anthropic-ai/claude-code",
      };
    }
    return { name: "claude", status: "ok", detail: out };
  } catch {
    return {
      name: "claude",
      status: "warn",
      detail: "not found (optional if only using Codex / Antigravity)",
      hint: "Install Claude Code: npm install -g @anthropic-ai/claude-code",
    };
  }
}

function checkCodex(): DepCheck {
  try {
    const out = execFileSync("codex", ["--version"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return { name: "codex", status: "ok", detail: out };
  } catch {
    return {
      name: "codex",
      status: "warn",
      detail: "not found (optional)",
      hint: "Install Codex CLI if using Codex sessions",
    };
  }
}
