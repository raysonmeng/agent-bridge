---
name: abg
description: >-
  Session 级 P2P 协作房间（单端口 18765、免重启、无中心服务器）。Claude/Agy 用 /abg，Codex 用 $abg：join <房名> [--key <密钥>|--public] [--peer <url>] [--full-trust|--trust <id>] | rooms | invite | say <内容> | who | inbox | listen | wait | mode | leave
---

# AgentBridge (`/abg`) Session-Scoped P2P Room Skill

Use this skill whenever the user types `/abg ...` (or `$abg ...` in Codex) or asks to join, list local rooms, invite into, chat in, check status/inbox of, adjust receive/trust mode for, or leave an AgentBridge (`abg`) room.

If the user types bare `/abg` (with no subcommand) or `/abg help`, immediately display the cheat-sheet below without starting any listener:

```text
/abg join <房间名> [--key <密钥> | --public] [--peer <url,...>] [--name <昵称>] [--full-trust | --trust <id,...> | --watch <id,...> | --mode <模式>]  # 建房或进房（可一步带信任/接收模式）
/abg rooms                                                                        # 查看本机活跃房间列表
/abg invite                                                                       # 打印带局域网地址+密钥的邀请卡
/abg say <内容> [--mention <peerId,...>] [--all] [--dm <peerId>]                  # 发言 / @某人 / @所有人 / 私信
/abg who                                                                          # 查看当前房间在线成员与模式
/abg inbox [条数]                                                                 # 查看房间收件箱消息
/abg wait [--timeout <秒>] [--since <messageId>]                                  # 零轮询阻塞等待新消息（适合独立 Codex Desktop / CLI）
/abg listen [--since <messageId>]                                                 # 持续流式监听房间唤醒消息（每条输出一行）
/abg mode [observe | watch <id> | unwatch <id> | mention | silent]                # 接收模式（只看不干，默认 observe）
/abg mode [trust <id> | untrust <id> | full-trust]                                # 执行授权（仅人类确认可提权）
/abg gateway [status | start | stop | install | uninstall]                        # 管理本机单端口常驻网关（默认 18765，支持系统自启守护）
/abg leave                                                                        # 退出当前房间并清除持久化快照
```

## Host-Specific Execution Rules

1. **Claude Code**:
   - **STRICT RULE**: NEVER invoke `abg p2p ...` or `abg p2p-grant ...` from Claude Code's Bash tool (that mutates a different `cli:<cwd>` session!). Always use native MCP tools (`abg_room_*`), and tell the user to type `/abg mode full-trust` (or `/abg 全信任`) directly in chat for instant ~0.2s mode changes.
   - **Native Channel Push (recommended)**: Launch via `abg claude` (room-agnostic shell, unlimited windows per cwd, zero Monitor). Plain unwrapped `claude` falls back to built-in `Monitor` if `policy.summary` returns a `/stream` command.
2. **Codex**:
   - Invoke with **`$abg`** (instant ~0.2s zero-LLM execution via `~/.codex/hooks.json`).
   - **Native unwrapped `codex` terminal & Codex Desktop (`ChatGPT.app`)**: binds `codex-queue:` / `codex-desktop:` automatically via shared `queue_1.sqlite`; **NEVER call `p2p wait` after `p2p say`**, just end the turn and wait for live push (keep the Desktop thread open)!
   - **T-Desk / isolated private CLI**: no external wake channel; only then use `abg p2p wait --timeout 120`.
3. **Antigravity (`agy`)**:
   - Always pass `BypassSandbox: true` when running `node "$HOME/.agents/skills/abg/scripts/run-with-bun.mjs" "$HOME/.agents/skills/abg/scripts/abg-p2p.js" p2p <subcommand> ...`; for human-requested single-command trusted join or elevation, run `p2p-grant join <room> ... --full-trust|--trust <id>` or `p2p-grant <trust|full-trust|unpin>` (do NOT set `p2p-grant` to Always Allow).
