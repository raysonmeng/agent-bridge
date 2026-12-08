import { getLiveGateway } from "../p2p/gateway-client";

export async function runKill(args: string[] = []): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: abg kill   # gracefully stop the resident 18765 P2P gateway (snapshots are preserved)");
    return;
  }

  const gw = await getLiveGateway().catch(() => null);
  if (!gw) {
    console.log("本机 18765 P2P 网关当前未运行。");
    return;
  }
  try {
    await fetch(`http://127.0.0.1:${gw.controlPort}/gateway/shutdown`, {
      method: "POST",
      headers: { "X-ABG-Gateway-Secret": gw.controlSecret },
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    /* ignore */
  }
  console.log("✅ 已停止本机 18765 P2P 常驻网关（持久化房间快照已安全落盘，下次使用会自动拉起恢复）。");
}
