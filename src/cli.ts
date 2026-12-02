#!/usr/bin/env bun

/**
 * AgentBridge CLI
 *
 * Commands:
 *   agentbridge init        — Install plugin, check deps, generate project config
 *   agentbridge dev         — Register local marketplace + install plugin for local dev
 *   agentbridge claude      — Start Claude Code with push channel flags
 *   agentbridge codex       — Start Codex TUI connected to daemon
 *   agentbridge kill        — Force kill all AgentBridge processes
 */

import { cliInvocationName } from "./cli-invocation";

// Marketplace name constant (shared with plugin)
export const MARKETPLACE_NAME = "agentbridge";
export const PLUGIN_NAME = "agentbridge";

/** Commands that print an update notice. claude/codex/resume also trigger the daily refresh. */
export const REFRESH_COMMANDS = new Set(["claude", "codex", "resume"]);
export const NOTIFY_COMMANDS = new Set(["claude", "codex", "init", "dev", "resume"]);

/** Subcommands that accept a `--pair <name>` selector. */
export const PAIR_AWARE_COMMANDS = new Set(["claude", "codex", "agy", "chat", "p2p", "p2p-grant", "kill", "doctor", "budget", "resume", "logs"]);

/**
 * Split argv into the subcommand and its args, allowing a leading `--pair <name>`
 * (or `--pair=<name>`) to appear BEFORE the subcommand:
 *
 *   abg --pair work claude --resume   →  command="claude", restArgs=["--pair","work","--resume"]
 *
 * The leading pair token(s) are re-attached to the front of the subcommand's args
 * (only for pair-aware commands), so each command's own `--pair` parser
 * (parsePairFlag / parseKillArgs) handles BOTH the new leading position and the
 * classic trailing `abg claude --pair work`. For non-pair-aware commands a leading
 * `--pair` is dropped (those commands ignore it), preserving prior behaviour.
 */
export function parseTopLevel(args: string[]): { command: string | undefined; restArgs: string[] } {
  const pairTokens: string[] = [];
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--pair") {
      pairTokens.push(a);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        pairTokens.push(next);
        i++;
      }
      continue;
    }
    if (a.startsWith("--pair=")) {
      pairTokens.push(a);
      continue;
    }
    break; // first non-pair token is the subcommand
  }

  const command = args[i];
  const tail = args.slice(i + 1);
  if (command !== undefined && PAIR_AWARE_COMMANDS.has(command)) {
    return { command, restArgs: [...pairTokens, ...tail] };
  }
  return { command, restArgs: tail };
}

/**
 * Strip `--room-untrusted` (anywhere before a `--` separator) and record it as
 * AGENTBRIDGE_ROOM_UNTRUSTED=1, which the daemon launched by this command inherits.
 * Default (flag absent): room members' chat messages are injected as the user's instructions.
 */
export function extractRoomUntrustedFlag(args: string[], env: Record<string, string | undefined>): string[] {
  const sep = args.indexOf("--");
  const head = sep === -1 ? args : args.slice(0, sep);
  const tail = sep === -1 ? [] : args.slice(sep);
  if (!head.includes("--room-untrusted")) return args;
  env.AGENTBRIDGE_ROOM_UNTRUSTED = "1";
  return [...head.filter((a) => a !== "--room-untrusted"), ...tail];
}

