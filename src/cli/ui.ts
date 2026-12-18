import { spawn } from "node:child_process";
import { resolve as resolvePath } from "node:path";
import { ensureGatewayRunning } from "../p2p/gateway-client";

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

  try {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd.exe" : "xdg-open";
    const cmdArgs = process.platform === "win32" ? ["/c", "start", "", url] : [url];
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    console.log(`请手动在浏览器打开：${url}`);
  }
}
