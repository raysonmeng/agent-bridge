import {
  ensureMachineIdentity,
  formatMachinePairingCard,
  listTrustedMachines,
  trustMachineCard,
  untrustMachine,
} from "../p2p/machine-trust";

function printMachineUsage(): void {
  console.log(`用法（跨机长期绑定 / 算力调度授权）：
  abg machine id                          # 查看本机机器身份与一次性配对卡片（发给你的另一台机器）
  abg machine trust <配对卡片> [--name <别名>]  # 长期绑定对方机器为[绑定机]（之后所有房间自动同本机权限）
  abg machine list                        # 查看本机已长期绑定的远程机器列表
  abg machine untrust <机器ID|别名>        # 立即解除长期绑定（无需重启，所有房间即时降回外部只读）`);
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
    console.log(`配对卡片（在你的另一台机器上执行 \`abg machine trust <卡片>\` 即可长期绑定）：`);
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
      console.log("提示：在目标机器运行 `abg machine id`，再在本机运行 `abg machine trust <配对卡片>`。");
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
      console.error("缺少配对卡片：abg machine trust <abg-machine:v1:...> [--name <别名>]");
      process.exitCode = 1;
      return;
    }
    try {
      const entry = trustMachineCard(card, { labelOverride });
      if (jsonOutput) {
        console.log(JSON.stringify({ ok: true, data: entry }));
        return;
      }
      console.log(`✅ 已长期绑定远程机器「${entry.label} (${entry.machineId})」`);
      console.log("   之后该机器上的会话进入任何房间都会自动识别为 [绑定机]，享有与本机会话同等的协作执行权限。");
      console.log(`   随时可撤销：abg machine untrust ${entry.machineId}`);
    } catch (err: any) {
      if (jsonOutput) console.log(JSON.stringify({ ok: false, error: err?.message ?? String(err) }));
      else console.error(`❌ 绑定失败：${err?.message ?? String(err)}`);
      process.exitCode = 1;
    }
    return;
  }

  if (sub === "untrust" || sub === "unpair" || sub === "unbind" || sub === "rm") {
    const query = filtered[1]?.trim();
    if (!query) {
      console.error("缺少机器ID或别名：abg machine untrust <machineId|别名>");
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

  console.error(`未知 machine 子命令：${sub}`);
  printMachineUsage();
  process.exitCode = 1;
}
