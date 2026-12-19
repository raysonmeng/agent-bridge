import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BUILD_INFO, formatBuildInfo } from "../build-info";
import { cliInvocationName } from "../cli-invocation";
import { getLiveGateway, listGatewayRooms } from "../p2p/gateway-client";
import { getGatewayServiceInfo } from "../p2p/gateway-service";
import { resolveGatewayPort } from "../p2p/port-router";
import { listAllRoomSnapshots } from "../p2p/room-snapshot";
import { listTrustedMachines } from "../p2p/machine-trust";
import { StateDirResolver } from "../state-dir";
import { isAgentBridgeChannelManagedAllowed } from "./claude";
import { pluginCacheRoot } from "./plugin-cache";

type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

export interface DoctorReport {
  version: string;
  build: string;
  gatewayPort: number;
  gatewayRunning: boolean;
  gatewayPid: number | null;
  activeRooms: number;
  persistedSnapshots: number;
  checks: DoctorCheck[];
}

function checkBin(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf-8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export async function runDoctor(args: string[] = []) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: abg doctor [--json]");
    return;
  }
  const json = args.includes("--json");
  const cli = cliInvocationName();
  const checks: DoctorCheck[] = [];

  // 1. Runtime binaries
  const bunVer = checkBin("bun", ["--version"]);
  checks.push(
    bunVer
      ? { name: "bun", status: "ok", detail: `v${bunVer}` }
      : { name: "bun", status: "fail", detail: "not found in PATH", hint: "Install bun: https://bun.sh" },
  );

  const claudeVer = checkBin("claude", ["--version"]);
  checks.push(
    claudeVer
      ? { name: "claude", status: "ok", detail: claudeVer }
      : { name: "claude", status: "warn", detail: "not found in PATH", hint: "Install Claude Code if using Claude sessions" },
  );

  const codexVer = checkBin("codex", ["--version"]);
  checks.push(
    codexVer
      ? { name: "codex", status: "ok", detail: codexVer }
      : { name: "codex", status: "warn", detail: "not found in PATH", hint: "Optional — install Codex CLI if using Codex sessions" },
  );

  // 2. Single-port 18765 P2P Gateway
  const port = resolveGatewayPort();
  const gw = await getLiveGateway().catch(() => null);
  const rooms = gw ? await listGatewayRooms().catch(() => []) : [];
  const svc = getGatewayServiceInfo();
  const snapshots = listAllRoomSnapshots();

  if (gw) {
    checks.push({
      name: "p2p-gateway",
      status: "ok",
      detail: `running (PID=${gw.pid}, port=${gw.lanPort}, rooms=${rooms.length}, autostart=${svc.installed ? "installed" : "on-demand"})`,
    });
  } else {
    checks.push({
      name: "p2p-gateway",
      status: "warn",
      detail: `not running (expected port ${port}; will auto-start on first join)`,
      hint: `运行 \`${cli} p2p gateway install\` 安装系统常驻守护，或 \`${cli} p2p gateway start\` 立即启动`,
    });
  }

  // 3. Claude plugin cache & native channel allowlist
  const cacheDir = pluginCacheRoot();
  checks.push(
    existsSync(cacheDir)
      ? { name: "claude-plugin", status: "ok", detail: cacheDir }
      : {
          name: "claude-plugin",
          status: "warn",
          detail: `missing (${cacheDir})`,
          hint: `运行 \`${cli} init\` 安装 Claude 插件`,
        },
  );

  const managedAllowed = isAgentBridgeChannelManagedAllowed();
  checks.push(
    managedAllowed
      ? {
          name: "claude-channel-allowlist",
          status: "ok",
          detail: "managed-settings.json allowlists agentbridge (dialog-free --channels ready)",
        }
      : {
          name: "claude-channel-allowlist",
          status: "warn",
          detail: "managed-settings.json not configured (falls back to --dangerously-load-development-channels with startup dialog)",
          hint: "如需自动化零弹窗拉起子会话，可在 /Library/Application Support/ClaudeCode/managed-settings.json 放行 agentbridge",
        },
  );

  // 4. Global skills & hooks (canonical ~/.agents/skills/abg; ~/.claude/skills/abg only if Claude plugin isn't installed)
  const home = homedir();
  const canonicalSkill = join(home, ".agents", "skills", "abg", "SKILL.md");
  const claudePluginExists = existsSync(pluginCacheRoot(home));
  const legacyDups = [
    join(home, ".codex", "skills", "abg"),
    join(home, ".gemini", "config", "skills", "abg"),
    ...(claudePluginExists ? [join(home, ".claude", "skills", "abg")] : []),
  ].filter((p) => existsSync(p));
  const skillOk = existsSync(canonicalSkill) && legacyDups.length === 0;
  checks.push(
    skillOk
      ? {
          name: "abg-skill",
          status: "ok",
          detail: claudePluginExists
            ? "canonical ~/.agents/skills/abg installed (Claude uses native plugin)"
            : "canonical ~/.agents/skills/abg installed",
        }
      : {
          name: "abg-skill",
          status: "warn",
          detail: !existsSync(canonicalSkill)
            ? "missing ~/.agents/skills/abg/SKILL.md"
            : `found duplicate skill copies: ${legacyDups.join(", ")}`,
          hint: `运行 \`${cli} skill install\` 同步技能并清理重复目录`,
        },
  );

  const codexHooks = join(home, ".codex", "hooks.json");
  let codexHookOk = false;
  try {
    codexHookOk = existsSync(codexHooks) && readFileSync(codexHooks, "utf-8").includes("codex-abg-hook.mjs");
  } catch {
    /* ignore */
  }
  checks.push(
    codexHookOk
      ? { name: "codex-hook", status: "ok", detail: codexHooks }
      : {
          name: "codex-hook",
          status: "warn",
          detail: "not registered in ~/.codex/hooks.json",
          hint: `运行 \`${cli} skill install\` 自动注册 $abg 秒级 Hook`,
        },
  );

  // 5. Paired remote machines (long-term control trust visibility)
  const pairedMachines = listTrustedMachines();
  checks.push({
    name: "paired-machines",
    status: "ok",
    detail:
      pairedMachines.length > 0
        ? `${pairedMachines.length} paired (${pairedMachines.map((m) => `${m.label}:${m.machineId}`).join(", ")})`
        : "0 paired remote machines (only same-machine sessions have default control trust)",
  });

  // 6. Gateway log size
  const logFile = join(StateDirResolver.platformBaseDir(), "p2p-gateway.log");
  if (existsSync(logFile)) {
    const sizeMb = (statSync(logFile).size / (1024 * 1024)).toFixed(1);
    checks.push({ name: "gateway-log", status: "ok", detail: `${logFile} (${sizeMb} MB)` });
  }

  const report: DoctorReport = {
    version: BUILD_INFO.version,
    build: formatBuildInfo(BUILD_INFO),
    gatewayPort: gw?.lanPort ?? port,
    gatewayRunning: Boolean(gw),
    gatewayPid: gw?.pid ?? null,
    activeRooms: rooms.length,
    persistedSnapshots: snapshots.length,
    checks,
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`AgentBridge Doctor — ${report.build}`);
  console.log(`内核：单端口 P2P 网关（端口 ${report.gatewayPort} · 活跃房间 ${report.activeRooms} · 持久化快照 ${report.persistedSnapshots}）\n`);
  for (const c of checks) {
    const icon = c.status === "ok" ? "✅" : c.status === "warn" ? "⚠️" : "❌";
    console.log(`${icon} ${c.name}: ${c.detail}`);
    if (c.hint) console.log(`   ↳ ${c.hint}`);
  }
  if (checks.some((c) => c.status === "fail")) {
    process.exitCode = 1;
  }
}
