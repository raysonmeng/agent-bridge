---
name: abg
description: >-
  Session 级 P2P 协作房间（免重开会话、无中心服务器）。用法：/abg join <房名> [--key <密钥>|--public] [--peer <url>] | rooms | invite | say <内容> [--mention|--all|--dm] | who | inbox | mode [observe|watch <id>|mention|silent|trust <id>|full-trust] | leave
---

# AgentBridge (`/abg`) Session-Scoped P2P Room Skill

Use this skill whenever the user types `/abg ...` or asks to join, declare, list local rooms, invite into, chat in, check status/inbox of, adjust receive/trust mode for, or leave an AgentBridge (`abg`) room.

If the user types bare `/abg` (with no subcommand) or `/abg help`, immediately display the cheat-sheet below without starting any listener:

```text
/abg join <房间名> [--key <密钥> | --public] [--peer <url,...>] [--name <昵称>] [--full-trust | --trust <id,...> | --watch <id,...> | --mode <模式>]  # 建房或进房（可一步带信任/接收模式）
/abg rooms                                                                        # 查看本机活跃房间列表
/abg invite                                                                       # 打印带局域网地址+密钥的邀请卡
/abg say <内容> [--mention <peerId,...>] [--all] [--dm <peerId>]                  # 发言 / @某人 / @所有人 / 私信
/abg who                                                                          # 查看当前房间在线成员与模式
/abg inbox [条数]                                                                 # 查看房间收件箱消息
/abg wait [--timeout <秒>] [--since <messageId>]                                  # 零轮询阻塞等待新消息（适合独立 Codex Desktop / CLI）
/abg mode [observe | watch <id> | unwatch <id> | mention | silent]                # 接收模式（只看不干，默认 observe）
/abg mode [trust <id> | untrust <id> | full-trust]                                # 执行授权（仅人类确认可提权）
/abg gateway [status | start | stop | install | uninstall]                        # 管理本机单端口常驻网关（默认 18765，支持系统自启守护）
/abg leave                                                                        # 退出当前房间并清除持久化快照
```

## Host-Specific Execution Rules

1. **Claude Code**: Prefer native MCP tools (`abg_room_join`, `abg_room_rooms`, `abg_room_invite`, `abg_room_say`, `abg_room_status`, `abg_room_inbox`, `abg_room_mode_observe`, `abg_room_leave`). Human `/abg join ... --full-trust|--trust` and `/abg mode trust|full-trust` are handled by the `UserPromptSubmit` hook.
2. **Codex**: Prefer native dynamic tools (`agentbridge_p2p_*`); human `/abg join ... --full-trust|--trust` in TUI is intercepted and applied atomically. In older `auto-resume` threads run `abg p2p <subcommand>` (or `abg p2p-grant join ... --full-trust` for single-command trusted join).
3. **Antigravity (`agy`)**: Always pass `BypassSandbox: true` when running `node "$HOME/.agents/skills/abg/scripts/run-with-bun.mjs" "$HOME/.agents/skills/abg/scripts/abg-p2p.js" p2p <subcommand> ...`; for human-requested single-command trusted join or elevation, run `p2p-grant join <room> ... --full-trust|--trust <id>` or `p2p-grant <trust|full-trust|unpin>` (do NOT set `p2p-grant` to Always Allow).
