/**
 * Crisp inline SVG favicon for AgentBridge World (dark rounded badge + cyan bridge arc + 3 agent nodes).
 */
export const GATEWAY_UI_FAVICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
  `<rect x="1" y="1" width="30" height="30" rx="7" fill="#0f172a" stroke="#38bdf8" stroke-width="2"/>` +
  `<path d="M7 22 C10 11, 22 11, 25 22" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round"/>` +
  `<line x1="6" y1="22" x2="26" y2="22" stroke="#475569" stroke-width="2" stroke-linecap="round"/>` +
  `<circle cx="8" cy="19" r="3.4" fill="#e07a3f"/>` +
  `<circle cx="16" cy="11" r="3.6" fill="#818cf8"/>` +
  `<circle cx="24" cy="19" r="3.4" fill="#22c55e"/>` +
  `</svg>`;

const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(GATEWAY_UI_FAVICON_SVG)}`;

/**
 * Self-contained single-page HTML5 Canvas visualizer served at `http://127.0.0.1:18765/ui`.
 * Zero external CDN dependencies so it works offline, on corporate LANs, and in strict CSP browsers.
 */
export function renderGatewayUiHtml(uiActionToken = ""): string {
  const safeToken = uiActionToken.replace(/[^a-zA-Z0-9_-]/g, "");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AgentBridge World — 单端口 18765 实时多智能体工坊</title>
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}" />
  <style>
    :root {
      --bg: #0b1120; --card: #121b2e; --card-2: #18233a; --border: #273756;
      --fg: #e8eef9; --muted: #94a3b8; --accent: #38bdf8; --btn-hover: #213250;
    }
    body.warm {
      --bg: #d9e4cb; --card: #f7f1e3; --card-2: #ede2ca; --border: #bba37a;
      --fg: #1e293b; --muted: #5c5141; --accent: #0284c7; --btn-hover: #e3d3b3;
    }
    * { box-sizing: border-box; user-select: none; }
    html, body { width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; background: var(--bg); color: var(--fg); font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .app { display: flex; flex-direction: column; width: 100%; height: 100%; }
    header { display: flex; flex-wrap: nowrap; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 12px; background: var(--card); border-bottom: 1px solid var(--border); z-index: 20; min-height: 44px; }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; flex-shrink: 0; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px #22c55e; flex-shrink: 0; }
    .dot.offline { background: #ef4444; box-shadow: 0 0 8px #ef4444; }
    .pill { padding: 2px 7px; border-radius: 999px; background: var(--card-2); border: 1px solid var(--border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .room-tabs-wrap { flex: 1; min-width: 80px; overflow-x: auto; scrollbar-width: none; display: flex; align-items: center; }
    .room-tabs-wrap::-webkit-scrollbar { display: none; }
    .room-tabs { display: flex; flex-wrap: nowrap; gap: 5px; align-items: center; }
    .controls { display: flex; flex-wrap: nowrap; align-items: center; gap: 5px; flex-shrink: 0; }
    button { background: var(--card-2); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 4px 8px; font-size: 11.5px; cursor: pointer; white-space: nowrap; transition: background .14s, border-color .14s; }
    button:hover { background: var(--btn-hover); border-color: var(--accent); }
    button.active { background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #38bdf8; font-weight: 600; }
    .main { flex: 1; min-height: 0; display: flex; position: relative; }
    .stage { flex: 1; min-width: 0; position: relative; overflow: hidden; cursor: grab; }
    .stage:active { cursor: grabbing; }
    .stage.pointer { cursor: pointer; }
    canvas#world { width: 100%; height: 100%; display: block; }
    .hud-bottom-left { position: absolute; left: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; z-index: 12; }
    .legend-pop { display: none; flex-direction: column; gap: 6px; padding: 9px 11px; border-radius: 8px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 8px 24px rgba(0,0,0,0.32); font-size: 11px; max-width: 440px; }
    .legend-pop.open { display: flex; }
    .legend-row { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; }
    .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
    .dot-sw { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: 0; }
    .hud-chip-bar { display: flex; align-items: center; gap: 6px; }
    .hud-hint { padding: 3px 8px; border-radius: 6px; background: var(--card); border: 1px solid var(--border); color: var(--muted); font-size: 11px; opacity: 0.9; }
    .minimap-wrap { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; z-index: 12; }
    .zoom-bar { display: flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 7px; background: var(--card); border: 1px solid var(--border); font-family: ui-monospace, monospace; font-size: 11px; }
    .zoom-bar button { padding: 1px 6px; border: none; background: transparent; font-weight: 700; font-size: 13px; }
    canvas#minimap { border-radius: 8px; border: 1px solid var(--border); background: var(--card); cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,0.28); }
    aside { width: 292px; flex-shrink: 0; display: flex; flex-direction: column; background: var(--card); border-left: 1px solid var(--border); }
    @media (max-width: 920px) { aside { display: none; } }
    .panel-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 12px; }
    .inspector { padding: 10px 12px; border-bottom: 1px solid var(--border); line-height: 1.55; }
    .inspector .title { font-size: 13px; font-weight: 700; margin-bottom: 4px; display: flex; align-items: center; gap: 6px; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin: 5px 0; }
    .tag { padding: 1px 6px; border-radius: 4px; background: var(--card-2); border: 1px solid var(--border); font-size: 11px; }
    .tag-cli { border-color: #22c55e; color: #4ade80; }
    .tag-gui { border-color: #38bdf8; color: #38bdf8; }
    .tag-leader { border-color: #f59e0b; background: rgba(245,158,11,0.16); color: #fbbf24; font-weight: 700; }
    body.warm .tag-cli { color: #15803d; }
    body.warm .tag-gui { color: #0369a1; }
    body.warm .tag-leader { color: #b45309; }
    .feed { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
    .feed-item { padding: 7px 9px; border-radius: 7px; border: 1px solid var(--border); background: var(--card-2); }
    .feed-meta { display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px; font-size: 11px; color: var(--muted); }
    .badge { padding: 1px 6px; border-radius: 4px; font-weight: 600; }
    .b-task { background: rgba(245,158,11,0.16); color: #f59e0b; }
    .b-ask  { background: rgba(56,189,248,0.16); color: #38bdf8; }
    .b-dm   { background: rgba(168,85,247,0.16); color: #a855f7; }
    .b-bc   { background: rgba(16,185,129,0.16); color: #10b981; }
    .b-sys  { background: rgba(148,163,184,0.16); color: #94a3b8; }
    .feed-route { font-weight: 600; margin-bottom: 2px; word-break: break-all; }
    .feed-text { color: var(--muted); word-break: break-word; }
    label.chk { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); cursor: pointer; font-weight: 400; font-size: 11px; }
    .empty-banner { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); padding: 6px 12px; border-radius: 999px; background: var(--card); border: 1px solid var(--border); color: var(--muted); z-index: 12; pointer-events: none; display: none; }
    .tooltip { position: absolute; pointer-events: none; z-index: 16; padding: 4px 8px; border-radius: 6px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 4px 12px rgba(0,0,0,0.3); font-size: 11px; white-space: nowrap; display: none; }
    .toast { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); padding: 7px 14px; border-radius: 8px; background: var(--card); border: 1px solid var(--accent); box-shadow: 0 8px 24px rgba(0,0,0,0.35); color: var(--fg); font-size: 12px; font-weight: 500; z-index: 30; display: none; max-width: 460px; }
    .toast.err { border-color: #f43f5e; color: #fda4af; }
    body.warm .toast.err { color: #be123c; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(2,6,23,0.58); display: none; align-items: center; justify-content: center; z-index: 40; }
    .modal-backdrop.open { display: flex; }
    .modal-card { width: 340px; max-width: 92vw; padding: 14px 16px; border-radius: 10px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 14px 36px rgba(0,0,0,0.45); }
    .modal-title { font-size: 14px; font-weight: 700; margin-bottom: 6px; }
    .modal-body { font-size: 12px; color: var(--muted); line-height: 1.55; margin-bottom: 12px; }
    .modal-input { width: 100%; padding: 7px 9px; margin-bottom: 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--card-2); color: var(--fg); font-size: 12.5px; outline: none; display: none; }
    .modal-input:focus { border-color: var(--accent); }
    .modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
    button.danger { background: rgba(244,63,94,0.16); border-color: #f43f5e; color: #fda4af; }
    button.danger:hover { background: rgba(244,63,94,0.28); }
    body.warm button.danger { color: #be123c; }
    .inspector-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .inspector-actions select { background: var(--card-2); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 3px 6px; font-size: 11px; max-width: 150px; }
    .stage.dragging-actor { cursor: grabbing !important; }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div class="brand">
        <span id="connDot" class="dot"></span>
        <span>AgentBridge World</span>
        <span id="connLabel" class="pill">127.0.0.1:18765</span>
        <span id="statsLabel" class="pill">0 房间 · 0 成员</span>
      </div>
      <div class="room-tabs-wrap">
        <div id="roomTabs" class="room-tabs"></div>
      </div>
      <div class="controls">
        <button id="btnFocusAll" title="回到全景视角 (Esc)">全景</button>
        <button id="btnFocusPlaza" title="聚焦未入房庭院">庭院</button>
        <button id="btnRecompact" title="整理工位与房间尺寸（消除离房空位）">整理工位</button>
        <button id="btnCurfew" title="宵禁模式：所有人回自己工位坐好（摸鱼也在工位上，仍可正常说话与聊天）">宵禁</button>
        <button id="btnHideStale" title="隐藏超过 24 小时无活动的旧房间">过滤旧房</button>
        <button id="btnMode" class="active">实时本机</button>
        <button id="btnDemoThrow" style="display:none">试扔消息</button>
        <button id="btnTheme" title="切换暗色 / 暖色木纹主题">主题</button>
      </div>
    </header>

    <div class="main">
      <div id="stageWrap" class="stage">
        <canvas id="world"></canvas>
        <div id="emptyBanner" class="empty-banner">本机当前暂无活跃房间或会话，可点右上角「演示模式」预览</div>
        <div id="toast" class="toast"></div>
        <div id="hoverTip" class="tooltip"></div>

        <div class="hud-bottom-left">
          <div id="legendPop" class="legend-pop">
            <div class="legend-row">
              <strong>阵营</strong>
              <span><i class="swatch" style="background:#e07a3f"></i>Claude</span>
              <span><i class="swatch" style="background:#22c55e"></i>Codex</span>
              <span><i class="swatch" style="background:#6366f1"></i>Antigravity</span>
              <span><i class="swatch" style="background:#d6b384"></i>CLI/未知(纸箱)</span>
              <span><i class="swatch" style="background:#475569;border:1px dashed #38bdf8"></i>外部访客</span>
              <span><i class="swatch" style="background:#fbbf24;border:1px solid #b45309"></i>金色皇冠 = 房间 Leader</span>
            </div>
            <div class="legend-row">
              <strong>客户端</strong>
              <span><i class="swatch" style="background:#0f2b1e;border:1px solid #22c55e"></i>CLI 终端屏 (&gt;_)</span>
              <span><i class="swatch" style="background:#0f2c48;border:1px solid #38bdf8"></i>GUI 桌面屏</span>
            </div>
            <div class="legend-row">
              <strong>状态</strong>
              <span><i class="dot-sw" style="background:#22c55e"></i>空闲游走</span>
              <span><i class="dot-sw" style="background:#f59e0b"></i>忙碌工作</span>
              <span><i class="dot-sw" style="background:#f97316"></i>高频爆忙</span>
              <span><i class="dot-sw" style="background:#f43f5e"></i>待恢复/离线</span>
              <span><i class="dot-sw" style="background:#38bdf8"></i>跨机中继</span>
            </div>
          </div>
          <div class="hud-chip-bar">
            <button id="btnLegend">? 图例</button>
            <span id="focusHint" class="hud-hint">拖拽小人进出房间 · 点房间右上 × 关闭 · 单击聚焦</span>
          </div>
        </div>

        <div class="minimap-wrap">
          <div class="zoom-bar">
            <button id="btnZoomOut">−</button>
            <span id="zoomLabel">90%</span>
            <button id="btnZoomIn">+</button>
          </div>
          <canvas id="minimap" width="196" height="122"></canvas>
        </div>
      </div>

      <aside>
        <div class="panel-head">
          <span>角色详情</span>
          <button id="btnFollow" style="display:none">跟随视角</button>
        </div>
        <div id="inspector" class="inspector">
          <div style="color:var(--muted)">点击任意小人或工位查看实时状态、CLI/GUI 形态、所属机器与当前动态。</div>
        </div>
        <div class="panel-head">
          <span>实时投递动态</span>
          <label class="chk"><input id="chkPrivacy" type="checkbox" /> 隐私脱敏</label>
        </div>
        <div id="feed" class="feed"></div>
      </aside>
    </div>
  </div>

  <div id="confirmModal" class="modal-backdrop">
    <div class="modal-card">
      <div id="modalTitle" class="modal-title">确认操作</div>
      <div id="modalBody" class="modal-body"></div>
      <input id="modalInput" class="modal-input" type="text" placeholder="输入新房间名（如 sprint-review）" autocomplete="off" />
      <div class="modal-actions">
        <button id="btnModalCancel">取消</button>
        <button id="btnModalOk" class="danger">确认</button>
      </div>
    </div>
  </div>

  <script>
  (() => {
    const UI_ACTION_TOKEN = '${safeToken}';
    let uiActionToken = UI_ACTION_TOKEN;
    const canvas = document.getElementById('world');
    const ctx = canvas.getContext('2d');
    const mini = document.getElementById('minimap');
    const mctx = mini.getContext('2d');
    const stageWrap = document.getElementById('stageWrap');
    const feedEl = document.getElementById('feed');
    const inspectorEl = document.getElementById('inspector');
    const btnFollow = document.getElementById('btnFollow');
    const zoomLabel = document.getElementById('zoomLabel');
    const roomTabsEl = document.getElementById('roomTabs');
    const connDot = document.getElementById('connDot');
    const connLabel = document.getElementById('connLabel');
    const statsLabel = document.getElementById('statsLabel');
    const emptyBanner = document.getElementById('emptyBanner');
    const chkPrivacy = document.getElementById('chkPrivacy');
    const btnMode = document.getElementById('btnMode');
    const btnDemoThrow = document.getElementById('btnDemoThrow');
    const btnLegend = document.getElementById('btnLegend');
    const legendPop = document.getElementById('legendPop');
    const hoverTip = document.getElementById('hoverTip');
    const focusHint = document.getElementById('focusHint');
    const toastEl = document.getElementById('toast');
    const confirmModal = document.getElementById('confirmModal');
    const modalTitleEl = document.getElementById('modalTitle');
    const modalBodyEl = document.getElementById('modalBody');
    const modalInputEl = document.getElementById('modalInput');
    const btnModalCancel = document.getElementById('btnModalCancel');
    const btnModalOk = document.getElementById('btnModalOk');

    let toastTimer = null;
    function showToast(msg, isError) {
      toastEl.textContent = msg;
      toastEl.classList.toggle('err', Boolean(isError));
      toastEl.style.display = 'block';
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, isError ? 4200 : 2800);
    }

    let pendingModalAction = null;
    let pendingModalCancel = null;
    function openConfirmModal(title, body, okLabel, onConfirm, opts) {
      const o = opts || {};
      modalTitleEl.textContent = title;
      modalBodyEl.textContent = body;
      btnModalOk.textContent = okLabel || '确认';
      btnModalOk.classList.toggle('danger', o.danger !== false);
      btnModalOk.classList.toggle('active', o.danger === false);
      if (o.inputDefault !== undefined) {
        modalInputEl.style.display = 'block';
        modalInputEl.value = o.inputDefault;
        modalInputEl.placeholder = o.inputPlaceholder || '输入新房间名';
        setTimeout(() => { modalInputEl.focus(); modalInputEl.select(); }, 20);
      } else {
        modalInputEl.style.display = 'none';
        modalInputEl.value = '';
      }
      pendingModalAction = onConfirm;
      pendingModalCancel = o.onCancel || null;
      confirmModal.classList.add('open');
    }
    function closeConfirmModal(cancelled) {
      confirmModal.classList.remove('open');
      const cancelFn = cancelled ? pendingModalCancel : null;
      pendingModalAction = null;
      pendingModalCancel = null;
      if (cancelFn) cancelFn();
    }
    btnModalCancel.onclick = () => closeConfirmModal(true);
    confirmModal.onclick = (e) => { if (e.target === confirmModal) closeConfirmModal(true); };
    modalInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); btnModalOk.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeConfirmModal(true); }
    });
    btnModalOk.onclick = () => {
      const fn = pendingModalAction;
      const val = modalInputEl.value.trim();
      closeConfirmModal(false);
      if (fn) void fn(val);
    };

    function openCreateRoomModalForActor(a, dropX, dropY) {
      const baseSlug = (a.name || 'room')
        .replace(/^#\d+\s+/, '')
        .replace(/^Claude·|^Codex·|^Agy·|^Agy-CLI·/i, '')
        .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 18) || 'collab';
      const suggested = 'room-' + baseSlug.toLowerCase();
      openConfirmModal(
        '新建房间并移入「' + a.name + '」',
        '输入新房间名，将立刻创建房间并把该会话拉入其中（本机其他会话随后可直接拖拽加入）：',
        '创建并移入',
        async (roomName) => {
          const clean = (roomName || '').trim();
          if (!clean) {
            showToast('房间名不能为空', true);
            if (dropX !== undefined) snapBacks.push({ actor: a, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
            return;
          }
          if (!/^[a-zA-Z0-9._\u4e00-\u9fa5-]{1,48}$/.test(clean)) {
            showToast('房间名仅允许字母、数字、中文、._-，最多 48 字', true);
            if (dropX !== undefined) snapBacks.push({ actor: a, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
            return;
          }
          await callUiAction({
            action: 'move_to_room',
            actorKind: a.actorKind,
            peerId: a.peerId,
            soloId: a.soloId,
            fromRoomId: a.roomId,
            targetRoomId: clean,
            create: true,
          });
        },
        {
          danger: false,
          inputDefault: suggested,
          inputPlaceholder: '例如：design-sync / fix-ci',
          onCancel: () => {
            if (dropX !== undefined) snapBacks.push({ actor: a, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
          },
        }
      );
    }

    async function refreshUiActionToken() {
      try {
        const res = await fetch('/ui/token', { cache: 'no-store' });
        if (!res.ok) return false;
        const data = await res.json();
        if (data && typeof data.uiToken === 'string' && data.uiToken) {
          uiActionToken = data.uiToken;
          return true;
        }
      } catch {}
      return false;
    }

    async function callUiAction(payload, _retried) {
      if (demoMode) {
        showToast('演示模式下仅预览，切回「实时本机」即可执行真实操作', true);
        return false;
      }
      actionInFlightCount++;
      try {
        const res = await fetch('/ui/action', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-ABG-UI-Token': uiActionToken,
          },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({ ok: false, error: '返回解析失败' }));
        // If gateway restarted while tab stayed open, auto-refresh same-origin UI token and retry once!
        if (res.status === 403 && !_retried && typeof data.error === 'string' && data.error.includes('token')) {
          const refreshed = await refreshUiActionToken();
          if (refreshed) return callUiAction(payload, true);
        }
        if (!res.ok || !data.ok) {
          showToast(data.error || '操作失败', true);
          return false;
        }
        if (data.snapshot) rebuildWorldFromSnapshot(data.snapshot);
        showToast(data.message || '操作已完成', false);
        return true;
      } catch (err) {
        showToast('网络请求失败: ' + String(err), true);
        return false;
      } finally {
        actionInFlightCount = Math.max(0, actionInFlightCount - 1);
      }
    }

    function requestCloseRoom(roomId) {
      const z = zoneById.get(roomId);
      const count = z ? z.peerCount : 0;
      openConfirmModal(
        '关闭本机房间「' + roomId + '」',
        '将优雅退出该房间内的全部 ' + count + ' 个本机会话（不会强杀窗口进程，它们会退回到未入房庭院）。确认关闭吗？',
        '确认关闭房间',
        async () => {
          const ok = await callUiAction({ action: 'close_room', roomId });
          if (ok && focusedRoomId === roomId) focusAll(false);
        }
      );
    }

    const dragActor = { active: false, candidate: null, actor: null, wx: 0, wy: 0, dropZone: null, dropMode: 'none' };
    /** Pending drop-landing positions so a moved actor visually lands right where you dropped it (WYSIWYG)! */
    const pendingDrops = new Map();
    /** Spring snap-back animation when a user drops an actor on invalid empty canvas space. */
    const snapBacks = [];

    let mapTheme = 'dark';
    let demoMode = false;
    let hideStaleRooms = false;
    let curfewMode = false;
    try { curfewMode = localStorage.getItem('abg_ui_curfew') === '1'; } catch {}
    const btnCurfew = document.getElementById('btnCurfew');
    if (btnCurfew && curfewMode) btnCurfew.classList.add('active');
    let selectedId = null;
    let focusedRoomId = null;
    let hoveredTarget = null;
    let lastHoveredActorId = null;
    let followSelected = false;
    let userHasCamera = false;
    let time = 0;
    let es = null;
    let lastSnapshot = null;
    let viewW = 1200, viewH = 800, dpr = 1;
    let floorPatternCache = { theme: null, room: null, yard: null };
    /** Stable room display order so rooms NEVER swap left/right positions mid-drag or when one peer turns busy! */
    const roomOrderIndex = new Map();
    let nextRoomOrderSeq = 0;
    /**
     * Sticky seat slots & monotonic layout bounds:
     * - Existing peers/solos keep their exact slot index (col, row) when others join or leave.
     * - New arrivals fill the first vacant slot freed by someone leaving, or append at the end.
     * - Room cols/rows/width/height & plaza cols/rows only grow during a live session (never shrink and shift everyone!).
     * - Clicking "整理工位" or refreshing the page resets sticky slots & compacts everything cleanly.
     */
    const roomSeatSlots = new Map();
    const roomHighWater = new Map();
    const plazaSeatSlots = new Map();
    let plazaHighWaterCols = 0;
    let plazaHighWaterRows = 0;
    let plazaHighWaterInnerW = 0;
    let plazaHighWaterY = 0;
    /** Track in-flight UI drag action to avoid SSE snapshot race overwriting optimistic move mid-flight. */
    let actionInFlightCount = 0;

    const cam = { x: 420, y: 260, zoom: 0.9, tx: 420, ty: 260, tzoom: 0.9 };
    const pointer = { dragging: false, moved: false, sx: 0, sy: 0, cx: 0, cy: 0 };

    const ACTOR_RADIUS = 12;
    const DESK_HALF_W = 28;
    const DESK_HALF_H = 16;
    const WALL_H = 22;

    const AGENT_STYLE = {
      claude:  { name: 'Claude',      jacket: '#d97236', trim: '#f5b076', dark: '#8d3f18', skin: '#f6d2b6', hair: '#3b2419', glow: '#f97316' },
      codex:   { name: 'Codex',       jacket: '#1ea355', trim: '#6ee7b7', dark: '#115e32', skin: '#f4d3b8', hair: '#1d293b', glow: '#22c55e' },
      agy:     { name: 'Antigravity', jacket: '#5755d6', trim: '#a5b4fc', dark: '#312e81', skin: '#f5d6be', hair: '#1f2347', glow: '#818cf8' },
      cli:     { name: 'CLI',         jacket: '#64748b', trim: '#cbd5e1', dark: '#334155', skin: '#e6c5a7', hair: '#334155', glow: '#94a3b8' },
      unknown: { name: '未知/CLI',    jacket: '#7c6a56', trim: '#e2c496', dark: '#4c3f32', skin: '#d8b485', hair: '#4c3f32', glow: '#d6b384' },
    };

    const STATUS_COLOR = {
      idle: '#22c55e',
      busy: '#f59e0b',
      super: '#f97316',
      sleep: '#f43f5e',
      offline: '#64748b',
    };

    const zones = [];
    const zoneById = new Map();
    const actorById = new Map();
    let actors = [];
    const remoteIslands = [];
    const remoteCables = [];
    let hostFrame = null;
    const projectiles = [];
    const rings = [];
    const particles = [];
    const portalFlashes = new Map();
    const seenThrowIds = new Set();
    /** Recent server-pushed leave reasons keyed by roomId+peerId (distinguishes kicked/killed vs graceful leave!). */
    const recentLeaveKinds = new Map();
    /** Active departure ghosts so leaving / kicked / window-closed actors play a distinct exit animation before vanishing! */
    const departingEffects = [];
    let hasLoadedInitialSnapshot = false;

    function hashStr(s) {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
      return Math.abs(h);
    }

    function escapeHtml(s) {
      return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function shortLabel(s, max) {
      const str = String(s || '');
      return str.length > max ? str.slice(0, max - 1) + '…' : str;
    }

    function formatTime(ts) {
      const d = new Date(ts || Date.now());
      return d.toTimeString().slice(0, 8);
    }

    /** Format how long an agent has been idle/slacking since lastWorkedAt (returns empty string if unavailable or <1m). */
    function formatIdleDuration(lastWorkedAt, compact) {
      if (!lastWorkedAt || typeof lastWorkedAt !== 'number' || lastWorkedAt <= 0) return '';
      const diffMs = Math.max(0, Date.now() - lastWorkedAt);
      const mins = Math.floor(diffMs / 60000);
      if (mins < 1) return compact ? '' : '刚刚工作过';
      if (mins < 60) return compact ? (mins + 'm') : (mins + ' 分钟没干活');
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) {
        const remM = mins % 60;
        return compact ? (hrs + 'h') : (remM > 0 ? (hrs + ' 小时 ' + remM + ' 分钟没干活') : (hrs + ' 小时没干活'));
      }
      const days = Math.floor(hrs / 24);
      const remH = hrs % 24;
      return compact ? (days + 'd') : (remH > 0 ? (days + ' 天 ' + remH + ' 小时没干活') : (days + ' 天没干活'));
    }

    function themePalette() {
      if (mapTheme === 'warm') {
        return {
          bg: '#d9e4cb', bgGrid: 'rgba(92,81,65,0.06)',
          hostBg: '#ebe4d3', hostBorder: '#9e845c', hostBar: '#dfd3bc', hostText: '#2c251c',
          roomFloor: '#f3ebd8', roomWall: '#d6c3a1', roomWallCap: '#9e7d50', roomBorder: '#b29468',
          roomShadow: 'rgba(92,69,36,0.16)',
          plazaFloor: '#d5e4c2', plazaBorder: '#84a56f',
          visitorFloor: '#e4ecf3', visitorBorder: '#648db3',
          deskTop: '#c49662', deskRim: '#7c5731', deskLeg: '#5b3f22',
          chairSeat: '#5a4d41', chairBack: '#3e352d',
          labelBg: 'rgba(248,243,232,0.88)', labelBorder: 'rgba(130,104,68,0.42)', labelText: '#1e293b',
          plaqueBg: '#3b3126', plaqueText: '#f8f2e4',
          remoteBg: '#dfeaf4', remoteBorder: '#0284c7',
          dimMask: 'rgba(217,228,203,0.52)',
        };
      }
      return {
        bg: '#0b1120', bgGrid: 'rgba(56,189,248,0.04)',
        hostBg: '#10182b', hostBorder: '#35507a', hostBar: '#17233b', hostText: '#e2e8f0',
        roomFloor: '#18243b', roomWall: '#253655', roomWallCap: '#3b5682', roomBorder: '#334c75',
        roomShadow: 'rgba(3,7,18,0.42)',
        plazaFloor: '#112126', plazaBorder: '#24585c',
        visitorFloor: '#14223a', visitorBorder: '#2d6394',
        deskTop: '#6c5139', deskRim: '#3f2e20', deskLeg: '#291e14',
        chairSeat: '#334155', chairBack: '#1e293b',
        labelBg: 'rgba(11,17,32,0.82)', labelBorder: 'rgba(71,98,140,0.45)', labelText: '#e2e8f0',
        plaqueBg: '#0f172a', plaqueText: '#e8eef9',
        remoteBg: '#13243b', remoteBorder: '#38bdf8',
        dimMask: 'rgba(8,13,26,0.52)',
      };
    }

    function ensureFloorPatterns() {
      if (floorPatternCache.theme === mapTheme && floorPatternCache.room && floorPatternCache.yard) return;
      const roomTile = document.createElement('canvas');
      roomTile.width = 48; roomTile.height = 24;
      const rctx = roomTile.getContext('2d');
      if (mapTheme === 'warm') {
        rctx.fillStyle = '#f2ead7'; rctx.fillRect(0, 0, 48, 24);
        rctx.fillStyle = '#ece2cb'; rctx.fillRect(0, 12, 48, 12);
        rctx.fillStyle = 'rgba(150,122,82,0.14)';
        rctx.fillRect(0, 11, 48, 1); rctx.fillRect(0, 23, 48, 1);
        rctx.fillRect(24, 0, 1, 12); rctx.fillRect(8, 12, 1, 12);
      } else {
        rctx.fillStyle = '#18243a'; rctx.fillRect(0, 0, 48, 24);
        rctx.fillStyle = '#1a2740'; rctx.fillRect(0, 12, 48, 12);
        rctx.fillStyle = 'rgba(148,163,184,0.06)';
        rctx.fillRect(0, 11, 48, 1); rctx.fillRect(0, 23, 48, 1);
        rctx.fillRect(24, 0, 1, 12); rctx.fillRect(10, 12, 1, 12);
      }
      const yardTile = document.createElement('canvas');
      yardTile.width = 32; yardTile.height = 32;
      const yctx = yardTile.getContext('2d');
      if (mapTheme === 'warm') {
        yctx.fillStyle = '#d6e3c4'; yctx.fillRect(0, 0, 32, 32);
        yctx.fillStyle = 'rgba(104,132,82,0.10)';
        yctx.fillRect(0, 0, 16, 16); yctx.fillRect(16, 16, 16, 16);
        yctx.fillStyle = 'rgba(84,112,64,0.15)';
        yctx.fillRect(4, 10, 2, 2); yctx.fillRect(22, 24, 2, 2);
      } else {
        yctx.fillStyle = '#112126'; yctx.fillRect(0, 0, 32, 32);
        yctx.fillStyle = 'rgba(52,211,153,0.035)';
        yctx.fillRect(0, 0, 16, 16); yctx.fillRect(16, 16, 16, 16);
        yctx.fillStyle = 'rgba(52,211,153,0.08)';
        yctx.fillRect(6, 10, 2, 2); yctx.fillRect(22, 22, 2, 2);
      }
      floorPatternCache = {
        theme: mapTheme,
        room: ctx.createPattern(roomTile, 'repeat'),
        yard: ctx.createPattern(yardTile, 'repeat'),
      };
    }

    function roomLatestActivityTs(room) {
      let latest = 0;
      for (const p of (room.peers || [])) {
        const ts = p.activity && p.activity.updatedAt ? p.activity.updatedAt : 0;
        if (ts > latest) latest = ts;
      }
      return latest;
    }

    function isRoomStale(room, nowMs) {
      const peers = room.peers || [];
      if (peers.some(p => p.activity && p.activity.state === 'busy')) return false;
      if (peers.some(p => (p.recentMsgCount || 0) > 0)) return false;
      const latest = roomLatestActivityTs(room);
      if (latest > 0 && nowMs - latest < 24 * 60 * 60 * 1000) return false;
      if (peers.some(p => p.connected && p.windowOpen !== false && !p.offline)) return false;
      return true;
    }

    function roomActiveScore(room, nowMs) {
      const peers = room.peers || [];
      let score = 0;
      for (const p of peers) {
        if (p.activity && p.activity.state === 'busy') score += 50;
        if ((p.recentMsgCount || 0) > 0) score += 25;
        if (p.connected && p.windowOpen !== false && !p.offline) score += 10;
      }
      if (isRoomStale(room, nowMs)) score -= 100;
      return score;
    }

    function allocateStickySlots(slotMap, activeIds) {
      const activeSet = new Set(activeIds);
      for (const id of [...slotMap.keys()]) {
        if (!activeSet.has(id)) slotMap.delete(id);
      }
      const used = new Set(slotMap.values());
      for (const id of activeIds) {
        if (slotMap.has(id)) continue;
        let idx = 0;
        while (used.has(idx)) idx++;
        slotMap.set(id, idx);
        used.add(idx);
      }
      let maxSlot = -1;
      for (const idx of slotMap.values()) {
        if (idx > maxSlot) maxSlot = idx;
      }
      return maxSlot + 1;
    }

    function computeRoomLayout(room, nowMs) {
      const peers = room.peers || [];
      const regulars = peers.filter(p => p.local || p.pairedMachine);
      const visitors = peers.filter(p => !p.local && !p.pairedMachine);
      const hasRemote = peers.some(p => !p.local);
      let slotMap = roomSeatSlots.get(room.roomId);
      if (!slotMap) {
        slotMap = new Map();
        roomSeatSlots.set(room.roomId, slotMap);
      }
      const slotCount = Math.max(1, allocateStickySlots(slotMap, regulars.map(p => p.peerId)));
      const prevHW = roomHighWater.get(room.roomId);
      const targetCols = slotCount <= 2 ? slotCount : slotCount <= 6 ? 3 : slotCount <= 12 ? 4 : 5;
      // Keep columns sticky once set so existing peers stay in the exact same (col, row) coordinates!
      const cols = prevHW ? prevHW.cols : targetCols;
      const neededRows = Math.max(1, Math.ceil(slotCount / cols));
      const rows = prevHW ? Math.max(prevHW.rows, neededRows) : neededRows;
      const deskStepX = 116;
      const deskStepY = 98;
      const padX = 46;
      const visitorW = visitors.length > 0 ? 128 : (prevHW ? prevHW.visitorW : 0);
      const minRoomW = cols === 1 ? 260 : cols === 2 ? 330 : 370;
      const gridW = cols * deskStepX;
      const rawW = Math.max(minRoomW, padX * 2 + gridW + visitorW + (visitorW > 0 ? 22 : 0));
      const w = prevHW ? Math.max(prevHW.w, rawW) : rawW;
      const visitorMinH = visitors.length > 0 ? Math.max(130, 52 + visitors.length * 42) : 0;
      const mainH = WALL_H + 56 + rows * deskStepY + 66;
      const rawH = Math.max(246, mainH, WALL_H + 46 + visitorMinH);
      const h = prevHW ? Math.max(prevHW.h, rawH) : rawH;
      roomHighWater.set(room.roomId, { cols, rows, w, h, visitorW });
      return {
        regulars, visitors, hasRemote, cols, rows, deskStepX, deskStepY, visitorW, w, h, slotMap,
        stale: isRoomStale(room, nowMs),
      };
    }

    function inferState(peer) {
      if (peer.offline && !peer.connected) return 'offline';
      if (peer.activity && peer.activity.state === 'busy') {
        if ((peer.recentMsgCount || 0) >= 3) return 'super';
        return 'busy';
      }
      if ((peer.recentMsgCount || 0) >= 3) return 'super';
      if (peer.windowOpen === false) return 'sleep';
      return 'idle';
    }

    function inferTrust(peer) {
      if (peer.local) return 'local';
      if (peer.pairedMachine) return 'paired';
      return 'external';
    }

    function inferSurface(peer) {
      if (peer.surface === 'gui' || peer.surface === 'cli') return peer.surface;
      if (peer.agentType === 'agy') return 'gui';
      return 'cli';
    }

    function placeDeskSlot(z, d, idx, ownerId, ownerName, agentType, surface) {
      return {
        x: d.x,
        y: d.y,
        slotIndex: idx,
        ownerId: ownerId || null,
        ownerName: ownerName || '',
        agentType: agentType || 'unknown',
        surface: surface || 'cli',
      };
    }

    function seatPosForDesk(d) {
      return { x: d.x, y: d.y + 30 };
    }

    function rebuildWorldFromSnapshot(snap) {
      lastSnapshot = snap;
      const nowMs = snap.ts || Date.now();
      const rawRooms = (snap.rooms || []).slice();
      const filteredRooms = hideStaleRooms ? rawRooms.filter(r => !isRoomStale(r, nowMs)) : rawRooms;
      // Assign initial order by activity/size ONCE when first seen, then KEEP room positions STABLE!
      // Otherwise dragging a busy agent into room B suddenly makes room B swap places with room A,
      // causing every agent in room A/B to visually scatter across rooms!
      const unseen = filteredRooms.filter(r => !roomOrderIndex.has(r.roomId));
      if (unseen.length > 0) {
        unseen.sort((a, b) => {
          const diff = roomActiveScore(b, nowMs) - roomActiveScore(a, nowMs);
          if (diff !== 0) return diff;
          return (b.peerCount || 0) - (a.peerCount || 0) || a.roomId.localeCompare(b.roomId);
        });
        for (const r of unseen) {
          roomOrderIndex.set(r.roomId, nextRoomOrderSeq++);
        }
      }
      filteredRooms.sort((a, b) => (roomOrderIndex.get(a.roomId) ?? 9999) - (roomOrderIndex.get(b.roomId) ?? 9999));
      const solos = (snap.solos || []).slice();

      zones.length = 0;
      zoneById.clear();
      remoteIslands.length = 0;
      remoteCables.length = 0;

      const hostPadX = 34;
      const hostHeadH = 38;
      const yardTopH = 22;
      const roomGapX = 34;
      const roomGapY = 34;
      const maxRowW = 1120;

      // Clean up sticky maps for rooms that completely disappeared from snapshot
      const activeRoomIdSet = new Set(filteredRooms.map(r => r.roomId));
      for (const rid of [...roomSeatSlots.keys()]) {
        if (!activeRoomIdSet.has(rid)) {
          roomSeatSlots.delete(rid);
          roomHighWater.delete(rid);
        }
      }

      const roomRects = [];
      let curX = hostPadX;
      let curY = hostHeadH + yardTopH;
      let rowH = 0;
      let contentRight = hostPadX + 520;

      for (const r of filteredRooms) {
        const m = computeRoomLayout(r, nowMs);
        if (curX > hostPadX && curX + m.w > maxRowW) {
          curX = hostPadX;
          curY += rowH + roomGapY;
          rowH = 0;
        }
        roomRects.push({ room: r, meta: m, x: curX, y: curY, w: m.w, h: m.h });
        contentRight = Math.max(contentRight, curX + m.w);
        curX += m.w + roomGapX;
        rowH = Math.max(rowH, m.h);
      }

      const roomsBottom = roomRects.length > 0 ? (curY + rowH) : (hostHeadH + yardTopH);

      // Compute solo courtyard layout with sticky slots & monotonic dimensions so joining/leaving NEVER shifts other solos!
      const soloStepX = 114;
      const soloStepY = 98;
      const soloCount = solos.length;
      const soloSlotCount = allocateStickySlots(plazaSeatSlots, solos.map(s => s.id));
      const rawHostInnerW = Math.max(contentRight - hostPadX, soloSlotCount > 0 ? Math.min(soloSlotCount, 6) * soloStepX + 60 : 520);
      const plazaInnerW = Math.max(460, rawHostInnerW, plazaHighWaterInnerW);
      plazaHighWaterInnerW = plazaInnerW;
      const computedPlazaCols = Math.max(2, Math.floor((plazaInnerW - 56) / soloStepX));
      const plazaCols = plazaHighWaterCols > 0 ? plazaHighWaterCols : computedPlazaCols;
      plazaHighWaterCols = plazaCols;
      const neededPlazaRows = soloSlotCount > 0 ? Math.ceil(soloSlotCount / plazaCols) : 0;
      const plazaRows = Math.max(plazaHighWaterRows, neededPlazaRows);
      plazaHighWaterRows = plazaRows;
      const plazaH = plazaRows > 0 ? Math.max(150, 56 + plazaRows * soloStepY + 46) : 96;

      const hostX = 0;
      const hostY = 0;
      const hostW = plazaInnerW + hostPadX * 2;
      const rawPlazaY = roomsBottom + (roomRects.length > 0 ? 28 : 4);
      const plazaY = plazaHighWaterY > 0 ? Math.max(plazaHighWaterY, rawPlazaY) : rawPlazaY;
      plazaHighWaterY = plazaY;
      const hostH = plazaY + plazaH + 26;

      hostFrame = {
        x: hostX,
        y: hostY,
        w: hostW,
        h: hostH,
        headH: hostHeadH,
        hostName: snap.hostName || 'Localhost',
        lanPort: snap.lanPort || 18765,
        roomCount: filteredRooms.length,
        totalRooms: rawRooms.length,
        soloCount,
      };

      const seenIds = new Set();

      // Build rooms
      for (const rr of roomRects) {
        const { room, meta, x, y, w, h } = rr;
        const mainAreaW = w - meta.visitorW - (meta.visitorW > 0 ? 18 : 0);
        const gridW = meta.cols * meta.deskStepX;
        const gridOriginX = x + Math.max(28, (mainAreaW - gridW) / 2);
        const gridOriginY = y + WALL_H + 54;

        const desks = [];
        const deskByPeerId = new Map();
        for (let i = 0; i < meta.regulars.length; i++) {
          const p = meta.regulars[i];
          const slotIdx = meta.slotMap.get(p.peerId) ?? i;
          const col = slotIdx % meta.cols;
          const row = Math.floor(slotIdx / meta.cols);
          const dx = Math.round(gridOriginX + col * meta.deskStepX + meta.deskStepX * 0.5);
          const dy = Math.round(gridOriginY + row * meta.deskStepY);
          const desk = placeDeskSlot(null, { x: dx, y: dy }, slotIdx, p.peerId, p.displayName || p.peerId, p.agentType, inferSurface(p));
          desks.push(desk);
          deskByPeerId.set(p.peerId, desk);
        }

        const visitorArea = meta.visitors.length > 0
          ? { x: x + w - meta.visitorW - 14, y: y + WALL_H + 14, w: meta.visitorW, h: h - WALL_H - 28 }
          : null;
        const portal = meta.hasRemote ? { x: x + w - 24, y: y + WALL_H + 34 } : null;

        const z = {
          id: room.roomId,
          label: room.roomId,
          type: 'room',
          locked: Boolean(room.locked),
          stale: meta.stale,
          hasRemote: meta.hasRemote,
          x, y, w, h,
          floorY: y + WALL_H,
          desks,
          visitorArea,
          portal,
          peerCount: (room.peers || []).length,
        };
        zones.push(z);
        zoneById.set(z.id, z);

        let visIdx = 0;
        for (const p of (room.peers || [])) {
          const aid = 'peer:' + room.roomId + ':' + p.peerId;
          seenIds.add(aid);
          const trust = inferTrust(p);
          const state = inferState(p);
          const surface = inferSurface(p);
          const myDesk = deskByPeerId.get(p.peerId) || null;
          let homeX, homeY;
          if (myDesk) {
            const seat = seatPosForDesk(myDesk);
            homeX = seat.x; homeY = seat.y;
          } else if (visitorArea) {
            const stepY = Math.max(40, (visitorArea.h - 46) / Math.max(1, meta.visitors.length));
            homeX = Math.round(visitorArea.x + visitorArea.w * 0.5);
            homeY = Math.round(visitorArea.y + 34 + visIdx * stepY);
            visIdx++;
          } else {
            homeX = x + w * 0.5; homeY = y + h - 40;
          }

          let a = actorById.get(aid);
          if (!a) {
            // Check if this peer just landed from a user drag-and-drop -> spawn at exact drop spot & walk to seat!
            let initX = homeX, initY = homeY;
            let dropBubble = null;
            let spawnedFresh = false;
            for (const [key, drop] of [...pendingDrops.entries()]) {
              if (drop.targetRoomId === room.roomId && (Date.now() - drop.ts < 8000)) {
                const matchName = drop.name && (p.displayName || '').includes(drop.name.replace(/^#\d+\s+/, ''));
                if (drop.peerId === p.peerId || matchName) {
                  initX = Math.max(z.x + 20, Math.min(z.x + z.w - 20, drop.x));
                  initY = Math.max(z.floorY + 20, Math.min(z.y + z.h - 20, drop.y));
                  dropBubble = { text: '报到！', ttl: 2.2, maxTtl: 2.2, kind: 'task', ambient: false };
                  spawnParticles(initX, initY - 14, '#22c55e', 14);
                  pendingDrops.delete(key);
                  spawnedFresh = true;
                  break;
                }
              }
            }
            // Genuine new arrival into an already-loaded room -> crisp emerald warp-in beam + landing bounce!
            let spawnBeam = 0;
            if (!spawnedFresh && hasLoadedInitialSnapshot) {
              spawnBeam = 1.0;
              dropBubble = { text: '报到！', ttl: 2.2, maxTtl: 2.2, kind: 'chat', ambient: false };
              rings.push({ x: initX, y: initY - 6, r: 6, maxR: 46, alpha: 0.9, color: '#22c55e' });
              spawnParticles(initX, initY - 18, '#34d399', 14);
            }
            a = {
              id: aid,
              actorKind: 'peer',
              movable: Boolean(p.movable),
              peerId: p.peerId,
              roomId: room.roomId,
              zone: z,
              name: p.displayName || p.peerId,
              agent: AGENT_STYLE[p.agentType] ? p.agentType : 'unknown',
              surface,
              isLeader: Boolean(p.isLeader),
              role: p.role || (p.isLeader ? '房主' : ''),
              joinNumber: p.joinNumber,
              modeTag: p.modeTag || '',
              trust,
              state,
              activitySummary: (p.activity && p.activity.summary) || '',
              activityUpdatedAt: (p.activity && p.activity.updatedAt) || 0,
              lastWorkedAt: typeof p.lastWorkedAt === 'number' && p.lastWorkedAt > 0 ? p.lastWorkedAt : 0,
              remoteHost: p.remoteHost || '',
              pairedMachineLabel: p.pairedMachineLabel || '',
              recentMsgCount: p.recentMsgCount || 0,
              backlogCount: p.backlogCount || 0,
              connected: Boolean(p.connected),
              offline: Boolean(p.offline),
              windowOpen: p.windowOpen,
              desk: myDesk,
              x: initX, y: initY,
              homeX, homeY,
              tx: homeX, ty: homeY,
              waypoints: [],
              facing: 1,
              walkPhase: (hashStr(aid) % 100) * 0.1,
              moving: false,
              wanderWait: 1.0 + (hashStr(aid) % 30) * 0.12,
              chatterWait: 2.2 + (hashStr(aid) % 45) * 0.22,
              greetCooldown: 0,
              idleMode: (hashStr(aid) % 3 === 0 && myDesk) ? 'slack' : 'roam',
              idleModeTimer: 6 + (hashStr(aid) % 10),
              headingToDeskTimer: 0,
              chatPartnerId: null,
              chatScript: null,
              chatStep: 0,
              chatTimer: 0,
              bubble: dropBubble,
              hitFlash: dropBubble ? 1.0 : 0,
              spawnBeam,
              selectPop: spawnBeam > 0 ? 0.9 : 0,
              waveTimer: spawnBeam > 0 ? 1.2 : 0,
              mailboxCount: p.backlogCount || 0,
              stuckTime: 0,
              hash: hashStr(aid),
            };
            resolveActorStaticCollisions(a);
            actorById.set(aid, a);
          } else {
            const prevZoneX = a.zone ? a.zone.x : z.x;
            const prevZoneY = a.zone ? a.zone.y : z.y;
            const zoneMoved = Math.abs(prevZoneX - z.x) > 2 || Math.abs(prevZoneY - z.y) > 2;
            const layoutMoved = Math.hypot(a.homeX - homeX, a.homeY - homeY) > 6 || a.zone?.id !== z.id || zoneMoved;
            const prevState = a.state;
            a.zone = z;
            a.actorKind = 'peer';
            a.movable = Boolean(p.movable);
            a.roomId = room.roomId;
            a.name = p.displayName || p.peerId;
            a.agent = AGENT_STYLE[p.agentType] ? p.agentType : 'unknown';
            a.surface = surface;
            a.isLeader = Boolean(p.isLeader);
            a.role = p.role || (p.isLeader ? '房主' : '');
            a.joinNumber = p.joinNumber;
            a.modeTag = p.modeTag || '';
            a.trust = trust;
            a.state = state;
            a.activitySummary = (p.activity && p.activity.summary) || '';
            if (a.activitySummary && a.activitySummary !== a._lastSpokenSummary && (state === 'busy' || state === 'super')) {
              a._lastSpokenSummary = a.activitySummary;
              if (!a.bubble || a.bubble.ambient) {
                const txt = chkPrivacy.checked ? '处理任务中…' : shortLabel(a.activitySummary, 18);
                a.bubble = { text: txt, ttl: 3.4, maxTtl: 3.4, kind: 'work', ambient: true };
                a.chatterWait = 7.5 + Math.random() * 5;
              }
            }
            a.activityUpdatedAt = (p.activity && p.activity.updatedAt) || 0;
            if (state === 'busy' || state === 'super') {
              a.lastWorkedAt = Date.now();
            } else if (typeof p.lastWorkedAt === 'number' && p.lastWorkedAt > 0) {
              a.lastWorkedAt = p.lastWorkedAt;
            }
            a.remoteHost = p.remoteHost || '';
            a.pairedMachineLabel = p.pairedMachineLabel || '';
            a.recentMsgCount = p.recentMsgCount || 0;
            a.backlogCount = p.backlogCount || 0;
            a.connected = Boolean(p.connected);
            a.offline = Boolean(p.offline);
            a.windowOpen = p.windowOpen;
            a.desk = myDesk;
            a.homeX = homeX; a.homeY = homeY;
            if (p.backlogCount) a.mailboxCount = Math.max(a.mailboxCount, p.backlogCount);
            if (layoutMoved) {
              // Shift roaming actor by the exact zone delta so everyone rides smoothly with their room/courtyard!
              if (zoneMoved) {
                a.x += (z.x - prevZoneX);
                a.y += (z.y - prevZoneY);
              }
              a.waypoints = [];
              if (state !== 'idle' || a.x < z.x + 16 || a.x > z.x + z.w - 16 || a.y < z.floorY + 16 || a.y > z.y + z.h - 16) {
                a.x = homeX; a.y = homeY; a.tx = homeX; a.ty = homeY;
              } else {
                resolveActorStaticCollisions(a);
              }
            } else if (prevState === 'idle' && state !== 'idle') {
              // Session actually woke up and lit the monitor -> clear slow stroll timer and SPRINT to desk!
              a.headingToDeskTimer = 0;
              a.waypoints = [];
            }
          }
        }
      }

      // Build solo courtyard inside hostFrame (fixed-origin sticky grid so adding/removing a solo NEVER shifts others!)
      const plazaDesks = [];
      const soloGridW = plazaCols * soloStepX;
      const soloOriginX = hostX + hostPadX + Math.max(24, (plazaInnerW - soloGridW) / 2);
      const soloOriginY = plazaY + 54;
      for (let i = 0; i < solos.length; i++) {
        const s = solos[i];
        const slotIdx = plazaSeatSlots.get(s.id) ?? i;
        const col = slotIdx % plazaCols;
        const row = Math.floor(slotIdx / plazaCols);
        const dx = Math.round(soloOriginX + col * soloStepX + soloStepX * 0.5);
        const dy = Math.round(soloOriginY + row * soloStepY);
        plazaDesks.push(placeDeskSlot(null, { x: dx, y: dy }, slotIdx, s.id, s.displayName || s.id, s.agentType, s.surface || 'cli'));
      }

      const plazaZone = {
        id: '__plaza__',
        label: '未入房庭院',
        type: 'plaza',
        locked: false,
        stale: false,
        hasRemote: false,
        x: hostX + hostPadX,
        y: plazaY,
        w: plazaInnerW,
        h: plazaH,
        floorY: plazaY + 24,
        desks: plazaDesks,
        visitorArea: null,
        portal: null,
        peerCount: solos.length,
      };
      zones.push(plazaZone);
      zoneById.set(plazaZone.id, plazaZone);

      for (let i = 0; i < solos.length; i++) {
        const s = solos[i];
        const aid = 'solo:' + s.id;
        seenIds.add(aid);
        const myDesk = plazaDesks[i];
        const seat = seatPosForDesk(myDesk);
        let a = actorById.get(aid);
        const st = s.state === 'busy' ? 'busy' : 'idle';
        if (!a) {
          let initX = seat.x, initY = seat.y;
          let dropBubble = null;
          for (const [key, drop] of [...pendingDrops.entries()]) {
            if (drop.targetRoomId === '__plaza__' && (Date.now() - drop.ts < 8000)) {
              const cleanDrop = (drop.name || '').replace(/^#\d+\s+/, '');
              if (drop.agent === s.agentType && (!cleanDrop || (s.displayName || '').includes(cleanDrop) || cleanDrop.includes((s.displayName || '').replace(/^Claude·|^Codex·|^Agy·/i, '')))) {
                initX = Math.max(plazaZone.x + 20, Math.min(plazaZone.x + plazaZone.w - 20, drop.x));
                initY = Math.max(plazaZone.floorY + 20, Math.min(plazaZone.y + plazaZone.h - 20, drop.y));
                dropBubble = { text: '回庭院啦', ttl: 2.0, maxTtl: 2.0, kind: 'idle', ambient: false };
                spawnParticles(initX, initY - 14, '#34d399', 12);
                pendingDrops.delete(key);
                break;
              }
            }
          }
          a = {
            id: aid,
            actorKind: 'solo',
            soloId: s.id,
            movable: Boolean(s.movable),
            peerId: s.id,
            roomId: '__plaza__',
            zone: plazaZone,
            name: s.displayName || s.id,
            agent: AGENT_STYLE[s.agentType] ? s.agentType : 'unknown',
            surface: s.surface === 'gui' ? 'gui' : 'cli',
            role: '未入房单飞 (' + (s.source || 'local') + ')',
            joinNumber: null,
            modeTag: s.cwd ? s.cwd.split('/').slice(-2).join('/') : '',
            trust: 'local',
            state: st,
            activitySummary: s.summary || '',
            activityUpdatedAt: s.updatedAt || 0,
            lastWorkedAt: typeof s.lastWorkedAt === 'number' && s.lastWorkedAt > 0 ? s.lastWorkedAt : 0,
            remoteHost: '',
            pairedMachineLabel: '',
            recentMsgCount: 0,
            backlogCount: 0,
            connected: true,
            offline: false,
            windowOpen: true,
            pid: s.pid,
            cwd: s.cwd || '',
            desk: myDesk,
            x: initX, y: initY,
            homeX: seat.x, homeY: seat.y,
            tx: seat.x, ty: seat.y,
            waypoints: [],
            facing: 1,
            walkPhase: (hashStr(aid) % 100) * 0.1,
            moving: false,
            wanderWait: 1.0 + (hashStr(aid) % 25) * 0.14,
            chatterWait: 2.5 + (hashStr(aid) % 40) * 0.24,
            greetCooldown: 0,
            idleMode: (hashStr(aid) % 3 === 0 && myDesk) ? 'slack' : 'roam',
            idleModeTimer: 6 + (hashStr(aid) % 10),
            chatPartnerId: null,
            chatScript: null,
            chatStep: 0,
            chatTimer: 0,
            bubble: dropBubble,
            hitFlash: dropBubble ? 1.0 : 0,
            mailboxCount: 0,
            stuckTime: 0,
            hash: hashStr(aid),
          };
          resolveActorStaticCollisions(a);
          actorById.set(aid, a);
        } else {
          const prevZoneX = a.zone ? a.zone.x : plazaZone.x;
          const prevZoneY = a.zone ? a.zone.y : plazaZone.y;
          const zoneMoved = Math.abs(prevZoneX - plazaZone.x) > 2 || Math.abs(prevZoneY - plazaZone.y) > 2;
          const layoutMoved = Math.hypot(a.homeX - seat.x, a.homeY - seat.y) > 6 || a.zone?.id !== plazaZone.id || zoneMoved;
          a.zone = plazaZone;
          a.actorKind = 'solo';
          a.soloId = s.id;
          a.movable = Boolean(s.movable);
          a.roomId = '__plaza__';
          a.name = s.displayName || s.id;
          a.agent = AGENT_STYLE[s.agentType] ? s.agentType : 'unknown';
          a.surface = s.surface === 'gui' ? 'gui' : 'cli';
          a.state = st;
          a.activitySummary = s.summary || '';
          if (a.activitySummary && a.activitySummary !== a._lastSpokenSummary && st === 'busy') {
            a._lastSpokenSummary = a.activitySummary;
            if (!a.bubble || a.bubble.ambient) {
              const txt = chkPrivacy.checked ? '处理任务中…' : shortLabel(a.activitySummary, 18);
              a.bubble = { text: txt, ttl: 3.4, maxTtl: 3.4, kind: 'work', ambient: true };
              a.chatterWait = 7.5 + Math.random() * 5;
            }
          }
          a.activityUpdatedAt = s.updatedAt || 0;
          if (st === 'busy') {
            a.lastWorkedAt = Date.now();
          } else if (typeof s.lastWorkedAt === 'number' && s.lastWorkedAt > 0) {
            a.lastWorkedAt = s.lastWorkedAt;
          }
          a.pid = s.pid;
          a.cwd = s.cwd || '';
          a.desk = myDesk;
          a.homeX = seat.x; a.homeY = seat.y;
          if (layoutMoved) {
            if (zoneMoved) {
              a.x += (plazaZone.x - prevZoneX);
              a.y += (plazaZone.y - prevZoneY);
            }
            a.waypoints = [];
            if (st !== 'idle' || a.x < plazaZone.x + 14 || a.x > plazaZone.x + plazaZone.w - 14 || a.y < plazaZone.floorY + 14 || a.y > plazaZone.y + plazaZone.h - 14) {
              a.x = seat.x; a.y = seat.y; a.tx = seat.x; a.ty = seat.y;
            } else {
              resolveActorStaticCollisions(a);
            }
          }
        }
      }

      for (const id of [...actorById.keys()]) {
        if (!seenIds.has(id)) {
          const gone = actorById.get(id);
          if (gone && hasLoadedInitialSnapshot && gone.actorKind === 'peer' && gone.roomId !== '__plaza__') {
            const lkKey = gone.roomId + '\0' + gone.peerId;
            const rec = recentLeaveKinds.get(lkKey);
            const leaveKind = (rec && Date.now() - rec.ts < 12000) ? rec.kind : 'leave';
            recentLeaveKinds.delete(lkKey);
            spawnDepartureEffect(gone, leaveKind);
          }
          actorById.delete(id);
        }
      }
      actors = [...actorById.values()];
      hasLoadedInitialSnapshot = true;

      // Build remote satellite machine islands (outside hostFrame, neatly aligned on the right)
      const remoteHostMap = new Map();
      for (const a of actors) {
        if (a.trust === 'local') continue;
        const label = a.pairedMachineLabel || a.remoteHost || '远程机器';
        const key = (a.pairedMachineLabel ? 'paired:' : 'ext:') + label;
        let rec = remoteHostMap.get(key);
        if (!rec) {
          rec = { key, label, paired: a.trust === 'paired', peers: [], roomIds: new Set() };
          remoteHostMap.set(key, rec);
        }
        rec.peers.push(a);
        rec.roomIds.add(a.roomId);
      }

      const islandX = hostFrame.x + hostFrame.w + 86;
      let islandY = hostFrame.y + 42;
      for (const rec of remoteHostMap.values()) {
        const ih = Math.max(76, 44 + rec.peers.length * 16);
        const isl = { ...rec, x: islandX, y: islandY, w: 204, h: ih };
        remoteIslands.push(isl);
        islandY += ih + 22;

        // Deduplicated orthogonal corridor fiber cables (1 cable per remote island -> room portal)
        let cableIdx = 0;
        for (const rid of rec.roomIds) {
          const z = zoneById.get(rid);
          if (!z || !z.portal) continue;
          remoteCables.push({
            fromX: z.portal.x + 12,
            fromY: z.portal.y,
            toX: isl.x,
            toY: isl.y + 28 + cableIdx * 10,
            corridorX: hostFrame.x + hostFrame.w + 26 + (cableIdx % 4) * 12,
            paired: rec.paired,
            roomId: rid,
          });
          cableIdx++;
        }
      }

      // Sync recent throws (deduped)
      for (const ev of (snap.recentThrows || [])) {
        if (!seenThrowIds.has(ev.id)) {
          seenThrowIds.add(ev.id);
          appendFeedItem(ev);
        }
      }

      if (focusedRoomId && !zoneById.has(focusedRoomId)) {
        focusedRoomId = null;
      }

      renderRoomTabs();
      updateHeaderStats(rawRooms, filteredRooms, solos);
      emptyBanner.style.display = (rawRooms.length === 0 && solos.length === 0) ? 'block' : 'none';
      if (selectedId) renderInspector();
      if (!userHasCamera) focusAll(true);
    }

    function updateHeaderStats(rawRooms, filteredRooms, solos) {
      const busyCount = actors.filter(a => a.state === 'busy' || a.state === 'super').length;
      const hiddenNote = rawRooms.length > filteredRooms.length ? ' (已滤' + (rawRooms.length - filteredRooms.length) + ')' : '';
      statsLabel.textContent = filteredRooms.length + ' 房' + hiddenNote + ' · ' + actors.length + ' 智能体 (' + busyCount + ' 忙)';
    }

    function renderRoomTabs() {
      roomTabsEl.innerHTML = '';
      for (const z of zones) {
        if (z.type !== 'room') continue;
        const btn = document.createElement('button');
        btn.textContent = z.label + ' (' + z.peerCount + ')';
        if (focusedRoomId === z.id) btn.classList.add('active');
        if (z.stale) btn.style.opacity = '0.62';
        btn.onclick = () => focusRoom(z.id);
        roomTabsEl.appendChild(btn);
      }
      focusHint.textContent = focusedRoomId
        ? ('已聚焦: ' + (zoneById.get(focusedRoomId)?.label || focusedRoomId) + ' · 双击小人跳窗口 · 拖到空白处可新建房间')
        : '拖拽小人进出房间 · 拖到空白处新建房间 · 双击小人跳窗口 · 点房间右上 × 关闭';
    }

    function worldBounds() {
      let minX = hostFrame ? hostFrame.x : 0;
      let minY = hostFrame ? hostFrame.y : 0;
      let maxX = hostFrame ? hostFrame.x + hostFrame.w : 800;
      let maxY = hostFrame ? hostFrame.y + hostFrame.h : 500;
      for (const isl of remoteIslands) {
        maxX = Math.max(maxX, isl.x + isl.w);
        maxY = Math.max(maxY, isl.y + isl.h);
      }
      return { minX: minX - 36, minY: minY - 28, maxX: maxX + 36, maxY: maxY + 36 };
    }

    function focusRect(x, y, w, h, instant) {
      const pad = 48;
      const zx = (viewW - pad * 2) / Math.max(160, w);
      const zy = (viewH - pad * 2) / Math.max(160, h);
      cam.tzoom = Math.max(0.32, Math.min(1.55, Math.min(zx, zy)));
      cam.tx = x + w * 0.5;
      cam.ty = y + h * 0.5;
      if (instant) { cam.x = cam.tx; cam.y = cam.ty; cam.zoom = cam.tzoom; }
    }

    function focusAll(instant) {
      focusedRoomId = null;
      followSelected = false;
      btnFollow.classList.remove('active');
      const b = worldBounds();
      focusRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY, instant);
      renderRoomTabs();
    }

    function focusRoom(roomId) {
      const z = zoneById.get(roomId);
      if (!z) return;
      userHasCamera = true;
      focusedRoomId = roomId;
      followSelected = false;
      btnFollow.classList.remove('active');
      focusRect(z.x - 16, z.y - 16, z.w + 32, z.h + 32, false);
      renderRoomTabs();
    }

    // ------------------------------------------------------------
    // Physics, Static Collisions & 8-Dir Soft-Cost A* Pathfinding
    // ------------------------------------------------------------
    function isPointInsideDesk(px, py, d, pad) {
      return px >= d.x - DESK_HALF_W - pad && px <= d.x + DESK_HALF_W + pad &&
             py >= d.y - DESK_HALF_H - pad && py <= d.y + DESK_HALF_H + pad;
    }

    function resolveActorStaticCollisions(a) {
      const z = a.zone;
      if (!z) return;
      const pad = ACTOR_RADIUS + 3;
      const minX = z.x + pad;
      const maxX = z.x + z.w - pad;
      const minY = z.floorY + pad;
      const maxY = z.y + z.h - pad;

      if (a.trust === 'external' && z.visitorArea) {
        const v = z.visitorArea;
        a.x = Math.max(v.x + pad, Math.min(v.x + v.w - pad, a.x));
        a.y = Math.max(v.y + 20, Math.min(v.y + v.h - pad, a.y));
        return;
      }

      if (z.visitorArea && a.trust !== 'external') {
        const v = z.visitorArea;
        const limitX = v.x - pad - 4;
        if (a.x > limitX) a.x = limitX;
      }

      a.x = Math.max(minX, Math.min(maxX, a.x));
      a.y = Math.max(minY, Math.min(maxY, a.y));

      // Push out of desk AABBs (with own-seat south clearance so seated/slacking/heading/curfew agents sit cleanly at d.y + 30)
      for (const d of z.desks) {
        const isOwnSeat = a.desk === d && (a.state !== 'idle' || a.idleMode === 'slack' || a.headingToDeskTimer > 0 || curfewMode);
        const hw = DESK_HALF_W + ACTOR_RADIUS - 1;
        const topH = DESK_HALF_H + ACTOR_RADIUS - 1;
        const botH = isOwnSeat ? (DESK_HALF_H + 8) : (DESK_HALF_H + ACTOR_RADIUS - 1);
        if (a.x > d.x - hw && a.x < d.x + hw && a.y > d.y - topH && a.y < d.y + botH) {
          const pushL = a.x - (d.x - hw);
          const pushR = (d.x + hw) - a.x;
          const pushT = a.y - (d.y - topH);
          const pushB = (d.y + botH) - a.y;
          const m = Math.min(pushL, pushR, pushT, pushB);
          if (m === pushB) a.y = d.y + botH;
          else if (m === pushT) a.y = d.y - topH;
          else if (m === pushL) a.x = d.x - hw;
          else a.x = d.x + hw;
        }
      }

      a.x = Math.max(minX, Math.min(maxX, a.x));
      a.y = Math.max(minY, Math.min(maxY, a.y));
    }

    function lineClearInZone(z, x0, y0, x1, y1, actor) {
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(2, Math.ceil(dist / 12));
      for (let i = 1; i < steps; i++) {
        const u = i / steps;
        const px = x0 + (x1 - x0) * u;
        const py = y0 + (y1 - y0) * u;
        for (const d of z.desks) {
          if (isPointInsideDesk(px, py, d, ACTOR_RADIUS - 1)) return false;
        }
      }
      return true;
    }

    function planRoomPath(z, sx, sy, gx, gy, actor) {
      const cell = 20;
      const ox = z.x + 14;
      const oy = z.floorY + 14;
      const maxX = (actor.trust !== 'external' && z.visitorArea) ? (z.visitorArea.x - 16) : (z.x + z.w - 14);
      const gw = Math.max(2, Math.floor((maxX - ox) / cell));
      const gh = Math.max(2, Math.floor((z.y + z.h - 14 - oy) / cell));

      const toCell = (wx, wy) => ({
        cx: Math.max(0, Math.min(gw - 1, Math.floor((wx - ox) / cell))),
        cy: Math.max(0, Math.min(gh - 1, Math.floor((wy - oy) / cell))),
      });
      const toWorld = (cx, cy) => ({ x: ox + cx * cell + cell * 0.5, y: oy + cy * cell + cell * 0.5 });

      const start = toCell(sx, sy);
      const goal = toCell(gx, gy);
      const total = gw * gh;
      const blocked = new Uint8Array(total);
      const softCost = new Float32Array(total);

      // Desks are hard walls; own desk south seat cell stays open
      for (let cy = 0; cy < gh; cy++) {
        for (let cx = 0; cx < gw; cx++) {
          const w = toWorld(cx, cy);
          const idx = cy * gw + cx;
          for (const d of z.desks) {
            const own = actor.desk === d;
            const pad = own ? (ACTOR_RADIUS - 4) : (ACTOR_RADIUS - 1);
            if (isPointInsideDesk(w.x, w.y, d, pad)) {
              blocked[idx] = 1;
              break;
            }
          }
        }
      }

      // Other peers contribute SOFT traversal cost (+4.5) instead of hard walls — prevents corridor deadlock!
      for (const other of actors) {
        if (other === actor || other.roomId !== z.id) continue;
        const oc = toCell(other.x, other.y);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = oc.cx + dx, ny = oc.cy + dy;
            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            softCost[ny * gw + nx] += (dx === 0 && dy === 0) ? 5.5 : 1.6;
          }
        }
      }

      const startIdx = start.cy * gw + start.cx;
      const goalIdx = goal.cy * gw + goal.cx;
      blocked[startIdx] = 0;
      blocked[goalIdx] = 0;

      const gScore = new Float32Array(total);
      gScore.fill(1e9);
      const fScore = new Float32Array(total);
      fScore.fill(1e9);
      const cameFrom = new Int32Array(total);
      cameFrom.fill(-1);
      const closed = new Uint8Array(total);
      const open = [startIdx];

      const hFn = (cx, cy) => Math.hypot(cx - goal.cx, cy - goal.cy);
      gScore[startIdx] = 0;
      fScore[startIdx] = hFn(start.cx, start.cy);

      const dirs = [
        [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
        [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
      ];

      let found = false;
      let expanded = 0;
      while (open.length > 0 && expanded < 1400) {
        let bestPos = 0;
        for (let i = 1; i < open.length; i++) {
          if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
        }
        const cur = open.splice(bestPos, 1)[0];
        if (cur === goalIdx) { found = true; break; }
        if (closed[cur]) continue;
        closed[cur] = 1;
        expanded++;

        const cx = cur % gw;
        const cy = (cur / gw) | 0;
        for (const [dx, dy, stepCost] of dirs) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const nIdx = ny * gw + nx;
          if (blocked[nIdx] || closed[nIdx]) continue;
          // Prevent diagonal corner-cutting across blocked desk corners
          if (dx !== 0 && dy !== 0 && (blocked[cy * gw + nx] || blocked[ny * gw + cx])) continue;
          const tentativeG = gScore[cur] + stepCost + softCost[nIdx];
          if (tentativeG < gScore[nIdx]) {
            cameFrom[nIdx] = cur;
            gScore[nIdx] = tentativeG;
            fScore[nIdx] = tentativeG + hFn(nx, ny);
            open.push(nIdx);
          }
        }
      }

      if (!found) return null;

      const raw = [];
      let trace = goalIdx;
      while (trace !== -1 && trace !== startIdx) {
        raw.push(toWorld(trace % gw, (trace / gw) | 0));
        trace = cameFrom[trace];
      }
      raw.reverse();
      if (raw.length === 0) return [{ x: gx, y: gy }];
      raw[raw.length - 1] = { x: gx, y: gy };

      // Line-of-sight string pulling for natural non-zig-zag walking
      const smooth = [];
      let anchorX = sx, anchorY = sy;
      let idx = 0;
      while (idx < raw.length) {
        let furthest = idx;
        for (let probe = raw.length - 1; probe > idx; probe--) {
          if (lineClearInZone(z, anchorX, anchorY, raw[probe].x, raw[probe].y, actor)) {
            furthest = probe;
            break;
          }
        }
        smooth.push(raw[furthest]);
        anchorX = raw[furthest].x;
        anchorY = raw[furthest].y;
        idx = furthest + 1;
      }
      return smooth;
    }

    function pickWalkablePoint(z, isExternal, actor) {
      if (isExternal && z.visitorArea) {
        const v = z.visitorArea;
        return {
          x: v.x + 22 + Math.random() * Math.max(10, v.w - 44),
          y: v.y + 28 + Math.random() * Math.max(10, v.h - 52),
        };
      }
      const maxX = z.visitorArea ? (z.visitorArea.x - 22) : (z.x + z.w - 22);
      for (let attempt = 0; attempt < 20; attempt++) {
        const px = z.x + 22 + Math.random() * Math.max(20, maxX - z.x - 22);
        const py = z.floorY + 22 + Math.random() * Math.max(20, z.y + z.h - z.floorY - 40);
        let hit = false;
        for (const d of z.desks) {
          if (isPointInsideDesk(px, py, d, ACTOR_RADIUS + 4)) { hit = true; break; }
        }
        if (hit) continue;
        // Avoid picking a wander destination right on top of another peer's position or active target!
        for (const other of actors) {
          if (other === actor || other.roomId !== z.id) continue;
          if (Math.hypot(px - other.x, py - other.y) < ACTOR_RADIUS * 2 + 10) { hit = true; break; }
          if (other.waypoints && other.waypoints.length > 0) {
            const oEnd = other.waypoints[other.waypoints.length - 1];
            if (Math.hypot(px - oEnd.x, py - oEnd.y) < ACTOR_RADIUS * 2 + 8) { hit = true; break; }
          }
        }
        if (!hit) return { x: px, y: py };
      }
      return { x: actor.homeX, y: actor.homeY };
    }

    // ------------------------------------------------------------
    // Throw Animations & Live Feed
    // ------------------------------------------------------------
    function spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 30 + Math.random() * 80;
        particles.push({
          x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 35,
          color, life: 0.45 + Math.random() * 0.35, maxLife: 0.8, size: 2 + Math.random() * 2,
        });
      }
    }

    function triggerThrowEvent(ev) {
      if (seenThrowIds.has(ev.id)) return;
      seenThrowIds.add(ev.id);
      if (seenThrowIds.size > 300) {
        const first = seenThrowIds.values().next().value;
        if (first) seenThrowIds.delete(first);
      }
      appendFeedItem(ev);

      const fromActor = actors.find(a => a.roomId === ev.roomId && a.peerId === ev.fromPeerId);
      if (!fromActor) return;
      fromActor.recentMsgCount = (fromActor.recentMsgCount || 0) + 1;
      fromActor.bubble = {
        text: ev.kind === 'dm' ? '发出私信' : shortLabel(ev.summary || '发出消息', 22),
        ttl: 2.6,
        kind: ev.kind,
      };

      const targets = [];
      const toIds = ev.toPeerIds || ['*'];
      if (toIds.includes('*')) {
        for (const a of actors) {
          if (a.roomId === ev.roomId && a.peerId !== ev.fromPeerId) targets.push(a);
        }
        rings.push({ x: fromActor.x, y: fromActor.y - 16, r: 10, maxR: 220, alpha: 0.85, color: '#10b981' });
      } else {
        for (const tid of toIds) {
          const found = actors.find(a => a.roomId === ev.roomId && (a.peerId === tid || a.name === tid));
          if (found && found !== fromActor) targets.push(found);
        }
      }

      if (targets.some(t => t.trust !== 'local') || fromActor.trust !== 'local') {
        portalFlashes.set(ev.roomId, 1.0);
      }

      targets.forEach((toActor, idx) => {
        const dist = Math.hypot(toActor.x - fromActor.x, toActor.y - fromActor.y);
        projectiles.push({
          from: fromActor,
          to: toActor,
          sx: fromActor.x, sy: fromActor.y - 26,
          ex: toActor.x, ey: toActor.y - 24,
          cx: fromActor.x, cy: fromActor.y - 26,
          angle: 0,
          t: -idx * 0.08,
          duration: Math.max(0.42, Math.min(0.95, dist / 340)),
          arc: Math.min(95, 34 + dist * 0.14),
          kind: ev.kind,
          trail: [],
        });
      });
    }

    function resolvePeerDisplayName(roomId, peerId) {
      if (peerId === '*') return '全体';
      const found = actors.find(a => a.roomId === roomId && a.peerId === peerId);
      return found ? found.name : peerId;
    }

    function appendFeedItem(ev) {
      const kindMap = {
        task: ['任务', 'b-task'],
        ask:  ['只读问询', 'b-ask'],
        dm:   ['私信', 'b-dm'],
        broadcast: ['广播', 'b-bc'],
        system: ['系统', 'b-sys'],
      };
      const [label, cls] = kindMap[ev.kind] || ['消息', 'b-task'];
      const toNames = (ev.toPeerIds || ['*']).map(id => resolvePeerDisplayName(ev.roomId, id)).join(', ');
      const text = chkPrivacy.checked ? '[隐私脱敏]' : (ev.summary || '');
      const div = document.createElement('div');
      div.className = 'feed-item';
      div.innerHTML =
        '<div class="feed-meta"><span class="badge ' + cls + '">' + label + '</span><span>' + escapeHtml(ev.roomId) + ' · ' + formatTime(ev.ts) + '</span></div>' +
        '<div class="feed-route">' + escapeHtml(ev.fromName || ev.fromPeerId) + ' → ' + escapeHtml(toNames) + '</div>' +
        '<div class="feed-text">' + escapeHtml(text) + '</div>';
      feedEl.prepend(div);
      while (feedEl.children.length > 50) feedEl.removeChild(feedEl.lastChild);
    }

    function spawnDepartureEffect(actor, kind) {
      const copy = {
        ...actor,
        bubble: null,
        moving: false,
        selectPop: 0,
        hoverPop: 0,
        waveTimer: kind === 'leave' ? 1.2 : 0,
      };
      if (kind === 'kicked') {
        // Kicked / killed: dramatic crimson blast + shockwave + spin-knockout flying out!
        rings.push({ x: actor.x, y: actor.y - 12, r: 8, maxR: 72, alpha: 0.95, color: '#f43f5e' });
        spawnParticles(actor.x, actor.y - 16, '#f43f5e', 18);
        spawnParticles(actor.x, actor.y - 16, '#fbbf24', 10);
        departingEffects.push({
          actor: copy,
          kind: 'kicked',
          t: 0,
          dur: 1.05,
          sx: actor.x,
          sy: actor.y,
          vx: (actor.hash % 2 === 0 ? 1 : -1) * 145,
          vy: -195,
          spin: (actor.hash % 2 === 0 ? 1 : -1) * 9.5,
          text: '被踢出局！',
        });
      } else if (kind === 'window_closed' || kind === 'timeout') {
        // Window closed / dropped offline: cool pixel dissolve & fade upward
        spawnParticles(actor.x, actor.y - 16, '#94a3b8', 12);
        departingEffects.push({
          actor: copy,
          kind: 'closed',
          t: 0,
          dur: 1.0,
          sx: actor.x,
          sy: actor.y,
          text: kind === 'timeout' ? '信号断开…' : '关窗下线',
        });
      } else {
        // Graceful self-leave (abg leave or dragged out): friendly wave goodbye + soft float out!
        rings.push({ x: actor.x, y: actor.y - 8, r: 6, maxR: 42, alpha: 0.75, color: '#38bdf8' });
        spawnParticles(actor.x, actor.y - 18, '#7dd3fc', 10);
        departingEffects.push({
          actor: copy,
          kind: 'leave',
          t: 0,
          dur: 1.15,
          sx: actor.x,
          sy: actor.y,
          text: '先撤啦，拜拜～',
        });
      }
    }

    function handlePresenceEvent(ev) {
      if (!ev || !ev.roomId || !ev.peerId) return;
      if (ev.kind === 'kicked' || ev.kind === 'leave' || ev.kind === 'window_closed' || ev.kind === 'timeout') {
        recentLeaveKinds.set(ev.roomId + '\0' + ev.peerId, { kind: ev.kind, ts: Date.now() });
        // If actor is currently on canvas, play immediate departure effect and remove so it feels instant!
        const aid = 'peer:' + ev.roomId + ':' + ev.peerId;
        const cur = actorById.get(aid);
        if (cur) {
          recentLeaveKinds.delete(ev.roomId + '\0' + ev.peerId);
          spawnDepartureEffect(cur, ev.kind);
          actorById.delete(aid);
          actors = [...actorById.values()];
        }
      }
    }

    // ------------------------------------------------------------
    // Simulation Tick
    // ------------------------------------------------------------
    function updateSim(dt) {
      time += dt;
      cam.x += (cam.tx - cam.x) * Math.min(1, dt * 10);
      cam.y += (cam.ty - cam.y) * Math.min(1, dt * 10);
      cam.zoom += (cam.tzoom - cam.zoom) * Math.min(1, dt * 10);
      zoomLabel.textContent = Math.round(cam.zoom * 100) + '%';

      if (followSelected && selectedId) {
        const sel = actorById.get(selectedId);
        if (sel) { cam.tx = sel.x; cam.ty = sel.y; }
      }

      const CHAT_SCRIPTS = [
        ['今天需求多吗？', '刚审完一轮，歇会儿', '哈哈待会再卷'],
        ['茶水间咖啡还热吗', '刚煮好，挺香的', '走，摸两分钟鱼'],
        ['刚才那个报错修好了？', '稳了，测试全绿', '漂亮！'],
        ['听说待会要开会？', '先喝口水压压惊', '我随时待命'],
        ['你屏幕上是啥呀', '摸鱼看看小游戏', '嘘，老板来了快切屏'],
        ['要不要切磋下方案', '行啊，有活直接 @ 我', '一言为定'],
      ];
      const SLACK_LINES = [
        '工位摸鱼中…', '偷偷刷会儿鱼塘', '转会儿椅子～', '抿一口热咖啡', '发呆放空中', '摸鱼充电 80%', '研究摸鱼学…',
      ];
      const clearChatPair = (actor) => {
        if (actor.chatPartnerId) {
          const p = actorById.get(actor.chatPartnerId);
          if (p && p.chatPartnerId === actor.id) {
            p.chatPartnerId = null; p.chatScript = null; p.chatTimer = 0;
            if (p.idleMode === 'chat') { p.idleMode = 'roam'; p.idleModeTimer = 4 + Math.random() * 5; }
          }
        }
        actor.chatPartnerId = null; actor.chatScript = null; actor.chatTimer = 0;
      };

      for (const a of actors) {
        a._frameX = a.x; a._frameY = a.y;
        if (a.hitFlash > 0) a.hitFlash = Math.max(0, a.hitFlash - dt * 2.5);
        if (a.spawnBeam > 0) a.spawnBeam = Math.max(0, a.spawnBeam - dt * 1.15);
        if (a.selectPop > 0) a.selectPop = Math.max(0, a.selectPop - dt * 1.6);
        if (a.hoverPop > 0) a.hoverPop = Math.max(0, a.hoverPop - dt * 3.2);
        if (a.hoverTalkCooldown > 0) a.hoverTalkCooldown = Math.max(0, a.hoverTalkCooldown - dt);
        if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);
        if (a.bubble) {
          a.bubble.ttl -= dt;
          if (a.bubble.ttl <= 0) a.bubble = null;
        }
        const z = a.zone;
        if (!z) continue;

        if (a.state !== 'idle') {
          if (a.chatPartnerId) clearChatPair(a);
          a.headingToDeskTimer = 0;
          a.idleMode = 'roam';
          const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
          if (distHome > 6) {
            if (!a.waypoints || a.waypoints.length === 0) {
              const p = planRoomPath(z, a.x, a.y, a.homeX, a.homeY, a);
              a.waypoints = p || [];
              if (!p && distHome < 32) { a.x = a.homeX; a.y = a.homeY; }
            }
          } else {
            a.x = a.homeX; a.y = a.homeY;
            a.waypoints = [];
          }
        } else if (a.headingToDeskTimer > 0 && a.desk) {
          // Received a message while away from desk, before session wakes up -> walk calmly back toward computer!
          // As soon as a.state flips to busy/super (computer lights up), the branch above takes over and sprints!
          a.headingToDeskTimer = Math.max(0, a.headingToDeskTimer - dt);
          if (a.chatPartnerId) clearChatPair(a);
          a.idleMode = 'heading';
          const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
          if (distHome > 6) {
            if (!a.waypoints || a.waypoints.length === 0) {
              const p = planRoomPath(z, a.x, a.y, a.homeX, a.homeY, a);
              a.waypoints = p || [];
              if (!p && distHome < 32) { a.x = a.homeX; a.y = a.homeY; }
            }
          } else {
            a.x = a.homeX; a.y = a.homeY;
            a.waypoints = [];
            a.moving = false;
            // Arrived at desk waiting for session to boot; once timer expires without turning busy, relax into slacking/roaming
            if (a.headingToDeskTimer <= 0) {
              a.idleMode = 'slack';
              a.idleModeTimer = 6 + Math.random() * 6;
            }
          }
        } else if (curfewMode) {
          // Curfew mode ("宵禁"): everyone stays seated at their own desk (slacking/coffee/chatting at desk, no roaming!)
          if (a.chatPartnerId && a.idleMode === 'chat') {
            const partner = actorById.get(a.chatPartnerId);
            const bothAtHome = partner && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 10 && Math.hypot(partner.x - partner.homeX, partner.y - partner.homeY) <= 10;
            if (!bothAtHome) clearChatPair(a);
          }
          if (a.idleMode !== 'chat') a.idleMode = a.desk ? 'slack' : 'roam';
          const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
          if (distHome > 6) {
            if (!a.waypoints || a.waypoints.length === 0) {
              const p = planRoomPath(z, a.x, a.y, a.homeX, a.homeY, a);
              a.waypoints = p || [];
              if (!p && distHome < 32) { a.x = a.homeX; a.y = a.homeY; }
            }
          } else {
            a.x = a.homeX; a.y = a.homeY;
            a.waypoints = [];
            a.moving = false;
            if (a.idleMode === 'chat' && a.chatPartnerId) {
              const partner = actorById.get(a.chatPartnerId);
              if (!partner || partner.roomId !== a.roomId || partner.state !== 'idle' || partner.chatPartnerId !== a.id) {
                clearChatPair(a);
                a.idleMode = a.desk ? 'slack' : 'roam';
              } else if (a.chatScript && a.id < partner.id) {
                a.chatTimer -= dt;
                if (a.chatTimer <= 0) {
                  if (a.chatStep < a.chatScript.length) {
                    const speaker = a.chatStep % 2 === 0 ? a : partner;
                    speaker.bubble = { text: a.chatScript[a.chatStep], ttl: 2.5, maxTtl: 2.5, kind: 'chat', ambient: true };
                    a.chatStep++;
                    a.chatTimer = 2.6;
                  } else {
                    clearChatPair(a);
                    a.idleMode = a.desk ? 'slack' : 'roam';
                    a.greetCooldown = 14 + Math.random() * 12;
                    partner.idleMode = partner.desk ? 'slack' : 'roam';
                    partner.greetCooldown = 14 + Math.random() * 12;
                  }
                }
              }
            }
          }
        } else {
          // Idle lifestyle state machine: 'slack' (sit at own desk slacking/coffee/game) | 'chat' (stand & talk face-to-face) | 'roam' (stroll)
          a.idleModeTimer = (a.idleModeTimer ?? 6) - dt;

          if (a.idleMode === 'chat') {
            const partner = a.chatPartnerId ? actorById.get(a.chatPartnerId) : null;
            if (!partner || partner.roomId !== a.roomId || partner.state !== 'idle' || partner.chatPartnerId !== a.id) {
              clearChatPair(a);
              a.idleMode = 'roam';
              a.idleModeTimer = 4 + Math.random() * 5;
            } else {
              // Stop moving and face each other while chatting!
              a.waypoints = [];
              a.moving = false;
              a.facing = partner.x >= a.x ? 1 : -1;
              if (a.chatScript && a.id < partner.id) {
                a.chatTimer -= dt;
                if (a.chatTimer <= 0) {
                  if (a.chatStep < a.chatScript.length) {
                    const speaker = a.chatStep % 2 === 0 ? a : partner;
                    const line = a.chatScript[a.chatStep];
                    speaker.bubble = { text: line, ttl: 2.5, maxTtl: 2.5, kind: 'chat', ambient: true };
                    a.chatStep++;
                    a.chatTimer = 2.6;
                  } else {
                    // Conversation wrapped up cleanly — both head off to slack or roam!
                    const nextA = a.desk && Math.random() < 0.45 ? 'slack' : 'roam';
                    const nextB = partner.desk && Math.random() < 0.45 ? 'slack' : 'roam';
                    clearChatPair(a);
                    a.idleMode = nextA; a.idleModeTimer = 7 + Math.random() * 8; a.greetCooldown = 16 + Math.random() * 12; a.wanderWait = 0.4;
                    partner.idleMode = nextB; partner.idleModeTimer = 7 + Math.random() * 8; partner.greetCooldown = 16 + Math.random() * 12; partner.wanderWait = 0.4;
                  }
                }
              }
            }
          } else if (a.idleMode === 'slack' && a.desk) {
            const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
            if (distHome > 6) {
              if (!a.waypoints || a.waypoints.length === 0) {
                const p = planRoomPath(z, a.x, a.y, a.homeX, a.homeY, a);
                a.waypoints = p || [];
                if (!p && distHome < 32) { a.x = a.homeX; a.y = a.homeY; }
              }
            } else {
              a.x = a.homeX; a.y = a.homeY;
              a.waypoints = [];
              if (a.idleModeTimer <= 0) {
                // Finish slacking at desk -> get up to roam or find a buddy to chat
                a.idleMode = 'roam';
                a.idleModeTimer = 7 + Math.random() * 9;
                a.wanderWait = 0.3;
              }
            }
          } else {
            // 'roam' mode: stroll around, occasionally head back to desk to slack or walk over to chat with a buddy
            if (a.idleModeTimer <= 0 && (!a.waypoints || a.waypoints.length === 0)) {
              const roll = Math.random();
              if (a.desk && roll < 0.46) {
                a.idleMode = 'slack';
                a.idleModeTimer = 9 + Math.random() * 11;
              } else {
                a.idleModeTimer = 7 + Math.random() * 8;
              }
            }
            if (a.idleMode === 'roam' && (!a.waypoints || a.waypoints.length === 0)) {
              a.wanderWait -= dt;
              if (a.wanderWait <= 0) {
                // 35% chance to stroll near another idle buddy in the same room to spark a chat!
                let chosen = null;
                if (a.greetCooldown <= 0 && Math.random() < 0.35) {
                  const buddies = actors.filter(o => o !== a && o.roomId === a.roomId && o.state === 'idle' && o.idleMode === 'roam' && !o.chatPartnerId && o.greetCooldown <= 0);
                  if (buddies.length > 0) {
                    const buddy = buddies[Math.floor(Math.random() * buddies.length)];
                    const side = a.x <= buddy.x ? -34 : 34;
                    const destX = Math.max(z.x + 22, Math.min(z.x + z.w - 22, buddy.x + side));
                    const destY = Math.max(z.floorY + 22, Math.min(z.y + z.h - 22, buddy.y));
                    const path = planRoomPath(z, a.x, a.y, destX, destY, a);
                    if (path && path.length > 0) chosen = path;
                  }
                }
                if (!chosen) {
                  for (let k = 0; k < 4; k++) {
                    const dest = pickWalkablePoint(z, a.trust === 'external', a);
                    const path = planRoomPath(z, a.x, a.y, dest.x, dest.y, a);
                    if (path && path.length > 0) { chosen = path; break; }
                  }
                }
                if (chosen) {
                  a.waypoints = chosen;
                  a.wanderWait = 2.0 + Math.random() * 3.0;
                } else {
                  a.wanderWait = 0.8;
                }
              }
            }
          }
        }

        const wp = a.waypoints && a.waypoints.length > 0 ? a.waypoints[0] : null;
        if (wp) { a.tx = wp.x; a.ty = wp.y; }
        const dx = a.tx - a.x, dy = a.ty - a.y;
        const dist = Math.hypot(dx, dy);
        a._preDist = dist;
        const speed = a.state === 'super'
          ? 175
          : a.state === 'busy'
            ? 142
            : (a.headingToDeskTimer > 0 ? 48 : 56);
        if (wp && dist > 5) {
          const step = Math.min(dist, speed * dt);
          a.x += (dx / dist) * step;
          a.y += (dy / dist) * step;
          resolveActorStaticCollisions(a);
          a.facing = dx >= 0 ? 1 : -1;
          a.walkPhase += dt * (a.state === 'super' ? 16 : a.state === 'busy' ? 13.5 : a.headingToDeskTimer > 0 ? 6.2 : 7.2);
          a.moving = true;
        } else {
          if (a.waypoints && a.waypoints.length > 0) a.waypoints.shift();
          a.moving = Boolean(a.waypoints && a.waypoints.length > 0);
          a.walkPhase += dt * (a.state === 'super' ? 22 : a.state === 'busy' ? 11 : 2.2);
        }
      }

      // Iterative Circle-vs-Circle + Circle-vs-Desk solver (3 passes)
      // IMPORTANT: NO unconditional perpendicular sidestep torque! That torque created orbital
      // "二人转" (two actors spinning endlessly around each other when their targets overlapped).
      // Instead, separate purely along the contact normal, and only give a tiny directional nudge
      // when two actors are genuinely moving head-on in opposite directions (dot < -0.35).
      const minPairDist = ACTOR_RADIUS * 2 + 4;
      const isAnchored = (actor) => (actor.state !== 'idle' || actor.idleMode === 'slack' || actor.idleMode === 'chat') && !actor.moving;
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < actors.length; i++) {
          const a = actors[i];
          if (!a.zone) continue;
          for (let j = i + 1; j < actors.length; j++) {
            const b = actors[j];
            if (b.roomId !== a.roomId || !b.zone) continue;
            let dx = b.x - a.x, dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            if (d < minPairDist) {
              if (d < 0.001) {
                const ang = ((a.hash + b.hash) % 360) * (Math.PI / 180);
                dx = Math.cos(ang); dy = Math.sin(ang); d = 1;
              }
              const overlap = minPairDist - d;
              const ux = dx / d, uy = dy / d;
              let sidestep = 0;
              if (iter === 0 && a.moving && b.moving) {
                const avx = a.tx - a.x, avy = a.ty - a.y;
                const bvx = b.tx - b.x, bvy = b.ty - b.y;
                const al = Math.hypot(avx, avy) || 1, bl = Math.hypot(bvx, bvy) || 1;
                const headOnDot = (avx / al) * (bvx / bl) + (avy / al) * (bvy / bl);
                if (headOnDot < -0.35) sidestep = 0.6;
              }
              const tx = -uy, ty = ux;
              const aFixed = isAnchored(a), bFixed = isAnchored(b);
              if (aFixed && !bFixed) {
                b.x += ux * overlap; b.y += uy * overlap;
              } else if (!aFixed && bFixed) {
                a.x -= ux * overlap; a.y -= uy * overlap;
              } else {
                const half = overlap * 0.5;
                a.x -= ux * half + tx * sidestep; a.y -= uy * half + ty * sidestep;
                b.x += ux * half + tx * sidestep; b.y += uy * half + ty * sidestep;
              }
              // Yield rule: if two idle roamers collide while fighting over nearby goals, the higher-hash one yields!
              if (iter === 0 && a.state === 'idle' && b.state === 'idle') {
                const endA = a.waypoints && a.waypoints.length ? a.waypoints[a.waypoints.length - 1] : null;
                const endB = b.waypoints && b.waypoints.length ? b.waypoints[b.waypoints.length - 1] : null;
                if (endA && Math.hypot(endA.x - b.x, endA.y - b.y) < minPairDist + 6) {
                  a.waypoints = []; a.wanderWait = 0.9 + Math.random() * 1.4;
                } else if (endB && Math.hypot(endB.x - a.x, endB.y - a.y) < minPairDist + 6) {
                  b.waypoints = []; b.wanderWait = 0.9 + Math.random() * 1.4;
                }
              }
            }
          }
        }
        for (const a of actors) resolveActorStaticCollisions(a);
      }

      // Post-solver stall replanner + ambient work/idle chatter
      const IDLE_LINES = [
        '待命中…', '喝口咖啡', '逛一圈', '随时可以 @ 我', '看看大局', '伸个懒腰', '保持在线', '静候派单',
      ];
      const WORK_FALLBACK = {
        claude: ['梳理方案中…', '读代码上下文', '推敲细节…'],
        codex:  ['敲代码实现中', '跑测试验证…', '检查 diff'],
        agy:    ['调度工具中…', '巡检界面状态', '汇总结论中'],
        cli:    ['终端执行中…', '分析输出日志'],
        unknown:['处理任务中…'],
      };
      const GREET_PAIRS = [
        ['哈喽', '在的！'],
        ['最近忙吗', '还行，待命中'],
        ['路过打个招呼', '加油～'],
        ['有活随时喊', '好嘞！'],
      ];

      // Count active ambient bubbles per zone so rooms never feel crowded
      const zoneAmbientCount = new Map();
      for (const a of actors) {
        if (a.bubble && a.bubble.ambient) {
          zoneAmbientCount.set(a.roomId, (zoneAmbientCount.get(a.roomId) || 0) + 1);
        }
      }

      for (const a of actors) {
        if (a.greetCooldown > 0) a.greetCooldown = Math.max(0, a.greetCooldown - dt);
        if (a.state !== 'offline' && !a.bubble) {
          a.chatterWait = (a.chatterWait ?? 5) - dt;
          if (a.chatterWait <= 0) {
            const maxPerZone = a.roomId === '__plaza__' ? 3 : 2;
            const curCnt = zoneAmbientCount.get(a.roomId) || 0;
            if (curCnt < maxPerZone) {
              if (a.state === 'busy' || a.state === 'super') {
                const rawSum = (a.activitySummary || '').trim();
                const pool = WORK_FALLBACK[a.agent] || WORK_FALLBACK.unknown;
                const text = rawSum
                  ? (chkPrivacy.checked ? '处理任务中…' : shortLabel(rawSum, 18))
                  : pool[(a.hash + Math.floor(time)) % pool.length];
                a.bubble = { text, ttl: 3.4, maxTtl: 3.4, kind: 'work', ambient: true };
                zoneAmbientCount.set(a.roomId, curCnt + 1);
                a.chatterWait = 6.5 + Math.random() * 5.5;
              } else if (a.state === 'idle' && a.idleMode !== 'chat') {
                const isSlack = a.idleMode === 'slack' && !a.moving && a.desk;
                const pool = isSlack ? SLACK_LINES : IDLE_LINES;
                const text = pool[(a.hash + Math.floor(time * 0.7)) % pool.length];
                a.bubble = { text, ttl: 2.9, maxTtl: 2.9, kind: isSlack ? 'slack' : 'idle', ambient: true };
                zoneAmbientCount.set(a.roomId, curCnt + 1);
                a.chatterWait = isSlack ? (7.5 + Math.random() * 7) : (10 + Math.random() * 9);
              } else if (a.state === 'sleep' && a.mailboxCount > 0) {
                a.bubble = { text: '信筒有 ' + a.mailboxCount + ' 条待看', ttl: 3.0, maxTtl: 3.0, kind: 'sleep', ambient: true };
                zoneAmbientCount.set(a.roomId, curCnt + 1);
                a.chatterWait = 16 + Math.random() * 8;
              } else {
                a.chatterWait = 9 + Math.random() * 6;
              }
            } else {
              a.chatterWait = 2.5 + Math.random() * 2.5;
            }
          }
        }
      }

      // Pair up two idle agents for multi-turn chat:
      // - Normal mode: two roaming agents who cross paths stop and chat face-to-face
      // - Curfew mode ("宵禁"): two seated neighbors at nearby desks lean over and chat from their seats!
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i];
        if (a.state !== 'idle' || a.chatPartnerId || a.greetCooldown > 0) continue;
        if (!curfewMode && a.idleMode !== 'roam') continue;
        if (curfewMode && (a.moving || Math.hypot(a.x - a.homeX, a.y - a.homeY) > 10)) continue;
        const curCnt = zoneAmbientCount.get(a.roomId) || 0;
        if (curCnt >= 2) continue;
        for (let j = i + 1; j < actors.length; j++) {
          const b = actors[j];
          if (b.roomId !== a.roomId || b.state !== 'idle' || b.chatPartnerId || b.greetCooldown > 0) continue;
          if (!curfewMode && b.idleMode !== 'roam') continue;
          if (curfewMode && (b.moving || Math.hypot(b.x - b.homeX, b.y - b.homeY) > 10)) continue;
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          const maxChatDist = curfewMode ? 145 : 58;
          if (dist > 24 && dist < maxChatDist) {
            const script = CHAT_SCRIPTS[(a.hash + b.hash + Math.floor(time)) % CHAT_SCRIPTS.length];
            a.idleMode = 'chat'; b.idleMode = 'chat';
            a.chatPartnerId = b.id; b.chatPartnerId = a.id;
            a.waypoints = []; b.waypoints = [];
            a.moving = false; b.moving = false;
            a.facing = b.x >= a.x ? 1 : -1;
            b.facing = a.x >= b.x ? 1 : -1;
            const leader = a.id < b.id ? a : b;
            leader.chatScript = script;
            leader.chatStep = 0;
            leader.chatTimer = 0.05;
            zoneAmbientCount.set(a.roomId, curCnt + 1);
            break;
          }
        }
      }

      // Post-solver stall & orbit detector: measures ACTUAL goal-distance reduction, not raw displacement!
      // That catches both wall-stuck AND circular "二人转" orbiting where speed is high but distance-to-goal never shrinks.
      for (const a of actors) {
        if (a.moving && a.waypoints && a.waypoints.length > 0) {
          const postDist = Math.hypot(a.tx - a.x, a.ty - a.y);
          const goalProgress = (a._preDist ?? postDist) - postDist;
          const expected = (a.state === 'idle' ? 56 : 132) * dt;
          if (goalProgress < expected * 0.25) {
            a.stuckTime = (a.stuckTime || 0) + dt;
            if (a.stuckTime > 0.45) {
              a.stuckTime = 0;
              if (a.state === 'idle') {
                a.waypoints = [];
                a.wanderWait = 0.5 + Math.random() * 0.9;
              } else if (a.zone) {
                const replanned = planRoomPath(a.zone, a.x, a.y, a.homeX, a.homeY, a);
                if (replanned) a.waypoints = replanned;
                else { a.x = a.homeX; a.y = a.homeY; a.waypoints = []; }
              }
            }
          } else {
            a.stuckTime = Math.max(0, (a.stuckTime || 0) - dt * 2);
          }
        } else {
          a.stuckTime = 0;
        }
      }

      for (const [rid, fl] of [...portalFlashes.entries()]) {
        const next = fl - dt * 1.4;
        if (next <= 0) portalFlashes.delete(rid);
        else portalFlashes.set(rid, next);
      }

      for (let i = projectiles.length - 1; i >= 0; i--) {
        const p = projectiles[i];
        p.t += dt / p.duration;
        if (p.t < 0) continue;
        p.ex = p.to.x; p.ey = p.to.y - 24;
        const u = Math.min(1, p.t);
        const px = p.sx + (p.ex - p.sx) * u;
        const py = p.sy + (p.ey - p.sy) * u - Math.sin(u * Math.PI) * p.arc;
        // Parabolic tangent pitch angle for smooth flight
        const dpx = p.ex - p.sx;
        const dpy = (p.ey - p.sy) - Math.cos(u * Math.PI) * Math.PI * p.arc;
        p.angle = Math.atan2(dpy, dpx);
        p.cx = px; p.cy = py;
        p.trail.push({ x: px, y: py });
        if (p.trail.length > 16) p.trail.shift();

        if (p.t >= 1) {
          const target = p.to;
          if (target.state === 'sleep' || target.state === 'offline') {
            target.mailboxCount = (target.mailboxCount || 0) + 1;
            target.bubble = { text: '已存信筒 (' + target.mailboxCount + ')', ttl: 2.6, kind: 'sleep' };
            spawnParticles(target.x + 18, target.y - 8, '#f43f5e', 10);
          } else {
            target.hitFlash = 1.0;
            spawnParticles(target.x, target.y - 26, p.kind === 'ask' ? '#38bdf8' : p.kind === 'dm' ? '#a855f7' : '#f59e0b', 12);
            const awayFromDesk = target.desk && Math.hypot(target.homeX - target.x, target.homeY - target.y) > 10;
            if (target.state === 'idle' && awayFromDesk) {
              // Start walking calmly back to desk upon receiving a message (before session turns busy & sprints!)
              if (target.chatPartnerId) clearChatPair(target);
              target.headingToDeskTimer = 12;
              target.idleMode = 'heading';
              target.waypoints = [];
            }
            target.bubble = {
              text: p.kind === 'ask'
                ? '只读查资料'
                : p.kind === 'dm'
                  ? '收到密信'
                  : target.state === 'super'
                    ? '接单处理中'
                    : (target.state === 'idle' && awayFromDesk ? '收到，回工位看看…' : '收到'),
              ttl: 2.2, kind: p.kind,
            };
          }
          projectiles.splice(i, 1);
        }
      }

      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.r += 320 * dt;
        r.alpha = Math.max(0, 1 - r.r / r.maxR);
        if (r.r >= r.maxR) rings.splice(i, 1);
      }
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 120 * dt; pt.life -= dt;
        if (pt.life <= 0) particles.splice(i, 1);
      }
      for (let i = snapBacks.length - 1; i >= 0; i--) {
        const sb = snapBacks[i];
        sb.t += dt / sb.dur;
        if (sb.t >= 1) snapBacks.splice(i, 1);
      }
      for (let i = departingEffects.length - 1; i >= 0; i--) {
        const de = departingEffects[i];
        de.t += dt / de.dur;
        if (de.t >= 1) departingEffects.splice(i, 1);
      }
    }

    // ------------------------------------------------------------
    // Crisp Pixel Vector Icons (Zero OS Emojis on Canvas!)
    // ------------------------------------------------------------
    function drawRoundRect(c, x, y, w, h, r) {
      c.beginPath();
      c.roundRect(x, y, w, h, r);
    }

    function drawPixelLock(c, x, y, locked) {
      c.save();
      c.translate(x, y);
      c.strokeStyle = locked ? '#fbbf24' : '#34d399';
      c.lineWidth = 1.8;
      c.beginPath();
      if (locked) {
        c.arc(0, -3, 3.2, Math.PI, 0);
        c.lineTo(3.2, 0);
      } else {
        c.arc(-1, -4, 3.2, Math.PI, -0.2);
      }
      c.stroke();
      c.fillStyle = locked ? '#f59e0b' : '#10b981';
      c.fillRect(-4.5, -1, 9, 6.5);
      c.fillStyle = '#0f172a';
      c.fillRect(-1, 1, 2, 2.5);
      c.restore();
    }

    function drawPixelCrown(c, x, y, scale) {
      const s = scale || 1;
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      // Crisp 3-peak golden pixel crown with subtle dark rim
      c.fillStyle = '#fbbf24';
      c.beginPath();
      c.moveTo(-6, 3);
      c.lineTo(-7, -3);
      c.lineTo(-2.5, 0);
      c.lineTo(0, -5);
      c.lineTo(2.5, 0);
      c.lineTo(7, -3);
      c.lineTo(6, 3);
      c.closePath();
      c.fill();
      c.strokeStyle = '#92400e';
      c.lineWidth = 0.9;
      c.stroke();
      // Base band + center ruby pixel
      c.fillStyle = '#f59e0b';
      c.fillRect(-5.5, 1.5, 11, 2);
      c.fillStyle = '#ef4444';
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }

    function drawPixelFlame(c, x, y, phase) {
      const f = Math.sin(phase) * 1.5;
      c.save();
      c.translate(x, y);
      c.fillStyle = '#f97316';
      c.beginPath();
      c.moveTo(0, -8 - f);
      c.lineTo(4.5, -1);
      c.lineTo(2.5, 4);
      c.lineTo(-2.5, 4);
      c.lineTo(-4.5, -1);
      c.closePath();
      c.fill();
      c.fillStyle = '#fde047';
      c.beginPath();
      c.moveTo(0, -4 - f * 0.5);
      c.lineTo(2, 1);
      c.lineTo(-2, 1);
      c.closePath();
      c.fill();
      c.restore();
    }

    function drawPixelZzz(c, x, y, phase) {
      const drift = Math.sin(phase) * 2;
      c.save();
      c.fillStyle = '#94a3b8';
      c.font = '700 8px ui-monospace, monospace';
      c.fillText('z', x, y + drift);
      c.font = '700 10px ui-monospace, monospace';
      c.fillText('Z', x + 6, y - 5 + drift * 0.7);
      c.restore();
    }

    function drawPixelPlant(c, x, y) {
      c.fillStyle = '#9a5a32';
      c.fillRect(x - 6, y - 2, 12, 8);
      c.fillStyle = '#7c4321';
      c.fillRect(x - 7, y - 4, 14, 3);
      c.fillStyle = '#22c55e';
      c.fillRect(x - 2, y - 12, 4, 8);
      c.fillRect(x - 8, y - 10, 6, 4);
      c.fillRect(x + 2, y - 10, 6, 4);
      c.fillStyle = '#4ade80';
      c.fillRect(x - 4, y - 15, 8, 4);
    }

    function drawPixelCoffeeStation(c, x, y) {
      c.fillStyle = '#475569';
      c.fillRect(x - 10, y - 8, 20, 14);
      c.fillStyle = '#1e293b';
      c.fillRect(x - 8, y - 6, 16, 6);
      c.fillStyle = '#f8fafc';
      c.fillRect(x - 3, y + 1, 6, 4);
      c.fillStyle = '#38bdf8';
      c.fillRect(x + 4, y - 5, 2, 2);
      // Animated steam pixel
      const st = (time * 6) % 6;
      c.fillStyle = 'rgba(226,232,240,0.45)';
      c.fillRect(x - 1, y - 10 - st, 2, 2);
    }

    function drawSurfaceBadge(c, x, y, surface) {
      const isGui = surface === 'gui';
      c.fillStyle = isGui ? 'rgba(14,116,144,0.9)' : 'rgba(20,83,45,0.9)';
      drawRoundRect(c, x, y, 22, 11, 3);
      c.fill();
      c.fillStyle = isGui ? '#bae6fd' : '#86efac';
      c.font = '700 7.5px ui-monospace, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(isGui ? 'GUI' : 'CLI', x + 11, y + 5.8);
    }

    // ------------------------------------------------------------
    // Drawing: Host Chassis, 2.5D Rooms, Desks, Seated/Walking Characters
    // ------------------------------------------------------------
    function drawHostFrame(P) {
      if (!hostFrame) return;
      const h = hostFrame;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 22;
      ctx.fillStyle = P.hostBg;
      drawRoundRect(ctx, h.x, h.y, h.w, h.h, 14);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = P.hostBorder;
      ctx.lineWidth = 2;
      drawRoundRect(ctx, h.x, h.y, h.w, h.h, 14);
      ctx.stroke();

      // Chassis title header bar (hardware LED + hostname + port, no fake traffic lights)
      ctx.fillStyle = P.hostBar;
      ctx.beginPath();
      ctx.roundRect(h.x + 1, h.y + 1, h.w - 2, h.headH, [13, 13, 0, 0]);
      ctx.fill();
      ctx.fillStyle = P.hostBorder;
      ctx.fillRect(h.x + 1, h.y + h.headH, h.w - 2, 1);

      // Hardware status LED
      const pulse = 0.7 + 0.3 * Math.sin(time * 3);
      ctx.fillStyle = 'rgba(34,197,94,' + pulse.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(h.x + 18, h.y + h.headH * 0.5, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = P.hostText;
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(h.hostName + '  ·  127.0.0.1:' + h.lanPort, h.x + 31, h.y + h.headH * 0.5);

      ctx.fillStyle = mapTheme === 'warm' ? '#6b5e4c' : '#94a3b8';
      ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(h.roomCount + ' 协作房间  |  ' + h.soloCount + ' 未入房会话', h.x + h.w - 16, h.y + h.headH * 0.5);
    }

    function drawZoneBase(z, P) {
      const isFocused = focusedRoomId === z.id;
      const isHovered = hoveredTarget && hoveredTarget.type === 'zone' && hoveredTarget.zone === z;

      ctx.save();
      if (z.stale && !isFocused) ctx.globalAlpha = 0.64;

      // When dragging a movable actor, softly guide valid drop zones (rooms + courtyard) so user immediately sees where they can drop!
      if (dragActor.active && dragActor.actor && z.id !== dragActor.actor.roomId) {
        const canDrop = z.type === 'room' || (z.type === 'plaza' && dragActor.actor.actorKind === 'peer');
        if (canDrop && dragActor.dropZone !== z) {
          ctx.save();
          ctx.strokeStyle = z.type === 'plaza' ? 'rgba(244,63,94,0.45)' : 'rgba(34,197,94,0.45)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          drawRoundRect(ctx, z.x - 3, z.y - 3, z.w + 6, z.h + 6, 12);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (z.type === 'plaza') {
        const isDropHere = dragActor.active && dragActor.dropZone === z && dragActor.actor && dragActor.actor.roomId !== '__plaza__';
        ctx.fillStyle = floorPatternCache.yard || P.plazaFloor;
        drawRoundRect(ctx, z.x, z.y, z.w, z.h, 12);
        ctx.fill();
        if (isDropHere) {
          ctx.fillStyle = 'rgba(244,63,94,0.14)';
          drawRoundRect(ctx, z.x, z.y, z.w, z.h, 12);
          ctx.fill();
        }
        ctx.strokeStyle = isDropHere ? '#f43f5e' : isFocused ? '#38bdf8' : isHovered ? '#34d399' : P.plazaBorder;
        ctx.lineWidth = isDropHere ? 3 : isFocused ? 2.5 : 1.5;
        ctx.setLineDash([7, 5]);
        drawRoundRect(ctx, z.x, z.y, z.w, z.h, 12);
        ctx.stroke();
        ctx.setLineDash([]);

        // Courtyard label plaque
        ctx.fillStyle = P.plaqueBg;
        drawRoundRect(ctx, z.x + 12, z.y + 8, isDropHere ? 210 : 172, 20, 5);
        ctx.fill();
        ctx.fillStyle = isDropHere ? '#f43f5e' : '#34d399';
        ctx.beginPath();
        ctx.arc(z.x + 23, z.y + 18, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = P.plaqueText;
        ctx.font = '700 11px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(isDropHere ? '松手退回庭院（退出原房间）' : ('未入房庭院 (' + z.peerCount + ')'), z.x + 32, z.y + 18.5);

        drawPixelPlant(ctx, z.x + z.w - 24, z.y + 24);
        drawPixelPlant(ctx, z.x + 24, z.y + z.h - 18);
        ctx.restore();
        return;
      }

      // 2.5D Room with North Back-Wall Facade & Interior Cast Shadow
      ctx.fillStyle = floorPatternCache.room || P.roomFloor;
      drawRoundRect(ctx, z.x, z.y, z.w, z.h, 10);
      ctx.fill();

      // North back wall
      ctx.fillStyle = P.roomWall;
      ctx.beginPath();
      ctx.roundRect(z.x + 1, z.y + 1, z.w - 2, WALL_H, [9, 9, 0, 0]);
      ctx.fill();
      ctx.fillStyle = P.roomWallCap;
      ctx.fillRect(z.x + 1, z.y + WALL_H, z.w - 2, 2);

      // Subtle architectural cast shadow below north wall
      const shGrad = ctx.createLinearGradient(0, z.y + WALL_H + 2, 0, z.y + WALL_H + 14);
      shGrad.addColorStop(0, P.roomShadow);
      shGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shGrad;
      ctx.fillRect(z.x + 2, z.y + WALL_H + 2, z.w - 4, 12);

      // Wall fixtures (mini whiteboard / server LEDs) on wider rooms
      if (z.w >= 340) {
        const wbX = z.x + z.w - (z.hasRemote ? 114 : 76);
        ctx.fillStyle = mapTheme === 'warm' ? '#f8f5ee' : '#0f172a';
        ctx.fillRect(wbX, z.y + 5, 42, 12);
        ctx.strokeStyle = P.roomWallCap;
        ctx.lineWidth = 1;
        ctx.strokeRect(wbX, z.y + 5, 42, 12);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(wbX + 4, z.y + 9, 14, 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(wbX + 4, z.y + 13, 22, 2);
      }

      // Visitor sub-zone (only when external visitors exist)
      if (z.visitorArea) {
        const v = z.visitorArea;
        ctx.fillStyle = P.visitorFloor;
        drawRoundRect(ctx, v.x, v.y, v.w, v.h, 7);
        ctx.fill();
        ctx.strokeStyle = P.visitorBorder;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        drawRoundRect(ctx, v.x, v.y, v.w, v.h, 7);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = P.visitorBorder;
        ctx.font = '600 10px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('访客区', v.x + v.w * 0.5, v.y + 5);
      }

      // Subtle room prop in bottom-left corner
      if (z.w >= 320 && z.h >= 240) {
        drawPixelCoffeeStation(ctx, z.x + 24, z.y + z.h - 20);
      }

      // Cross-machine portal (ONLY drawn when room actually has remote peers!)
      if (z.portal) {
        const fl = portalFlashes.get(z.id) || 0;
        const px = z.portal.x, py = z.portal.y;
        ctx.save();
        ctx.fillStyle = fl > 0 ? 'rgba(56,189,248,0.35)' : 'rgba(56,189,248,0.14)';
        ctx.beginPath();
        ctx.arc(px, py, 11 + fl * 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#bae6fd';
        ctx.fillRect(px - 2, py - 2, 4, 4);
        ctx.restore();
      }

      // Room border (highlighted on drop-target / focus / hover)
      const isDropRoom = dragActor.active && dragActor.dropZone === z && dragActor.actor && dragActor.actor.roomId !== z.id;
      if (isDropRoom) {
        ctx.fillStyle = 'rgba(56,189,248,0.14)';
        drawRoundRect(ctx, z.x, z.y, z.w, z.h, 10);
        ctx.fill();
      }
      ctx.strokeStyle = isDropRoom ? '#22c55e' : isFocused ? '#38bdf8' : isHovered ? '#7dd3fc' : P.roomBorder;
      ctx.lineWidth = isDropRoom ? 3.2 : isFocused ? 2.8 : isHovered ? 2 : 1.5;
      drawRoundRect(ctx, z.x, z.y, z.w, z.h, 10);
      ctx.stroke();

      // Wall plaque title
      const titleText = isDropRoom ? ('松手加入 · ' + z.label) : (z.label + '  ·  ' + z.peerCount);
      ctx.font = '700 11.5px -apple-system, system-ui, sans-serif';
      const tw = Math.min(z.w - 58, ctx.measureText(titleText).width + 32);
      ctx.fillStyle = isDropRoom ? '#065f46' : P.plaqueBg;
      drawRoundRect(ctx, z.x + 10, z.y + 3, tw, 17, 4);
      ctx.fill();
      drawPixelLock(ctx, z.x + 20, z.y + 12, z.locked);
      ctx.fillStyle = P.plaqueText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shortLabel(titleText, 24), z.x + 30, z.y + 12);

      // Room Close button (top-right of north wall plaque, subtle until hovered/focused)
      const closeX = z.x + z.w - 22;
      const closeY = z.y + 3;
      z.closeBtn = { x: closeX, y: closeY, w: 16, h: 16 };
      const closeHovered = hoveredTarget && hoveredTarget.type === 'room_close' && hoveredTarget.zone === z;
      ctx.fillStyle = closeHovered ? '#f43f5e' : (isFocused || isHovered ? 'rgba(244,63,94,0.28)' : 'rgba(15,23,42,0.55)');
      drawRoundRect(ctx, closeX, closeY, 16, 16, 4);
      ctx.fill();
      ctx.strokeStyle = closeHovered ? '#fff' : (isFocused || isHovered ? '#fda4af' : '#94a3b8');
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(closeX + 4.5, closeY + 4.5); ctx.lineTo(closeX + 11.5, closeY + 11.5);
      ctx.moveTo(closeX + 11.5, closeY + 4.5); ctx.lineTo(closeX + 4.5, closeY + 11.5);
      ctx.stroke();

      if (z.stale) {
        ctx.fillStyle = 'rgba(148,163,184,0.85)';
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText('24h+ 静默', z.x + z.w - 28, z.y + 12);
      }
      ctx.restore();
    }

    function drawDeskCluster(d, owner, P) {
      const style = AGENT_STYLE[d.agentType] || AGENT_STYLE.unknown;
      const working = owner && (owner.state === 'busy' || owner.state === 'super') && !owner.moving;
      const slacking = owner && owner.state === 'idle' && (owner.idleMode === 'slack' || curfewMode) && !owner.moving;
      const seated = owner && (owner.state !== 'idle' || slacking) && !owner.moving;
      const isGui = (owner ? owner.surface : d.surface) === 'gui';
      const isHovered = hoveredTarget && hoveredTarget.type === 'desk' && hoveredTarget.desk === d;

      ctx.save();

      // Chair (behind desk south edge)
      const cx = d.x, cy = d.y + 24;
      ctx.fillStyle = 'rgba(0,0,0,0.20)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 7, 13, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.chairSeat;
      drawRoundRect(ctx, cx - 10, cy - 3, 20, 10, 3);
      ctx.fill();
      if (!seated) {
        // Empty chair backrest visible
        ctx.fillStyle = P.chairBack;
        drawRoundRect(ctx, cx - 11, cy + 3, 22, 6, 3);
        ctx.fill();
      }

      // Desk drop shadow
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      drawRoundRect(ctx, d.x - DESK_HALF_W + 2, d.y - DESK_HALF_H + 5, DESK_HALF_W * 2, DESK_HALF_H * 2, 5);
      ctx.fill();

      // Desk legs
      ctx.fillStyle = P.deskLeg;
      ctx.fillRect(d.x - DESK_HALF_W + 3, d.y + DESK_HALF_H - 2, 5, 7);
      ctx.fillRect(d.x + DESK_HALF_W - 8, d.y + DESK_HALF_H - 2, 5, 7);

      // Desk tabletop + wood bevel (golden trim for room Leader's desk!)
      const isLeaderDesk = Boolean(owner && owner.isLeader);
      ctx.fillStyle = P.deskTop;
      drawRoundRect(ctx, d.x - DESK_HALF_W, d.y - DESK_HALF_H, DESK_HALF_W * 2, DESK_HALF_H * 2, 4);
      ctx.fill();
      ctx.strokeStyle = isHovered ? '#38bdf8' : isLeaderDesk ? '#fbbf24' : P.deskRim;
      ctx.lineWidth = isHovered ? 2 : isLeaderDesk ? 1.9 : 1.4;
      ctx.stroke();

      // Engine color desk mat strip on left edge (gold accent on Leader desk right corner)
      ctx.fillStyle = style.jacket;
      ctx.fillRect(d.x - DESK_HALF_W + 3, d.y - DESK_HALF_H + 3, 4, DESK_HALF_H * 2 - 6);
      if (isLeaderDesk) {
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(d.x + DESK_HALF_W - 7, d.y - DESK_HALF_H + 3, 4, 4);
      }

      // Keyboard on south side of desk
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(d.x - 10, d.y + 5, 20, 6);
      ctx.fillStyle = '#475569';
      ctx.fillRect(d.x - 8, d.y + 7, 16, 2);

      // Monitor stand + Screen (distinct CLI terminal vs GUI desktop!)
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(d.x - 3, d.y - 4, 6, 5);
      ctx.fillStyle = '#1e293b';
      drawRoundRect(ctx, d.x - 17, d.y - 22, 34, 20, 3);
      ctx.fill();
      ctx.strokeStyle = working ? style.glow : '#475569';
      ctx.lineWidth = working ? 1.5 : 1;
      ctx.stroke();

      // Screen contents: Slacking pixel mini-game vs CLI dark green >_ vs GUI bright blue/app window
      const scrX = d.x - 14, scrY = d.y - 19, scrW = 28, scrH = 14;
      if (slacking) {
        // Cute pixel retro fish / bouncing pong mini-game on screen while slacking!
        ctx.fillStyle = '#1b1636';
        ctx.fillRect(scrX, scrY, scrW, scrH);
        const bx = scrX + 3 + Math.abs(((time * 18 + d.slotIndex * 5) % 40) - 20);
        const by = scrY + 3 + Math.abs(((time * 13 + d.slotIndex * 3) % 16) - 8);
        ctx.fillStyle = '#f472b6';
        ctx.fillRect(scrX + 2, scrY + 4 + Math.sin(time * 4 + d.slotIndex) * 2.5, 2, 5);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(scrX + scrW - 4, scrY + 4 + Math.cos(time * 4 + d.slotIndex) * 2.5, 2, 5);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(bx, by, 2.5, 2.5);
      } else if (isGui) {
        ctx.fillStyle = working ? '#0c2d48' : '#122238';
        ctx.fillRect(scrX, scrY, scrW, scrH);
        // Window titlebar + 2 pane blocks
        ctx.fillStyle = working ? '#38bdf8' : '#475569';
        ctx.fillRect(scrX, scrY, scrW, 3);
        ctx.fillStyle = working ? 'rgba(125,211,252,0.75)' : 'rgba(148,163,184,0.35)';
        ctx.fillRect(scrX + 2, scrY + 5, 8, 7);
        ctx.fillRect(scrX + 12, scrY + 5, 14, 3);
        ctx.fillStyle = working ? style.trim : 'rgba(148,163,184,0.28)';
        const lineW = working ? (8 + Math.floor((Math.sin(time * 9 + d.slotIndex) + 1) * 4)) : 10;
        ctx.fillRect(scrX + 12, scrY + 10, lineW, 2);
      } else {
        ctx.fillStyle = working ? '#072216' : '#0b1914';
        ctx.fillRect(scrX, scrY, scrW, scrH);
        // CLI green prompt >_
        ctx.fillStyle = working ? '#4ade80' : '#228b4d';
        ctx.font = '700 8px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const blink = !working || Math.floor(time * 4 + d.slotIndex) % 2 === 0;
        ctx.fillText(blink ? '>_' : '>', scrX + 2, scrY + 2);
        if (working) {
          ctx.fillStyle = 'rgba(74,222,128,0.65)';
          const w1 = 6 + ((Math.floor(time * 8 + d.slotIndex * 3)) % 10);
          ctx.fillRect(scrX + 11, scrY + 5, w1, 1.8);
          ctx.fillRect(scrX + 3, scrY + 10, 18, 1.8);
        }
      }

      // Monitor screen light spill onto desk when working or slacking
      if (working || slacking) {
        const g = ctx.createRadialGradient(d.x, d.y - 4, 2, d.x, d.y + 8, 28);
        g.addColorStop(0, slacking ? 'rgba(244,114,182,0.22)' : isGui ? 'rgba(56,189,248,0.26)' : 'rgba(74,222,128,0.26)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(d.x - 28, d.y - 16, 56, 40);
      }

      // Steaming coffee mug on desk when slacking!
      if (slacking) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(d.x + 15, d.y + 3, 5, 6);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(d.x + 16, d.y + 4, 3, 2);
        const steamOff = (time * 5 + d.slotIndex) % 5;
        ctx.fillStyle = 'rgba(248,250,252,0.55)';
        ctx.fillRect(d.x + 17, d.y - 1 - steamOff, 1.5, 2);
      }

      // Desk owner nameplate ONLY shown when unoccupied or hovered (reduces text clutter dramatically!)
      const showDeskName = !seated || isHovered || (owner && selectedId === owner.id);
      if (showDeskName && d.ownerName && cam.zoom >= 0.68) {
        ctx.font = '600 9px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = mapTheme === 'warm' ? 'rgba(60,48,34,0.72)' : 'rgba(148,163,184,0.78)';
        ctx.fillText(shortLabel(d.ownerName, 12), d.x, d.y + DESK_HALF_H + 14);
      }

      ctx.restore();
    }

    const HAIR_COLORS = [
      { base: '#5c3a24', hi: '#8c5e3c' }, // chestnut
      { base: '#334155', hi: '#64748b' }, // slate-black (brightened for dark theme legibility)
      { base: '#9a4a2e', hi: '#c9724e' }, // auburn
      { base: '#c9a255', hi: '#ecd088' }, // honey blonde
      { base: '#4c4688', hi: '#817ad1' }, // twilight indigo
      { base: '#8c96a8', hi: '#cbd5e1' }, // ash silver
      { base: '#7a3b5e', hi: '#b5658f' }, // berry plum
    ];
    const PANT_COLORS = ['#607694', '#7b8794', '#8f7d65', '#5a6e8c', '#6e7f73'];
    const SHOE_COLORS = ['#f1f5f9', '#fbbf24', '#38bdf8', '#fb7185', '#6ee7b7', '#e2e8f0'];
    const SCARF_COLORS = ['#f43f5e', '#38bdf8', '#fbbf24', '#a78bfa', '#34d399'];

    function actorTraits(a) {
      const h = a.hash || 0;
      const hairPal = HAIR_COLORS[h % HAIR_COLORS.length];
      return {
        hairStyle: (h >> 2) % 6,
        hairBase: hairPal.base,
        hairHi: hairPal.hi,
        accessory: (h >> 5) % 6, // 0:headphones 1:glasses 2:cap 3:scarf 4:sprout/bow 5:backpack
        pants: PANT_COLORS[(h >> 8) % PANT_COLORS.length],
        shoes: SHOE_COLORS[(h >> 11) % SHOE_COLORS.length],
        accent: SCARF_COLORS[(h >> 14) % SCARF_COLORS.length],
      };
    }

    function drawActor(a, P) {
      const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
      const tr = actorTraits(a);
      const isSelected = selectedId === a.id;
      const isHovered = hoveredTarget && hoveredTarget.type === 'actor' && hoveredTarget.actor === a;
      const slacking = a.state === 'idle' && (a.idleMode === 'slack' || a.idleMode === 'heading' || (curfewMode && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 10)) && !a.moving && a.desk;
      const chatting = a.state === 'idle' && a.idleMode === 'chat' && !a.moving;
      const seated = (a.state !== 'idle' || slacking) && !a.moving && a.desk;
      const working = (a.state === 'busy' || a.state === 'super') && !a.moving;
      const isHolo = a.trust !== 'local';
      const selectPop = a.selectPop || 0;
      const hoverPop = a.hoverPop || 0;
      const jumpHop = (selectPop > 0 ? Math.sin(selectPop * Math.PI) * 9.5 : 0) + (hoverPop > 0 ? Math.sin(hoverPop * Math.PI) * 3.2 : 0);
      const waveActive = (a.waveTimer || 0) > 0;
      const bob = jumpHop + (a.moving
        ? Math.abs(Math.sin(a.walkPhase)) * 3.4
        : working
          ? Math.sin(time * 16 + a.hash) * 0.9
          : chatting
            ? Math.abs(Math.sin(time * 6 + a.hash)) * 1.4
            : slacking
              ? Math.sin(time * 2.2 + a.hash) * 1.2
              : Math.sin(time * 2.5 + a.hash) * 0.7);
      const outline = mapTheme === 'warm' ? 'rgba(30,41,59,0.55)' : 'rgba(226,232,240,0.22)';

      ctx.save();
      ctx.translate(a.x, a.y);
      if (isHovered && !isSelected) {
        ctx.scale(1.045, 1.045);
      }

      if (a.state === 'offline') ctx.globalAlpha = 0.50;
      else if (isHolo) ctx.globalAlpha = 0.88;

      // Ground shadow (shrinks subtly while jumping on select!)
      const shadowScale = Math.max(0.65, 1 - jumpHop * 0.032);
      ctx.fillStyle = mapTheme === 'warm' ? 'rgba(30,25,18,0.22)' : 'rgba(0,0,0,0.42)';
      ctx.beginPath();
      ctx.ellipse(0, 5, 11.5 * shadowScale, 4.5 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Selection / Hover ring (animated rotating dashed aura + pulsing spotlight when selected!)
      if (isSelected) {
        const pulse = 1 + Math.sin(time * 5) * 0.07;
        // Soft cyan spotlight glow on floor
        const sp = ctx.createRadialGradient(0, 3, 2, 0, 3, 24 * pulse);
        sp.addColorStop(0, 'rgba(56,189,248,0.34)');
        sp.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = sp;
        ctx.beginPath();
        ctx.ellipse(0, 3, 24 * pulse, 11 * pulse, 0, 0, Math.PI * 2);
        ctx.fill();

        // Inner solid ring
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(0, 4, 15.5, 7, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Outer animated dashed ring
        ctx.save();
        ctx.strokeStyle = 'rgba(125,211,252,0.85)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.lineDashOffset = -time * 22;
        ctx.beginPath();
        ctx.ellipse(0, 4, 19.5 * pulse, 8.8 * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (isHovered) {
        const hp = 1 + Math.sin(time * 4) * 0.04;
        const hsp = ctx.createRadialGradient(0, 3, 2, 0, 3, 19 * hp);
        hsp.addColorStop(0, 'rgba(125,211,252,0.22)');
        hsp.addColorStop(1, 'rgba(125,211,252,0)');
        ctx.fillStyle = hsp;
        ctx.beginPath();
        ctx.ellipse(0, 3, 19 * hp, 8.5 * hp, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(125,211,252,0.85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(0, 4, 15.5 * hp, 7 * hp, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Arrival warp-in light pillar when a new agent enters the room!
      if (a.spawnBeam > 0) {
        const ba = Math.min(1, a.spawnBeam);
        const beamGrad = ctx.createLinearGradient(0, -68, 0, 8);
        beamGrad.addColorStop(0, 'rgba(52,211,153,0)');
        beamGrad.addColorStop(0.5, 'rgba(52,211,153,' + (ba * 0.34).toFixed(2) + ')');
        beamGrad.addColorStop(1, 'rgba(56,189,248,' + (ba * 0.45).toFixed(2) + ')');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(-14 * ba, -68, 28 * ba, 76);
      }

      // Antigravity subtle rear halo (behind head/body)
      if (a.agent === 'agy') {
        ctx.strokeStyle = 'rgba(165,180,252,0.72)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(0, -22 - bob, 12, 4.2, -0.22, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Legs + crisp sneakers (high-contrast on BOTH dark & warm floors, visible both walking and seated!)
      if (!seated) {
        const stride = a.moving ? Math.sin(a.walkPhase) * 3.8 : 0;
        const liftL = a.moving ? Math.max(0, Math.sin(a.walkPhase)) * 2.2 : 0;
        const liftR = a.moving ? Math.max(0, -Math.sin(a.walkPhase)) * 2.2 : 0;
        const lx = -5.5 + stride * 0.25;
        const rx = 1.5 - stride * 0.25;
        // Left trouser + shoe
        ctx.fillStyle = tr.pants;
        ctx.fillRect(lx, -5 - liftL, 4.2, 7.5);
        ctx.fillStyle = tr.shoes;
        ctx.fillRect(lx - 0.6, 1.5 - liftL, 5.4, 3);
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fillRect(lx, 3.6 - liftL, 4.2, 0.9);
        // Right trouser + shoe
        ctx.fillStyle = tr.pants;
        ctx.fillRect(rx, -5 - liftR, 4.2, 7.5);
        ctx.fillStyle = tr.shoes;
        ctx.fillRect(rx - 0.6, 1.5 - liftR, 5.4, 3);
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fillRect(rx, 3.6 - liftR, 4.2, 0.9);
      } else {
        // Seated shoes peeking gently below chair edges
        ctx.fillStyle = tr.pants;
        ctx.fillRect(-6, -2, 3.5, 4);
        ctx.fillRect(2.5, -2, 3.5, 4);
        ctx.fillStyle = tr.shoes;
        ctx.fillRect(-6.5, 1.5, 4.5, 2.6);
        ctx.fillRect(2, 1.5, 4.5, 2.6);
      }

      // Torso / Engine Silhouette
      const torsoY = -17 - bob;
      if (a.trust === 'external') {
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.moveTo(-10, 1 - bob);
        ctx.lineTo(-7, torsoY);
        ctx.lineTo(7, torsoY);
        ctx.lineTo(10, 1 - bob);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (a.agent === 'agy') {
        // Antigravity tapered indigo capelet + bright collar
        ctx.fillStyle = '#3f3ca8';
        ctx.beginPath();
        ctx.moveTo(-10.5, -2 - bob);
        ctx.lineTo(-7.5, torsoY);
        ctx.lineTo(7.5, torsoY);
        ctx.lineTo(10.5, -2 - bob);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -7, torsoY, 14, 13, 3);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = style.trim;
        ctx.fillRect(-5, torsoY + 1, 10, 2.2);
      } else if (a.agent === 'claude') {
        // Claude warm terracotta cardigan + cream shirt + golden spark pin
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        if (!seated) {
          ctx.fillStyle = '#fef3c7';
          ctx.fillRect(-2.2, torsoY + 1, 4.4, 10.5);
          ctx.fillStyle = '#fde047';
          ctx.fillRect(3.2, torsoY + 3, 2.2, 2.2);
        } else {
          // Back collar stitch
          ctx.fillStyle = style.trim;
          ctx.fillRect(-4, torsoY + 1, 8, 2);
        }
      } else if (a.agent === 'codex') {
        // Codex emerald tech-jacket + mint stripe
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = style.dark;
        ctx.fillRect(-1, torsoY, 2, 13);
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 2, 4, 2);
        ctx.fillRect(2, torsoY + 8, 4, 1.8);
      } else {
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 2, 12, 2.2);
      }

      // Personal accessory on torso: Scarf (3) or Backpack (5)
      if (tr.accessory === 3) {
        ctx.fillStyle = tr.accent;
        ctx.fillRect(-7.5, torsoY - 0.5, 15, 3);
        const sway = a.moving ? Math.sin(a.walkPhase) * 1.8 : 0;
        ctx.fillRect(3.5 + sway * 0.4, torsoY + 2, 3, 5.5);
      } else if (tr.accessory === 5 && seated) {
        // Cute mini backpack visible on seated character's back
        ctx.fillStyle = tr.accent;
        drawRoundRect(ctx, -5.5, torsoY + 2, 11, 9, 2.5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(-3.5, torsoY + 4, 7, 2);
      }

      // Arms (waving cheerfully when clicked/selected, typing when working, relaxed coffee when slacking, gesturing when chatting)
      const armSwing = a.moving ? Math.sin(a.walkPhase) * 3.2 : 0;
      if (waveActive && !working) {
        const wv = Math.sin(time * 18) * 2.4;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5, 3.2, 6.5);
        // Right arm raised high waving hello!
        ctx.fillRect(7.3, torsoY - 5.5 + wv * 0.4, 3.2, 7.5);
        ctx.fillStyle = style.skin;
        ctx.fillRect(-10.2, torsoY + 7.5, 2.6, 2.4);
        ctx.fillRect(7.6, torsoY - 7.5 + wv * 0.4, 2.8, 2.6);
      } else if (working && seated) {
        const tapL = Math.sin(time * 22 + a.hash) > 0 ? -1.2 : 1;
        const tapR = -tapL;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1 + tapL, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1 + tapR, 3.2, 6.5);
        ctx.fillStyle = style.skin;
        ctx.fillRect(-10.2, torsoY + 0.5 + tapL, 2.6, 2.2);
        ctx.fillRect(7.6, torsoY + 0.5 + tapR, 2.6, 2.2);
      } else if (slacking && seated) {
        // Relaxed sway / sipping coffee at desk
        const sip = Math.sin(time * 2.4 + a.hash) * 1.8;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 2, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 0.5 + sip, 3.2, 6.5);
        ctx.fillStyle = style.skin;
        ctx.fillRect(-10.2, torsoY + 8, 2.6, 2.2);
        ctx.fillRect(7.6, torsoY + 0 + sip, 2.6, 2.2);
      } else if (chatting) {
        // Expressive talking gesture
        const gest = Math.sin(time * 7 + a.hash) * 2.2;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5 + gest * 0.5, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1.5 - gest, 3.2, 6.5);
        ctx.fillStyle = style.skin;
        ctx.fillRect(-10.2, torsoY + 7.2 + gest * 0.5, 2.6, 2.4);
        ctx.fillRect(7.6, torsoY + 7.2 - gest, 2.6, 2.4);
      } else {
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5 + armSwing, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1.5 - armSwing, 3.2, 6.5);
        ctx.fillStyle = style.skin;
        ctx.fillRect(-10.2, torsoY + 7.5 + armSwing, 2.6, 2.4);
        ctx.fillRect(7.6, torsoY + 7.5 - armSwing, 2.6, 2.4);
      }

      // Head + distinct hairstyles + expressions + accessories
      const headY = -29.5 - bob;
      if (a.agent === 'unknown' || a.agent === 'cli') {
        // Cardboard-box robot head with varied tape/antenna/LED expression
        ctx.fillStyle = '#dcb98a';
        drawRoundRect(ctx, -8.5, headY, 17, 12.5, 2);
        ctx.fill();
        ctx.strokeStyle = '#8b683e';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        // Box top tape strip
        ctx.fillStyle = '#f3dfc1';
        ctx.fillRect(-2, headY, 4, 3);
        // Cute bobbing antenna
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(-0.8, headY - 4.5, 1.6, 4.5);
        ctx.fillStyle = tr.accent;
        ctx.beginPath();
        ctx.arc(0, headY - 5, 2, 0, Math.PI * 2);
        ctx.fill();
        if (!seated) {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(-5.5, headY + 4.2, 3.2, 3.2);
          ctx.fillRect(2.3, headY + 4.2, 3.2, 3.2);
          ctx.fillStyle = tr.accent;
          ctx.fillRect(-4.7, headY + 5, 1.6, 1.6);
          ctx.fillRect(3.1, headY + 5, 1.6, 1.6);
        }
      } else {
        // Rear hair bun / twin tails behind head
        if (tr.hairStyle === 3) {
          // Ponytail / top bun
          ctx.fillStyle = tr.hairBase;
          ctx.beginPath();
          ctx.arc(seated ? 0 : (-a.facing * 6), headY + 2, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = tr.accent;
          ctx.fillRect(seated ? -2.5 : (-a.facing * 5 - 1.5), headY + 1, 5, 1.6);
        } else if (tr.hairStyle === 4) {
          // Twin mini-buns
          ctx.fillStyle = tr.hairBase;
          ctx.beginPath();
          ctx.arc(-7.5, headY + 1, 3.2, 0, Math.PI * 2);
          ctx.arc(7.5, headY + 1, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Face / Head base
        ctx.fillStyle = style.skin;
        drawRoundRect(ctx, -7.2, headY, 14.4, 12.2, 4.2);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.7;
        ctx.stroke();

        // Hair style + glossy top highlight strip (pops cleanly on dark floors!)
        ctx.fillStyle = tr.hairBase;
        if (seated) {
          drawRoundRect(ctx, -7.8, headY - 1.2, 15.6, 10.2, 4.2);
          ctx.fill();
          ctx.fillStyle = tr.hairHi;
          ctx.fillRect(-5, headY + 0.5, 10, 2);
        } else {
          if (tr.hairStyle === 0) {
            // Spiky bangs
            drawRoundRect(ctx, -7.8, headY - 1.5, 15.6, 5.5, 3);
            ctx.fill();
            ctx.fillRect(-6, headY + 3, 3, 2.2);
            ctx.fillRect(-1, headY + 3, 3.5, 2.5);
            ctx.fillRect(4, headY + 3, 2.5, 2);
          } else if (tr.hairStyle === 1) {
            // Side-swept bob with side locks
            drawRoundRect(ctx, -8, headY - 1.2, 16, 5.2, 3.5);
            ctx.fill();
            ctx.fillRect(-8, headY + 3, 2.4, 7.2);
            ctx.fillRect(5.6, headY + 3, 2.4, 7.2);
          } else if (tr.hairStyle === 2) {
            // Curly puff crown
            ctx.beginPath();
            ctx.arc(-4.5, headY + 0.5, 4, 0, Math.PI * 2);
            ctx.arc(0, headY - 0.8, 4.6, 0, Math.PI * 2);
            ctx.arc(4.5, headY + 0.5, 4, 0, Math.PI * 2);
            ctx.fill();
          } else {
            // Clean crop / bun base
            drawRoundRect(ctx, -7.8, headY - 1.2, 15.6, 5.2, 3.5);
            ctx.fill();
          }
          // Hair top highlight
          ctx.fillStyle = tr.hairHi;
          ctx.fillRect(-4.5, headY - 0.2, 9, 1.6);

          // Cute bobbing ahoge (hair sprout) on style 5
          if (tr.hairStyle === 5) {
            ctx.strokeStyle = tr.hairHi;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(0, headY - 1);
            ctx.quadraticCurveTo(3, headY - 5.5, 5.5, headY - 3.5);
            ctx.stroke();
          }

          // Expressive eyes + occasional blink + blush
          const ex = a.facing > 0 ? 1 : -1;
          const blinking = Math.floor(time * 0.8 + (a.hash % 17)) % 11 === 0 && (time * 0.8 + (a.hash % 17)) % 1 < 0.14;
          ctx.fillStyle = '#0f172a';
          if (blinking || a.state === 'sleep') {
            ctx.fillRect(-4.2 + ex, headY + 7.2, 2.8, 1.2);
            ctx.fillRect(1.6 + ex, headY + 7.2, 2.8, 1.2);
          } else {
            ctx.fillRect(-4 + ex, headY + 6, 2.3, 2.6);
            ctx.fillRect(1.8 + ex, headY + 6, 2.3, 2.6);
            // Tiny eye catchlight pixel
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-3.6 + ex, headY + 6.2, 0.9, 0.9);
            ctx.fillRect(2.2 + ex, headY + 6.2, 0.9, 0.9);
          }
          // Rosy cheek pixels
          ctx.fillStyle = 'rgba(244,114,182,0.45)';
          ctx.fillRect(-5.6 + ex, headY + 8.6, 2, 1.2);
          ctx.fillRect(3.8 + ex, headY + 8.6, 2, 1.2);

          // Codex subtle tech visor glint
          if (a.agent === 'codex') {
            ctx.fillStyle = 'rgba(110,231,183,0.42)';
            ctx.fillRect(-5 + ex, headY + 5.4, 10, 1.8);
          }
        }

        // Head accessories (visible in BOTH standing and seated views!)
        if (tr.accessory === 0) {
          // Over-ear studio headphones
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(0, headY + 2, 8.6, Math.PI * 1.05, -0.05);
          ctx.stroke();
          ctx.fillStyle = tr.accent;
          drawRoundRect(ctx, -9.8, headY + 3.5, 2.8, 5, 1);
          ctx.fill();
          drawRoundRect(ctx, 7, headY + 3.5, 2.8, 5, 1);
          ctx.fill();
        } else if (tr.accessory === 1 && !seated) {
          // Crisp pixel glasses
          const ex = a.facing > 0 ? 1 : -1;
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.strokeRect(-5 + ex, headY + 5.2, 4.2, 3.6);
          ctx.strokeRect(1 + ex, headY + 5.2, 4.2, 3.6);
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(-0.8 + ex, headY + 6.6, 1.8, 1);
        } else if (tr.accessory === 2) {
          // Faction-accented cap / beret
          ctx.fillStyle = style.jacket;
          drawRoundRect(ctx, -8.2, headY - 2.6, 16.4, 4.4, 2.5);
          ctx.fill();
          ctx.fillStyle = style.trim;
          if (!seated) {
            ctx.fillRect(a.facing > 0 ? -2 : -9.5, headY + 0.6, 11.5, 1.8);
          } else {
            ctx.fillRect(-5, headY - 1.5, 10, 1.5);
          }
        } else if (tr.accessory === 4) {
          // Cute leaf sprout / star clip on top of head
          ctx.fillStyle = '#4ade80';
          ctx.fillRect(-0.8, headY - 5, 1.6, 4.2);
          ctx.fillRect(-3.8, headY - 6.2, 3.4, 2);
          ctx.fillRect(0.6, headY - 5.6, 3.2, 2);
        }
      }

      // Seated chair backrest rendered in front of lower back so agent genuinely sits IN chair
      if (seated) {
        ctx.fillStyle = P.chairBack;
        drawRoundRect(ctx, -10, -4.5 - bob * 0.2, 20, 6.5, 3);
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      // Room Leader golden pixel crown floating gently above head (always visible whether walking or seated!)
      if (a.isLeader) {
        const crownFloat = Math.sin(time * 3.2 + a.hash) * 0.9;
        drawPixelCrown(ctx, 0, headY - 7.5 + crownFloat, 0.95);
      }

      // Bouncing cyan pointer chevron above selected character so you never lose track of who is selected!
      if (isSelected) {
        const ptrY = headY - (a.isLeader ? 18 : 11) + Math.sin(time * 6) * 2.2;
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(0, ptrY + 4.5);
        ctx.lineTo(-4.5, ptrY - 1);
        ctx.lineTo(4.5, ptrY - 1);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // Status indicators (pixel icons, zero emojis!)
      if (a.state === 'super') {
        drawPixelFlame(ctx, 11, headY - 2, time * 10 + a.hash);
      } else if (a.state === 'sleep') {
        drawPixelZzz(ctx, 9, headY - 2, time * 2.5 + a.hash);
      }

      // Offline / parked mailbox counter badge
      if (a.mailboxCount > 0 && (a.state === 'sleep' || a.state === 'offline')) {
        ctx.fillStyle = '#f43f5e';
        drawRoundRect(ctx, 9, -12, 16, 12, 4);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 8.5px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(a.mailboxCount), 17, -6);
      }

      // Hit flash ring on message receive
      if (a.hitFlash > 0) {
        ctx.strokeStyle = 'rgba(250,204,21,' + a.hitFlash.toFixed(2) + ')';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, -16, 16 + (1 - a.hitFlash) * 10, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Lightweight translucent micro-tag with LOD scaling (prevents black pill walls at low zoom!)
      const showTag = cam.zoom >= 0.54 || isSelected || isHovered || a.isLeader || a.state === 'busy' || a.state === 'super';
      if (showTag) {
        const showSurface = cam.zoom >= 0.84 || isSelected || isHovered;
        const idleCompact = (a.state !== 'busy' && a.state !== 'super' && a.lastWorkedAt)
          ? formatIdleDuration(a.lastWorkedAt, true)
          : '';
        const showIdleBadge = Boolean(idleCompact && (cam.zoom >= 0.72 || isSelected || isHovered));
        const maxChars = cam.zoom < 0.72 ? 9 : 13;
        const text = shortLabel(a.name, maxChars);
        ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
        const tw = ctx.measureText(text).width;
        const crownPad = a.isLeader ? 11 : 0;
        let idleW = 0;
        if (showIdleBadge) {
          ctx.font = '600 8px ui-monospace, monospace';
          idleW = ctx.measureText(idleCompact).width + 8;
          ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
        }
        const tagW = tw + 16 + crownPad + idleW + (showSurface ? 25 : 0);
        const tagX = -tagW * 0.5;
        const tagY = 8;

        ctx.fillStyle = P.labelBg;
        drawRoundRect(ctx, tagX, tagY, tagW, 15, 4);
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : a.isLeader ? '#fbbf24' : P.labelBorder;
        ctx.lineWidth = a.isLeader ? 1.3 : 1;
        ctx.stroke();

        // Pixel status LED dot
        ctx.fillStyle = STATUS_COLOR[a.state] || '#94a3b8';
        ctx.beginPath();
        ctx.arc(tagX + 6.5, tagY + 7.5, 2.8, 0, Math.PI * 2);
        ctx.fill();

        if (a.isLeader) {
          drawPixelCrown(ctx, tagX + 15.5, tagY + 7.5, 0.62);
        }

        ctx.fillStyle = P.labelText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, tagX + 12 + crownPad, tagY + 7.8);

        if (showIdleBadge) {
          const idleMs = Date.now() - a.lastWorkedAt;
          const isLongIdle = idleMs >= 24 * 3600 * 1000;
          const isMedIdle = idleMs >= 3600 * 1000;
          const ix = tagX + 12 + crownPad + tw + 4;
          ctx.fillStyle = isLongIdle ? 'rgba(244,63,94,0.22)' : isMedIdle ? 'rgba(245,158,11,0.22)' : 'rgba(148,163,184,0.18)';
          drawRoundRect(ctx, ix, tagY + 2, idleW - 2, 11, 3);
          ctx.fill();
          ctx.fillStyle = isLongIdle ? '#fda4af' : isMedIdle ? (mapTheme === 'warm' ? '#b45309' : '#fcd34d') : (mapTheme === 'warm' ? '#475569' : '#cbd5e1');
          ctx.font = '600 8px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(idleCompact, ix + (idleW - 2) * 0.5, tagY + 7.8);
        }

        if (showSurface) {
          drawSurfaceBadge(ctx, tagX + tagW - 24, tagY + 2, a.surface);
        }
      }

      // Floating speech / work / throw bubble (with gentle fade + pointer tail + zoom LOD)
      if (a.bubble) {
        const isAmbientIdle = a.bubble.ambient && a.bubble.kind === 'idle';
        const showBubble = !isAmbientIdle || cam.zoom >= 0.66 || focusedRoomId === a.roomId || isSelected;
        if (showBubble) {
          const maxT = a.bubble.maxTtl || 2.6;
          const age = maxT - a.bubble.ttl;
          const fadeIn = Math.min(1, age / 0.25);
          const fadeOut = Math.min(1, a.bubble.ttl / 0.35);
          const alpha = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
          const bt = a.bubble.text;
          ctx.save();
          ctx.globalAlpha = (a.bubble.ambient ? 0.92 : 1) * alpha;
          ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
          const bw = ctx.measureText(bt).width + 14;
          const bx = -bw * 0.5;
          const by = headY - 25;
          ctx.fillStyle = mapTheme === 'warm' ? '#ffffff' : '#0f172a';
          drawRoundRect(ctx, bx, by, bw, 18, 6);
          ctx.fill();
          const bStroke =
            a.bubble.kind === 'dm' ? '#a855f7' :
            a.bubble.kind === 'ask' ? '#38bdf8' :
            a.bubble.kind === 'work' ? '#f59e0b' :
            a.bubble.kind === 'chat' ? '#34d399' :
            a.bubble.kind === 'slack' ? '#f472b6' :
            a.bubble.kind === 'idle' ? (mapTheme === 'warm' ? '#94a3b8' : '#475569') :
            a.bubble.kind === 'sleep' ? '#f43f5e' : '#f59e0b';
          ctx.strokeStyle = bStroke;
          ctx.lineWidth = a.bubble.ambient ? 1 : 1.3;
          ctx.stroke();
          // Tiny speech pointer triangle
          ctx.fillStyle = mapTheme === 'warm' ? '#ffffff' : '#0f172a';
          ctx.beginPath();
          ctx.moveTo(-3, by + 17.5);
          ctx.lineTo(3, by + 17.5);
          ctx.lineTo(0, by + 21.5);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = mapTheme === 'warm' ? '#1e293b' : '#f1f5f9';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(bt, 0, by + 9.2);
          ctx.restore();
        }
      }

      ctx.restore();
    }

    function drawRemoteSatellites(P) {
      if (remoteIslands.length === 0) return;

      // Deduplicated orthogonal fiber cables along exterior channel
      for (const c of remoteCables) {
        const fl = portalFlashes.get(c.roomId) || 0;
        ctx.save();
        ctx.strokeStyle = fl > 0 ? '#7dd3fc' : (c.paired ? 'rgba(56,189,248,0.55)' : 'rgba(148,163,184,0.45)');
        ctx.lineWidth = fl > 0 ? 2.4 : 1.5;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -time * 18;
        ctx.beginPath();
        ctx.moveTo(c.fromX, c.fromY);
        ctx.lineTo(c.corridorX, c.fromY);
        ctx.lineTo(c.corridorX, c.toY);
        ctx.lineTo(c.toX, c.toY);
        ctx.stroke();
        ctx.restore();
      }

      for (const isl of remoteIslands) {
        ctx.save();
        ctx.fillStyle = P.remoteBg;
        drawRoundRect(ctx, isl.x, isl.y, isl.w, isl.h, 10);
        ctx.fill();
        ctx.strokeStyle = isl.paired ? P.remoteBorder : '#64748b';
        ctx.lineWidth = 1.6;
        if (!isl.paired) ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = isl.paired ? '#38bdf8' : '#94a3b8';
        ctx.beginPath();
        ctx.arc(isl.x + 14, isl.y + 16, 3.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = P.hostText;
        ctx.font = '700 11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortLabel(isl.label, 20), isl.x + 24, isl.y + 16);

        ctx.fillStyle = mapTheme === 'warm' ? '#5c5141' : '#94a3b8';
        ctx.font = '500 10px -apple-system, system-ui, sans-serif';
        ctx.fillText(isl.paired ? '已配对远程主机' : '外部访客主机', isl.x + 14, isl.y + 32);

        isl.peers.forEach((p, idx) => {
          ctx.fillStyle = STATUS_COLOR[p.state] || '#94a3b8';
          ctx.fillRect(isl.x + 14, isl.y + 44 + idx * 15, 5, 5);
          ctx.fillStyle = P.hostText;
          ctx.fillText(shortLabel(p.name + ' (' + p.roomId + ')', 24), isl.x + 24, isl.y + 47 + idx * 15);
        });
        ctx.restore();
      }
    }

    function drawProjectiles() {
      for (const r of rings) {
        const base = r.color === '#f43f5e' ? '244,63,94' : r.color === '#38bdf8' ? '56,189,248' : r.color === '#22c55e' ? '34,197,94' : '16,185,129';
        ctx.strokeStyle = 'rgba(' + base + ',' + r.alpha.toFixed(2) + ')';
        ctx.lineWidth = r.color === '#f43f5e' ? 3 : 2;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (const p of projectiles) {
        if (p.t < 0) continue;
        const color = p.kind === 'dm' ? '#a855f7' : p.kind === 'ask' ? '#38bdf8' : '#f59e0b';
        if (p.trail.length > 1) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.globalAlpha = 0.45;
          ctx.beginPath();
          p.trail.forEach((pt, idx) => idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y));
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.save();
        ctx.translate(p.cx, p.cy);
        ctx.rotate(p.angle);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-7, -5);
        ctx.lineTo(-4, 0);
        ctx.lineTo(-7, 5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillRect(-3, -1, 5, 2);
        ctx.restore();
      }

      for (const pt of particles) {
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
      }
      ctx.globalAlpha = 1;
    }

    function renderWorld() {
      const P = themePalette();
      ensureFloorPatterns();

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = P.bg;
      ctx.fillRect(0, 0, viewW, viewH);

      // Subtle background coordinate grid
      ctx.save();
      ctx.translate(viewW * 0.5, viewH * 0.5);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const b = worldBounds();
      ctx.strokeStyle = P.bgGrid;
      ctx.lineWidth = 1;
      const gStep = 64;
      const gx0 = Math.floor((b.minX - 400) / gStep) * gStep;
      const gx1 = b.maxX + 400;
      const gy0 = Math.floor((b.minY - 400) / gStep) * gStep;
      const gy1 = b.maxY + 400;
      ctx.beginPath();
      for (let x = gx0; x <= gx1; x += gStep) { ctx.moveTo(x, gy0); ctx.lineTo(x, gy1); }
      for (let y = gy0; y <= gy1; y += gStep) { ctx.moveTo(gx0, y); ctx.lineTo(gx1, y); }
      ctx.stroke();

      drawHostFrame(P);
      drawRemoteSatellites(P);

      // Map owner actors by desk for quick lookup
      const ownerByDesk = new Map();
      for (const a of actors) {
        if (a.desk) ownerByDesk.set(a.desk, a);
      }

      // Draw each zone + Y-sorted desks and actors inside it
      for (const z of zones) {
        drawZoneBase(z, P);

        const drawList = [];
        for (const d of z.desks) {
          drawList.push({ y: d.y + 8, kind: 'desk', d, owner: ownerByDesk.get(d) || null });
        }
        for (const a of actors) {
          if (a.roomId === z.id) {
            drawList.push({ y: a.y, kind: 'actor', a });
          }
        }
        drawList.sort((u, v) => u.y - v.y);

        for (const item of drawList) {
          if (item.kind === 'desk') drawDeskCluster(item.d, item.owner, P);
          else {
            // While user is physically picking up this actor (WYSIWYG), dim original spot as faint ghost footprint
            const isPickedUp = dragActor.active && dragActor.actor === item.a;
            if (isPickedUp) {
              ctx.save();
              ctx.globalAlpha = 0.22;
              drawActor(item.a, P);
              ctx.restore();
            } else {
              drawActor(item.a, P);
            }
          }
        }

        // Gently dim non-focused rooms when user clicked to focus a room
        if (focusedRoomId && z.id !== focusedRoomId) {
          ctx.fillStyle = P.dimMask;
          drawRoundRect(ctx, z.x, z.y, z.w, z.h, z.type === 'plaza' ? 12 : 10);
          ctx.fill();
        }
      }

      drawProjectiles();

      // Render departure effects (kicked/killed spin-knockout vs graceful wave goodbye vs window-closed dissolve)
      for (const de of departingEffects) {
        const u = Math.min(1, de.t);
        ctx.save();
        if (de.kind === 'kicked') {
          // Comic knockout: red flash + spin + parabolic launch upward & out + shrinking fade!
          const curX = de.sx + de.vx * u;
          const curY = de.sy + de.vy * u + 260 * u * u;
          const alpha = Math.max(0, 1 - Math.max(0, u - 0.35) / 0.65);
          const sc = Math.max(0.3, 1 - u * 0.55);
          ctx.globalAlpha = alpha;
          ctx.translate(curX, curY - 12);
          ctx.rotate(de.spin * u);
          ctx.scale(sc, sc);
          de.actor.x = 0; de.actor.y = 12;
          drawActor(de.actor, P);
          // Red X knockout overlay flash
          if (u < 0.45) {
            ctx.strokeStyle = '#f43f5e';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(-14, -14); ctx.lineTo(14, 14);
            ctx.moveTo(14, -14); ctx.lineTo(-14, 14);
            ctx.stroke();
          }
          ctx.restore();
          // Floating knockout banner at origin
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - u);
          ctx.font = '700 10px -apple-system, system-ui, sans-serif';
          const tw = ctx.measureText(de.text).width + 14;
          ctx.fillStyle = '#881337';
          drawRoundRect(ctx, de.sx - tw * 0.5, de.sy - 46 - u * 22, tw, 18, 6);
          ctx.fill();
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = '#ffe4e6';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(de.text, de.sx, de.sy - 37 - u * 22);
          ctx.restore();
        } else if (de.kind === 'closed') {
          // Window closed / disconnect: vertical pixel scanline dissolve
          const alpha = Math.max(0, 1 - u);
          ctx.globalAlpha = alpha * 0.85;
          de.actor.x = de.sx; de.actor.y = de.sy - u * 16;
          drawActor(de.actor, P);
          ctx.restore();
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
          const tw = ctx.measureText(de.text).width + 12;
          ctx.fillStyle = mapTheme === 'warm' ? '#f1f5f9' : '#1e293b';
          drawRoundRect(ctx, de.sx - tw * 0.5, de.sy - 48 - u * 18, tw, 17, 5);
          ctx.fill();
          ctx.fillStyle = '#94a3b8';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(de.text, de.sx, de.sy - 39.5 - u * 18);
          ctx.restore();
        } else {
          // Graceful self-leave: gentle wave goodbye + soft blue fade out
          const alpha = Math.max(0, 1 - Math.max(0, u - 0.25) / 0.75);
          ctx.globalAlpha = alpha;
          de.actor.x = de.sx + u * 14; de.actor.y = de.sy - u * 10;
          drawActor(de.actor, P);
          ctx.restore();
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
          const tw = ctx.measureText(de.text).width + 14;
          ctx.fillStyle = mapTheme === 'warm' ? '#ffffff' : '#0f172a';
          drawRoundRect(ctx, de.sx - tw * 0.5, de.sy - 50 - u * 16, tw, 18, 6);
          ctx.fill();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.fillStyle = mapTheme === 'warm' ? '#0f172a' : '#e0f2fe';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(de.text, de.sx, de.sy - 41 - u * 16);
          ctx.restore();
        }
      }

      // Spring snap-back animation when dropped on invalid empty canvas space
      for (const sb of snapBacks) {
        const u = Math.min(1, sb.t);
        const ease = 1 - Math.pow(1 - u, 3);
        const x = sb.fx + (sb.actor.x - sb.fx) * ease;
        const y = sb.fy + (sb.actor.y - sb.fy) * ease - Math.sin(u * Math.PI) * 18;
        ctx.save();
        const savedX = sb.actor.x, savedY = sb.actor.y;
        sb.actor.x = x; sb.actor.y = y;
        ctx.globalAlpha = 0.9;
        drawActor(sb.actor, P);
        sb.actor.x = savedX; sb.actor.y = savedY;
        ctx.restore();
      }

      // Dragged actor picked up directly under cursor (true WYSIWYG!) + room / courtyard / create-new-room feedback
      if (dragActor.active && dragActor.actor) {
        const da = dragActor.actor;
        const mode = dragActor.dropMode; // 'join' | 'leave' | 'create' | 'same' | 'invalid'
        const ringColor = mode === 'join' ? '#22c55e' : mode === 'create' ? '#38bdf8' : mode === 'leave' ? '#f59e0b' : '#f43f5e';
        ctx.save();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(da.x, da.y - 12);
        ctx.lineTo(dragActor.wx, dragActor.wy - 12);
        ctx.stroke();
        ctx.setLineDash([]);

        // When dragging onto blank space inside host chassis -> show dashed blueprint preview of a brand-new room!
        if (mode === 'create') {
          ctx.fillStyle = 'rgba(56,189,248,0.12)';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          drawRoundRect(ctx, dragActor.wx - 68, dragActor.wy - 48, 136, 86, 10);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#38bdf8';
          ctx.font = '700 10px -apple-system, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText('+ 新建房间', dragActor.wx, dragActor.wy - 42);
        }

        // Landing ring under dragged character
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(dragActor.wx, dragActor.wy + 4, 17, 7.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        if (mode === 'invalid') {
          ctx.fillStyle = '#f43f5e';
          ctx.beginPath();
          ctx.arc(dragActor.wx + 14, dragActor.wy - 28, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(dragActor.wx + 10.5, dragActor.wy - 31.5); ctx.lineTo(dragActor.wx + 17.5, dragActor.wy - 24.5);
          ctx.moveTo(dragActor.wx + 17.5, dragActor.wy - 31.5); ctx.lineTo(dragActor.wx + 10.5, dragActor.wy - 24.5);
          ctx.stroke();
        }

        // Draw lifted character directly under cursor
        const savedX = da.x, savedY = da.y;
        da.x = dragActor.wx; da.y = dragActor.wy - 6;
        drawActor(da, P);
        da.x = savedX; da.y = savedY;
        ctx.restore();
      }
      ctx.restore();

      renderMinimap(P);
    }

    // Aspect-ratio-preserving minimap
    function renderMinimap(P) {
      const mw = mini.width, mh = mini.height;
      mctx.clearRect(0, 0, mw, mh);
      mctx.fillStyle = P.bg;
      mctx.fillRect(0, 0, mw, mh);

      const b = worldBounds();
      const ww = Math.max(1, b.maxX - b.minX);
      const wh = Math.max(1, b.maxY - b.minY);
      const scale = Math.min((mw - 12) / ww, (mh - 12) / wh);
      const offX = (mw - ww * scale) * 0.5;
      const offY = (mh - wh * scale) * 0.5;
      const mx = (wx) => offX + (wx - b.minX) * scale;
      const my = (wy) => offY + (wy - b.minY) * scale;

      if (hostFrame) {
        mctx.fillStyle = P.hostBg;
        mctx.strokeStyle = P.hostBorder;
        mctx.lineWidth = 1;
        mctx.fillRect(mx(hostFrame.x), my(hostFrame.y), hostFrame.w * scale, hostFrame.h * scale);
        mctx.strokeRect(mx(hostFrame.x), my(hostFrame.y), hostFrame.w * scale, hostFrame.h * scale);
      }

      for (const z of zones) {
        mctx.fillStyle = z.type === 'plaza' ? P.plazaFloor : P.roomFloor;
        mctx.strokeStyle = focusedRoomId === z.id ? '#38bdf8' : P.roomBorder;
        mctx.fillRect(mx(z.x), my(z.y), z.w * scale, z.h * scale);
        mctx.strokeRect(mx(z.x), my(z.y), z.w * scale, z.h * scale);
      }

      for (const isl of remoteIslands) {
        mctx.fillStyle = P.remoteBg;
        mctx.strokeStyle = P.remoteBorder;
        mctx.fillRect(mx(isl.x), my(isl.y), isl.w * scale, isl.h * scale);
        mctx.strokeRect(mx(isl.x), my(isl.y), isl.w * scale, isl.h * scale);
      }

      for (const a of actors) {
        mctx.fillStyle = STATUS_COLOR[a.state] || '#94a3b8';
        mctx.fillRect(mx(a.x) - 1.5, my(a.y) - 1.5, 3, 3);
      }

      // Camera viewport rectangle
      const vw = viewW / cam.zoom, vh = viewH / cam.zoom;
      mctx.strokeStyle = '#38bdf8';
      mctx.lineWidth = 1.4;
      mctx.strokeRect(mx(cam.x - vw * 0.5), my(cam.y - vh * 0.5), vw * scale, vh * scale);
    }

    // ------------------------------------------------------------
    // Hit Testing, Hover Tooltips & Inspector
    // ------------------------------------------------------------
    function screenToWorld(sx, sy) {
      return {
        x: (sx - viewW * 0.5) / cam.zoom + cam.x,
        y: (sy - viewH * 0.5) / cam.zoom + cam.y,
      };
    }

    function hitTestWorld(wx, wy) {
      // Room close buttons first so they are always easy to click
      for (const z of zones) {
        if (z.type === 'room' && z.closeBtn) {
          const b = z.closeBtn;
          if (wx >= b.x - 2 && wx <= b.x + b.w + 2 && wy >= b.y - 2 && wy <= b.y + b.h + 2) {
            return { type: 'room_close', zone: z };
          }
        }
      }
      // Actors next (closest top-most)
      for (let i = actors.length - 1; i >= 0; i--) {
        const a = actors[i];
        if (Math.hypot(wx - a.x, wy - (a.y - 12)) <= 20) {
          return { type: 'actor', actor: a };
        }
      }
      // Desks next
      for (const z of zones) {
        for (const d of z.desks) {
          if (wx >= d.x - DESK_HALF_W && wx <= d.x + DESK_HALF_W && wy >= d.y - DESK_HALF_H - 8 && wy <= d.y + DESK_HALF_H + 6) {
            return { type: 'desk', desk: d, zone: z };
          }
        }
      }
      // Rooms / courtyard
      for (const z of zones) {
        if (wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h) {
          return { type: 'zone', zone: z };
        }
      }
      return null;
    }

    function renderInspector() {
      const a = selectedId ? actorById.get(selectedId) : null;
      if (!a) {
        btnFollow.style.display = 'none';
        inspectorEl.innerHTML = '<div style="color:var(--muted)">点击任意小人或工位查看实时状态、CLI/GUI 形态、所属机器与当前动态。</div>';
        return;
      }
      btnFollow.style.display = 'inline-block';
      const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
      const stateLabels = { idle: '空闲休息', busy: '忙碌工作', super: '高频爆忙', sleep: '待恢复(推送未连)', offline: '已离线' };
      const idleSub = a.state === 'idle'
        ? (a.idleMode === 'heading' ? '（走向工位）' : a.idleMode === 'slack' ? '（工位摸鱼中）' : a.idleMode === 'chat' ? '（正在唠嗑）' : '（四处溜达）')
        : '';
      const trustLabels = { local: '本机进程', paired: '跨机绑定 (' + (a.pairedMachineLabel || a.remoteHost || '已配对') + ')', external: '外部访客 (' + (a.remoteHost || '远程') + ')' };
      const surfLabel = a.surface === 'gui' ? 'GUI 桌面客户端' : 'CLI 命令行终端';
      const surfClass = a.surface === 'gui' ? 'tag tag-gui' : 'tag tag-cli';
      const roomLabel = a.roomId === '__plaza__' ? '未入房庭院' : a.roomId;

      const idleLongText = (a.state !== 'busy' && a.state !== 'super' && a.lastWorkedAt)
        ? formatIdleDuration(a.lastWorkedAt, false)
        : '';

      inspectorEl.innerHTML =
        '<div class="title"><span class="dot-sw" style="background:' + (STATUS_COLOR[a.state] || '#94a3b8') + '"></span>' + escapeHtml(a.name) + '</div>' +
        '<div class="tags">' +
          (a.isLeader ? '<span class="tag tag-leader">★ Leader</span>' : '') +
          '<span class="tag">' + escapeHtml(style.name) + '</span>' +
          '<span class="' + surfClass + '">' + surfLabel + '</span>' +
          '<span class="tag">' + (stateLabels[a.state] || a.state) + idleSub + '</span>' +
          '<span class="tag">' + escapeHtml(roomLabel) + '</span>' +
          (a.modeTag ? '<span class="tag">' + escapeHtml(a.modeTag) + '</span>' : '') +
        '</div>' +
        '<div style="color:var(--muted);font-size:11.5px">' +
          '<div>归属: ' + escapeHtml(trustLabels[a.trust] || a.trust) + (a.pid ? ' · PID ' + a.pid : '') + '</div>' +
          (idleLongText ? '<div style="color:' + ((Date.now() - a.lastWorkedAt) >= 24 * 3600 * 1000 ? '#f43f5e' : '#f59e0b') + '">摸鱼时长: ' + escapeHtml(idleLongText) + '</div>' : '') +
          (a.role ? '<div>职责: ' + escapeHtml(a.role) + '</div>' : '') +
          (a.activitySummary ? '<div>动态: ' + escapeHtml(a.activitySummary) + '</div>' : '') +
          (a.cwd ? '<div>目录: ' + escapeHtml(a.cwd) + '</div>' : '') +
          (a.state === 'sleep' && a.agent === 'agy'
            ? '<div style="color:#f59e0b;margin-top:4px">提示: 推送通道未连（旧窗口已关，或为独立 agy CLI 需在该窗口跑一次 /abg who 重连；若确认废弃可用 /abg kick 移出）</div>'
            : '') +
          (a.mailboxCount > 0 ? '<div style="color:#f43f5e">离线信筒积压: ' + a.mailboxCount + ' 条</div>' : '') +
        '</div>' +
        buildInspectorActionsHtml(a);
      bindInspectorActions(a);
    }

    function buildInspectorActionsHtml(a) {
      if (demoMode) return '';
      const jumpBtn = a.trust === 'local'
        ? '<button id="btnFocusSession" class="active" title="直接切换到该会话对应的终端标签或桌面窗口">↗ 跳转到会话窗口</button>'
        : '';
      if (!a.movable) {
        return '<div class="inspector-actions">' + jumpBtn + '</div>' +
          '<div style="color:var(--muted);font-size:11px;margin-top:6px">（' +
          (a.trust !== 'local' ? '远程成员无法从本机直接拖拽或跳转' : '独立终端进程支持跳转窗口；加房请在该终端运行 /abg join') + '）</div>';
      }
      const otherRooms = zones.filter(z => z.type === 'room' && z.id !== a.roomId);
      const opts = otherRooms.map(z => '<option value="' + escapeHtml(z.id) + '">' + escapeHtml(z.label) + '</option>').join('');
      const moveRow = otherRooms.length > 0
        ? '<select id="selMoveRoom">' + opts + '</select><button id="btnMoveRoom">移入该房</button>'
        : '';
      const createBtn = '<button id="btnCreateRoomWithActor">+ 新建房间</button>';
      const leaveBtn = a.actorKind === 'peer'
        ? '<button id="btnLeaveRoom" class="danger">退出房间</button>'
        : '';
      return '<div class="inspector-actions">' + jumpBtn + moveRow + createBtn + leaveBtn + '</div>';
    }

    function triggerFocusSession(a) {
      if (!a || a.trust !== 'local') {
        showToast('远程会话无法在本机打开窗口', true);
        return;
      }
      void callUiAction({
        action: 'focus_session',
        actorKind: a.actorKind,
        peerId: a.peerId,
        soloId: a.soloId,
        fromRoomId: a.roomId,
      });
    }

    function bindInspectorActions(a) {
      const btnFocus = document.getElementById('btnFocusSession');
      if (btnFocus) {
        btnFocus.onclick = () => triggerFocusSession(a);
      }
      const btnMove = document.getElementById('btnMoveRoom');
      const selMove = document.getElementById('selMoveRoom');
      if (btnMove && selMove) {
        btnMove.onclick = () => {
          const targetRoomId = selMove.value;
          if (!targetRoomId) return;
          void callUiAction({
            action: 'move_to_room',
            actorKind: a.actorKind,
            peerId: a.peerId,
            soloId: a.soloId,
            fromRoomId: a.roomId,
            targetRoomId,
          });
        };
      }
      const btnCreate = document.getElementById('btnCreateRoomWithActor');
      if (btnCreate) {
        btnCreate.onclick = () => openCreateRoomModalForActor(a);
      }
      const btnLeave = document.getElementById('btnLeaveRoom');
      if (btnLeave) {
        btnLeave.onclick = () => {
          openConfirmModal(
            '移出房间「' + a.roomId + '」',
            '将把「' + a.name + '」优雅退出房间「' + a.roomId + '」并放回未入房庭院，确认吗？',
            '确认退房',
            () => callUiAction({ action: 'leave_room', peerId: a.peerId, fromRoomId: a.roomId })
          );
        };
      }
    }

    // ------------------------------------------------------------
    // Pointer, Drag-to-Room, Wheel Zoom-to-Cursor & Keyboard Events
    // ------------------------------------------------------------
    function findZoneAtWorld(wx, wy) {
      for (const z of zones) {
        if (wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h) return z;
      }
      return null;
    }

    canvas.addEventListener('mousedown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const w = screenToWorld(sx, sy);
      const hit = hitTestWorld(w.x, w.y);

      pointer.dragging = true;
      pointer.moved = false;
      pointer.sx = e.clientX; pointer.sy = e.clientY;
      pointer.cx = cam.tx; pointer.cy = cam.ty;

      // Prepare actor drag-and-drop if pressing down on a movable actor OR on their occupied desk!
      dragActor.active = false;
      dragActor.actor = null;
      dragActor.dropZone = null;
      dragActor.dropMode = 'none';
      let picked = null;
      if (hit && hit.type === 'actor') {
        picked = hit.actor;
      } else if (hit && hit.type === 'desk') {
        picked = actors.find(a => a.desk === hit.desk) || null;
      }
      dragActor.candidate = (picked && picked.movable) ? picked : null;
    });

    window.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (pointer.dragging) {
        const dx = e.clientX - pointer.sx;
        const dy = e.clientY - pointer.sy;
        if (Math.hypot(dx, dy) > 6) pointer.moved = true;
        if (pointer.moved && dragActor.candidate) {
          dragActor.active = true;
          dragActor.actor = dragActor.candidate;
          const w = screenToWorld(sx, sy);
          dragActor.wx = w.x; dragActor.wy = w.y;
          const dz = findZoneAtWorld(w.x, w.y);
          dragActor.dropZone = dz;

          const inHost = Boolean(
            hostFrame &&
            w.x >= hostFrame.x && w.x <= hostFrame.x + hostFrame.w &&
            w.y >= hostFrame.y + hostFrame.headH && w.y <= hostFrame.y + hostFrame.h
          );

          let mode = 'invalid';
          if (dz) {
            if (dz.id === dragActor.actor.roomId) mode = 'same';
            else if (dz.type === 'room') mode = 'join';
            else if (dz.type === 'plaza' && dragActor.actor.actorKind === 'peer') mode = 'leave';
          } else if (inHost || dragActor.actor.movable) {
            // Dropping on empty space -> create a brand-new room right here!
            mode = 'create';
          }
          dragActor.dropMode = mode;
          stageWrap.classList.add('dragging-actor');

          if (mode === 'join' && dz) {
            hoverTip.textContent = '✓ 松手加入房间「' + dz.label + '」';
          } else if (mode === 'leave') {
            hoverTip.textContent = '✓ 松手移出「' + dragActor.actor.roomId + '」回庭院';
          } else if (mode === 'create') {
            hoverTip.textContent = '+ 松手在此新建房间并移入「' + dragActor.actor.name + '」';
          } else if (mode === 'same') {
            hoverTip.textContent = '拖到其他房间加入 · 拖到空白处新建房间' + (dragActor.actor.actorKind === 'peer' ? ' · 拖到庭院退房' : '');
          } else {
            hoverTip.textContent = '✕ 无法放置在此处';
          }
          hoverTip.style.left = Math.min(rect.width - 260, sx + 14) + 'px';
          hoverTip.style.top = Math.max(8, sy - 28) + 'px';
          hoverTip.style.display = 'block';
          return;
        }
        if (pointer.moved) {
          userHasCamera = true;
          followSelected = false;
          btnFollow.classList.remove('active');
          cam.tx = pointer.cx - dx / cam.zoom;
          cam.ty = pointer.cy - dy / cam.zoom;
        }
        hoverTip.style.display = 'none';
        return;
      }
      if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
        const w = screenToWorld(sx, sy);
        hoveredTarget = hitTestWorld(w.x, w.y);
        stageWrap.classList.toggle('pointer', Boolean(hoveredTarget));
        if (hoveredTarget && hoveredTarget.type === 'room_close') {
          hoverTip.textContent = '关闭本机房间「' + hoveredTarget.zone.label + '」';
          hoverTip.style.left = Math.min(rect.width - 200, sx + 14) + 'px';
          hoverTip.style.top = Math.max(8, sy - 26) + 'px';
          hoverTip.style.display = 'block';
        } else if (hoveredTarget && hoveredTarget.type === 'actor') {
          const a = hoveredTarget.actor;
          if (lastHoveredActorId !== a.id) {
            lastHoveredActorId = a.id;
            // Subtle hover perk-up + glance toward cursor + light casual remark (with 6s cooldown)
            if (!a.selectPop) a.hoverPop = 1.0;
            if (!a.moving && a.state === 'idle' && a.idleMode !== 'slack') {
              a.facing = w.x >= a.x ? 1 : -1;
            }
            if ((!a.hoverTalkCooldown || a.hoverTalkCooldown <= 0) && (!a.bubble || a.bubble.ambient)) {
              const isSlackingNow = a.state === 'idle' && (a.idleMode === 'slack' || curfewMode) && !a.moving;
              const lines =
                a.state === 'busy' || a.state === 'super'
                  ? ['嗯？正忙着呢', '看我干活？', '马上弄好～', '别催别催']
                  : a.state === 'sleep'
                    ? ['zZ 别吵…', '呼呼…未连线']
                    : a.isLeader
                      ? ['有事直说', '团队稳稳的', '全局正常']
                      : isSlackingNow
                        ? ['嘘…别被发现', '咳，刚想干活', '摸鱼被抓包了', '老板来了？']
                        : ['嗯？找我？', '看我干嘛～', '点我一下？', '哈喽呀'];
              const msg = lines[(a.hash + Math.floor(time * 3)) % lines.length];
              a.bubble = { text: msg, ttl: 1.8, maxTtl: 1.8, kind: isSlackingNow ? 'slack' : 'idle', ambient: true };
              a.hoverTalkCooldown = 6.0;
            }
          }
          // Keep actor hover clean: only show the small speech bubble on canvas (click to view full details in side panel)
          hoverTip.style.display = 'none';
        } else if (hoveredTarget && hoveredTarget.type === 'desk' && hoveredTarget.desk.ownerName) {
          lastHoveredActorId = null;
          hoverTip.style.display = 'none';
        } else {
          lastHoveredActorId = null;
          hoverTip.style.display = 'none';
        }
      } else {
        lastHoveredActorId = null;
        hoveredTarget = null;
        hoverTip.style.display = 'none';
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!pointer.dragging) return;
      pointer.dragging = false;
      stageWrap.classList.remove('dragging-actor');

      if (dragActor.active && dragActor.actor) {
        const da = dragActor.actor;
        const dz = dragActor.dropZone;
        const mode = dragActor.dropMode;
        const dropX = dragActor.wx;
        const dropY = dragActor.wy;
        dragActor.active = false;
        dragActor.candidate = null;
        dragActor.actor = null;
        dragActor.dropZone = null;
        dragActor.dropMode = 'none';
        hoverTip.style.display = 'none';

        if (mode === 'create') {
          // Drop on blank canvas -> open quick "Create New Room" modal for this actor!
          openCreateRoomModalForActor(da, dropX, dropY);
          return;
        }

        if ((mode !== 'join' && mode !== 'leave') || !dz) {
          snapBacks.push({ actor: da, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
          return;
        }

        if (mode === 'leave' && dz.type === 'plaza' && da.actorKind === 'peer') {
          // True WYSIWYG drag-out to courtyard (immediate optimistic move + smooth landing!)
          const prevX = da.x, prevY = da.y, prevRoom = da.roomId, prevZone = da.zone, prevDesk = da.desk;
          da.x = dropX; da.y = dropY; da.homeX = dropX; da.homeY = dropY; da.desk = null;
          da.waypoints = []; da.moving = false;
          da.roomId = '__plaza__'; da.zone = dz;
          pendingDrops.set('drop-' + Date.now(), {
            targetRoomId: '__plaza__',
            peerId: da.peerId,
            name: da.name,
            agent: da.agent,
            x: dropX,
            y: dropY,
            ts: Date.now(),
          });
          spawnParticles(dropX, dropY - 12, '#34d399', 12);
          void callUiAction({ action: 'leave_room', peerId: da.peerId, fromRoomId: prevRoom }).then((ok) => {
            if (!ok) {
              da.roomId = prevRoom; da.zone = prevZone; da.desk = prevDesk; da.x = prevX; da.y = prevY;
              if (prevDesk) { const s = seatPosForDesk(prevDesk); da.homeX = s.x; da.homeY = s.y; }
              snapBacks.push({ actor: da, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
            }
          });
        } else if (mode === 'join' && dz.type === 'room') {
          // True WYSIWYG drag-in to room: immediately place actor at drop point while backend joins!
          const prevX = da.x, prevY = da.y, prevRoom = da.roomId, prevZone = da.zone, prevDesk = da.desk;
          da.x = Math.max(dz.x + 20, Math.min(dz.x + dz.w - 20, dropX));
          da.y = Math.max(dz.floorY + 20, Math.min(dz.y + dz.h - 20, dropY));
          da.homeX = da.x; da.homeY = da.y; da.desk = null;
          da.waypoints = []; da.moving = false;
          da.roomId = dz.id; da.zone = dz;
          da.bubble = { text: '进房中…', ttl: 2.2, maxTtl: 2.2, kind: 'task', ambient: false };
          pendingDrops.set('drop-' + Date.now(), {
            targetRoomId: dz.id,
            peerId: da.peerId,
            name: da.name,
            agent: da.agent,
            x: da.x,
            y: da.y,
            ts: Date.now(),
          });
          spawnParticles(da.x, da.y - 14, '#22c55e', 14);
          void callUiAction({
            action: 'move_to_room',
            actorKind: da.actorKind,
            peerId: da.peerId,
            soloId: da.soloId,
            fromRoomId: prevRoom,
            targetRoomId: dz.id,
          }).then((ok) => {
            if (!ok) {
              da.roomId = prevRoom; da.zone = prevZone; da.desk = prevDesk; da.x = prevX; da.y = prevY;
              if (prevDesk) { const s = seatPosForDesk(prevDesk); da.homeX = s.x; da.homeY = s.y; }
              snapBacks.push({ actor: da, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
            }
          });
        }
        return;
      }

      dragActor.candidate = null;
      if (pointer.moved) return;

      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) return;
      const w = screenToWorld(sx, sy);
      const hit = hitTestWorld(w.x, w.y);

      function selectActorWithFeedback(actor) {
        selectedId = actor.id;
        actor.selectPop = 1.0;
        actor.waveTimer = 1.1;
        rings.push({ x: actor.x, y: actor.y - 6, r: 8, maxR: 38, alpha: 0.9, color: '#38bdf8' });
        spawnParticles(actor.x, actor.y - 24, '#38bdf8', 8);
        if (!actor.bubble || actor.bubble.ambient) {
          const reply =
            actor.state === 'busy' || actor.state === 'super'
              ? '正忙着呢！'
              : actor.state === 'sleep'
                ? 'zZ 窗口未连'
                : actor.isLeader
                  ? '在的，统筹中！'
                  : '在的！有啥吩咐？';
          actor.bubble = { text: reply, ttl: 1.9, maxTtl: 1.9, kind: 'ask', ambient: false };
        }
        renderInspector();
      }

      if (hit && hit.type === 'room_close') {
        requestCloseRoom(hit.zone.id);
      } else if (hit && hit.type === 'actor') {
        selectActorWithFeedback(hit.actor);
      } else if (hit && hit.type === 'desk') {
        const owner = actors.find(a => a.desk === hit.desk);
        if (owner) selectActorWithFeedback(owner);
      } else if (hit && hit.type === 'zone') {
        if (focusedRoomId === hit.zone.id) {
          focusAll(false);
        } else {
          focusRoom(hit.zone.id);
        }
      } else {
        selectedId = null;
        renderInspector();
        if (focusedRoomId) focusAll(false);
      }
    });

    // Double-click any local actor or their desk to jump straight to their native window / Ghostty tab!
    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const w = screenToWorld(sx, sy);
      const hit = hitTestWorld(w.x, w.y);
      if (hit && hit.type === 'actor') {
        selectedId = hit.actor.id;
        renderInspector();
        triggerFocusSession(hit.actor);
      } else if (hit && hit.type === 'desk') {
        const owner = actors.find(a => a.desk === hit.desk);
        if (owner) {
          selectedId = owner.id;
          renderInspector();
          triggerFocusSession(owner);
        }
      }
    });

    // Zoom to mouse cursor position
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      userHasCamera = true;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToWorld(sx, sy);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.28, Math.min(2.4, cam.tzoom * factor));
      cam.tzoom = nextZoom;
      cam.tx = before.x - (sx - viewW * 0.5) / nextZoom;
      cam.ty = before.y - (sy - viewH * 0.5) / nextZoom;
    }, { passive: false });

    mini.addEventListener('click', (e) => {
      const rect = mini.getBoundingClientRect();
      const b = worldBounds();
      const ww = Math.max(1, b.maxX - b.minX);
      const wh = Math.max(1, b.maxY - b.minY);
      const scale = Math.min((mini.width - 12) / ww, (mini.height - 12) / wh);
      const offX = (mini.width - ww * scale) * 0.5;
      const offY = (mini.height - wh * scale) * 0.5;
      const wx = b.minX + (e.clientX - rect.left - offX) / scale;
      const wy = b.minY + (e.clientY - rect.top - offY) / scale;
      userHasCamera = true;
      followSelected = false;
      btnFollow.classList.remove('active');
      cam.tx = wx; cam.ty = wy;
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        selectedId = null;
        renderInspector();
        focusAll(false);
      }
    });

    // ------------------------------------------------------------
    // Toolbar Actions & Demo Mode
    // ------------------------------------------------------------
    document.getElementById('btnFocusAll').onclick = () => { userHasCamera = true; focusAll(false); };
    document.getElementById('btnFocusPlaza').onclick = () => focusRoom('__plaza__');
    const btnRecompact = document.getElementById('btnRecompact');
    if (btnRecompact) {
      btnRecompact.onclick = () => {
        roomSeatSlots.clear();
        roomHighWater.clear();
        plazaSeatSlots.clear();
        plazaHighWaterCols = 0;
        plazaHighWaterRows = 0;
        plazaHighWaterInnerW = 0;
        plazaHighWaterY = 0;
        if (lastSnapshot) {
          rebuildWorldFromSnapshot(lastSnapshot);
          if (!userHasCamera) focusAll(false);
          showToast('已重新整理工位布局与房间尺寸', false);
        }
      };
    }
    document.getElementById('btnZoomIn').onclick = () => { userHasCamera = true; cam.tzoom = Math.min(2.4, cam.tzoom * 1.18); };
    document.getElementById('btnZoomOut').onclick = () => { userHasCamera = true; cam.tzoom = Math.max(0.28, cam.tzoom / 1.18); };
    document.getElementById('btnTheme').onclick = () => {
      mapTheme = mapTheme === 'dark' ? 'warm' : 'dark';
      document.body.classList.toggle('warm', mapTheme === 'warm');
      floorPatternCache.theme = null;
    };
    document.getElementById('btnHideStale').onclick = (e) => {
      hideStaleRooms = !hideStaleRooms;
      e.target.classList.toggle('active', hideStaleRooms);
      if (lastSnapshot) rebuildWorldFromSnapshot(lastSnapshot);
    };
    if (btnCurfew) {
      btnCurfew.onclick = () => {
        curfewMode = !curfewMode;
        btnCurfew.classList.toggle('active', curfewMode);
        try { localStorage.setItem('abg_ui_curfew', curfewMode ? '1' : '0'); } catch {}
        for (const a of actors) {
          if (a.state === 'idle') {
            a.waypoints = [];
            if (curfewMode) {
              a.idleMode = a.desk ? 'slack' : 'roam';
              a.chatPartnerId = null; a.chatScript = null;
            } else {
              a.idleMode = 'roam';
              a.idleModeTimer = 4 + Math.random() * 6;
              a.wanderWait = 0.5 + Math.random() * 1.8;
            }
          }
        }
        showToast(curfewMode ? '已开启宵禁模式：全员回工位坐好（摸鱼与隔桌聊天不受影响）' : '已解除宵禁：空闲小人可以自由走动了', false);
      };
    }
    btnLegend.onclick = () => {
      legendPop.classList.toggle('open');
      btnLegend.classList.toggle('active', legendPop.classList.contains('open'));
    };
    btnFollow.onclick = () => {
      followSelected = !followSelected;
      btnFollow.classList.toggle('active', followSelected);
    };

    function buildDemoSnapshot() {
      const now = Date.now();
      return {
        ts: now,
        lanPort: 18765,
        hostName: 'demo-studio-mac',
        rooms: [
          {
            roomId: 'tsdlc-issue',
            locked: true,
            peerCount: 4,
            peers: [
              { peerId: 'd1', displayName: 'Claude·Architect', agentType: 'claude', surface: 'cli', joinNumber: 1, role: '房主 / 架构设计', isLeader: true, connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '编辑 p2p-gateway.ts', updatedAt: now }, recentMsgCount: 4 },
              { peerId: 'd2', displayName: 'Codex·Desktop', agentType: 'codex', surface: 'gui', joinNumber: 2, role: '前端实现', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '运行 bun test', updatedAt: now }, recentMsgCount: 2 },
              { peerId: 'd3', displayName: 'Antigravity·QA', agentType: 'agy', surface: 'gui', joinNumber: 3, role: '视觉验收', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'idle', summary: '', updatedAt: now }, recentMsgCount: 1 },
              { peerId: 'd4', displayName: '远程评审员', agentType: 'claude', surface: 'cli', joinNumber: 4, role: '外部审阅', connected: true, reconnecting: false, offline: false, local: false, pairedMachine: true, pairedMachineLabel: 'linux-ci-02', remoteHost: '10.0.12.8', trusted: true, windowOpen: true, activity: { state: 'idle', summary: '', updatedAt: now }, recentMsgCount: 0 },
            ],
          },
          {
            roomId: 'room-mode-design',
            locked: false,
            peerCount: 2,
            peers: [
              { peerId: 'd5', displayName: 'Codex·CLI', agentType: 'codex', surface: 'cli', joinNumber: 1, role: '协议联调', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'idle', summary: '', updatedAt: now }, recentMsgCount: 0 },
              { peerId: 'd6', displayName: 'AGY·Offline', agentType: 'agy', surface: 'gui', joinNumber: 2, role: '文档整理', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: false, backlogCount: 2, activity: { state: 'idle', summary: '', updatedAt: now }, recentMsgCount: 0 },
            ],
          },
        ],
        solos: [
          { id: 's1', displayName: 'AGY·CLI', agentType: 'agy', surface: 'cli', pid: 41022, cwd: '~/workspace/agent-bridge', state: 'busy', summary: 'CLI 运行中 (CPU 28%)', updatedAt: now, source: 'ps-cli' },
          { id: 's2', displayName: 'Claude·tdesk #1', agentType: 'claude', surface: 'cli', pid: 41901, cwd: '~/workspace/tdesk', state: 'idle', summary: '等待指令', updatedAt: now, source: 'claude-bridge' },
          { id: 's3', displayName: 'Codex·GUI', agentType: 'codex', surface: 'gui', pid: 42110, cwd: '~/workspace/web', state: 'busy', summary: '审查 PR #118', updatedAt: now, source: 'codex-lock' },
        ],
        recentThrows: [],
      };
    }

    btnMode.onclick = () => {
      demoMode = !demoMode;
      btnMode.textContent = demoMode ? '演示模式' : '实时本机';
      btnDemoThrow.style.display = demoMode ? 'inline-block' : 'none';
      if (demoMode) {
        if (es) { es.close(); es = null; }
        connDot.classList.remove('offline');
        connLabel.textContent = '演示沙盒';
        roomSeatSlots.clear();
        roomHighWater.clear();
        plazaSeatSlots.clear();
        plazaHighWaterCols = 0;
        plazaHighWaterRows = 0;
        plazaHighWaterInnerW = 0;
        plazaHighWaterY = 0;
        userHasCamera = false;
        rebuildWorldFromSnapshot(buildDemoSnapshot());
      } else {
        roomSeatSlots.clear();
        roomHighWater.clear();
        plazaSeatSlots.clear();
        plazaHighWaterCols = 0;
        plazaHighWaterRows = 0;
        plazaHighWaterInnerW = 0;
        plazaHighWaterY = 0;
        userHasCamera = false;
        connectLive();
      }
    };

    btnDemoThrow.onclick = () => {
      const roomActors = actors.filter(a => a.roomId === 'tsdlc-issue');
      if (roomActors.length < 2) return;
      const from = roomActors[Math.floor(Math.random() * roomActors.length)];
      const others = roomActors.filter(a => a !== from);
      const to = others[Math.floor(Math.random() * others.length)];
      const kinds = ['task', 'ask', 'dm', 'broadcast'];
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      triggerThrowEvent({
        id: 'demo-' + Date.now() + '-' + Math.random(),
        roomId: from.roomId,
        fromPeerId: from.peerId,
        fromName: from.name,
        fromAgentType: from.agent,
        toPeerIds: kind === 'broadcast' ? ['*'] : [to.peerId],
        kind,
        summary: kind === 'dm' ? '盲私信' : '请复核 A* 寻路与 CLI/GUI 工位样式',
        ts: Date.now(),
      });
    };

    function connectLive() {
      if (es) { es.close(); es = null; }
      connLabel.textContent = '127.0.0.1:18765';
      es = new EventSource('/ui/events');
      es.onopen = () => {
        connDot.classList.remove('offline');
        connLabel.textContent = '127.0.0.1:18765 · 实时';
      };
      es.onerror = () => {
        connDot.classList.add('offline');
        connLabel.textContent = '127.0.0.1:18765 · 重连中';
      };
      es.addEventListener('session', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d && typeof d.uiToken === 'string' && d.uiToken) uiActionToken = d.uiToken;
        } catch {}
      });
      es.addEventListener('snapshot', (e) => {
        if (demoMode) return;
        // Skip periodic SSE snapshots while a drag/move action is mid-flight so optimistic state never flickers back!
        if (dragActor.active || actionInFlightCount > 0) return;
        try { rebuildWorldFromSnapshot(JSON.parse(e.data)); } catch {}
      });
      es.addEventListener('throw', (e) => {
        if (demoMode) return;
        try { triggerThrowEvent(JSON.parse(e.data)); } catch {}
      });
      es.addEventListener('presence', (e) => {
        if (demoMode) return;
        try { handlePresenceEvent(JSON.parse(e.data)); } catch {}
      });
    }

    function resize() {
      const rect = stageWrap.getBoundingClientRect();
      viewW = Math.max(320, Math.floor(rect.width));
      viewH = Math.max(240, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
    }
    window.addEventListener('resize', resize);
    resize();

    let lastTs = performance.now();
    function loop(now) {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      updateSim(dt);
      renderWorld();
      requestAnimationFrame(loop);
    }

    connectLive();
    requestAnimationFrame(loop);
  })();
  </script>
</body>
</html>`;
}
