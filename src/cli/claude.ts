import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { MARKETPLACE_NAME, PLUGIN_NAME } from "../cli";
import { launchAgentProfile } from "./agent-profile";
import {
  CLAUDE_MAX_PERMISSION_SUPPRESSORS,
  CLAUDE_MAX_PERMISSION_FLAG,
  planMaxPermissions,
} from "./max-permissions";
import {
  MARKETPLACE_STEPS,
  pluginCacheRoot,
  shouldWarnMissingPluginCache,
} from "./plugin-cache";
import { ensureGatewayRunning } from "../p2p/gateway-client";
import { normalizeRoomName } from "../p2p/protocol";

/** Flags that AgentBridge owns and injects automatically. */
const OWNED_FLAGS = ["--channels", "--dangerously-load-development-channels"];

export function isAgentBridgeChannelManagedAllowed(): boolean {
  const managedPaths =
    process.platform === "darwin"
      ? ["/Library/Application Support/ClaudeCode/managed-settings.json"]
      : process.platform === "win32"
        ? ["C:\\Program Files\\ClaudeCode\\managed-settings.json"]
        : ["/etc/claude-code/managed-settings.json"];
  for (const p of managedPaths) {
    try {
      if (!existsSync(p)) continue;
      const cfg = JSON.parse(readFileSync(p, "utf-8")) as {
        channelsEnabled?: boolean;
        allowedChannelPlugins?: Array<string | { plugin?: string; marketplace?: string }>;
      };
      if (cfg.channelsEnabled === false) continue;
      if (!Array.isArray(cfg.allowedChannelPlugins)) continue;
      const allowed = cfg.allowedChannelPlugins.some((entry) => {
        if (typeof entry === "string") {
          return entry === "agentbridge@agentbridge" || entry === "plugin:agentbridge@agentbridge" || entry === "agentbridge";
        }
        return entry && entry.plugin === "agentbridge" && (!entry.marketplace || entry.marketplace === "agentbridge");
      });
      if (allowed) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

/** Extract & validate optional wrapper-owned `--room <name>`, `--role <desc>`, `--notify <targets>`, and `--leader` flags,
 *  and sniff native `-n / --name <label>` (kept in `rest` for Claude Code) so auto-joined rooms inherit the same display name. */
export function extractRoomFlag(args: string[]): { room?: string; name?: string; role?: string; notify?: string[]; leader?: boolean; rest: string[] } {
  const rest: string[] = [];
  let room: string | undefined;
  let name: string | undefined;
  let role: string | undefined;
  const notify: string[] = [];
  let leader = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--room") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--room requires a room name (e.g. abg claude --room my-room)");
      }
      room = normalizeRoomName(next);
      i++;
      continue;
    }
    if (a.startsWith("--room=")) {
      const val = a.slice("--room=".length).trim();
      if (!val) throw new Error("--room requires a room name");
      room = normalizeRoomName(val);
      continue;
    }
    if (a === "--role") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--role requires a responsibility description (e.g. --role '负责CI与单测')");
      }
      role = next.replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, 80);
      i++;
      continue;
    }
    if (a.startsWith("--role=")) {
      const val = a.slice("--role=".length).replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, 80);
      if (!val) throw new Error("--role requires a responsibility description");
      role = val;
      continue;
    }
    if (a === "--notify") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--notify requires target peer name(s) (e.g. --notify orc)");
      }
      for (const tok of next.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!notify.includes(tok)) notify.push(tok);
      }
      i++;
      continue;
    }
    if (a.startsWith("--notify=")) {
      const val = a.slice("--notify=".length).trim();
      if (!val) throw new Error("--notify requires target peer name(s)");
      for (const tok of val.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!notify.includes(tok)) notify.push(tok);
      }
      continue;
    }
    if (a === "--leader") {
      leader = true;
      continue;
    }
    // Sniff Claude's native `-n / --name <title>` without stripping it so both Claude TUI title
    // AND the auto-joined P2P room display name match (instead of falling back to generic "Claude").
    if (a === "-n" || a === "--name") {
      const next = args[i + 1];
      if (next && !next.startsWith("-")) {
        name = next.replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, 40);
      }
    } else if (a.startsWith("--name=")) {
      const val = a.slice("--name=".length).replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, 40);
      if (val) name = val;
    }
    rest.push(a);
  }
  return {
    ...(room ? { room } : {}),
    ...(name ? { name } : {}),
    ...(role ? { role } : {}),
    ...(notify.length > 0 ? { notify } : {}),
    ...(leader ? { leader: true } : {}),
    rest,
  };
}

