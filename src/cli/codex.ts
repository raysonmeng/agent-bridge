import { spawn } from "node:child_process";
import { resolveCodexCommand } from "../codex-command";
import { ensureGatewayRunning } from "../p2p/gateway-client";
import { extractRoomFlag, mapChildExitCode } from "./claude";
import {
  CODEX_MAX_PERMISSION_FLAG,
  CODEX_MAX_PERMISSION_SUPPRESSORS,
  planMaxPermissions,
} from "./max-permissions";

/**
 * Codex subcommands that do NOT launch an interactive TUI (never inject `--yolo`
 * or hook-trust bypass onto non-interactive utility subcommands).
 */
const NON_TUI_SUBCOMMANDS = new Set([
  "exec",
  "e",
  "review",
  "login",
  "logout",
  "mcp",
  "mcp-server",
  "plugin",
  "remote-control",
  "update",
  "app-server",
  "exec-server",
  "app",
  "completion",
  "sandbox",
  "debug",
  "apply",
  "a",
  "cloud",
  "features",
  "queue",
  "help",
]);

const TUI_SUBCOMMANDS = new Set(["resume", "fork"]);

export function buildCodexArgs(
  userArgs: string[],
  opts: { yolo?: boolean; cwd?: string; bypassHookTrust?: boolean } = {},
): { fullArgs: string[]; isTui: boolean } {
  const first = userArgs[0];
  if (first && NON_TUI_SUBCOMMANDS.has(first)) {
    return { fullArgs: userArgs, isTui: false };
  }

  const injected: string[] = [];
  if (opts.yolo) injected.push(CODEX_MAX_PERMISSION_FLAG);
  if (opts.bypassHookTrust && !userArgs.includes("--dangerously-bypass-hook-trust")) {
    injected.push("--dangerously-bypass-hook-trust");
  }
  if (opts.cwd && !/[\x00-\x1f\x7f]/.test(opts.cwd)) {
    const escaped = opts.cwd.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    injected.push("-c", `projects."${escaped}".trust_level="trusted"`);
  }

  if (first && TUI_SUBCOMMANDS.has(first)) {
    return { fullArgs: [first, ...injected, ...userArgs.slice(1)], isTui: true };
  }

  return { fullArgs: [...injected, ...userArgs], isTui: true };
}

export async function runCodex(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage: abg codex [--room <room>] [--safe] [native codex flags...]\n" +
        "Launches native Codex TUI ready for AgentBridge P2P rooms (`$abg join <room>`).\n" +
        "  --room <room>   Ensure 18765 gateway is up and hint joining <room>\n" +
        "  --safe          Opt out of default --yolo (or AGENTBRIDGE_SAFE=1)",
    );
    return;
  }

  let roomFlag: string | undefined;
  let roleFlag: string | undefined;
  let notifyFlag: string[] | undefined;
  let leaderFlag = false;
  let afterRoom: string[];
  try {
    const extracted = extractRoomFlag(args);
    roomFlag = extracted.room;
    roleFlag = extracted.role;
    notifyFlag = extracted.notify;
    leaderFlag = extracted.leader === true;
    afterRoom = extracted.rest;
  } catch (err: any) {
    console.error(`[agentbridge] ${err.message}`);
    process.exit(1);
  }

  const permissionPlan = planMaxPermissions(afterRoom, CODEX_MAX_PERMISSION_SUPPRESSORS);
  const { fullArgs, isTui } = buildCodexArgs(permissionPlan.args, {
    yolo: permissionPlan.inject,
    cwd: process.cwd(),
    bypassHookTrust: process.env.AGENTBRIDGE_CODEX_BYPASS_HOOK_TRUST !== "0",
  });

  if (isTui) {
    if (roomFlag) {
      await ensureGatewayRunning().catch(() => {});
    }
    if (permissionPlan.inject) {
      console.error(`[agentbridge] running with ${CODEX_MAX_PERMISSION_FLAG} (default; opt out with --safe or AGENTBRIDGE_SAFE=1)`);
    }
    const extraHint = [
      ...(roleFlag ? [`--role "${roleFlag.replace(/"/g, "")}"`] : []),
      ...(notifyFlag && notifyFlag.length > 0 ? [`--notify ${notifyFlag.join(",")}`] : []),
      ...(leaderFlag ? ["--leader"] : []),
    ].join(" ");
    console.error(
      roomFlag
        ? `[agentbridge] Session P2P ready — inside Codex type: $abg join ${roomFlag}${extraHint ? ` ${extraHint}` : ""}`
        : "[agentbridge] Session P2P ready — inside Codex type: $abg join <room> (same-machine keyless join)",
    );
  }

  const child = spawn(resolveCodexCommand(), fullArgs, {
    stdio: "inherit",
    env: process.env,
  });

  child.on("exit", (code, signal) => {
    process.exit(mapChildExitCode(code, signal));
  });

  child.on("error", (err) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      console.error("Error: codex not found in PATH.");
      process.exit(1);
    }
    console.error(`Error starting Codex: ${err.message}`);
    process.exit(1);
  });
}
