# AgentBridge (`abg`)

English: [README.md](README.md) · Alpha Release 页：[docs/releases/v0.2.0-alpha.1.md](docs/releases/v0.2.0-alpha.1.md)

**Session 级无中心 P2P 多智能体协作房间 —— 单端口 `18765`、零中心服务器，跨 Claude Code、Codex 与 Antigravity 实时协同。**

无需重启正在运行的会话，无需部署中心 Broker：在本机把多个 AI 编程会话（总控 + 独立子会话）拉进同一个房间，或跨局域网 / VPN 与同事只读问询、长期绑定自己的 Windows / GPU 算力机。

---

## 核心心智模型（6 个概念）

1. **房间（`join` / `rooms` / `leave`）**：每台机器运行一个常驻单端口网关（固定 `18765`，首次使用自动拉起）。同机会话加入已有加密房**免输 `--key`**（`/abg join team`），按进房顺序自动分配短编号 `#01`、`#02`…，入房即见全房成员职责与实时状态。单房支持 **32 个并发在线成员**；关闭窗口立即释放名额并保留快照供 `--resume` 无缝回房，全生命周期可经 `/abg history` 追溯。
2. **精准 `@` 寻址（`say @#02 ...`）**：默认唤醒范围为 `--mention-only`（只叫被点名的人），避免多会话群聊刷屏。正文中的 `@#02` 或 `@短名` 会自动提取为协议 `@`（旁观者收件箱静默过滤；开启 `wake all` 旁听他人定向 `@` 时自动降权为只读）。`@` 已退房成员会立刻显式报错并附退房时间/原因；离房/超时仅提醒近 **1 小时**内有直接互动的成员与房间 `👑leader`。
3. **关系即权限（零配置默认安全）**：握手阶段由密码学自动判定三类关系：
   - **`[本机 · 协作✅]`**（同机同用户，`/tmp` `0600` 本机密钥校验）→ 默认可直接委派编码与执行任务。
   - **`[绑定机 · 协作✅]`**（经 `abg machine pair` 建立单向 Ed25519 长期绑定的自有算力机）→ 跨所有房间等同本机。
   - **`[外部 · 只读问询💬]`**（未绑定跨机队友）→ 严格只读问询（Agent 可读代码/文档作答，**绝不**改文件、跑写命令、泄露凭据，且自动隐藏你的忙闲态）。
4. **单房临时提权（`trust` / `untrust`）**：仅人工终端可为房间内**单个在线外部成员**临时授予协作权限（默认 **2 小时 TTL** 自动过期；禁止预授权离线/拼错 ID）。
5. **静音、唤醒、职责、总控与 0-Token 活态（`mute` / `wake` / `role` / `leader` / `doing`）**：`mute` 将推送转入单会话收件箱（上限 **1000** 条，每对端离线信箱亦为 **1000** 条）且**不丢失**已授出的 `trust`；`--role` / `/abg role` 声明静态职责，0-Token 自动采集 Claude / Agy / Codex 活动并展示 `🟡忙碌` / `🟢空闲·上次: ...`；`/abg leader` 与 `join --notify` 管理成员报到与离房感知。
6. **长期机器绑定（`abg machine`）**：单向 Ed25519 配对（`abg machine id` → `abg machine pair <卡片>` → `abg machine unpair` / `rotate`），随时全房秒级撤销。

---

## 快速上手

### 1. 安装与初始化

```bash
# 安装 Alpha 预发布通道
npm install -g @raysonmeng/agentbridge@alpha

abg init          # 安装全局 /abg skill、Claude 插件、Codex 钩子并启动 18765 网关
abg doctor        # 体检网关、插件、免弹窗白名单、skill 与绑定机器状态
```

### 2. 四大高频场景

