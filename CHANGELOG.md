# Changelog

All notable changes to `@raysonmeng/agentbridge` are documented in this file.

## `v0.2.0-alpha.10` (2026-12-23)

### Direct Chat & Live Process Output Inspection in `/ui`
- **Dedicated Human Console Identity (`cli:ui-human:<roomId>`)**:
  - `POST /ui/action { action: "send_command" }` now always sends via a dedicated `HumanUI` (`👤 人类控制台`) peer instead of impersonating the room Leader or another agent, preventing triangular `@` misfires; added 4,000-char limit and per-room rate limiting.
- **Full-Text Room Message Stream (`roomMessage` & `GET /ui/room-messages`)**:
  - Streams DLP-scrubbed full-text room messages (up to 4KB, 200-item ring buffer per room) separately from lightweight 72-char `UiThrowEvent` projectile summaries, while keeping third-party DMs strictly blind.
- **Local Session Process Output Inspection (`src/p2p/session-output.ts`)**:
  - Added read-only `GET /ui/session-output` and `GET /ui/session-output/stream` (authenticated via `X-ABG-UI-Token`, opaque `{inode, offset}` cursors, `lstat` symlink rejection, `realpath` root allowlist, credential file blocklist, secret redaction, and `>64KB` screenshot line skipping) supporting Claude Code JSONL, Codex rollout JSONL, and T-Coder `~/.tas/relay-streams/*.ndjson`.
- **Single-Timeline Chat Drawer & Transparent Auto-Fading Livestream Overlay**:
  - Upgraded the right inspector into a collapsible, resizable, maximizable single-timeline chat drawer (100% full-width canvas when closed) with `All / Chat / Tool / Thinking` filters, opt-in live output stream toggle, `rAF` incremental `appendChild`, sticky-bottom scroll with unread jump button, and multi-line `Enter` / `Shift+Enter` composer.
  - Replaced the fixed feed panel with a transparent, auto-fading livestream bullet overlay in the bottom-left corner.
- **Security Hardening & Remote Chassis Merging**:
  - Added local `Host` (DNS Rebinding protection) and `Sec-Fetch-Site` validation across all `/ui*` routes.
  - Merged offline remote peers sharing the same paired machine IP into their paired machine chassis (eliminating phantom "外部访客" frames and empty isolation vestibules) and displayed accurate online/offline counts.

### Codex/CLI Dead-Process Zombie Seat Auto-Reaping
- `abg p2p` reports the host CLI `ownerPid` (identifying standalone `codex` CLI processes while excluding shared `app-server` / `ChatGPT.app`).
- Gateway proactively checks `ownerPid` liveness: killed workers immediately flip `windowOpen = false` (unblocking normal `/abg kick`) and auto-leave after a 60s grace window to free room slots.

## `v0.2.0-alpha.9` (2026-12-22)

### First-Class `tcoder` & `tdesk` Agent Types + `/stream` `system` Tag
- **First-class `tdesk` (`T-Desk`) `agentType` Support & `/stream` `system` Tag**:
  - Added `"tdesk"` to `P2PAgentType` / `isP2PAgentType()`, `defaultDisplayName("tdesk") → "T-Desk"`, `tdesk:<name>-xxxxxx` peer IDs, and snapshot/gateway/daemon/proxy validation.
  - Added `--agent-type tdesk`, `AGENTBRIDGE_AGENT_TYPE=tdesk`, and `tdesk:<chatId>` session prefix support across all `abg p2p` / `abg p2p-grant` subcommands.
  - Coupled `tdesk` hosted session `windowOpen` to active `/stream` listeners and classified `tdesk` as `surface: "gui"` (desktop monitor workstation) with ocean-cyan (`#0ea5e9`) jacket & `D` badge in `/ui`.
  - Added optional `system?: boolean` to `InboxItem` so `/stream` listeners can reliably distinguish presence/mode system notices (`📢`) from regular chat items.
