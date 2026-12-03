#!/usr/bin/env node
/**
 * One-command installer for the self-contained AgentBridge (`abg`) Session P2P Skill.
 *
 * Installs `SKILL.md` + bundled `abg-p2p.js` + `run-with-bun.mjs` into global skill
 * discovery directories for Claude Code, Codex, and Antigravity:
 *   - ~/.agents/skills/abg/        (universal standard — Antigravity / Codex / Claude)
 *   - ~/.claude/skills/abg/        (Claude Code global skills)
 *   - ~/.codex/skills/abg/         (Codex global skills)
 *   - ~/.gemini/config/skills/abg/ (Antigravity global skills)
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(scriptDir, "..");

const REQUIRED_FILES = [
  "SKILL.md",
  "scripts/abg-p2p.js",
  "scripts/run-with-bun.mjs",
  "scripts/codex-abg-hook.mjs",
  "scripts/install.mjs",
];

function registerCodexInstantHook(home, dryRun) {
  const codexDir = join(home, ".codex");
  const hookScript = join(codexDir, "skills", "abg", "scripts", "codex-abg-hook.mjs");
  const hooksJsonPath = join(codexDir, "hooks.json");
  const command = `node "${hookScript}"`;
  if (dryRun) return hooksJsonPath;
  mkdirSync(codexDir, { recursive: true });
  let cfg = {};
  if (existsSync(hooksJsonPath)) {
    try {
      cfg = JSON.parse(readFileSync(hooksJsonPath, "utf-8")) || {};
    } catch {
      cfg = {};
    }
  }
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};
  if (!Array.isArray(cfg.hooks.UserPromptSubmit)) cfg.hooks.UserPromptSubmit = [];
  const already = cfg.hooks.UserPromptSubmit.some(
    (group) =>
      Array.isArray(group?.hooks) &&
      group.hooks.some((h) => typeof h?.command === "string" && h.command.includes("codex-abg-hook.mjs")),
  );
  if (!already) {
    cfg.hooks.UserPromptSubmit.push({
      hooks: [{ type: "command", command }],
    });
    writeFileSync(hooksJsonPath, JSON.stringify(cfg, null, 2) + "\n", "utf-8");
  }
  return hooksJsonPath;
}

function targetSkillDirs(home = homedir()) {
  const dirs = [
    join(home, ".agents", "skills", "abg"),
    join(home, ".claude", "skills", "abg"),
    join(home, ".codex", "skills", "abg"),
    join(home, ".gemini", "config", "skills", "abg"),
  ];
  return dirs;
}

export function installAbgSkill(opts = {}) {
  const home = opts.home ?? homedir();
  const dryRun = Boolean(opts.dryRun);
  const srcRoot = opts.srcRoot ?? skillRoot;

  for (const rel of REQUIRED_FILES) {
    const abs = join(srcRoot, rel);
    if (!existsSync(abs)) {
      throw new Error(`Missing required skill file: ${abs} (run \`bun run build:skill\` first)`);
    }
  }

  const installed = [];
  for (const dest of targetSkillDirs(home)) {
    if (resolve(dest) === resolve(srcRoot)) {
      installed.push(dest);
      continue;
    }
    if (!dryRun) {
      mkdirSync(dirname(dest), { recursive: true });
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(join(dest, "scripts"), { recursive: true });
      for (const rel of REQUIRED_FILES) {
        cpSync(join(srcRoot, rel), join(dest, rel));
      }
      if (process.platform !== "win32") {
        try {
          chmodSync(join(dest, "scripts", "abg-p2p.js"), 0o755);
          chmodSync(join(dest, "scripts", "run-with-bun.mjs"), 0o755);
          chmodSync(join(dest, "scripts", "codex-abg-hook.mjs"), 0o755);
          chmodSync(join(dest, "scripts", "install.mjs"), 0o755);
        } catch {
          /* ignore */
        }
      }
    }
    installed.push(dest);
  }
  if (opts.registerCodexHook !== false) {
    registerCodexInstantHook(home, dryRun);
  }
  return installed;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const dryRun = process.argv.includes("--dry-run");
  const targets = installAbgSkill({ dryRun });
  console.log(dryRun ? "Dry-run install targets:" : "✅ Installed self-contained `abg` P2P skill to:");
  for (const dir of targets) {
    console.log(`  - ${dir}`);
  }
  console.log("\nNow type `/abg join <room>` in any Claude Code, Codex, or Antigravity session.");
}
