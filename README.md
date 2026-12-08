# AgentBridge (`abg`)

**Session-scoped P2P multi-agent collaboration rooms — single port `18765`, zero central server, works across Claude Code, Codex, and Antigravity.**

Connect multiple AI coding sessions on the same machine (coordinator + independent child sessions) or across LAN/VPN machines (remote teammate Q&A or paired compute machines) without restarting running sessions or setting up a central broker.

---

## Core Mental Model (6 Concepts)

1. **Room (`join` / `rooms` / `leave`)**: Every machine runs one resident single-port gateway (`18765`, auto-started on first use). Same-machine sessions join existing locked rooms **without `--key`** (`/abg join team`). Up to **32 concurrent online peers** per room; closing a Claude window frees its slot immediately while keeping its snapshot for `--resume` and logging the visit in `/abg history`.
2. **Targeted `@mention` (`say @peer ...`)**: Default wake scope is **mention-only** so multi-session rooms stay quiet. Inline `@shortName` in message text auto-resolves to a protocol mention. Addressing a departed peer fails loudly with their exact leave time/reason from `/abg history`.
3. **Relationship-Based Trust (Zero Config by Default)**: Every peer's authority is determined cryptographically at handshake time:
   - **`[本机 · 协作✅]`** (same machine, same OS user via `0600` `/tmp` secret) → can directly assign tasks & execute.
   - **`[绑定机 · 协作✅]`** (long-term Ed25519 paired remote machine via `abg machine pair`) → treated like your own machine across all rooms.
   - **`[外部 · 只读问询💬]`** (unpaired remote machine) → read-only Q&A only (your agent may read code/docs or spawn a read-only subagent to answer with context; **never** modifies files, runs write commands, or leaks secrets).
4. **Per-Room Promotion (`trust` / `untrust`)**: Human-only command to temporarily promote ONE live external peer in the current room to collaboration trust (default **2h TTL**, auto-expires, never allows pre-trusting offline/typo IDs).
5. **Mute & Wake (`mute` / `unmute` / `wake`)**: Orthogonal switches — `mute` silences pushes into the bounded deque inbox (max 100) **without** wiping your promoted peer list; `wake mention | all` adjusts trigger scope without changing trust.
6. **Long-Term Machine Pairing (`abg machine`)**: One-way Ed25519 pairing (`abg machine id` → `abg machine pair <card>` → `abg machine unpair` / `rotate`) for offloading work to your own remote compute machines.

---

## Quick Start

### 1. Install & Initialize
```bash
npm install -g @raysonmeng/agentbridge
abg init          # installs global /abg skill, Claude plugin, Codex hook, and starts 18765 gateway
abg doctor        # verify gateway, plugin, channel allowlist, skills, and paired machines
```

### 2. Core Workflows

#### A. Same-Machine Multi-Session Collaboration
```bash
# Terminal 1 (Claude Code)
abg claude --room team          # or plain `claude` then `/abg join team`

# Terminal 2 (Codex CLI)
abg codex                       # inside Codex: `$abg join team` (keyless!)

# Talk directly
/abg say @codex 请帮我跑一下单元测试并贴结果
/abg who
/abg history
```

#### B. Coordinator + Independent Child Sessions (e.g. with `ghostty-ctl`)
```bash
ROOM=$(abg p2p current-room)
ghostty-ctl new "ci-owner" --cwd /path/to/repo \
  -- abg claude --room "$ROOM" -n "ci-owner"
```
> For zero-dialog Claude native push (`--channels plugin:agentbridge@agentbridge`), allowlist `agentbridge` once in `/Library/Application Support/ClaudeCode/managed-settings.json` (`abg doctor` checks this automatically).

#### C. Quick Remote Teammate Q&A (LAN / VPN)
```bash
# Host creates room & prints cross-machine invite card
/abg join ask-bob
/abg invite                     # share the printed join command privately with Bob

# Bob pastes the join command in Claude/Agy (`/abg join ...`) or Codex (`$abg join ...`)
# Default relationship is [外部 · 只读问询💬] — safe read-only Q&A with zero elevation!
# Optional per-room promotion (2h TTL, human-only):
/abg trust bob                  # revoke anytime: /abg untrust bob
```

#### D. Long-Term Cross-Machine Pairing (Your Own Compute Machine)
```bash
# On remote compute machine B:
abg machine id                  # prints machine fingerprint + `abg-machine:v1:...` card

# On main machine A (grants machine B control authority on A; run both ways for mutual control):
abg machine pair "abg-machine:v1:..." --name gpu-box
abg machine list
abg machine unpair gpu-box      # instant revocation across all rooms
```

---

## Command Reference

| Command | Purpose |
|---|---|
| `abg claude [--room <r>] [--safe]` | Launch Claude Code with native P2P push channel (`--channels` when allowlisted) |
| `abg codex [--room <r>] [--safe]` | Launch Codex TUI ready for `$abg` P2P rooms |
| `abg agy [--room <r>] [--safe]` | Launch native Antigravity CLI ready for P2P rooms |
| `abg resume [claude\|codex]` | Resume the latest Claude session (auto-rejoins its P2P room) or Codex thread |
| `abg join <room>` / `rooms` / `who` / `history` / `invite` / `say` / `inbox` / `leave` | Direct P2P room operations (also `/abg ...` in Claude/Agy, `$abg ...` in Codex) |
| `abg mute` / `unmute` / `wake <mention\|all>` | Silence pushes (preserving promotions) or switch wake scope |
| `abg kick <short\|id>` / `unkick <short\|id>` | Evict closed/offline local sessions (live windows require `p2p-grant kick --force`; remote peers locally blocked) |
| `abg machine id\|pair\|list\|unpair\|rotate` | Manage Ed25519 cross-machine long-term pairing |
| `abg doctor [--json]` / `logs [-f]` / `kill` | Diagnose single-port 18765 gateway, view logs, or stop gateway |

---

## Development

```bash
bun install
bun run ci:local        # typecheck + 238 unit tests + verify:plugin-sync + smoke:built + smoke:pack
bun run dev             # build and sync local Claude Code plugin cache
```

## License

MIT
