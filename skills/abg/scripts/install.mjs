#!/usr/bin/env node
/**
 * One-command installer for the self-contained AgentBridge (`abg`) Session P2P Skill.
 *
 * Installs `SKILL.md` + bundled `abg-p2p.js` + `run-with-bun.mjs` + `codex-abg-hook.mjs`
 * into the universal canonical directory WITHOUT duplicating across host-specific directories:
 *   - ~/.agents/skills/abg/   (canonical single source — discovered by Antigravity & Codex!)
 *   - ~/.claude/skills/abg/   (ONLY when the Claude Code `agentbridge` plugin is NOT installed;
 *                              when the plugin IS installed, `/agentbridge:abg` + plugin hooks
 *                              already handle `/abg`, so any legacy duplicate is removed cleanly!)
 *
 * Also cleans up legacy duplicate copies under `~/.codex/skills/abg` and
 * `~/.gemini/config/skills/abg` so Codex and Antigravity each show ONLY ONE `abg` skill,
 * and wires `~/.codex/hooks.json` directly to `~/.agents/skills/abg/scripts/codex-abg-hook.mjs`.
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

function hasInstalledClaudePlugin(home) {
  const installedJson = join(home, ".claude", "plugins", "installed_plugins.json");
  if (existsSync(installedJson)) {
    try {
      const parsed = JSON.parse(readFileSync(installedJson, "utf-8"));
      const plugins = parsed?.plugins;
      if (plugins && typeof plugins === "object") {
        const entry = plugins["agentbridge@agentbridge"];
        if (Array.isArray(entry) && entry.length > 0) return true;
      }
    } catch {
      /* ignore */
    }
  }
  const cacheDir = join(home, ".claude", "plugins", "cache", "agentbridge", "agentbridge");
  return existsSync(cacheDir);
}

function registerCodexInstantHook(home, dryRun) {
  const codexDir = join(home, ".codex");
  const hookScript = join(home, ".agents", "skills", "abg", "scripts", "codex-abg-hook.mjs");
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
  let updatedExisting = false;
  let changed = false;
  for (const group of cfg.hooks.UserPromptSubmit) {
    if (!Array.isArray(group?.hooks)) continue;
    for (const h of group.hooks) {
      if (typeof h?.command === "string" && h.command.includes("codex-abg-hook.mjs")) {
        updatedExisting = true;
        if (h.command !== command) {
          h.command = command;
          changed = true;
        }
      }
    }
  }
  if (!updatedExisting) {
    cfg.hooks.UserPromptSubmit.push({
      hooks: [{ type: "command", command }],
    });
    changed = true;
  }
  if (changed || !existsSync(hooksJsonPath)) {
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

function targetSkillDirs(home = homedir(), opts = {}) {
  const claudePluginInstalled =
    typeof opts.claudePluginInstalled === "boolean" ? opts.claudePluginInstalled : hasInstalledClaudePlugin(home);
  const dirs = [join(home, ".agents", "skills", "abg")];
  // Only install fallback `~/.claude/skills/abg` when the native Claude Code plugin is NOT installed.
  // When the plugin IS installed, `/agentbridge:abg` + plugin hooks already serve `/abg`, so installing
  // a second global skill would show duplicate `/abg` and `/agentbridge:abg` entries in Claude's menu!
  if (!claudePluginInstalled) {
    dirs.push(join(home, ".claude", "skills", "abg"));
  }
  return dirs;
}

function legacyDuplicateSkillDirs(home = homedir(), opts = {}) {
  const claudePluginInstalled =
    typeof opts.claudePluginInstalled === "boolean" ? opts.claudePluginInstalled : hasInstalledClaudePlugin(home);
  const legacy = [
    join(home, ".codex", "skills", "abg"),
    join(home, ".gemini", "config", "skills", "abg"),
  ];
  if (claudePluginInstalled) {
    legacy.push(join(home, ".claude", "skills", "abg"));
  }
  return legacy;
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
  for (const dest of targetSkillDirs(home, opts)) {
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
  // Remove legacy duplicate skill copies so Codex / Antigravity / Claude each show ONLY ONE `abg` entry!
  for (const dup of legacyDuplicateSkillDirs(home, opts)) {
    if (resolve(dup) === resolve(srcRoot)) continue;
    if (!dryRun && existsSync(dup)) {
      rmSync(dup, { recursive: true, force: true });
    }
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