async function main(command: string | undefined, restArgs: string[]) {
  // Best-effort update notice. On an interactive TTY it may prompt before the
  // launcher starts; non-interactive/suppressed runs keep the pure notice path.
  if (command && NOTIFY_COMMANDS.has(command)) {
    try {
      const { maybeNotifyUpdate } = await import("./update-notifier");
      const decision = await maybeNotifyUpdate({ refresh: REFRESH_COMMANDS.has(command) });
      if (decision === "updated") process.exit(0);
    } catch {
      // ignore — the notifier must never affect the command
    }
  }

  switch (command) {
    case "init":
      const { runInit } = await import("./cli/init");
      await runInit();
      break;
    case "dev":
      const { runDev } = await import("./cli/dev");
      await runDev(restArgs);
      break;
    case "claude":
      const { runClaude } = await import("./cli/claude");
      await runClaude(restArgs);
      break;
    case "codex":
      const { runCodex } = await import("./cli/codex");
      await runCodex(restArgs);
      break;
    case "agy":
      await (await import("./cli/agy")).runAgy(restArgs);
      break;
    case "chat":
      await (await import("./cli/agy")).runChat(restArgs);
      break;
    case "agy-hook":
      await (await import("./antigravity-hook")).runAntigravityHook();
      break;
    case "resume":
      const { runResume } = await import("./cli/resume");
      await runResume(restArgs);
      break;
    case "kill":
      const { runKill } = await import("./cli/kill");
      await runKill(restArgs);
      break;
    case "pairs":
      const { runPairs } = await import("./cli/pairs");
      await runPairs(restArgs);
      break;
    case "doctor":
      const { runDoctor } = await import("./cli/doctor");
      await runDoctor(restArgs);
      break;
    case "budget":
      const { runBudget } = await import("./cli/budget");
      await runBudget(restArgs);
      break;
    case "logs":
      const { runLogs } = await import("./cli/logs");
      await runLogs(restArgs);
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
  // The Usage block deliberately shows BOTH names (teaching that the binary is
  // published twice). Everything action-oriented — the Examples below — echoes
  // whichever name the user actually invoked, via cliInvocationName().
  const cli = cliInvocationName();
  console.log(`
AgentBridge — Multi-agent collaboration bridge

Usage:
  agentbridge [--pair <name>] <command> [args...]
  abg [--pair <name>] <command> [args...]

Commands:
  init               Install plugin, check dependencies, generate project config
  dev                Register local marketplace + install plugin (for local dev)
  claude [args...]   Start Claude Code with push channel enabled
  codex [args...]    Start Codex TUI connected to AgentBridge daemon
                     (bare command auto-resumes the last thread; --new starts fresh)
  agy [args...]      Start native Antigravity CLI with a separate local chat adapter
  chat --list        List local Claude/Codex routes and attached Antigravity sessions
  chat --from agy --to claude --message TEXT
                     Explicit pair-local messages; submission is not a read receipt
  resume [claude|codex]
                     No target: print resume commands for this directory's last
                     Claude session + this pair's current Codex thread.
                     With target: resume that side directly.
  pairs [rm <name|id> | prune [--apply]]
                     List pairs; remove one (rm), or reclaim orphan dirs + stranded
                     entries (prune previews by default; --apply to delete)
  doctor [--json]    Diagnose env, daemon, build drift, logs, and current thread
  doctor resume-pollution [--apply]  Find/fix old AgentBridge kickoff metadata
  budget [--json]    Show both agents' subscription quota snapshot (5h/weekly, drift, pause state)
  p2p join <room> [--key <key> | --key-stdin | --public] [--peer <url,...>] [--name <name>]
                     Join or declare a Session-scoped ownerless P2P room (no central broker).
                     New rooms auto-generate a key unless --public is passed. Same-machine
                     sessions auto-discover by unique room name without --peer.
  p2p invite         Print the current room's invite card (LAN endpoints + key + join command)
  p2p say <text> [--mention <peerId,...>] [--all] [--dm <peerId>]
                     Broadcast, @-mention, or privately DM peers in the current P2P room
  p2p who | status   List online peers and authorization mode in the current P2P room
  p2p inbox [N]      Read recent room messages stored in this session's inbox
  p2p mode [observe] Read current mode or downgrade to safe observe mode
  p2p leave          Leave the current room, close listening port, wipe in-memory key
  p2p-grant observe | trust <peerId> | untrust <peerId> | full-trust
                     Human-only authorization elevation channel for this session's P2P room
  logs [--codex] [-f] [-n N]
                     Tail this pair's daemon log (or the codex wrapper log with
                     --codex). -n N: last N lines (default 100). -f: follow/stream.
  kill [all | --all | --pair <name|id>]
                     Stop this directory's pairs (default), every pair (all/--all), or one (--pair)

Options:
  --pair <name>      Run claude/codex/resume/kill/doctor/budget in a named pair. The name is scoped to
                     the current directory, so the same name in another directory
                     is a separate pair. Goes BEFORE the command. Without it, the
                     pair name defaults to "main" for the current directory.
  --room-untrusted   Restrict the collaboration room for the daemon this command launches:
                     chat messages become untrusted notices except from "room trust" members
                     (same as AGENTBRIDGE_ROOM_UNTRUSTED=1). Default: every room member's chat
                     message is injected as your instruction (task completions and join/leave
                     are always notices). A running daemon keeps its mode — "abg kill" first.
  --safe             Disable the max-permission defaults for this launch.
                     Goes AFTER the command (abg claude --safe); also auto-
                     suppressed when you pass any explicit permission flag
                     (-a/--sandbox for codex, --permission-mode for claude).
                     (abg claude runs with --dangerously-skip-permissions and
                     abg codex with --yolo by default; AGENTBRIDGE_SAFE=1 also
                     disables both.)
  --help, -h         Show this help message
  --version, -v      Show version

Multi-pair:
  Each pair is an isolated daemon with its own port triple. The first pair uses
  the classic ports 4500/4501/4502; each additional pair steps +10. If "main" in
  this directory already has a live Claude session, "abg claude" errors instead of
  contesting it — pick another --pair name (or kill the live one first).

Examples:
  ${cli} init                     # First-time setup
  ${cli} claude                   # Start the "main" pair for this directory
  ${cli} codex                    # Connect Codex to this directory's "main" pair
  ${cli} resume                   # Print resume commands for both sides
  ${cli} resume claude            # Resume the last Claude Code session here
  ${cli} resume codex             # Resume this pair's current Codex thread
  ${cli} claude --safe            # One launch without the max-permission default
  ${cli} --pair work claude       # Start a named pair "work" (this directory)
  ${cli} --pair work codex        # Connect Codex to the "work" pair
  ${cli} --pair review claude     # A second, parallel pair
  ${cli} pairs                    # List all pairs and their ports/status
  ${cli} pairs --threads          # Include current thread mapping
  ${cli} doctor --json            # Emit a structured diagnostics report
  ${cli} logs                     # Tail the last 100 lines of this pair's daemon log
  ${cli} logs -f -n 200           # Follow the log, starting from the last 200 lines
  ${cli} logs --codex             # Tail the codex wrapper log instead
  ${cli} --pair work logs         # Tail the "work" pair's daemon log
  ${cli} pairs rm work            # Stop this directory's "work" pair and free its slot
  ${cli} pairs rm work-1a2b3c4d   # ...or by its full id (from that pair's directory)
  ${cli} pairs prune              # Preview reclaimable: orphan dirs + stranded entries (cwd-gone, dead, >1d)
  ${cli} pairs prune --apply      # ...actually delete the previewed dirs + entries
  ${cli} --pair work kill         # Stop only this directory's "work" pair
  ${cli} kill                     # Stop this directory's pairs (+ any legacy-root daemon)
  ${cli} kill all                 # Stop every pair in every directory (+ legacy-root)
`.trim());
}

function printVersion() {
  try {
    const pkg = require("../package.json");
    console.log(`agentbridge v${pkg.version}`);
  } catch {
    console.log("agentbridge (version unknown)");
  }
}

// Only dispatch when executed as the CLI entrypoint. cli.ts is also imported as a
// module (e.g. claude.ts/codex.ts pull MARKETPLACE_NAME, tests pull parseTopLevel);
// in those cases import.meta.main is false and we must NOT run the command switch.
if (import.meta.main) {
  const { command, restArgs } = parseTopLevel(extractRoomUntrustedFlag(process.argv.slice(2), process.env));
  main(command, restArgs).catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