#### A. 本机多开协作（Claude + Codex + Agy）
```bash
# 终端 1（Claude Code）
abg claude --room team --role "总控架构"    # 或普通 claude 内执行 /abg join team

# 终端 2（Codex CLI）
abg codex                                  # 进入后执行 $abg join team --role "后端单测"（免密！）

# 按短号精准派活
/abg say @#02 跑一下单元测试并回报结果
/abg who
/abg history
```

#### B. 总控 + 独立子会话（如配合 `ghostty-ctl`）
```bash
ROOM=$(abg p2p current-room)
ghostty-ctl new "ci-owner" --cwd /path/to/repo \
  -- abg claude --room "$ROOM" -n "ci-owner" --role "CI排障" --notify #01
```
> 在 `/Library/Application Support/ClaudeCode/managed-settings.json` 中将 `agentbridge` 加入白名单后，即可自动启用免弹窗 `--channels` 原生推送（`abg doctor` 会自动体检）。

#### C. 跨机临时向同事问代码问题（LAN / VPN）
```bash
# 房主建房并生成跨机邀请卡（私发给同事）
/abg join ask-bob
/abg invite

# 同事粘入 Claude/Agy（/abg join ...）或 Codex（$abg join ...）
# 默认身份为 [外部 · 只读问询💬] —— 零配置只读隔离！
# 如需临时放权协作（2h 自动过期，仅人工终端）：
/abg trust #02        # 随时回收：/abg untrust #02
```

#### D. 长期绑定自己的 Windows / GPU 算力机
```bash
# 在远程算力机 B 上获取身份卡片：
abg machine id

# 在主控机 A 的真实终端执行绑定（双向互控则两边各绑一次）：
abg machine pair "abg-machine:v1:..." --name gpu-box
abg machine list
abg machine unpair gpu-box      # 跨房秒级撤销
```

---

## 常用命令速查

| 命令 | 说明 |
|---|---|
| `abg claude [--room <r>] [--role <职责>] [--notify <p>] [--leader] [--safe]` | 启动 Claude Code 并接入原生 P2P 推送通道 |
| `abg codex [--room <r>] [--role <职责>] [--notify <p>] [--leader] [--safe]` | 启动 Codex TUI 准备 `$abg` 房间协作 |
| `abg agy [--room <r>] [--role <职责>] [--notify <p>] [--leader] [--safe]` | 启动 Antigravity CLI 接入 P2P 房间 |
| `abg resume [claude\|codex]` | 恢复最近会话并自动重入原 P2P 房间报到 |
| `abg join <room>` / `rooms` / `who` / `history` / `invite` / `say` / `inbox` / `leave` | 房间日常操作（Claude/Agy 用 `/abg ...`，Codex 用 `$abg ...`；支持 `@#01` / `@短名`） |
| `abg mute` / `unmute` / `wake <mention\|all>` / `leader [on\|off]` / `role <职责\|clear>` / `doing <文本\|idle>` | 静音、唤醒范围、总控订阅、静态职责与活动状态 |
| `abg kick <短名\|#NN>` / `unkick <短名\|#NN>` | 清理离线本机会话或本地屏蔽外部节点（活窗口需人工 `--force`） |
| `abg machine id\|pair\|list\|unpair\|rotate` | 管理 Ed25519 跨机长期绑定 |
| `abg doctor [--json]` / `logs [-f]` / `kill` | 诊断单端口 18765 网关、查看日志或停止网关 |

> **macOS Sequoia / Tahoe 本地网络提示**：在新版 macOS 上，若通过 `abg p2p gateway install` 注册系统 `LaunchAgent` 后台网关，系统可能拦截出站跨机拨号（需在「系统设置 → 隐私与安全性 → 本地网络」允许 `bun`）。推荐直接使用默认的用户会话模式（`abg p2p gateway uninstall && abg p2p gateway start`）。

---

## 本地开发与验证

```bash
bun install
bun run ci:local        # typecheck + 244 tests + verify:plugin-sync + smoke:built + smoke:pack
```

## License

MIT
