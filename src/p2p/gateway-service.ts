import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { StateDirResolver } from "../state-dir";
import { resolveGatewayPort } from "./port-router";

export interface GatewayServiceInfo {
  platform: string;
  installed: boolean;
  serviceId: string;
  definitionPath: string;
  logPath: string;
  lanPort: number;
  supportsCrashRestart: boolean;
}

const MAC_LABEL = "com.agentbridge.p2p-gateway";
const WIN_TASK_NAME = "AgentBridgeP2PGateway";
const LINUX_UNIT = "agentbridge-p2p-gateway.service";

function persistentGatewayLogPath(): string {
  // Store gateway logs under persistent StateDirResolver (survives macOS /tmp reboot wipes!)
  return join(StateDirResolver.platformBaseDir(), "p2p-gateway.log");
}

function resolveServicePaths(home = homedir(), plat: string = platform()) {
  const logPath = persistentGatewayLogPath();
  if (plat === "darwin") {
    return {
      serviceId: MAC_LABEL,
      definitionPath: join(home, "Library", "LaunchAgents", `${MAC_LABEL}.plist`),
      logPath,
      supportsCrashRestart: true,
    };
  }
  if (plat === "win32") {
    return {
      serviceId: WIN_TASK_NAME,
      definitionPath: join(home, ".agents", "skills", "abg", "gateway-service.cmd"),
      logPath,
      supportsCrashRestart: false,
    };
  }
  return {
    serviceId: LINUX_UNIT,
    definitionPath: join(home, ".config", "systemd", "user", LINUX_UNIT),
    logPath,
    supportsCrashRestart: true,
  };
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildLaunchAgentPlist(opts: {
  bunBin: string;
  cliEntry: string;
  lanPort: number;
  logPath: string;
  pathEnv?: string;
}): string {
  const pathVal = opts.pathEnv || `${dirname(opts.bunBin)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(opts.bunBin)}</string>
    <string>${xmlEscape(opts.cliEntry)}</string>
    <string>p2p-gateway</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEscape(pathVal)}</string>
    <key>AGENTBRIDGE_P2P_PORT</key>
    <string>${opts.lanPort}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(opts.logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(opts.logPath)}</string>
</dict>
</plist>
`;
}

export function buildSystemdUserUnit(opts: {
  bunBin: string;
  cliEntry: string;
  lanPort: number;
  logPath: string;
}): string {
  return `[Unit]
Description=AgentBridge Single-Port P2P Resident Gateway
After=network-online.target

[Service]
Type=simple
ExecStart="${opts.bunBin}" "${opts.cliEntry}" p2p-gateway
Environment="AGENTBRIDGE_P2P_PORT=${opts.lanPort}"
Restart=on-failure
RestartSec=3
StandardOutput=append:${opts.logPath}
StandardError=append:${opts.logPath}

[Install]
WantedBy=default.target
`;
}

export function buildWindowsLauncherCmd(opts: {
  bunBin: string;
  cliEntry: string;
  lanPort: number;
  logPath: string;
}): string {
  return `@echo off
setlocal
set "AGENTBRIDGE_P2P_PORT=${opts.lanPort}"
"${opts.bunBin}" "${opts.cliEntry}" p2p-gateway >> "${opts.logPath}" 2>&1
`;
}

export function getGatewayServiceInfo(opts: { home?: string; platform?: string } = {}): GatewayServiceInfo {
  const plat = opts.platform ?? platform();
  const paths = resolveServicePaths(opts.home ?? homedir(), plat);
  return {
    platform: plat,
    installed: existsSync(paths.definitionPath),
    serviceId: paths.serviceId,
    definitionPath: paths.definitionPath,
    logPath: paths.logPath,
    lanPort: resolveGatewayPort(),
    supportsCrashRestart: paths.supportsCrashRestart,
  };
}

/**
 * If an OS supervisor service is installed, ask the supervisor to start/kickstart it
 * instead of spawning a competing detached child process that would race on port 18765.
 */
export function tryKickstartGatewayService(opts: { home?: string } = {}): boolean {
  const info = getGatewayServiceInfo({ home: opts.home });
  if (!info.installed) return false;
  const plat = platform();
  try {
    if (plat === "darwin") {
      const uid = typeof process.getuid === "function" ? process.getuid() : 501;
      execFileSync("launchctl", ["kickstart", "-k", `gui/${uid}/${MAC_LABEL}`], { stdio: "ignore" });
      return true;
    }
    if (plat === "win32") {
      execFileSync("schtasks", ["/Run", "/TN", WIN_TASK_NAME], { stdio: "ignore" });
      return true;
    }
    execFileSync("systemctl", ["--user", "start", LINUX_UNIT], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function installGatewayService(opts: {
  cliEntry: string;
  bunBin?: string;
  lanPort?: number;
  home?: string;
} ): GatewayServiceInfo {
  const plat = platform();
  const home = opts.home ?? homedir();
  const bunBin = opts.bunBin ?? process.execPath;
  const cliEntry = resolvePath(opts.cliEntry);
  const lanPort = opts.lanPort ?? resolveGatewayPort();
  const paths = resolveServicePaths(home, plat);

  mkdirSync(dirname(paths.logPath), { recursive: true, mode: 0o700 });
  mkdirSync(dirname(paths.definitionPath), { recursive: true });

  if (plat === "darwin") {
    const plist = buildLaunchAgentPlist({
      bunBin,
      cliEntry,
      lanPort,
      logPath: paths.logPath,
      pathEnv: process.env.PATH,
    });
    writeFileSync(paths.definitionPath, plist, "utf-8");
    const uid = typeof process.getuid === "function" ? process.getuid() : 501;
    try {
      execFileSync("launchctl", ["bootout", `gui/${uid}/${MAC_LABEL}`], { stdio: "ignore" });
    } catch {
      /* not previously loaded */
    }
    try {
      execFileSync("launchctl", ["bootstrap", `gui/${uid}`, paths.definitionPath], { stdio: "pipe" });
    } catch {
      // Fallback for older launchctl syntax
      execFileSync("launchctl", ["load", "-w", paths.definitionPath], { stdio: "pipe" });
    }
  } else if (plat === "win32") {
    const cmdContent = buildWindowsLauncherCmd({ bunBin, cliEntry, lanPort, logPath: paths.logPath });
    writeFileSync(paths.definitionPath, cmdContent, "utf-8");
    // Register per-user logon task (runs hidden via powershell / schtasks; no admin UAC required for current user)
    execFileSync(
      "schtasks",
      [
        "/Create",
        "/TN",
        WIN_TASK_NAME,
        "/TR",
        `"${paths.definitionPath}"`,
        "/SC",
        "ONLOGON",
        "/RL",
        "LIMITED",
        "/F",
      ],
      { stdio: "pipe" },
    );
    try {
      execFileSync("schtasks", ["/Run", "/TN", WIN_TASK_NAME], { stdio: "ignore" });
    } catch {
      /* may already be running */
    }
  } else {
    const unit = buildSystemdUserUnit({ bunBin, cliEntry, lanPort, logPath: paths.logPath });
    writeFileSync(paths.definitionPath, unit, "utf-8");
    execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "pipe" });
    execFileSync("systemctl", ["--user", "enable", "--now", LINUX_UNIT], { stdio: "pipe" });
  }

  return {
    platform: plat,
    installed: true,
    serviceId: paths.serviceId,
    definitionPath: paths.definitionPath,
    logPath: paths.logPath,
    lanPort,
    supportsCrashRestart: paths.supportsCrashRestart,
  };
}

export function uninstallGatewayService(opts: { home?: string } = {}): GatewayServiceInfo {
  const plat = platform();
  const home = opts.home ?? homedir();
  const paths = resolveServicePaths(home, plat);

  if (plat === "darwin") {
    const uid = typeof process.getuid === "function" ? process.getuid() : 501;
    try {
      execFileSync("launchctl", ["bootout", `gui/${uid}/${MAC_LABEL}`], { stdio: "ignore" });
    } catch {
      try {
        execFileSync("launchctl", ["unload", "-w", paths.definitionPath], { stdio: "ignore" });
      } catch {
        /* ignore */
      }
    }
    rmSync(paths.definitionPath, { force: true });
  } else if (plat === "win32") {
    try {
      execFileSync("schtasks", ["/End", "/TN", WIN_TASK_NAME], { stdio: "ignore" });
    } catch {
      /* ignore */
    }
    try {
      execFileSync("schtasks", ["/Delete", "/TN", WIN_TASK_NAME, "/F"], { stdio: "ignore" });
    } catch {
      /* ignore */
    }
    rmSync(paths.definitionPath, { force: true });
  } else {
    try {
      execFileSync("systemctl", ["--user", "disable", "--now", LINUX_UNIT], { stdio: "ignore" });
    } catch {
      /* ignore */
    }
    rmSync(paths.definitionPath, { force: true });
    try {
      execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
    } catch {
      /* ignore */
    }
  }

  return {
    platform: plat,
    installed: false,
    serviceId: paths.serviceId,
    definitionPath: paths.definitionPath,
    logPath: paths.logPath,
    lanPort: resolveGatewayPort(),
    supportsCrashRestart: paths.supportsCrashRestart,
  };
}
