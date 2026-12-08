import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { StateDirResolver } from "../state-dir";

const DEFAULT_LINES = 100;

export interface LogsOptions {
  follow: boolean;
  lines: number;
}

export function parseLogsArgs(args: string[]): LogsOptions {
  let follow = false;
  let lines = DEFAULT_LINES;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-f" || a === "--follow") {
      follow = true;
      continue;
    }
    if (a === "-n" || a === "--lines") {
      const next = args[i + 1];
      if (next === undefined) {
        throw new Error(`${a} requires a positive integer (e.g. ${a} 200)`);
      }
      lines = parsePositiveInt(next, a);
      i++;
      continue;
    }
    if (a.startsWith("-n")) {
      lines = parsePositiveInt(a.slice(2), "-n");
      continue;
    }
    if (a.startsWith("--lines=")) {
      lines = parsePositiveInt(a.slice("--lines=".length), "--lines");
      continue;
    }
    throw new Error(`Unknown logs flag: ${a}`);
  }

  return { follow, lines };
}

function parsePositiveInt(raw: string, flag: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${flag} must be a positive integer, got "${raw}"`);
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${flag} must be a positive integer, got "${raw}"`);
  }
  return n;
}

export function tailLines(text: string, count: number): string[] {
  if (!text) return [];
  const normalized = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (!normalized) return [];
  const all = normalized.split("\n");
  return all.slice(-count);
}

export async function runLogs(args: string[] = []): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: abg logs [-f] [-n N]   # view or follow 18765 P2P gateway log");
    return;
  }

  let opts: LogsOptions;
  try {
    opts = parseLogsArgs(args);
  } catch (err: any) {
    console.error(`Error: ${err?.message ?? String(err)}`);
    console.error("Usage: abg logs [-f] [-n N]");
    process.exit(1);
    return;
  }

  const logPath = join(StateDirResolver.platformBaseDir(), "p2p-gateway.log");
  if (!existsSync(logPath)) {
    console.error(`日志文件尚不存在：${logPath}`);
    console.error("提示：执行 `abg p2p gateway start` 或首次 `/abg join <房名>` 后会自动生成。");
    process.exit(1);
    return;
  }

  if (opts.follow) {
    const child = spawn("tail", ["-f", "-n", String(opts.lines), logPath], { stdio: "inherit" });
    await new Promise<void>((resolve) => {
      child.on("exit", (code) => {
        if (code && code !== 0) process.exitCode = code;
        resolve();
      });
      child.on("error", (err) => {
        console.error(`tail failed: ${err.message}`);
        process.exitCode = 1;
        resolve();
      });
    });
    return;
  }

  const content = readFileSync(logPath, "utf-8");
  const lines = tailLines(content, opts.lines);
  if (lines.length > 0) {
    console.log(lines.join("\n"));
  }
}
