import { spawn } from "node:child_process";
import { ensureGatewayRunning } from "../p2p/gateway-client";
import { extractRoomFlag, mapChildExitCode } from "./claude";
import {
  AGY_MAX_PERMISSION_FLAG,
  AGY_MAX_PERMISSION_SUPPRESSORS,
  planMaxPermissions,
} from "./max-permissions";
import { launchAgentProfile } from "./agent-profile";

export async function runAgy(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage: abg agy [--room <room>] [--safe] [native agy flags...]\n" +
        "Launches native Antigravity CLI ready for AgentBridge P2P rooms (`/abg join <room>`).\n" +
        "  --room <room>   Ensure 18765 gateway is up and open with a join prompt for <room>\n" +
        "  --safe          Opt out of default --dangerously-skip-permissions (or AGENTBRIDGE_SAFE=1)",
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

  if (roomFlag) {
    await ensureGatewayRunning().catch(() => {});
  }

  const permissionPlan = planMaxPermissions(afterRoom, AGY_MAX_PERMISSION_SUPPRESSORS);
  const profile = launchAgentProfile(permissionPlan.args, "Antigravity");
  if (permissionPlan.inject) {
    console.error(`[agentbridge] running with ${AGY_MAX_PERMISSION_FLAG} (default; opt out with --safe or AGENTBRIDGE_SAFE=1)`);
  }

  const safeRole = roleFlag ? roleFlag.replace(/[`$"\\]/g, "").trim() : "";
  const extraFlags = [
    ...(safeRole ? [`--role "${safeRole}"`] : []),
    ...(notifyFlag && notifyFlag.length > 0 ? [`--notify ${notifyFlag.map((s) => s.replace(/[^A-Za-z0-9\u4e00-\u9fa5_.:·#-]/g, "")).filter(Boolean).join(",")}`] : []),
    ...(leaderFlag ? ["--leader"] : []),
  ].join(" ");
  const joinCmd = extraFlags ? `abg join ${roomFlag} ${extraFlags}` : `abg join ${roomFlag}`;
  const roleSentence = safeRole ? `你的本会话职责是「${safeRole}」。` : "";
  const promptArgs = roomFlag
    ? [
        "--prompt-interactive",
        `${roleSentence}请使用 BypassSandbox: true 执行 \`${joinCmd}\` 加入本机 P2P 协作房间「${roomFlag}」，完成后向用户汇报在线成员。`,
      ]
    : [];

  const child = spawn(
    "agy",
    [
      ...(permissionPlan.inject ? [AGY_MAX_PERMISSION_FLAG] : []),
      ...permissionPlan.args,
      ...promptArgs,
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        AGENTBRIDGE_AGY_NAME: profile.name,
        AGENTBRIDGE_AGY_MODEL: profile.model ?? "",
      },
    },
  );

  const stop = () => child.kill("SIGTERM");
  process.once("SIGTERM", stop);
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      process.exitCode = mapChildExitCode(code, signal);
      resolve();
    });
  }).finally(() => process.off("SIGTERM", stop));
}