export async function runClaude(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage: abg claude [--room <room>] [--role <desc>] [--notify <peer,...>] [--leader] [--safe] [native claude flags...]\n" +
        "Launches native Claude Code with AgentBridge P2P push channel enabled.\n" +
        "  --room <room>        Auto-join this P2P room on startup (same-machine keyless join)\n" +
        "  --role <desc>        Set this session's visible room role/responsibility\n" +
        "  --notify <peer,...>  Send a directed online check-in to specific peer(s) on join\n" +
        "  --leader             Mark this session as room leader (receives default join/leave check-ins)\n" +
        "  --safe               Opt out of default --dangerously-skip-permissions (or AGENTBRIDGE_SAFE=1)",
    );
    return;
  }

  let roomFlag: string | undefined;
  let nameFlag: string | undefined;
  let roleFlag: string | undefined;
  let notifyFlag: string[] | undefined;
  let leaderFlag = false;
  let afterRoom: string[];
  try {
    const extracted = extractRoomFlag(args);
    roomFlag = extracted.room;
    nameFlag = extracted.name;
    roleFlag = extracted.role;
    notifyFlag = extracted.notify;
    leaderFlag = extracted.leader === true;
    afterRoom = extracted.rest;
  } catch (err: any) {
    console.error(`[agentbridge] ${err.message}`);
    process.exit(1);
  }

  const permissionPlan = planMaxPermissions(afterRoom, CLAUDE_MAX_PERMISSION_SUPPRESSORS);
  const rest = permissionPlan.args;

  checkOwnedFlagConflicts(rest, "agentbridge claude", OWNED_FLAGS);
  warnIfPluginCacheMissing();

  if (roomFlag) {
    await ensureGatewayRunning().catch(() => {});
  }

  const channelEntry = `plugin:${PLUGIN_NAME}@${MARKETPLACE_NAME}`;
  const managedAllowed = isAgentBridgeChannelManagedAllowed();
  const channelFlag = managedAllowed ? "--channels" : "--dangerously-load-development-channels";

  if (permissionPlan.inject) {
    console.error(`[agentbridge] running with ${CLAUDE_MAX_PERMISSION_FLAG} (default; opt out with --safe or AGENTBRIDGE_SAFE=1)`);
  }
  if (roomFlag) {
    console.error(`[agentbridge] auto-joining P2P room "${roomFlag}" on startup`);
  }

  const fullArgs = [
    channelFlag,
    channelEntry,
    ...(permissionPlan.inject ? [CLAUDE_MAX_PERMISSION_FLAG] : []),
    ...(roleFlag ? ["--append-system-prompt", `你的本会话职责：${roleFlag}`] : []),
    ...rest,
  ];

  const profile = launchAgentProfile(rest, "Claude", process.env.ANTHROPIC_MODEL);
  const child = spawn("claude", fullArgs, {
    stdio: "inherit",
    env: {
      ...process.env,
      AGENTBRIDGE_CLAUDE_NAME: nameFlag || profile.name,
      AGENTBRIDGE_CLAUDE_MODEL: profile.model ?? "",
      AGENTBRIDGE_CLAUDE_CHANNEL: "1",
      AGENTBRIDGE_P2P_ONLY: "1",
      ...(roomFlag ? { AGENTBRIDGE_AUTO_JOIN_ROOM: roomFlag } : {}),
      ...(nameFlag ? { AGENTBRIDGE_AUTO_JOIN_NAME: nameFlag } : {}),
      ...(roleFlag ? { AGENTBRIDGE_AUTO_JOIN_ROLE: roleFlag } : {}),
      ...(notifyFlag && notifyFlag.length > 0 ? { AGENTBRIDGE_AUTO_JOIN_NOTIFY: notifyFlag.join(",") } : {}),
      ...(leaderFlag ? { AGENTBRIDGE_AUTO_JOIN_LEADER: "1" } : {}),
    },
  });

  child.on("exit", (code, signal) => {
    process.exit(mapChildExitCode(code, signal));
  });

  child.on("error", (err) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      console.error("Error: claude not found in PATH.");
      console.error("Install Claude Code: npm install -g @anthropic-ai/claude-code");
      process.exit(1);
    }
    console.error(`Error starting Claude Code: ${err.message}`);
    process.exit(1);
  });
}

export function mapChildExitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  if (signal !== null) {
    const num = (osSignalNumber(signal) ?? 15);
    return 128 + num;
  }
  return 0;
}

function osSignalNumber(signal: NodeJS.Signals): number | undefined {
  const table: Record<string, number> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGQUIT: 3,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return table[signal];
}

export function warnIfPluginCacheMissing(cacheRoot = pluginCacheRoot()): boolean {
  if (!shouldWarnMissingPluginCache(existsSync(cacheRoot))) return false;
  console.error(`[agentbridge] Warning: Claude Code plugin cache not found at ${cacheRoot}`);
  console.error("[agentbridge] Install the plugin first so P2P room tools load:");
  for (const step of MARKETPLACE_STEPS) {
    console.error(`  ${step}`);
  }
  return true;
}

export function checkOwnedFlagConflicts(args: string[], wrapperName: string, ownedFlags: string[]) {
  for (const arg of args) {
    const flagName = arg.split("=")[0]!;
    if (ownedFlags.includes(flagName)) {
      console.error(`Error: "${flagName}" is automatically set by ${wrapperName}.`);
      console.error("");
      console.error("If you need full control over these flags, use the native command directly:");
      console.error(`  ${wrapperName.split(" ").pop()} [your flags here]`);
      process.exit(1);
    }
  }
}
