#!/usr/bin/env bun

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cliInvocationName } from "./cli-invocation";

export const MARKETPLACE_NAME = "agentbridge";
export const PLUGIN_NAME = "agentbridge";

export const NOTIFY_COMMANDS = new Set(["claude", "codex", "agy", "resume"]);
export const REFRESH_COMMANDS = new Set(["doctor"]);

export function parseTopLevel(args: string[]): { command: string | undefined; restArgs: string[] } {
  if (args.length === 0) return { command: undefined, restArgs: [] };
  return { command: args[0], restArgs: args.slice(1) };
}

async function main(command: string | undefined, restArgs: string[]) {
  if (command && NOTIFY_COMMANDS.has(command)) {
    try {
      const { maybeNotifyUpdate } = await import("./update-notifier");
      const decision = await maybeNotifyUpdate({ refresh: REFRESH_COMMANDS.has(command) });
      if (decision === "updated") process.exit(0);
    } catch {
      /* ignore */
    }
  }

  switch (command) {
    case "init":
      await (await import("./cli/init")).runInit();
      break;
    case "dev":
      await (await import("./cli/dev")).runDev(restArgs);
      break;
    case "claude":
      await (await import("./cli/claude")).runClaude(restArgs);
      break;
    case "codex":
      await (await import("./cli/codex")).runCodex(restArgs);
      break;
    case "agy":
      await (await import("./cli/agy")).runAgy(restArgs);
      break;
    case "resume":
      await (await import("./cli/resume")).runResume(restArgs);
      break;
    case "kill":
      await (await import("./cli/kill")).runKill(restArgs);
      break;
    case "doctor":
      await (await import("./cli/doctor")).runDoctor(restArgs);
      break;
    case "logs":
      await (await import("./cli/logs")).runLogs(restArgs);
      break;
    case "p2p":
      await (await import("./cli/p2p")).runP2P(restArgs);
      break;
    case "p2p-grant":
      await (await import("./cli/p2p")).runP2PGrant(restArgs);
      break;
    case "p2p-daemon":
      await (await import("./p2p/p2p-daemon")).runP2PMicroDaemon(restArgs);
      break;
    case "p2p-gateway":
      await (await import("./p2p/p2p-gateway")).runP2PGateway(restArgs);
      break;
    case "skill":
      await (await import("./cli/p2p")).runSkill(restArgs);
      break;
    case "machine":
      await (await import("./cli/machine")).runMachine(restArgs);
      break;
    case "ui":
      await (await import("./cli/ui")).runUi(restArgs);
      break;
    case "join":
      await (await import("./cli/p2p")).runP2P(["join", ...restArgs]);
      break;
    case "leave":
      await (await import("./cli/p2p")).runP2P(["leave", ...restArgs]);
      break;
    case "invite":
      await (await import("./cli/p2p")).runP2P(["invite", ...restArgs]);
      break;
    case "rooms":
      await (await import("./cli/p2p")).runP2P(["rooms", ...restArgs]);
      break;
    case "who":
      await (await import("./cli/p2p")).runP2P(["who", ...restArgs]);
      break;
    case "history":
      await (await import("./cli/p2p")).runP2P(["history", ...restArgs]);
      break;
    case "say":
      await (await import("./cli/p2p")).runP2P(["say", ...restArgs]);
      break;
    case "inbox":
      await (await import("./cli/p2p")).runP2P(["inbox", ...restArgs]);
      break;
    case "mute":
      await (await import("./cli/p2p")).runP2P(["mute", ...restArgs]);
      break;
    case "unmute":
      await (await import("./cli/p2p")).runP2P(["unmute", ...restArgs]);
      break;
    case "wake":
      await (await import("./cli/p2p")).runP2P(["wake", ...restArgs]);
      break;
    case "leader":
      await (await import("./cli/p2p")).runP2P(["leader", ...restArgs]);
      break;
    case "doing":
      await (await import("./cli/p2p")).runP2P(["doing", ...restArgs]);
      break;
    case "role":
      await (await import("./cli/p2p")).runP2P(["role", ...restArgs]);
      break;
    case "kick":
      await (await import("./cli/p2p")).runP2P(["kick", ...restArgs]);
      break;
    case "unkick":
      await (await import("./cli/p2p")).runP2P(["unkick", ...restArgs]);
      break;
    case "--help":
    case "-h":
    case undefined:
      printHelp();
      break;
    case "--version":
    case "-v":
      printVersion();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      console.error(`Run "agentbridge --help" (or "abg --help") for usage.`);
      process.exit(1);
  }
}

function printHelp() {
  const cli = cliInvocationName();
  console.log(`
AgentBridge — Session-scoped P2P Multi-Agent Collaboration (Single-Port 18765)

Usage:
  agentbridge <command> [args...]
  abg <command> [args...]

Launchers (all backed by the single 18765 P2P kernel):
  claude [--room <room>] [--safe] [args...]   Start Claude Code with P2P push channel enabled
  codex  [--room <room>] [--safe] [args...]   Start Codex TUI ready for $abg P2P rooms
  agy    [--room <room>] [--safe] [args...]   Start native Antigravity CLI ready for /abg P2P rooms
  resume [claude|codex]                       Resume the latest Claude session or Codex thread here

P2P Rooms (also available as /abg in Claude/Agy and $abg in Codex):
  join <room> [--name <name>] [--role <role>] [--notify <peer,...>] [--leader] [--key <key>|--public] [--peer <url,...>]
  rooms | who | history [room] [N] | invite | say <text> | inbox
  mute | unmute | wake <mention|all> | leader [on|off] | role <text|clear> | doing <text|idle> | kick <short|id> [reason] | unkick <short|id>
  p2p current-room | gateway [status | start | stop | install | uninstall]
  ui [--no-open]     Open the localhost infinite-map pixel visualizer at http://127.0.0.1:18765/ui
  leave
  p2p-grant <trust <short|id> | untrust <short|id> | kick <short|id> --force | unpin <id>>
  machine id | pair <card> | list | unpair <id|alias> | rotate   Cross-machine long-term pairing

Setup & Diagnostics:
  init               Install global /abg skill, Claude plugin, and start 18765 P2P gateway
  dev                Build from source and sync local Claude plugin cache (repo checkout)
  skill install      Install/refresh self-contained /abg skill + Codex hook + Claude shell wrapper
  doctor [--json]    Check 18765 gateway, plugin, channel allowlist, skills, and hooks
  logs [-f] [-n N]   View or follow the 18765 P2P gateway log
  kill               Gracefully stop the resident 18765 P2P gateway (preserves snapshots)

Options:
  --safe             Disable max-permission launch defaults (--dangerously-skip-permissions / --yolo)
  --help, -h         Show this help message
  --version, -v      Show version

Examples:
  ${cli} init                        # First-time setup
  ${cli} claude                      # Launch Claude Code (dialog-free --channels when allowlisted)
  ${cli} claude --room team          # Launch Claude Code and auto-join room "team"
  ${cli} codex                       # Launch Codex TUI (type "$abg join team" inside)
  ${cli} resume claude               # Resume latest Claude session (auto-rejoins its room)
  ${cli} p2p rooms                   # List live local P2P rooms
  ${cli} doctor                      # Check P2P gateway & host readiness
`);
}

function printVersion() {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(resolve(dir, "..", "package.json"), "utf-8"));
    console.log(`agentbridge v${pkg.version}`);
  } catch {
    console.log("agentbridge (unknown version)");
  }
}

if (import.meta.main) {
  const { command, restArgs } = parseTopLevel(process.argv.slice(2));
  main(command, restArgs).catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
