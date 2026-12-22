import { spawn } from "node:child_process";
import { hostname, userInfo } from "node:os";
import { resolve as resolvePath } from "node:path";
import { ensureGatewayRunning } from "../p2p/gateway-client";

export function isHeadlessOrRemoteSsh(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    return true;
  }
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) {
    return true;
  }
  return false;
}

export function formatSshTunnelHint(lanPort: number): string {
  const localPort = lanPort === 18765 ? 18766 : lanPort;
  let user = "<user>";
  try {
    user = userInfo().username || user;
  } catch {
    /* ignore */
  }
  const host = hostname() || "<remote-host>";
  return [
    `💡 检测到当前为远程/无图形界面终端，无法直接弹窗；可在本地电脑通过 SSH 端口转发访问：`,
    `   ssh -L ${localPort}:127.0.0.1:${lanPort} ${user}@${host}`,
    `   然后在本地浏览器打开：http://127.0.0.1:${localPort}/ui`,
  ].join("\n");
}

export async function runUi(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`用法：
  abg ui [--no-open]   # 启动/复用 18765 单端口网关，并在浏览器打开无边像素地图实时大屏 (http://127.0.0.1:18765/ui)`);
    return;
  }

  const noOpen = args.includes("--no-open") || args.includes("--print-url");
  const gw = await ensureGatewayRunning({ cliEntry: resolvePath(process.argv[1]!) });
  const url = `http://127.0.0.1:${gw.lanPort}/ui`;
  console.log(`🗺️ AgentBridge World 实时无边地图：${url}`);
  console.log(`   （复用单端口 ${gw.lanPort}，仅限本机 127.0.0.1 访问，零新增端口）`);

  if (noOpen) return;

  if (isHeadlessOrRemoteSsh()) {
    console.log(formatSshTunnelHint(gw.lanPort));
    return;
  }

  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd.exe" : "xdg-open";
  if (typeof Bun !== "undefined" && typeof Bun.which === "function" && !Bun.which(cmd)) {
    console.log(`未检测到图形打开命令 (${cmd})，请手动在浏览器打开：${url}`);
    return;
  }

  try {
    const cmdArgs = process.platform === "win32" ? ["/c", "start", "", url] : [url];
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" });
    child.on("error", () => {
      console.log(`请手动在浏览器打开：${url}`);
    });
    child.unref();
  } catch {
    console.log(`请手动在浏览器打开：${url}`);
  }
}
