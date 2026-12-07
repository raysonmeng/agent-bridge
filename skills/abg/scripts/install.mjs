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

const CLAUDE_WRAPPER_START = "# >>> agentbridge claude channel >>>";
const CLAUDE_WRAPPER_END = "# <<< agentbridge claude channel <<<";

function buildPosixClaudeWrapper() {
  return [
    CLAUDE_WRAPPER_START,
    "claude() {",
    "  local _abg_passthrough=0",
    "  local _abg_args=()",
    "  local _abg_rewrote_channel=0",
    "  local _abg_managed_allowed=0",
    '  local _abg_ms="/Library/Application Support/ClaudeCode/managed-settings.json"',
    '  [ ! -f "$_abg_ms" ] && _abg_ms="/etc/claude-code/managed-settings.json"',
    '  if [ -f "$_abg_ms" ] && grep -q "allowedChannelPlugins" "$_abg_ms" 2>/dev/null && grep -q "agentbridge" "$_abg_ms" 2>/dev/null; then',
    "    _abg_managed_allowed=1",
    "  fi",
    '  local _abg_flag="--dangerously-load-development-channels"',
    '  [ "$_abg_managed_allowed" = "1" ] && _abg_flag="--channels"',
    '  while [ "$#" -gt 0 ]; do',
    '    case "$1" in',
    "      -p|--print|-v|--version|-h|--help|mcp|plugin|config|doctor|update|install|migrate-installer|setup-token|auth|api|agents|auto-mode)",
    "        _abg_passthrough=1; break ;;",
    "      --dangerously-load-development-channels=plugin:agentbridge@agentbridge)",
    '        _abg_args+=("$_abg_flag" plugin:agentbridge@agentbridge); _abg_rewrote_channel=1; shift; continue ;;',
    "      --dangerously-load-development-channels)",
    '        if [ "${2:-}" = "plugin:agentbridge@agentbridge" ]; then',
    '          _abg_args+=("$_abg_flag" plugin:agentbridge@agentbridge); _abg_rewrote_channel=1; shift 2; continue',
    "        fi",
    "        _abg_passthrough=1; break ;;",
    "      --dangerously-load-development-channels=*)",
    "        _abg_passthrough=1; break ;;",
    "      --channels=plugin:agentbridge@agentbridge)",
    '        _abg_args+=("$_abg_flag" plugin:agentbridge@agentbridge); _abg_rewrote_channel=1; shift; continue ;;',
    "      --channels)",
    '        if [ "${2:-}" = "plugin:agentbridge@agentbridge" ]; then',
    '          _abg_args+=("$_abg_flag" plugin:agentbridge@agentbridge); _abg_rewrote_channel=1; shift 2; continue',
    "        fi",
    "        _abg_passthrough=1; break ;;",
    "      --channels=*)",
    "        _abg_passthrough=1; break ;;",
    "    esac",
    '    _abg_args+=("$1"); shift',
    "  done",
    '  if [ "$_abg_passthrough" = "1" ] || [ "${AGENTBRIDGE_NO_CHANNEL_WRAPPER:-0}" = "1" ]; then',
    '    command claude "$@"',
    '  elif [ "$_abg_rewrote_channel" = "1" ]; then',
    '    AGENTBRIDGE_CLAUDE_CHANNEL=1 AGENTBRIDGE_P2P_ONLY=1 command claude "${_abg_args[@]}"',
    "  else",
    '    AGENTBRIDGE_CLAUDE_CHANNEL=1 AGENTBRIDGE_P2P_ONLY=1 command claude "$_abg_flag" plugin:agentbridge@agentbridge "${_abg_args[@]}"',
    "  fi",
    "}",
    CLAUDE_WRAPPER_END,
  ].join("\n");
}

function registerShellClaudeWrapper(home, dryRun) {
  if (process.platform === "win32") return [];
  const block = buildPosixClaudeWrapper();
  const candidates = [join(home, ".zshrc"), join(home, ".bashrc")];
  const updated = [];
  for (const rcPath of candidates) {
    if (!existsSync(rcPath)) continue;
    const content = readFileSync(rcPath, "utf-8");
    let next;
    const startIdx = content.indexOf(CLAUDE_WRAPPER_START);
    const endIdx = content.indexOf(CLAUDE_WRAPPER_END);
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      next = content.slice(0, startIdx) + block + content.slice(endIdx + CLAUDE_WRAPPER_END.length);
    } else {
      const sep = content.endsWith("\n") ? "\n" : "\n\n";
      next = `${content}${sep}${block}\n`;
    }
    if (next !== content && !dryRun) {
      writeFileSync(rcPath, next, "utf-8");
    }
    updated.push(rcPath);
  }
  return updated;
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
  if (opts.registerShellWrapper !== false) {
    registerShellClaudeWrapper(home, dryRun);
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