- **First-class `tcoder` (`T-Coder`) `agentType` Support**:
  - Added `"tcoder"` to `P2PAgentType` / `isP2PAgentType()`, `defaultDisplayName("tcoder") → "T-Coder"`, `tcoder:<name>-xxxxxx` peer IDs, and snapshot/gateway/daemon/proxy validation.
  - Added `--agent-type tcoder`, `AGENTBRIDGE_AGENT_TYPE=tcoder`, and `tcoder:<threadId>` session prefix support across all `abg p2p` / `abg p2p-grant` subcommands.
  - Coupled `tcoder` (and `cli`) hosted session `windowOpen` presence to active `/stream` listeners (starts `false` on restore without stream, flips `true` on `/stream` connect, back to `false` when the last listener disconnects).
  - Added `/ui` solo detection for `tcoder-ui` / `codex --remote` (`TCODER_BRIDGE_TOKEN`), Transsion purple `#7d54ec` character jacket & `T` emblem, and drag-to-room `$abg join` injection.

### Visualizer UI (`/ui`) & Gateway Enhancements
- **Click-to-Command in `/ui` (`POST /ui/action { action: "send_command" }`)**:
  - Clicking any online room peer opens an inline direct-command input box (with quick-action presets & floating bar fallback in compact/`?aside=0` views) to send `@mention` collaboration instructions immediately from the canvas.
- **Smooth Horizontal Matrix Expansion & Reorg Animation**:
  - Fixed single-column room locking (`1×N` snake) so rooms monotonically expand horizontally (`1 → 2 → 3 → 4 → 5` columns) with damped wall/desk interpolation, cyan-gold expansion flash, and smooth actor glide.
- **Instant `/ui/events` Snapshot Broadcast & `sessionKey` Exposure**:
  - `join`, `activity` (`doing`), `role`, `leave`, and `/stream` connect/disconnect push fresh UI snapshots immediately (eliminating 3s race on initial handoff projectiles), and `/ui/state` exposes `sessionKey` for local hosted peers.
- **Embed Mode (`?embed=1`), `ResizeObserver`, `postMessage` Bridge & `HEAD /ui`**:
  - Supports compact iframe/webview embedding (`?embed=1&room=<id>&aside=0`), `ResizeObserver` keep-alive tab recovery, bidirectional `postMessage` (`abg:open-session`, `abg:focus-room`, `abg:focus-peer`), and `HEAD /ui` + `HEAD /ui/state` health probes.
- **Camera Lock, Pathfinding, Global Skin Tones & Cross-Machine Curved Wires**:
  - Default locked overview camera (click room to focus, click outside room to return; unlock for free zoom/pan; double-clicking actors never shifts coordinates).
  - 14px fine-grid A* pathfinding treating seated peers as solid obstacles with 3-tier anti-stuck recovery; 6 diverse global skin tones; obstacle-free cubic Bézier cross-machine wires with collision-free orb transit.

### Room Numbering, Rejoin Deduplication, Codex Smart Queue & Reliability
- **Monotonic, never-reused room join numbers (`#01`, `#02`, ...)**:
  - Tracks `highestJoinNumber` persisted in room snapshots and visit history, propagated via `welcome` and `peer_list`; `JoinRoomResult` includes `joinNumber` and `joinTag`.
- **Same-session rejoin deduplication & Background Claude subprocess guard**:
  - Preserves `#NN` on same-session rejoin; `/gateway/proxy/register` retires superseded stale `peerId` routes atomically; skips `AGENTBRIDGE_AUTO_JOIN_*` for Claude internal background subprocesses.
- **Codex GUI/CLI smart queue & Accurate `/abg kick` liveness**:
  - Buffers messages in gateway while Codex is busy, coalesces into 1 turn on idle, yields 30s on human `turn_aborted`; evaluates target's own loopback socket liveness on `/abg kick`.
- **Codex Subagent/Guardian filtering, Headless SSH `abg ui` hint & `postinstall` PATH auto-fix**.

## `v0.2.0-alpha.8` (2026-12-19)
- Deduplicated global `/abg` skill installation to canonical `~/.agents/skills/abg` (removing duplicate Codex / Antigravity / Claude entries while wiring `~/.codex/hooks.json` directly to the canonical hook script).
- Included localhost visualizer `uiUrl` (`http://127.0.0.1:<port>/ui`) in room create/join results.

## `v0.2.0-alpha.7` (2026-12-19)
- Added 4 distinct `/ui` presence lifecycle animations (`join`, `leave`, `kicked`, `window_closed`/`timeout`), sticky non-shifting seat slots + 「整理工位」, 995-name English auto-naming pool, actor select/hover polish, and Codex Desktop GUI busy detection improvements.
