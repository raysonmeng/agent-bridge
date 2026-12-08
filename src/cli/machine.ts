import {
  ensureMachineIdentity,
  formatMachinePairingCard,
  listTrustedMachines,
  machineIdentityPath,
  trustMachineCard,
  untrustMachine,
} from "../p2p/machine-trust";
import { rmSync } from "node:fs";

/**
 * Workflow guardrail: mutating cross-machine Ed25519 trust (`pair` / `unpair` / `rotate`)
 * grants or revokes machine-wide control across ALL rooms. Refuse execution when invoked
 * from inside an AI agent's tool shell (Claude Code / Antigravity / Codex) so accidental or
 * prompt-injected agent calls do not pair a remote machine silently.
 * Note: under the same OS UID this is a workflow/injection guardrail, not an OS privilege
 * boundary against an unrestricted local shell; keep `abg machine` OFF Always Allow!
 */
export function detectAgentSessionHost(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "Claude Code";
  if (env.ANTIGRAVITY_CONVERSATION_ID && env.ANTIGRAVITY_CSRF_TOKEN) return "Antigravity";
  if (env.CODEX_THREAD_ID || env.CODEX_APP_RUNTIME_CLI_PATH || env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE) return "Codex";
  return null;
}

function assertHumanTerminalForMachineMutation(sub: string, jsonOutput: boolean): boolean {
  const agentHost = detectAgentSessionHost();
  if (!agentHost) return true;
  const msg = `⛔ 拒绝在 ${agentHost} 代理会话内执行 \`abg machine ${sub}\`（跨机配对/解绑/轮换属于机器级最高授权，请用户亲自在本地终端执行）。`;
  if (jsonOutput) {
    console.log(JSON.stringify({ ok: false, error: msg }));
  } else {
    console.error(msg);
  }
  process.exitCode = 1;
  return false;
}

function printMachineUsage(): void {
  console.log(`用法（跨机长期绑定 / 算力调度授权 — 单向生效，需互控请双边各绑定一次）：
  abg machine id                              # 查看本机机器身份（指纹）与配对卡片
  abg machine pair <配对卡片> [--name <别名>]   # 长期绑定对方机器（允许对方跨所有房间协作本机）
  abg machine list                            # 查看本机已长期绑定的远程机器列表
  abg machine unpair <机器ID|别名>             # 立即解除长期绑定（无需重启，即时降回外部只读）
  abg machine rotate                          # 轮换本机 Ed25519 机器密钥（旧私钥立即失效，需重新配对）`);
}

export async function runMachine(args: string[]): Promise<void> {
  const sub = args[0]?.toLowerCase();
  const jsonOutput = args.includes("--json");
  const filtered = args.filter((a) => a !== "--json");

  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printMachineUsage();
    return;
  }

  if (sub === "id" || sub === "whoami") {
    const id = ensureMachineIdentity();
    const card = formatMachinePairingCard(id);
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { machineId: id.machineId, label: id.label, publicKey: id.publicKey, card } }));
      return;
    }
    console.log(`🖥️  本机身份：${id.label} (${id.machineId})`);
    console.log(`配对卡片（在你的另一台机器终端上执行 \`abg machine pair <卡片>\` 即可长期绑定）：`);
    console.log(card);
    return;
  }

  if (sub === "list" || sub === "ls") {
    const machines = listTrustedMachines();
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { machines } }));
      return;
    }
    if (machines.length === 0) {
      console.log("当前尚未长期绑定任何外部机器。");
      console.log("提示：在目标机器运行 `abg machine id`，再在本机终端运行 `abg machine pair <配对卡片>`。");
      return;
    }
    console.log(`🔗 已长期绑定的远程机器（${machines.length} 台，跨所有房间自动享有同本机协作权限）：`);
    for (const m of machines) {
      const ts = new Date(m.trustedAt).toISOString().slice(0, 16).replace("T", " ");
      console.log(`  - ${m.label} (${m.machineId}) · 绑定于 ${ts}`);
    }
    return;
  }

  if (sub === "trust" || sub === "pair" || sub === "bind") {
    if (!assertHumanTerminalForMachineMutation("pair", jsonOutput)) return;
    let card = "";
    let labelOverride: string | undefined;
    for (let i = 1; i < filtered.length; i++) {
      const a = filtered[i]!;
      if (a === "--name" || a === "--label") {
        labelOverride = filtered[++i];
      } else if (a.startsWith("--name=")) {
        labelOverride = a.slice("--name=".length);
      } else if (!card) {
        card = a;
      }
    }
    if (!card) {
      console.error("缺少配对卡片：abg machine pair <abg-machine:v1:...> [--name <别名>]");
      process.exitCode = 1;
      return;
    }
    try {
      const entry = trustMachineCard(card, { labelOverride });
      if (jsonOutput) {
        console.log(JSON.stringify({ ok: true, data: entry }));
        return;
      }
      console.log(`✅ 已长期绑定远程机器「${entry.label}」· 机器指纹：${entry.machineId}`);
      console.log("   ⚠️  请与对方运行 `abg machine id` 显示的指纹核对一致，防止卡片传输中被篡改！");
      console.log("   方向说明：本次为【单向绑定】——允许对方机器在默认关系模式下协作本机（如需双向互控，请在对方机器也执行 `abg machine pair <本机卡片>`）。");
      console.log(`   随时可撤销：abg machine unpair ${entry.machineId}`);
    } catch (err: any) {
      if (jsonOutput) console.log(JSON.stringify({ ok: false, error: err?.message ?? String(err) }));
      else console.error(`❌ 绑定失败：${err?.message ?? String(err)}`);
      process.exitCode = 1;
    }
    return;
  }

  if (sub === "untrust" || sub === "unpair" || sub === "unbind" || sub === "rm") {
    if (!assertHumanTerminalForMachineMutation("unpair", jsonOutput)) return;
    const query = filtered[1]?.trim();
    if (!query) {
      console.error("缺少机器ID或别名：abg machine unpair <machineId|别名>");
      process.exitCode = 1;
      return;
    }
    const removed = untrustMachine(query);
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: Boolean(removed), data: removed }));
      if (!removed) process.exitCode = 1;
      return;
    }
    if (!removed) {
      console.error(`❌ 未找到已绑定的机器「${query}」（可用 \`abg machine list\` 查看）`);
      process.exitCode = 1;
      return;
    }
    console.log(`✅ 已解除与「${removed.label} (${removed.machineId})」的长期绑定，所有房间即时降回外部只读问询。`);
    return;
  }

  if (sub === "rotate" || sub === "reset-key") {
    if (!assertHumanTerminalForMachineMutation("rotate", jsonOutput)) return;
    try {
      rmSync(machineIdentityPath(), { force: true });
    } catch {
      /* ignore */
    }
    const next = ensureMachineIdentity();
    const card = formatMachinePairingCard(next);
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: true, data: { machineId: next.machineId, label: next.label, card } }));
      return;
    }
    console.log(`🔄 已轮换本机 Ed25519 机器密钥，新指纹：${next.machineId}`);
    console.log("   旧机器密钥已失效，请将下方新卡片重新配对给需要信任本机的其他机器：");
    console.log(card);
    return;
  }

  console.error(`未知 machine 子命令：${sub}`);
  printMachineUsage();
  process.exitCode = 1;
}
