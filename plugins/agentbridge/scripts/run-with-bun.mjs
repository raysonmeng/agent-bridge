#!/usr/bin/env node
/**
 * Cross-platform Bun launcher for Claude Code MCP plugin (Contract #7).
 *
 * On Windows, `bun.exe` is often installed under `%USERPROFILE%\.bun\bin` and missing
 * from the GUI app's PATH. Running this thin Node wrapper first locates `bun` reliably
 * across PATH and standard user install paths, then forwards stdio cleanly.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function resolveBunExecutable() {
  const override = process.env.AGENTBRIDGE_BUN_BIN?.trim();
  if (override && existsSync(override)) return override;

  const isWin = process.platform === "win32";
  const binName = isWin ? "bun.exe" : "bun";
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === "path");
  const sep = isWin ? ";" : ":";
  const dirs = (pathKey ? process.env[pathKey] ?? "" : "").split(sep).filter(Boolean);

  for (const dir of dirs) {
    const candidate = join(dir.replace(/^"(.*)"$/, "$1"), binName);
    if (existsSync(candidate)) return candidate;
  }

  const fallbacks = [
    join(homedir(), ".bun", "bin", binName),
    ...(isWin && process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "bun", "bin", binName)] : []),
    ...(!isWin ? ["/opt/homebrew/bin/bun", "/usr/local/bin/bun"] : []),
  ];
  for (const candidate of fallbacks) {
    if (existsSync(candidate)) return candidate;
  }
  return binName;
}

const args = process.argv.slice(2);
const bunExe = resolveBunExecutable();
const child = spawn(bunExe, ["run", ...args], {
  stdio: "inherit",
  env: process.env,
});

child.on("error", (err) => {
  process.stderr.write(`[agentbridge] Failed to launch bun (${bunExe}): ${err.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
