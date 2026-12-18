/**
 * Self-contained single-page HTML5 Canvas visualizer served at `http://127.0.0.1:18765/ui`.
 * Zero external CDN dependencies so it works offline, on corporate LANs, and in strict CSP browsers.
 */
export function renderGatewayUiHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AgentBridge World — 单端口 18765 实时多智能体无边地图</title>
  <style>
    :root {
      --bg: #0d1321; --card: #131c2e; --card-2: #182338; --border: #2b3c5d;
      --fg: #e8eef9; --muted: #94a3b8; --accent: #38bdf8; --btn-hover: #21314f;
    }
    body.warm {
      --bg: #dce8cf; --card: #f8f2e4; --card-2: #efe5cf; --border: #b89f74;
      --fg: #1e293b; --muted: #5b5142; --accent: #0284c7; --btn-hover: #e6d7b9;
    }
    * { box-sizing: border-box; user-select: none; }
    html, body { width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; background: var(--bg); color: var(--fg); font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .app { display: flex; flex-direction: column; width: 100%; height: 100%; }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; background: var(--card); border-bottom: 1px solid var(--border); z-index: 20; }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px #22c55e; }
    .dot.offline { background: #ef4444; box-shadow: 0 0 8px #ef4444; }
    .pill { padding: 2px 7px; border-radius: 999px; background: var(--card-2); border: 1px solid var(--border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--muted); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    button { background: var(--card-2); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 4px 9px; font-size: 12px; cursor: pointer; transition: background .15s, border-color .15s; }
    button:hover { background: var(--btn-hover); border-color: var(--accent); }
    button.active { background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #38bdf8; font-weight: 600; }
    .main { flex: 1; min-height: 0; display: flex; position: relative; }
    .stage { flex: 1; min-width: 0; position: relative; overflow: hidden; cursor: grab; }
    .stage:active { cursor: grabbing; }
    canvas#world { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
    .legend { position: absolute; left: 12px; bottom: 12px; display: flex; flex-wrap: wrap; gap: 6px; max-width: 720px; pointer-events: none; z-index: 10; }
    .legend-box { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 8px; background: var(--card); border: 1px solid var(--border); opacity: 0.94; font-size: 11px; }
    .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
    .minimap-wrap { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; z-index: 10; }
    .zoom-bar { display: flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 8px; background: var(--card); border: 1px solid var(--border); font-family: ui-monospace, monospace; }
    .zoom-bar button { padding: 1px 6px; border: none; background: transparent; font-weight: 700; }
    canvas#minimap { border-radius: 8px; border: 1px solid var(--border); background: var(--card); cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,0.25); }
    aside { width: 296px; flex-shrink: 0; display: flex; flex-direction: column; background: var(--card); border-left: 1px solid var(--border); }
    @media (max-width: 900px) { aside { display: none; } }
    .panel-head { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; border-bottom: 1px solid var(--border); font-weight: 600; }
    .inspector { padding: 10px 12px; border-bottom: 1px solid var(--border); line-height: 1.55; }
    .inspector .title { font-size: 13px; font-weight: 700; margin-bottom: 4px; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin: 5px 0; }
    .tag { padding: 1px 6px; border-radius: 4px; background: var(--card-2); border: 1px solid var(--border); font-size: 11px; }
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
    .room-tabs { display: flex; flex-wrap: wrap; gap: 4px; }
    label.chk { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); cursor: pointer; font-weight: 400; font-size: 11px; }
    .empty-banner { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); padding: 6px 12px; border-radius: 999px; background: var(--card); border: 1px solid var(--border); color: var(--muted); z-index: 12; pointer-events: none; display: none; }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div class="brand">
        <span id="connDot" class="dot"></span>
        <span>AgentBridge World</span>
        <span id="connLabel" class="pill">连接 127.0.0.1:18765</span>
        <span id="statsLabel" class="pill">0 房间 · 0 成员</span>
      </div>
      <div class="controls">
        <div id="roomTabs" class="room-tabs"></div>
        <button id="btnFocusAll">🗺️ 全景</button>
        <button id="btnFocusPlaza">🌿 未入房广场</button>
        <button id="btnHideStale" title="隐藏超过 24 小时无活动的旧房间快照">🧹 隐藏旧房(&gt;24h)</button>
        <button id="btnMode" class="active">📡 实时本机</button>
        <button id="btnDemoThrow" style="display:none">✈️ 试扔消息</button>
        <button id="btnTheme">🌓 主题</button>
      </div>
    </header>

    <div class="main">
      <div id="stageWrap" class="stage">
        <canvas id="world"></canvas>
        <div id="emptyBanner" class="empty-banner">本机当前暂无活跃房间或会话，可点右上角切换「🎮 演示模式」预览效果</div>

        <div class="legend">
          <div class="legend-box">
            <strong>阵营:</strong>
            <span><i class="swatch" style="background:#e07a3f"></i>Claude</span>
            <span><i class="swatch" style="background:#22c55e"></i>Codex</span>
            <span><i class="swatch" style="background:#6366f1"></i>Antigravity</span>
            <span><i class="swatch" style="background:#d6b384"></i>未知/CLI(纸箱头)</span>
            <span><i class="swatch" style="background:#475569;border:1px dashed #38bdf8"></i>外部访客(斗篷)</span>
          </div>
          <div class="legend-box">
            <strong>状态:</strong>
            <span>🟢 休息闲逛</span>
            <span>🟡 忙碌敲码</span>
            <span>🔥 超级忙</span>
            <span>💤 待恢复(推送未连)</span>
            <span>📡 经中继全息</span>
            <span>🔗 跨机绑定</span>
          </div>
        </div>

        <div class="minimap-wrap">
          <div class="zoom-bar">
            <button id="btnZoomOut">−</button>
            <span id="zoomLabel">90%</span>
            <button id="btnZoomIn">+</button>
          </div>
          <canvas id="minimap" width="190" height="118"></canvas>
        </div>
      </div>

      <aside>
        <div class="panel-head">
          <span>角色详情</span>
          <button id="btnFollow" style="display:none">🎯 跟随</button>
        </div>
        <div id="inspector" class="inspector">
          <div style="color:var(--muted)">点击地图上任意小人查看实时状态、所属机器、职责与当前动态。</div>
        </div>
        <div class="panel-head">
          <span>实时投递动态</span>
          <label class="chk"><input id="chkPrivacy" type="checkbox" /> 隐私脱敏</label>
        </div>
        <div id="feed" class="feed"></div>
      </aside>
    </div>
  </div>

  <script>
  (() => {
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

    let mapTheme = 'dark';
    let demoMode = false;
    let hideStaleRooms = false;
    let lastSnapshot = null;
    let selectedKey = null;
    let focusedRoomId = null;
    let followSelected = false;
    const portalFlashes = new Map(); // roomId -> flash intensity (0..1)
    const HAIR_PALETTES = ['#3b1f0e', '#1e293b', '#7c2d12', '#4c1d95', '#0f4c5c', '#57534e', '#854d0e', '#1f2937'];
    const ACCENT_PALETTES = ['#fde047', '#38bdf8', '#fb7185', '#4ade80', '#c084fc', '#fb923c'];

    const PALETTES = {
      warm: {
        bg: '#cadbc0', grid: 'rgba(92,126,74,0.13)',
        hostBg: 'rgba(244,239,224,0.72)', hostBorder: '#7c6647', hostHeader: '#5c4930', hostHeaderText: '#fff8eb',
        roomFloor: '#f6edd9', roomTile: '#efe2c6', roomBorder: '#8c6d46', roomHeader: '#6e5231', roomHeaderText: '#fff8eb',
        visitorFloor: '#e5eef6', visitorLine: '#0284c7',
        plazaFloor: '#d4e6c3', plazaBorder: '#6e9458',
        satFloor: '#e8eef7', satBorder: '#0284c7',
        deskTop: '#c48f56', deskSide: '#8c5f32', monitorOff: '#334155', monitorOn: '#38bdf8', monitorHot: '#f97316',
        text: '#1e293b', pillBg: 'rgba(255,255,255,0.92)', pillBorder: 'rgba(100,116,139,0.35)'
      },
      dark: {
        bg: '#090e1a', grid: 'rgba(99,102,241,0.08)',
        hostBg: 'rgba(15,24,42,0.82)', hostBorder: '#3b527a', hostHeader: '#162440', hostHeaderText: '#e2e8f0',
        roomFloor: '#161f33', roomTile: '#1b263d', roomBorder: '#3b4e76', roomHeader: '#1e2d4d', roomHeaderText: '#e2e8f0',
        visitorFloor: '#152236', visitorLine: '#38bdf8',
        plazaFloor: '#111b29', plazaBorder: '#2d4a5e',
        satFloor: '#132033', satBorder: '#38bdf8',
        deskTop: '#4c3f5c', deskSide: '#2e253a', monitorOff: '#1e293b', monitorOn: '#38bdf8', monitorHot: '#f97316',
        text: '#f1f5f9', pillBg: 'rgba(15,23,42,0.9)', pillBorder: 'rgba(148,163,184,0.32)'
      }
    };

    const AGENT_COLORS = {
      claude:  { body: '#e07a3f', trim: '#fed7aa', hair: '#5c2d16', tag: 'Claude' },
      codex:   { body: '#22c55e', trim: '#bbf7d0', hair: '#14532d', tag: 'Codex' },
      agy:     { body: '#6366f1', trim: '#c7d2fe', hair: '#1e1b4b', tag: 'Antigravity' },
      cli:     { body: '#94a3b8', trim: '#e2e8f0', hair: '#475569', tag: 'CLI' },
      unknown: { body: '#94a3b8', trim: '#e2e8f0', hair: '#475569', tag: '未知引擎' },
      visitor: { body: '#475569', trim: '#38bdf8', hair: '#0f172a', tag: '外部访客' }
    };

    // Live world state
    let hostFrame = null; // Outer local-computer chassis enclosing all local rooms + open roaming yard!
    let zones = [];
    let satellites = []; // Remote machine islands OUTSIDE the local computer chassis!
    const actorMap = new Map(); // key -> animated actor
    const seenThrowIds = new Set();
    const projectiles = [];
    const rings = [];
    const particles = [];

    const cam = { x: 0, y: 0, zoom: 0.88, targetX: 0, targetY: 0, targetZoom: 0.88 };
    let initialFramed = false;
    let dragging = false, dragMoved = false;
    let dragStart = { x: 0, y: 0, cx: 0, cy: 0 };

    function inferProp(peer) {
      if (peer.isLeader) return 'crown';
      const txt = ((peer.role || '') + ' ' + (peer.displayName || '')).toLowerCase();
      if (/总控|总监|leader|coord|ceo|主控/.test(txt)) return 'crown';
      if (/ux|设计|原型|美工|ui/.test(txt)) return 'beret';
      if (/审|review|巡检|qa|测/.test(txt)) return 'magnifier';
      if (/ci|部署|运维|ops|gpu/.test(txt)) return 'helmet';
      if (/架构|开发|后端|前端|中枢|实现|dev/.test(txt)) return 'headset';
      return 'none';
    }

    function deriveVisualState(peer, now) {
      if (peer.offline) return 'offline';
      if (peer.windowOpen === false) return 'sleep';
      const act = peer.activity;
      const recentBurst = (peer.recentMsgCount || 0) >= 3;
      if (act && act.state === 'busy') {
        const busyMs = Math.max(0, now - (act.updatedAt || now));
        if (busyMs >= 5 * 60 * 1000 || recentBurst) return 'super';
        return 'busy';
      }
      if (recentBurst) return 'super';
      return 'idle';
    }

    function hashNum(str) {
      let h = 7;
      for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
      return Math.abs(h);
    }

    function layoutWorld(snapshot) {
      lastSnapshot = snapshot;
      const now = snapshot.ts || Date.now();
      const nextZones = [];
      const nextSats = [];
      const activeKeys = new Set();

      // Sort rooms by activity/size; optionally hide >24h dormant rooms
      const isRoomStale = (room) => {
        if (!room.peers || room.peers.length === 0) return true;
        return room.peers.every((p) => {
          if (p.activity && p.activity.state === 'busy') return false;
          const t = p.activity && p.activity.updatedAt ? p.activity.updatedAt : 0;
          return t > 0 && now - t > 24 * 60 * 60 * 1000;
        });
      };
      const allRooms = [...(snapshot.rooms || [])].sort((a, b) => b.peerCount - a.peerCount || a.roomId.localeCompare(b.roomId));
      const rooms = hideStaleRooms ? allRooms.filter((r) => !isRoomStale(r)) : allRooms;

      // 2D Campus Grid Layout (wrap rooms into clean 2-3 column rows instead of 1 ultra-long horizontal strip!)
      const maxRowWidth = 1750;
      const startX = -520;
      let cursorX = startX;
      let cursorY = -280;
      let currentRowH = 0;

      for (const room of rooms) {
        const corePeers = [];
        const visitorPeers = [];
        const remoteBuckets = new Map(); // hostLabel -> { label, paired, count }

        for (const p of room.peers || []) {
          const isExternalUnpromoted = !p.local && !p.pairedMachine && !p.trusted;
          if (isExternalUnpromoted) visitorPeers.push(p);
          else corePeers.push(p);

          if (!p.local) {
            const label = p.pairedMachine
              ? (p.pairedMachineLabel || p.remoteHost || '绑定机')
              : (p.remoteHost || '外部机器');
            const key = (p.pairedMachine ? 'paired:' : 'ext:') + label;
            const b = remoteBuckets.get(key) || { label, paired: Boolean(p.pairedMachine), count: 0 };
            b.count++;
            remoteBuckets.set(key, b);
          }
        }

        // Deterministic peer order so every peer keeps a stable 1-to-1 desk!
        corePeers.sort((a, b) => (a.joinNumber ?? 9999) - (b.joinNumber ?? 9999) || a.peerId.localeCompare(b.peerId));
        visitorPeers.sort((a, b) => (a.joinNumber ?? 9999) - (b.joinNumber ?? 9999) || a.peerId.localeCompare(b.peerId));

        const peerN = Math.max(1, corePeers.length);
        const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(peerN))));
        const rows = Math.max(1, Math.ceil(corePeers.length / cols));
        const colPitch = 165;
        const rowPitch = 132;
        const w = Math.max(440, cols * colPitch + 120);
        const h = Math.max(360, rows * rowPitch + 205);

        // Wrap to next campus row if this room would overflow horizontal budget
        if (cursorX > startX && (cursorX - startX) + w > maxRowWidth) {
          cursorX = startX;
          cursorY += currentRowH + 125;
          currentRowH = 0;
        }
        currentRowH = Math.max(currentRowH, h);

        // Strict 1-to-1 desk creation: EXACTLY one desk per corePeer, stamped with owner metadata!
        const desks = corePeers.map((p, idx) => {
          const r = Math.floor(idx / cols);
          const c = idx % cols;
          const eng = (p.agentType === 'claude' || p.agentType === 'codex' || p.agentType === 'agy') ? p.agentType : 'unknown';
          const shortLbl = (p.displayName || p.peerId).replace(/^#\d+\s+/, (m) => m).slice(0, 12);
          return {
            x: 110 + c * colPitch,
            y: 112 + r * rowPitch,
            ownerKey: 'room:' + room.roomId + ':' + p.peerId,
            ownerLabel: shortLbl,
            ownerColor: (AGENT_COLORS[eng] || AGENT_COLORS.unknown).body,
          };
        });

        const hasVisitorZone = visitorPeers.length > 0 || remoteBuckets.size > 0;
        const staleTag = isRoomStale(room) ? ' · 休眠>24h' : '';
        const zone = {
          id: room.roomId,
          kind: 'room',
          locked: room.locked,
          peerCount: room.peerCount,
          stale: isRoomStale(room),
          title: '🏠 ' + room.roomId + '（' + (room.locked ? '🔒 加密' : '🔓 公开') + ' · ' + room.peerCount + ' 人' + staleTag + '）',
          x: cursorX,
          y: cursorY,
          w,
          h,
          desks,
          // Exact world-space AABB desk colliders (matches visual desk footprint: x-36..+36, y-14..+16)
          deskBoxes: desks.map(d => ({ x: cursorX + d.x - 36, y: cursorY + d.y - 14, w: 72, h: 30 })),
          visitorArea: hasVisitorZone ? { x: 36, y: h - 125, w: Math.min(240, w * 0.42), h: 105 } : null,
          loungeArea: { x: Math.max(250, w - 215), y: h - 125, w: Math.min(190, w * 0.38), h: 105 },
          portal: { x: 18, y: h - 75 },
        };
        nextZones.push(zone);

        // Remote machine satellite islands will be positioned OUTSIDE the local computer frame below
        for (const b of remoteBuckets.values()) {
          nextSats.push({
            roomId: room.roomId,
            label: (b.paired ? '🔗 ' : '🌐 ') + b.label,
            paired: b.paired,
            count: b.count,
            x: 0,
            y: 0,
            w: 175,
            h: 58,
            portalX: zone.x + zone.portal.x,
            portalY: zone.y + zone.portal.y,
          });
        }

        // Upsert room actors
        corePeers.forEach((p, idx) => {
          const key = 'room:' + room.roomId + ':' + p.peerId;
          activeKeys.add(key);
          const d = desks[idx % desks.length];
          const hx = zone.x + d.x, hy = zone.y + d.y + 38;
          upsertActor(key, {
            key, peerId: p.peerId, roomId: room.roomId, zone,
            name: p.displayName || p.peerId,
            engine: (p.agentType === 'claude' || p.agentType === 'codex' || p.agentType === 'agy') ? p.agentType : 'unknown',
            rawAgentType: p.agentType || 'cli',
            role: p.role || (p.isLeader ? '房间 Leader' : '未标注职责'),
            prop: inferProp(p),
            trust: p.local ? 'local' : p.pairedMachine ? 'paired' : 'promoted',
            machine: p.pairedMachineLabel || p.remoteHost || '',
            trustRemainingMs: p.trustRemainingMs,
            relayed: !p.connected && !p.offline && !p.reconnecting,
            connected: p.connected,
            offline: p.offline,
            windowOpen: p.windowOpen,
            state: deriveVisualState(p, now),
            task: p.windowOpen === false
              ? '🔕 推送未连·暂无法自动唤醒'
              : (p.activity?.summary || (p.activity?.state === 'busy' ? '正在执行任务...' : '空闲待命')),
            mailboxCount: p.backlogCount || 0,
            deskIdx: idx,
            homeX: hx, homeY: hy,
          });
        });

        visitorPeers.forEach((p, idx) => {
          const key = 'room:' + room.roomId + ':' + p.peerId;
          activeKeys.add(key);
          const va = zone.visitorArea;
          const hx = zone.x + va.x + 58 + (idx % 3) * 68;
          const hy = zone.y + va.y + 62 + Math.floor(idx / 3) * 32;
          upsertActor(key, {
            key, peerId: p.peerId, roomId: room.roomId, zone,
            name: p.displayName || p.peerId,
            engine: 'visitor',
            rawAgentType: p.agentType || 'external',
            role: p.role || '外部只读问询',
            prop: 'hood',
            trust: 'external',
            machine: p.remoteHost || '远程机器',
            relayed: !p.connected && !p.offline && !p.reconnecting,
            connected: p.connected,
            offline: p.offline,
            windowOpen: p.windowOpen,
            state: p.offline ? 'offline' : 'idle',
            task: '只读问询（默认隔离在接待区）',
            mailboxCount: 0,
            deskIdx: null,
            homeX: hx, homeY: hy,
          });
        });

        cursorX += w + 96;
      }

      // Compute outer local computer chassis (hostFrame) enclosing ALL local rooms + open roaming courtyard!
      const solos = snapshot.solos || [];
      let roomsMinX = startX, roomsMaxX = startX + 760, roomsMinY = -280, roomsMaxY = -280 + Math.max(380, currentRowH);
      if (nextZones.length > 0) {
        roomsMinX = Math.min(...nextZones.map(z => z.x));
        roomsMaxX = Math.max(...nextZones.map(z => z.x + z.w));
        roomsMinY = Math.min(...nextZones.map(z => z.y));
        roomsMaxY = Math.max(...nextZones.map(z => z.y + z.h));
      }
      const yardPadX = 96;
      const yardTopPad = 104;
      const yardBotH = Math.max(220, Math.ceil(Math.max(solos.length, 4) / 6) * 115 + 100);
      const hostX = roomsMinX - yardPadX;
      const hostY = roomsMinY - yardTopPad;
      const hostW = Math.max(860, (roomsMaxX - roomsMinX) + yardPadX * 2);
      const hostH = (roomsMaxY - roomsMinY) + yardTopPad + yardBotH + 46;
      const hostTitle = '🖥️ 本机计算机：' + (snapshot.hostName || 'Localhost') + '（127.0.0.1:' + (snapshot.lanPort || 18765) + ' · ' + rooms.length + ' 房间 · ' + solos.length + ' 自由会话）';

      hostFrame = {
        x: hostX, y: hostY, w: hostW, h: hostH,
        title: hostTitle,
        yardY: roomsMaxY + 38,
        yardH: yardBotH,
      };

      // Place remote satellite machines cleanly OUTSIDE the top of the local computer chassis!
      nextSats.forEach((s, idx) => {
        s.x = hostX + 20 + idx * (s.w + 22);
        s.y = hostY - s.h - 42;
      });

      // Solo roaming zone = the open courtyard INSIDE the local computer chassis (around & below all rooms!)
      const sortedSolos = [...solos].sort((a, b) => a.id.localeCompare(b.id));
      const plazaCols = Math.max(1, Math.min(6, sortedSolos.length || 1));
      const plazaDesks = sortedSolos.map((s, i) => {
        const eng = (s.agentType === 'claude' || s.agentType === 'codex' || s.agentType === 'agy') ? s.agentType : 'unknown';
        return {
          x: 110 + (i % plazaCols) * 170,
          y: (roomsMaxY - hostY) + 102 + Math.floor(i / plazaCols) * 108,
          ownerKey: 'solo:' + s.id,
          ownerLabel: (s.displayName || s.id).slice(0, 12),
          ownerColor: (AGENT_COLORS[eng] || AGENT_COLORS.unknown).body,
        };
      });
      // Exact room AABBs (no extra inflation!) so corridors between rooms & outer frame stay wide and walkable
      const roomObstacles = nextZones.map(rz => ({ x: rz.x, y: rz.y, w: rz.w, h: rz.h }));
      const soloDeskBoxes = plazaDesks.map(d => ({ x: hostX + d.x - 36, y: hostY + d.y - 14, w: 72, h: 30 }));
      const plazaZone = {
        id: 'plaza',
        kind: 'plaza',
        title: '🌿 房外自由工位区（未入房 · 可在整个本机大框内绕房漫游）',
        x: hostX,
        y: hostY,
        w: hostW,
        h: hostH,
        yardTop: roomsMaxY + 34,
        desks: plazaDesks,
        // Solo agents collide with BOTH their own courtyard desks AND every room wall box!
        deskBoxes: [...roomObstacles, ...soloDeskBoxes],
        visitorArea: null,
        loungeArea: { x: 40, y: (roomsMaxY - hostY) + 46, w: hostW - 80, h: yardBotH - 40 },
        portal: null,
      };
      nextZones.push(plazaZone);

      sortedSolos.forEach((s, idx) => {
        const key = 'solo:' + s.id;
        activeKeys.add(key);
        const d = plazaZone.desks[idx];
        upsertActor(key, {
          key, peerId: s.id, roomId: 'plaza', zone: plazaZone,
          name: s.displayName,
          engine: (s.agentType === 'claude' || s.agentType === 'codex' || s.agentType === 'agy') ? s.agentType : 'unknown',
          rawAgentType: s.agentType,
          role: '未入房 · 本机自由漫游',
          prop: 'none',
          trust: 'solo',
          machine: snapshot.hostName || '本机',
          relayed: false,
          connected: true,
          offline: false,
          windowOpen: true,
          state: s.state === 'busy' ? 'busy' : 'idle',
          task: s.summary || '本机独立运行中',
          mailboxCount: 0,
          deskIdx: idx,
          homeX: plazaZone.x + d.x,
          homeY: plazaZone.y + d.y + 38,
        });
      });

      // Prune departed actors
      for (const k of [...actorMap.keys()]) {
        if (!activeKeys.has(k)) actorMap.delete(k);
      }

      zones = nextZones;
      satellites = nextSats;
      rebuildRoomTabs(rooms);

      const totalPeers = rooms.reduce((acc, r) => acc + r.peerCount, 0);
      statsLabel.textContent = rooms.length + ' 房间 · ' + totalPeers + ' 房内 · ' + solos.length + ' 未入房';
      emptyBanner.style.display = (rooms.length === 0 && solos.length === 0 && !demoMode) ? 'block' : 'none';

      if (!initialFramed && nextZones.length > 0) {
        initialFramed = true;
        focusAll();
      }
      renderInspector();
    }

    function upsertActor(key, data) {
      const prev = actorMap.get(key);
      if (prev) {
        const wasSuper = prev.state === 'super' || prev.state === 'busy';
        const homeMoved = Math.hypot((data.homeX ?? prev.homeX) - prev.homeX, (data.homeY ?? prev.homeY) - prev.homeY) > 4;
        const zoneChanged = prev.roomId !== data.roomId;
        Object.assign(prev, data);
        if (zoneChanged) {
          prev.x = data.homeX; prev.y = data.homeY;
          prev.tx = data.homeX; prev.ty = data.homeY;
          prev.waypoints = [];
        } else if (homeMoved && prev.state !== 'idle') {
          // Layout shifted (e.g. room resized or stale toggle) -> re-path immediately to new own desk
          prev.waypoints = [];
        }
        if (wasSuper && data.state === 'idle') {
          prev.bubble = { text: '✨ 搞定！歇会', ttl: 2.2, kind: 'broadcast' };
        }
        return prev;
      }
      const z = data.zone;
      let startX = data.homeX, startY = data.homeY;
      if (data.state === 'idle' && z && data.trust !== 'external') {
        const pt = pickWalkablePoint(z, false);
        startX = pt.x; startY = pt.y;
      }
      const actor = {
        ...data,
        x: startX, y: startY, tx: startX, ty: startY,
        waypoints: [],
        facing: 1,
        walkPhase: Math.random() * 10,
        wanderWait: 0.6 + Math.random() * 2.4,
        bubble: null,
        hitFlash: 0,
        moving: false,
        hash: hashNum(key),
      };
      actorMap.set(key, actor);
      return actor;
    }

    function rebuildRoomTabs(rooms) {
      const sig = rooms.map(r => r.roomId + ':' + r.peerCount).join('|');
      if (roomTabsEl.dataset.sig === sig) {
        syncRoomTabActive();
        return;
      }
      roomTabsEl.dataset.sig = sig;
      roomTabsEl.innerHTML = '';
      for (const r of rooms) {
        const btn = document.createElement('button');
        btn.dataset.roomId = r.roomId;
        btn.textContent = '🏠 ' + r.roomId + ' (' + r.peerCount + ')';
        btn.onclick = () => {
          if (focusedRoomId === r.roomId) focusAll();
          else focusZone(r.roomId);
        };
        roomTabsEl.appendChild(btn);
      }
      syncRoomTabActive();
    }

    function findActorInRoom(roomId, peerId) {
      return actorMap.get('room:' + roomId + ':' + peerId) || null;
    }

    function handleThrowEvent(ev, replayOnly = false) {
      if (!ev || !ev.id || seenThrowIds.has(ev.id)) return;
      seenThrowIds.add(ev.id);
      if (seenThrowIds.size > 400) {
        const first = seenThrowIds.values().next().value;
        seenThrowIds.delete(first);
      }

      const from = findActorInRoom(ev.roomId, ev.fromPeerId);
      const targets = (ev.toPeerIds || []).map(pid => findActorInRoom(ev.roomId, pid)).filter(Boolean);
      const toLabel = ev.kind === 'broadcast'
        ? (ev.roomId + ' 全体')
        : targets.length > 0
          ? targets.map(t => t.name).join('、')
          : (ev.toPeerIds || []).join('、') || ev.roomId;

      addFeed(ev.kind, ev.fromName || ev.fromPeerId, toLabel, ev.summary || '');
      if (replayOnly || !from) return;

      // Flash cross-machine portal when a remote peer enters or throws a message
      if (from && from.trust !== 'local' && from.trust !== 'solo') {
        portalFlashes.set(ev.roomId, 1.0);
      }

      if (ev.kind === 'broadcast') {
        const z = from.zone;
        from.bubble = { text: '📣 ' + (chkPrivacy.checked ? '@所有人' : (ev.summary || '').slice(0, 18)), ttl: 3.0, kind: 'broadcast' };
        rings.push({ x: from.x, y: from.y - 16, r: 10, maxR: z ? Math.max(z.w, z.h) * 0.65 : 260, alpha: 1 });
        return;
      }

      if (targets.length === 0) return;
      from.bubble = {
        text: ev.kind === 'dm' ? '🔒 密信' : (chkPrivacy.checked ? '✉️ 已发出' : (ev.summary || '').slice(0, 18)),
        ttl: 2.6, kind: ev.kind
      };
      // Stagger concurrent throws slightly in arc height so multi-target throws fan out clearly!
      const inFlightSamePair = projectiles.filter(p => p.from === from).length;
      targets.forEach((to, idx) => {
        if (to.trust !== 'local' && to.trust !== 'solo') {
          portalFlashes.set(ev.roomId, 1.0);
        }
        from.facing = to.x >= from.x ? 1 : -1;
        const dist = Math.hypot(to.x - from.x, to.y - from.y);
        const arcOffset = ((idx + inFlightSamePair) % 4) * 18;
        projectiles.push({
          from, to, kind: ev.kind, text: ev.summary || '',
          sx: from.x, sy: from.y - 24, ex: to.x, ey: to.y - 24,
          t: -idx * 0.08, duration: Math.max(0.55, Math.min(1.4, dist / 330)),
          arc: Math.min(165, 42 + dist * 0.16 + arcOffset),
          trail: [],
        });
      });
    }

    function addFeed(kind, fromName, toName, text) {
      const meta = {
        task:      ['✈️ 协作', 'b-task'],
        ask:       ['❓ 问询', 'b-ask'],
        dm:        ['🔒 密信', 'b-dm'],
        broadcast: ['📣 广播', 'b-bc'],
        system:    ['📢 动态', 'b-sys'],
      }[kind] || ['✉️ 消息', 'b-sys'];
      const time = new Date().toTimeString().slice(0, 8);
      const shownText = chkPrivacy.checked
        ? (kind === 'dm' ? '🔒 [盲私信正文隐藏]' : '（隐私模式已隐藏正文）')
        : text;
      const row = document.createElement('div');
      row.className = 'feed-item';
      row.innerHTML =
        '<div class="feed-meta"><span class="badge ' + meta[1] + '">' + meta[0] + '</span><span>' + time + '</span></div>' +
        '<div class="feed-route"></div><div class="feed-text"></div>';
      row.querySelector('.feed-route').textContent = fromName + ' → ' + toName;
      row.querySelector('.feed-text').textContent = shownText;
      feedEl.prepend(row);
      while (feedEl.children.length > 40) feedEl.lastChild.remove();
    }

    function spawnParticles(x, y, color, count = 12) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const spd = 35 + Math.random() * 65;
        particles.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 20, color, life: 0.5 + Math.random() * 0.35, size: 3 });
      }
    }

    function renderInspector() {
      const a = selectedKey ? actorMap.get(selectedKey) : null;
      if (!a) {
        btnFollow.style.display = 'none';
        return;
      }
      btnFollow.style.display = 'inline-block';
      btnFollow.textContent = followSelected ? '🎯 取消跟随' : '🎯 跟随';
      const stateText = {
        idle: '🟢 休息闲逛',
        busy: '🟡 忙碌敲码',
        super: '🔥 超级忙（长任务 / 高频交互）',
        sleep: '💤 推送未连·暂无法自动唤醒',
        offline: '⚫ 离线等待回归',
      }[a.state] || a.state;
      const trustText = {
        local: '✅ 本机协作',
        paired: '🔗 跨机绑定 (' + (a.machine || 'paired') + ')',
        promoted: '⏳ 临时提级外部成员',
        external: '💬 外部只读问询（接待区）',
        solo: '🌿 未入房本地会话',
      }[a.trust] || a.trust;
      const esc = (s) => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      inspectorEl.innerHTML =
        '<div class="title">' + esc(a.name) + '</div>' +
        '<div class="tags">' +
          '<span class="tag">' + esc(AGENT_COLORS[a.engine]?.tag || a.rawAgentType) + '</span>' +
          '<span class="tag">' + esc(trustText) + '</span>' +
          (a.relayed ? '<span class="tag">📡 经中继</span>' : '') +
        '</div>' +
        '<div><strong>位置：</strong>' + esc(a.roomId === 'plaza' ? '本机未入房广场' : ('房间 ' + a.roomId)) + '</div>' +
        '<div><strong>职责：</strong>' + esc(a.role) + '</div>' +
        '<div><strong>状态：</strong>' + esc(stateText) + '</div>' +
        '<div><strong>动态：</strong>' + esc(a.task) + '</div>' +
        '<div style="color:var(--muted);margin-top:4px;font-family:monospace;font-size:11px">' + esc(a.peerId) + '</div>';
    }

    // Live SSE connection to 127.0.0.1:18765/ui/events
    let evtSource = null;
    function connectLive() {
      if (evtSource) { evtSource.close(); evtSource = null; }
      if (demoMode) return;
      connLabel.textContent = '连接 127.0.0.1:' + (location.port || '18765');
      evtSource = new EventSource('/ui/events');
      evtSource.onopen = () => {
        connDot.classList.remove('offline');
        connLabel.textContent = '实时已连 · :' + (location.port || '18765');
      };
      evtSource.onerror = () => {
        connDot.classList.add('offline');
        connLabel.textContent = '重连网关中...';
      };
      evtSource.addEventListener('snapshot', (e) => {
        if (demoMode) return;
        try {
          const snap = JSON.parse(e.data);
          layoutWorld(snap);
          if (Array.isArray(snap.recentThrows)) {
            for (const t of snap.recentThrows) handleThrowEvent(t, true);
          }
        } catch {}
      });
      evtSource.addEventListener('throw', (e) => {
        if (demoMode) return;
        try { handleThrowEvent(JSON.parse(e.data), false); } catch {}
      });
    }

    // Built-in Demo Mode (works anytime to preview super-busy / visitor / paired / relay / throws)
    let demoTimer = 0;
    function loadDemoSnapshot() {
      const now = Date.now();
      layoutWorld({
        ts: now, lanPort: 18765,
        rooms: [
          {
            roomId: 'tsdlc-issue', locked: true, peerCount: 9,
            peers: [
              { peerId: 'claude:lead-01', displayName: '#71 产品总监', agentType: 'claude', role: 'TSDLC产品总监', isLeader: true, connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '统筹需求排期', updatedAt: now - 90_000 }, recentMsgCount: 1 },
              { peerId: 'claude:hub-02', displayName: '#72 执行中枢', agentType: 'claude', role: 'TSDLC执行中枢', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '并发调度 3 路任务', updatedAt: now - 420_000 }, recentMsgCount: 5 },
              { peerId: 'codex:rev-03', displayName: '#70 codex-cli', agentType: 'codex', role: '方案审查', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '深度审阅 MR !180', updatedAt: now - 380_000 }, recentMsgCount: 4 },
              { peerId: 'codex:ui-04', displayName: '#65 界面操作', agentType: 'codex', role: '浏览器巡检', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'idle', summary: '页面巡检通过', updatedAt: now - 600_000 }, recentMsgCount: 0 },
              { peerId: 'agy:ux-05', displayName: '#75 UX', agentType: 'agy', role: 'UX审查', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: false, activity: { state: 'idle', summary: '待恢复', updatedAt: now - 3600_000 }, recentMsgCount: 0, backlogCount: 2 },
              { peerId: 'codex:gpu-06', displayName: '#79 gpu-box', agentType: 'codex', role: 'CI压测机', connected: true, reconnecting: false, offline: false, local: false, pairedMachine: true, pairedMachineLabel: 'win-gpu', remoteHost: '192.168.1.88', trusted: true, windowOpen: true, activity: { state: 'busy', summary: '运行集成测试', updatedAt: now - 120_000 }, recentMsgCount: 1 },
              { peerId: 'agy:relay-07', displayName: '#80 中继节点', agentType: 'agy', role: '远程协助', connected: false, reconnecting: false, offline: false, local: false, pairedMachine: true, pairedMachineLabel: 'lab-mac', remoteHost: '10.0.0.52', trusted: true, windowOpen: true, activity: { state: 'idle', summary: '经中继连入', updatedAt: now - 180_000 }, recentMsgCount: 0 },
              { peerId: 'claude:guest-08', displayName: '#81 外部小王', agentType: 'claude', role: '只读问询', connected: true, reconnecting: false, offline: false, local: false, remoteHost: '192.168.1.99', trusted: false, windowOpen: true, recentMsgCount: 0 },
              { peerId: 'cli:bot-09', displayName: '#82 custom-bot', agentType: 'cli', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'idle', summary: '自定义脚本', updatedAt: now - 200_000 }, recentMsgCount: 0 },
            ]
          },
          {
            roomId: 'p2p-arch-review', locked: true, peerCount: 3,
            peers: [
              { peerId: 'agy:carbon', displayName: '#01 Carbon顾问', agentType: 'agy', role: '架构总评审', isLeader: true, connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '评审单端口路由', updatedAt: now - 100_000 }, recentMsgCount: 1 },
              { peerId: 'agy:neon', displayName: '#02 Neon开发', agentType: 'agy', role: '网关实现', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'busy', summary: '实现 /ui 实时大屏', updatedAt: now - 400_000 }, recentMsgCount: 4 },
              { peerId: 'agy:ux', displayName: '#03 UX顾问', agentType: 'agy', role: '交互顾问', connected: true, reconnecting: false, offline: false, local: true, trusted: true, windowOpen: true, activity: { state: 'idle', summary: '审阅无边地图', updatedAt: now - 300_000 }, recentMsgCount: 0 },
            ]
          }
        ],
        solos: [
          { id: 's1', displayName: 'Claude·tdesk', agentType: 'claude', state: 'busy', summary: '修本地构建脚本', updatedAt: now, source: 'claude-bridge' },
          { id: 's2', displayName: 'Codex·agent-bridge', agentType: 'codex', state: 'idle', summary: '未入房 · 随时可 join', updatedAt: now, source: 'codex-lock' },
          { id: 's3', displayName: 'Agy·notes', agentType: 'agy', state: 'idle', summary: '整理纪要', updatedAt: now, source: 'agy-hub' },
        ],
        recentThrows: [],
      });
    }

    function triggerDemoThrow() {
      const choices = [
        { roomId: 'tsdlc-issue', fromPeerId: 'claude:lead-01', fromName: '#71 产品总监', toPeerIds: ['claude:hub-02'], kind: 'task', summary: '请跟进 v0.51 三路联调进度' },
        { roomId: 'tsdlc-issue', fromPeerId: 'claude:hub-02', fromName: '#72 执行中枢', toPeerIds: ['codex:rev-03'], kind: 'task', summary: '帮忙异构 Review MR !180' },
        { roomId: 'tsdlc-issue', fromPeerId: 'claude:guest-08', fromName: '#81 外部小王', toPeerIds: ['claude:lead-01'], kind: 'ask', summary: '请问外部节点默认只读规则是？' },
        { roomId: 'tsdlc-issue', fromPeerId: 'claude:hub-02', fromName: '#72 执行中枢', toPeerIds: ['agy:ux-05'], kind: 'task', summary: '探活 #75 UX（推送未连）' },
        { roomId: 'tsdlc-issue', fromPeerId: 'codex:rev-03', fromName: '#70 codex-cli', toPeerIds: ['claude:hub-02'], kind: 'dm', summary: '私信：边界单测全部补齐' },
        { roomId: 'tsdlc-issue', fromPeerId: 'claude:lead-01', fromName: '#71 产品总监', toPeerIds: ['*'], kind: 'broadcast', summary: '15:00 开始封版验收，各线同步状态' },
      ];
      const pick = choices[Math.floor(Math.random() * choices.length)];
      handleThrowEvent({ ...pick, type: 'throw', id: 'demo-' + Date.now() + '-' + Math.random(), ts: Date.now() }, false);
    }

    // Hard 2D collision volumes (Circle radius matches visual 13px shadow; BFS uses strict +5px safety margin)
    const ACTOR_RADIUS = 13;

    function hitsAnyDesk(z, px, py, pad = ACTOR_RADIUS + 4) {
      if (!z || !z.deskBoxes) return false;
      for (const b of z.deskBoxes) {
        const cx = Math.max(b.x, Math.min(px, b.x + b.w));
        const cy = Math.max(b.y, Math.min(py, b.y + b.h));
        if (Math.hypot(px - cx, py - cy) < pad) return true;
      }
      return false;
    }

    // Hard push-out: resolve Circle(actor, r) vs every Desk AABB + Room/Visitor boundary walls
    function resolveActorStaticCollisions(a) {
      const z = a.zone;
      if (!z) return;
      const r = ACTOR_RADIUS;
      // 1. Push out of every desk AABB (exact closest-point circle-vs-rect resolution)
      if (z.deskBoxes) {
        for (const b of z.deskBoxes) {
          const cx = Math.max(b.x, Math.min(a.x, b.x + b.w));
          const cy = Math.max(b.y, Math.min(a.y, b.y + b.h));
          const dx = a.x - cx, dy = a.y - cy;
          const dist = Math.hypot(dx, dy);
          if (dist < r) {
            if (dist > 0.001) {
              const push = r - dist;
              a.x += (dx / dist) * push;
              a.y += (dy / dist) * push;
            } else {
              // Actor center somehow inside desk rect: push out along nearest edge
              const dL = Math.abs(a.x - b.x), dR = Math.abs(b.x + b.w - a.x);
              const dT = Math.abs(a.y - b.y), dB = Math.abs(b.y + b.h - a.y);
              const m = Math.min(dL, dR, dT, dB);
              if (m === dL) a.x = b.x - r;
              else if (m === dR) a.x = b.x + b.w + r;
              else if (m === dT) a.y = b.y - r;
              else a.y = b.y + b.h + r;
            }
          }
        }
      }
      // 2. Clamp strictly inside room walls (or outer host chassis walls for solo plaza walkers)
      if (a.trust === 'external' && z.visitorArea) {
        const va = z.visitorArea;
        a.x = Math.max(z.x + va.x + r, Math.min(a.x, z.x + va.x + va.w - r));
        a.y = Math.max(z.y + va.y + 24 + r, Math.min(a.y, z.y + va.y + va.h - r));
      } else if (z.kind === 'plaza') {
        a.x = Math.max(z.x + r + 14, Math.min(a.x, z.x + z.w - r - 14));
        a.y = Math.max(z.y + 58 + r, Math.min(a.y, z.y + z.h - r - 16));
      } else {
        a.x = Math.max(z.x + r + 8, Math.min(a.x, z.x + z.w - r - 8));
        a.y = Math.max(z.y + 42 + r, Math.min(a.y, z.y + z.h - r - 10));
      }
    }

    function insideVisitorArea(z, px, py) {
      if (!z || !z.visitorArea) return false;
      const va = z.visitorArea;
      return px >= z.x + va.x - 10 && px <= z.x + va.x + va.w + 10 && py >= z.y + va.y - 10 && py <= z.y + va.y + va.h + 10;
    }

    function pickWalkablePoint(z, isExternal, avoidActor) {
      if (isExternal && z.visitorArea) {
        const va = z.visitorArea;
        return {
          x: z.x + va.x + 28 + Math.random() * Math.max(20, va.w - 56),
          y: z.y + va.y + 36 + Math.random() * Math.max(20, va.h - 54),
        };
      }
      const padX = z.kind === 'plaza' ? 30 : 32;
      const padTop = z.kind === 'plaza' ? 70 : 60;
      const padBot = 28;
      let best = { x: z.x + z.w / 2, y: z.y + z.h - 46 };
      let bestScore = -Infinity;
      // Sample candidate points across the ENTIRE zone (aisles, corridors, around desks, yard)
      for (let tries = 0; tries < 36; tries++) {
        const cx = z.x + padX + Math.random() * Math.max(20, z.w - padX * 2);
        const cy = z.y + padTop + Math.random() * Math.max(20, z.h - padTop - padBot);
        if (hitsAnyDesk(z, cx, cy, ACTOR_RADIUS + 8)) continue;
        if (insideVisitorArea(z, cx, cy)) continue;
        let minPeerDist = 999;
        for (const other of actorMap.values()) {
          if (other === avoidActor || other.roomId !== z.id) continue;
          const d = Math.hypot(other.x - cx, other.y - cy);
          if (d < minPeerDist) minPeerDist = d;
        }
        if (minPeerDist > bestScore) {
          bestScore = minPeerDist;
          best = { x: cx, y: cy };
          if (minPeerDist >= 72) break;
        }
      }
      return best;
    }

    // Grid-BFS obstacle-aware pathfinder:
    // - Uses clearance STRICTLY LARGER than runtime ACTOR_RADIUS so waypoints never collide with desk push-out!
    // - Treats docked/anchored peers in the same room as soft obstacles when planning around them!
    // - Returns null when unreachable instead of a straight line into a wall!
    function planRoomPath(z, ax, ay, tx, ty, selfActor) {
      const cell = z.kind === 'plaza' ? 24 : 20;
      const topPad = z.kind === 'plaza' ? 54 : 42;
      const cols = Math.max(4, Math.floor((z.w - 24) / cell));
      const rows = Math.max(4, Math.floor((z.h - topPad - 12) / cell));
      const toCol = (wx) => Math.max(0, Math.min(cols - 1, Math.floor((wx - (z.x + 12)) / cell)));
      const toRow = (wy) => Math.max(0, Math.min(rows - 1, Math.floor((wy - (z.y + topPad)) / cell)));
      const toWx = (c) => z.x + 12 + (c + 0.5) * cell;
      const toWy = (r) => z.y + topPad + (r + 0.5) * cell;

      const sc = toCol(ax), sr = toRow(ay);
      const gc = toCol(tx), gr = toRow(ty);
      if (sc === gc && sr === gr) return [{ x: tx, y: ty }];

      const total = cols * rows;
      const blocked = new Uint8Array(total);
      const clearPad = ACTOR_RADIUS + 4; // strictly larger than ACTOR_RADIUS so push-out never fights waypoints
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wx = toWx(c), wy = toWy(r);
          if (hitsAnyDesk(z, wx, wy, clearPad)) {
            blocked[r * cols + c] = 1;
          }
        }
      }
      // Also avoid cells occupied by OTHER stationary peers in the same zone so walkers route smoothly around them
      for (const other of actorMap.values()) {
        if (!selfActor || other === selfActor || other.roomId !== z.id) continue;
        if (other.moving) continue;
        const oc = toCol(other.x), or = toRow(other.y);
        if (oc >= 0 && oc < cols && or >= 0 && or < rows) {
          blocked[or * cols + oc] = 1;
        }
      }
      // Always allow start and goal cells so docked agents can depart/arrive cleanly
      blocked[sr * cols + sc] = 0;
      blocked[gr * cols + gc] = 0;

      const prev = new Int32Array(total).fill(-1);
      const visited = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0, tail = 0;
      const startIdx = sr * cols + sc;
      const goalIdx = gr * cols + gc;
      visited[startIdx] = 1;
      queue[tail++] = startIdx;

      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      let found = false;
      while (head < tail) {
        const cur = queue[head++];
        if (cur === goalIdx) { found = true; break; }
        const cc = cur % cols, cr = (cur / cols) | 0;
        for (let d = 0; d < 4; d++) {
          const nc = cc + dirs[d][0], nr = cr + dirs[d][1];
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
          const ni = nr * cols + nc;
          if (visited[ni] || blocked[ni]) continue;
          visited[ni] = 1;
          prev[ni] = cur;
          queue[tail++] = ni;
        }
      }

      if (!found) return null;

      const raw = [];
      let cur = goalIdx;
      while (cur !== -1 && cur !== startIdx) {
        raw.push({ x: toWx(cur % cols), y: toWy((cur / cols) | 0) });
        cur = prev[cur];
      }
      raw.reverse();
      // Keep corner turn points + exact destination
      const simplified = [];
      for (let i = 0; i < raw.length - 1; i++) {
        const p0 = i === 0 ? { x: toWx(sc), y: toWy(sr) } : raw[i - 1];
        const p1 = raw[i];
        const p2 = raw[i + 1];
        if ((p1.x - p0.x) !== (p2.x - p1.x) || (p1.y - p0.y) !== (p2.y - p1.y)) {
          simplified.push(p1);
        }
      }
      simplified.push({ x: tx, y: ty });
      return simplified;
    }

    // Physics & animation tick
    function update(dt) {
      if (followSelected && selectedKey) {
        const sel = actorMap.get(selectedKey);
        if (sel) { cam.targetX = sel.x; cam.targetY = sel.y; }
      }
      cam.x += (cam.targetX - cam.x) * Math.min(1, dt * 7);
      cam.y += (cam.targetY - cam.y) * Math.min(1, dt * 7);
      cam.zoom += (cam.targetZoom - cam.zoom) * Math.min(1, dt * 8);
      zoomLabel.textContent = Math.round(cam.zoom * 100) + '%';

      if (demoMode) {
        demoTimer -= dt;
        if (demoTimer <= 0) {
          triggerDemoThrow();
          demoTimer = 2.8 + Math.random() * 1.4;
        }
      }

      const actors = [...actorMap.values()];
      // Record start-of-frame position BEFORE both movement AND peer-to-peer collision resolution!
      for (const a of actors) {
        a._frameX = a.x;
        a._frameY = a.y;
      }

      for (const a of actors) {
        if (a.bubble) { a.bubble.ttl -= dt; if (a.bubble.ttl <= 0) a.bubble = null; }
        if (a.hitFlash > 0) a.hitFlash = Math.max(0, a.hitFlash - dt * 1.8);

        const z = a.zone;
        const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
        if (a.state === 'busy' || a.state === 'super' || a.state === 'sleep' || a.state === 'offline') {
          if (distHome > 6 && (!a.waypoints || a.waypoints.length === 0)) {
            const path = z ? planRoomPath(z, a.x, a.y, a.homeX, a.homeY, a) : null;
            a.waypoints = path || [{ x: a.homeX, y: a.homeY }];
          } else if (distHome <= 6) {
            a.x = a.homeX; a.y = a.homeY;
            a.tx = a.homeX; a.ty = a.homeY;
            a.waypoints = [];
            a.moving = false;
            a.stuckTime = 0;
            a.walkPhase += dt * (a.state === 'super' ? 22 : a.state === 'busy' ? 10 : 2.5);
            continue;
          }
        } else if (a.state === 'idle' && z) {
          if (!a.waypoints || a.waypoints.length === 0) {
            a.wanderWait -= dt;
            if (a.wanderWait <= 0) {
              // Pick a guaranteed reachable destination (never straight through a wall!)
              let chosen = null;
              for (let k = 0; k < 4; k++) {
                const dest = pickWalkablePoint(z, a.trust === 'external', a);
                const path = planRoomPath(z, a.x, a.y, dest.x, dest.y, a);
                if (path && path.length > 0) { chosen = path; break; }
              }
              if (chosen) {
                a.waypoints = chosen;
                a.wanderWait = 2.0 + Math.random() * 3.0;
              } else {
                a.wanderWait = 0.5;
              }
            }
          }
        }

        const wp = a.waypoints && a.waypoints.length > 0 ? a.waypoints[0] : null;
        if (wp) { a.tx = wp.x; a.ty = wp.y; }
        const dx = a.tx - a.x, dy = a.ty - a.y;
        const dist = Math.hypot(dx, dy);
        const speed = a.state === 'super' ? 175 : a.state === 'busy' ? 135 : 62;
        if (wp && dist > 6) {
          const step = Math.min(dist, speed * dt);
          a.x += (dx / dist) * step;
          a.y += (dy / dist) * step;
          resolveActorStaticCollisions(a);
          a.facing = dx >= 0 ? 1 : -1;
          a.walkPhase += dt * (a.state === 'idle' ? 7.5 : 13);
          a.moving = true;
        } else {
          if (a.waypoints && a.waypoints.length > 0) a.waypoints.shift();
          a.moving = Boolean(a.waypoints && a.waypoints.length > 0);
          a.walkPhase += dt * (a.state === 'super' ? 22 : a.state === 'busy' ? 10 : 2.5);
        }
      }

      // Hard solid Circle-vs-Circle + Circle-vs-Desk iterative collision solver (3 iterations):
      // Includes gentle right-hand passing tangent when two moving walkers meet head-on so they glide past!
      const minPairDist = ACTOR_RADIUS * 2 + 3; // 29px solid diameter (crisp non-overlapping body width)
      const isAnchored = (actor) => actor.state !== 'idle' && !actor.moving;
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
              // Right-hand perpendicular tangent for smooth passing without head-on deadlock
              const tx = -uy, ty = ux;
              const sidestep = iter === 0 && a.moving && b.moving ? 1.4 : 0;
              const aFixed = isAnchored(a);
              const bFixed = isAnchored(b);
              if (aFixed && !bFixed) {
                b.x += ux * overlap + tx * sidestep; b.y += uy * overlap + ty * sidestep;
              } else if (!aFixed && bFixed) {
                a.x -= ux * overlap + tx * sidestep; a.y -= uy * overlap + ty * sidestep;
              } else {
                const half = overlap * 0.5;
                a.x -= ux * half + tx * sidestep; a.y -= uy * half + ty * sidestep;
                b.x += ux * half + tx * sidestep; b.y += uy * half + ty * sidestep;
              }
            }
          }
        }
        for (const a of actors) resolveActorStaticCollisions(a);
      }

      // TRUE post-solver stall detector: measures net progress AFTER peer & desk push-out!
      // If an agent tried to move but made almost zero net progress for >0.55s, re-plan cleanly!
      for (const a of actors) {
        if (a.moving && a.waypoints && a.waypoints.length > 0) {
          const netMoved = Math.hypot(a.x - a._frameX, a.y - a._frameY);
          const expected = (a.state === 'idle' ? 62 : 135) * dt;
          if (netMoved < expected * 0.25) {
            a.stuckTime = (a.stuckTime || 0) + dt;
            if (a.stuckTime > 0.55) {
              a.stuckTime = 0;
              if (a.state === 'idle') {
                a.waypoints = [];
                a.wanderWait = 0.08;
              } else if (a.zone) {
                const replanned = planRoomPath(a.zone, a.x, a.y, a.homeX, a.homeY, a);
                a.waypoints = replanned || [{ x: a.homeX, y: a.homeY }];
              }
            }
          } else {
            a.stuckTime = 0;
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
        if (p.t < 0) continue; // staggered launch delay
        p.ex = p.to.x; p.ey = p.to.y - 24;
        const u = Math.min(1, p.t);
        const px = p.sx + (p.ex - p.sx) * u;
        const py = p.sy + (p.ey - p.sy) * u - Math.sin(u * Math.PI) * p.arc;
        p.cx = px; p.cy = py;
        p.trail.push({ x: px, y: py });
        if (p.trail.length > 16) p.trail.shift();

        if (p.t >= 1) {
          const target = p.to;
          if (target.state === 'sleep' || target.state === 'offline') {
            target.mailboxCount = (target.mailboxCount || 0) + 1;
            target.bubble = { text: '📬 弹进信筒(' + target.mailboxCount + ')', ttl: 2.8, kind: 'sleep' };
            spawnParticles(target.x + 20, target.y - 8, '#f43f5e', 10);
          } else {
            target.hitFlash = 1.0;
            spawnParticles(target.x, target.y - 26, p.kind === 'ask' ? '#38bdf8' : p.kind === 'dm' ? '#a855f7' : '#f59e0b', 14);
            target.bubble = {
              text: p.kind === 'ask' ? '📖 只读查资料' : p.kind === 'dm' ? '🔒 收到密信' : (target.state === 'super' ? '🔥 接住！处理中' : '⚡ 收到！'),
              ttl: 2.2, kind: p.kind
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
    }

    function rr(c, x, y, w, h, r) {
      c.beginPath();
      c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
      c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
      c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
      c.closePath();
    }

    function drawSatellites(pal, now) {
      for (const s of satellites) {
        // Glowing dashed bridge cable from satellite to room portal
        ctx.save();
        ctx.strokeStyle = s.paired ? '#38bdf8' : '#94a3b8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.lineDashOffset = -(now * 0.03);
        ctx.beginPath();
        ctx.moveTo(s.x + s.w / 2, s.y + s.h);
        ctx.quadraticCurveTo(s.x - 10, s.portalY - 40, s.portalX, s.portalY);
        ctx.stroke();
        ctx.restore();

        // Satellite island card
        ctx.fillStyle = pal.satFloor;
        rr(ctx, s.x, s.y, s.w, s.h, 10);
        ctx.fill();
        ctx.strokeStyle = s.paired ? pal.satBorder : '#64748b';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = pal.text;
        ctx.font = 'bold 11px ui-monospace, system-ui';
        ctx.fillText(s.label, s.x + 10, s.y + 22, s.w - 20);
        ctx.fillStyle = s.paired ? '#38bdf8' : '#94a3b8';
        ctx.font = '11px system-ui';
        ctx.fillText((s.paired ? '长期绑定机' : '外部机器') + ' · ' + s.count + ' 会话', s.x + 10, s.y + 40);
      }
    }

    function drawHostFrame(pal) {
      if (!hostFrame) return;
      const h = hostFrame;
      // Soft outer ground drop shadow
      ctx.fillStyle = mapTheme === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(30,41,59,0.14)';
      rr(ctx, h.x + 12, h.y + 14, h.w, h.h, 24); ctx.fill();

      // Local computer chassis floor (Level 1 container enclosing ALL rooms + courtyard!)
      ctx.fillStyle = pal.hostBg;
      rr(ctx, h.x, h.y, h.w, h.h, 24); ctx.fill();

      ctx.save();
      rr(ctx, h.x, h.y, h.w, h.h, 24); ctx.clip();

      // Top chassis header bar (like a macOS/desktop machine enclosure)
      ctx.fillStyle = pal.hostHeader;
      ctx.fillRect(h.x, h.y, h.w, 44);
      // Window traffic dots
      ctx.fillStyle = '#f87171'; ctx.beginPath(); ctx.arc(h.x + 22, h.y + 22, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(h.x + 39, h.y + 22, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#4ade80'; ctx.beginPath(); ctx.arc(h.x + 56, h.y + 22, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = pal.hostHeaderText;
      ctx.font = 'bold 14px ui-monospace, system-ui';
      ctx.fillText(h.title, h.x + 74, h.y + 27);

      // Subtle dashed courtyard divider below rooms for unjoined local solo desks
      if (h.yardY && h.yardY < h.y + h.h - 40) {
        ctx.strokeStyle = mapTheme === 'dark' ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.25)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 8]);
        ctx.beginPath(); ctx.moveTo(h.x + 26, h.yardY); ctx.lineTo(h.x + h.w - 26, h.yardY); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = mapTheme === 'dark' ? '#64748b' : '#64748b';
        ctx.font = 'bold 11px system-ui';
        ctx.fillText('🌿 本机自由漫游区（未入房会话 · 可在计算机内绕房间自由走动）', h.x + 30, h.yardY + 20);
      }

      // Draw courtyard desks for solo sessions directly on the host chassis floor (each 1-to-1 with owner nameplate!)
      const plaza = zones.find(z => z.kind === 'plaza');
      if (plaza && plaza.desks) {
        plaza.desks.forEach((d, idx) => {
          const dx = plaza.x + d.x - 36, dy = plaza.y + d.y - 14;
          const owner = d.ownerKey ? actorMap.get(d.ownerKey) : null;
          const isDockedWorking = Boolean(owner && !owner.moving && (owner.state === 'busy' || owner.state === 'super'));
          const isSelectedDesk = Boolean(owner && owner.key === selectedKey);
          ctx.fillStyle = mapTheme === 'dark' ? '#25324a' : '#a88c68';
          rr(ctx, dx + 26, dy + 30, 20, 12, 4); ctx.fill();
          ctx.fillStyle = pal.deskTop; ctx.fillRect(dx, dy, 72, 22);
          ctx.fillStyle = pal.deskSide; ctx.fillRect(dx, dy + 22, 72, 8);
          if (d.ownerColor) { ctx.fillStyle = d.ownerColor; ctx.fillRect(dx, dy + 22, 72, 3); }
          if (isSelectedDesk) { ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.strokeRect(dx - 2, dy - 12, 76, 44); }
          ctx.fillStyle = '#0f172a'; ctx.fillRect(dx + 20, dy - 10, 32, 20);
          ctx.fillStyle = isDockedWorking ? pal.monitorOn : pal.monitorOff;
          ctx.fillRect(dx + 23, dy - 7, 26, 14);
          ctx.fillStyle = '#334155'; ctx.fillRect(dx + 24, dy + 13, 24, 5);
          if (d.ownerLabel) {
            ctx.fillStyle = mapTheme === 'dark' ? 'rgba(226,232,240,0.68)' : 'rgba(30,41,59,0.72)';
            ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
            ctx.fillText(d.ownerLabel, dx + 36, dy - 14, 76); ctx.textAlign = 'left';
          }
        });
      }

      ctx.restore();

      // Thick double-border chassis outline so Level 1 (This Computer) vs Level 2 (Rooms) is crystal clear!
      ctx.strokeStyle = pal.hostBorder;
      ctx.lineWidth = 3.5;
      rr(ctx, h.x, h.y, h.w, h.h, 24); ctx.stroke();
      ctx.strokeStyle = mapTheme === 'dark' ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      rr(ctx, h.x + 5, h.y + 5, h.w - 10, h.h - 10, 20); ctx.stroke();
    }

    function drawZone(z, pal, now) {
      if (z.kind === 'plaza') return; // Drawn seamlessly inside drawHostFrame!
      ctx.fillStyle = mapTheme === 'dark' ? 'rgba(0,0,0,0.42)' : 'rgba(30,41,59,0.12)';
      rr(ctx, z.x + 8, z.y + 10, z.w, z.h, 14); ctx.fill();

      ctx.fillStyle = z.kind === 'plaza' ? pal.plazaFloor : pal.roomFloor;
      rr(ctx, z.x, z.y, z.w, z.h, 14); ctx.fill();

      ctx.save();
      rr(ctx, z.x, z.y, z.w, z.h, 14); ctx.clip();
      const tile = 32;
      ctx.fillStyle = z.kind === 'plaza' ? 'rgba(255,255,255,0.03)' : pal.roomTile;
      for (let gx = z.x; gx < z.x + z.w; gx += tile) {
        for (let gy = z.y + 34; gy < z.y + z.h; gy += tile) {
          if (((Math.floor((gx - z.x) / tile) + Math.floor((gy - z.y) / tile)) & 1) === 0) ctx.fillRect(gx, gy, tile, tile);
        }
      }

      ctx.fillStyle = z.kind === 'plaza' ? pal.plazaBorder : pal.roomHeader;
      ctx.fillRect(z.x, z.y, z.w, 34);
      ctx.fillStyle = pal.roomHeaderText;
      ctx.font = 'bold 13px ui-monospace, system-ui';
      ctx.fillText(z.title, z.x + 14, z.y + 22);

      if (z.visitorArea) {
        const va = z.visitorArea;
        ctx.fillStyle = pal.visitorFloor;
        rr(ctx, z.x + va.x, z.y + va.y, va.w, va.h, 8); ctx.fill();
        ctx.strokeStyle = pal.visitorLine; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = pal.visitorLine; ctx.font = 'bold 11px system-ui';
        ctx.fillText('🛡️ 外部访客接待区（只读问询）', z.x + va.x + 10, z.y + va.y + 18);
      }

      if (z.loungeArea && z.kind === 'room') {
        const la = z.loungeArea;
        ctx.fillStyle = mapTheme === 'dark' ? 'rgba(16,185,129,0.08)' : 'rgba(16,185,129,0.12)';
        rr(ctx, z.x + la.x, z.y + la.y, la.w, la.h, 8); ctx.fill();
        ctx.fillStyle = '#10b981'; ctx.font = 'bold 11px system-ui';
        ctx.fillText('☕ 休息茶水区', z.x + la.x + 10, z.y + la.y + 18);
        // Pixel coffee machine & potted plant
        const cmx = z.x + la.x + la.w - 30, cmy = z.y + la.y + 18;
        ctx.fillStyle = '#78350f'; ctx.fillRect(cmx, cmy, 18, 22);
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(cmx + 3, cmy + 4, 12, 6);
        ctx.fillStyle = '#ef4444'; ctx.fillRect(cmx + 12, cmy + 13, 3, 3);
        const plx = z.x + la.x + 12, ply = z.y + la.y + la.h - 26;
        ctx.fillStyle = '#b45309'; ctx.fillRect(plx, ply + 10, 12, 10);
        ctx.fillStyle = '#16a34a'; ctx.fillRect(plx - 2, ply + 2, 16, 9);
        ctx.fillStyle = '#22c55e'; ctx.fillRect(plx + 2, ply - 3, 8, 7);
      }

      if (z.portal) {
        const px = z.x + z.portal.x, py = z.y + z.portal.y;
        const flash = portalFlashes.get(z.id) || 0;
        const pulse = 0.65 + Math.sin(now * 0.004) * 0.35;
        ctx.fillStyle = 'rgba(56,189,248,' + Math.min(0.85, 0.24 * pulse + flash * 0.6) + ')';
        ctx.beginPath(); ctx.ellipse(px, py, 11 + flash * 5, 24 + flash * 6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = flash > 0.1 ? '#facc15' : '#38bdf8';
        ctx.lineWidth = 2 + flash * 2; ctx.stroke();
      }

      z.desks.forEach((d, idx) => {
        const dx = z.x + d.x - 36, dy = z.y + d.y - 14;
        // Strict 1-to-1 owner lookup: desk ONLY lights up for its OWN assigned peer docked in front of it!
        const owner = d.ownerKey ? actorMap.get(d.ownerKey) : null;
        const occupant = owner && !owner.moving && (owner.state === 'busy' || owner.state === 'super') ? owner : null;
        const isSelectedDesk = Boolean(owner && owner.key === selectedKey);
        // Subtle chair tucked in front of each desk
        ctx.fillStyle = mapTheme === 'dark' ? '#25324a' : '#a88c68';
        rr(ctx, dx + 26, dy + 30, 20, 12, 4); ctx.fill();
        ctx.fillStyle = pal.deskTop; ctx.fillRect(dx, dy, 72, 22);
        ctx.fillStyle = pal.deskSide; ctx.fillRect(dx, dy + 22, 72, 8);
        // Engine-colored front trim stripe matching this desk's owner
        if (d.ownerColor) { ctx.fillStyle = d.ownerColor; ctx.fillRect(dx, dy + 22, 72, 3); }
        if (isSelectedDesk) { ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.strokeRect(dx - 2, dy - 12, 76, 44); }
        ctx.fillStyle = '#0f172a'; ctx.fillRect(dx + 20, dy - 10, 32, 20);
        ctx.fillStyle = occupant ? (occupant.state === 'super' ? pal.monitorHot : pal.monitorOn) : pal.monitorOff;
        ctx.fillRect(dx + 23, dy - 7, 26, 14);
        if (occupant) {
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          const off = Math.floor(now * (occupant.state === 'super' ? 0.018 : 0.006)) % 6;
          for (let ln = 0; ln < 3; ln++) ctx.fillRect(dx + 25, dy - 5 + ln * 4, 8 + ((idx * 7 + ln * 5 + off) % 14), 2);
          if (occupant.state === 'super') {
            ctx.fillStyle = '#fef3c7'; ctx.fillRect(dx + 56, dy + 2, 12, 14);
            ctx.fillStyle = '#fde68a'; ctx.fillRect(dx + 58, dy - 2, 12, 14);
          }
        }
        ctx.fillStyle = '#334155'; ctx.fillRect(dx + 24, dy + 13, 24, 5);
        // Permanent 1-to-1 desk nameplate above monitor so you always know whose workstation it is!
        if (d.ownerLabel) {
          ctx.fillStyle = mapTheme === 'dark' ? 'rgba(226,232,240,0.68)' : 'rgba(30,41,59,0.72)';
          ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
          ctx.fillText(d.ownerLabel, dx + 36, dy - 14, 76); ctx.textAlign = 'left';
        }
      });

      ctx.restore();
      const isFocusedRoom = focusedRoomId === z.id;
      ctx.strokeStyle = isFocusedRoom ? '#38bdf8' : pal.roomBorder;
      ctx.lineWidth = isFocusedRoom ? 4 : 3;
      rr(ctx, z.x, z.y, z.w, z.h, 14); ctx.stroke();
      if (isFocusedRoom) {
        ctx.strokeStyle = 'rgba(56,189,248,0.28)';
        ctx.lineWidth = 8;
        rr(ctx, z.x - 2, z.y - 2, z.w + 4, z.h + 4, 16); ctx.stroke();
      }
      // Dim non-focused rooms gently when user has clicked into a specific room
      if (focusedRoomId && !isFocusedRoom) {
        ctx.fillStyle = mapTheme === 'dark' ? 'rgba(9,14,26,0.45)' : 'rgba(202,219,192,0.38)';
        rr(ctx, z.x, z.y, z.w, z.h, 14); ctx.fill();
      }
    }

    function drawAgent(a, pal, now) {
      const col = AGENT_COLORS[a.engine] || AGENT_COLORS.unknown;
      const x = Math.round(a.x), y = Math.round(a.y);
      const isSelected = a.key === selectedKey;
      const bob = a.moving ? Math.abs(Math.sin(a.walkPhase)) * 3.5 : (a.state === 'super' ? Math.sin(a.walkPhase) * 1.6 : Math.sin(now * 0.003 + a.hash) * 0.8);
      const outline = mapTheme === 'dark' ? '#090d16' : '#1e293b';

      ctx.save();
      if (a.relayed) ctx.globalAlpha = 0.62;
      if (a.state === 'offline') ctx.globalAlpha = 0.42;

      // Ground status & selection rings
      if (a.state === 'super') {
        ctx.strokeStyle = 'rgba(249,115,22,' + (0.55 + Math.sin(now * 0.01) * 0.35) + ')';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.ellipse(x, y + 7, 23 + Math.sin(now * 0.012) * 3, 10, 0, 0, Math.PI * 2); ctx.stroke();
      }
      if (a.trust === 'paired') {
        ctx.strokeStyle = 'rgba(56,189,248,0.85)'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.ellipse(x, y + 7, 20, 8.5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      if (isSelected) {
        ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.ellipse(x, y + 7, 24, 11, 0, 0, Math.PI * 2); ctx.stroke();
      }

      // Soft contact shadow
      ctx.fillStyle = 'rgba(0,0,0,0.30)';
      ctx.beginPath(); ctx.ellipse(x, y + 7, 13, 5, 0, 0, Math.PI * 2); ctx.fill();

      // Sleeping mailbox beside unwakeable peer
      if (a.state === 'sleep') {
        const mx = x + 21, my = y - 10;
        ctx.fillStyle = '#475569'; ctx.fillRect(mx + 4, my + 8, 3, 10);
        ctx.fillStyle = '#e11d48'; rr(ctx, mx, my, 13, 9, 2); ctx.fill();
        ctx.strokeStyle = outline; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#fecdd3'; ctx.fillRect(mx + 2, my + 2, 9, 2);
        if ((a.mailboxCount || 0) > 0) {
          ctx.fillStyle = '#f43f5e'; ctx.beginPath(); ctx.arc(mx + 13, my, 6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = 'bold 9px monospace'; ctx.textAlign = 'center';
          ctx.fillText(String(a.mailboxCount), mx + 13, my + 3); ctx.textAlign = 'left';
        }
      }

      // Cute stubby shoes & animated legs with crisp dark outline
      const legSwing = a.moving ? Math.sin(a.walkPhase) * 4.5 : 0;
      const drawFoot = (fx, fy) => {
        ctx.fillStyle = outline; rr(ctx, fx - 1, fy - 1, 7, 8, 3); ctx.fill();
        ctx.fillStyle = '#334155'; rr(ctx, fx, fy, 5, 6, 2); ctx.fill();
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(fx + 1, fy + 4, 3, 1.5);
      };
      drawFoot(x - 7, Math.round(y - 1 + legSwing * 0.5));
      drawFoot(x + 2, Math.round(y - 1 - legSwing * 0.5));

      // Rounded chibi torso / hoodie with outline, collar highlight, & per-peer badge
      const by = Math.round(y - 17 - bob);
      const personalAccent = ACCENT_PALETTES[a.hash % ACCENT_PALETTES.length];
      const personalHair = HAIR_PALETTES[(a.hash >> 2) % HAIR_PALETTES.length];
      const hairStyle = (a.hash >> 5) % 4;
      const armShift = a.state === 'super'
        ? Math.sin(a.walkPhase * 1.8) * 4
        : a.state === 'busy'
          ? Math.sin(a.walkPhase) * 2.2
          : a.moving ? Math.sin(a.walkPhase) * 3.5 : 0;

      // Arms behind/beside body with rounded mittens
      const drawArm = (ax, ay, fill) => {
        ctx.fillStyle = outline; rr(ctx, ax - 1, ay - 1, 7, 11, 3); ctx.fill();
        ctx.fillStyle = fill; rr(ctx, ax, ay, 5, 9, 2.5); ctx.fill();
        ctx.fillStyle = '#fde6c4'; ctx.fillRect(ax + 1, ay + 6, 3, 2.5);
      };
      const armCol = a.trust === 'external' ? '#334155' : col.body;
      drawArm(x - 14, Math.round(by + 2 + armShift), armCol);
      drawArm(x + 9, Math.round(by + 2 - armShift), armCol);

      if (a.state === 'super' && !a.moving) {
        ctx.fillStyle = 'rgba(251,146,60,0.45)';
        rr(ctx, x - 17, by - 1 - armShift, 5, 8, 2); ctx.fill();
        rr(ctx, x + 12, by - 1 + armShift, 5, 8, 2); ctx.fill();
      }

      // Body shell + outline
      ctx.fillStyle = outline;
      rr(ctx, x - 11, by - 1, 22, 18, 6); ctx.fill();
      if (a.trust === 'external') {
        ctx.fillStyle = '#334155'; rr(ctx, x - 10, by, 20, 16, 5); ctx.fill();
        ctx.fillStyle = '#1e293b'; ctx.fillRect(x - 2, by + 2, 4, 14); // trench coat lapel
        ctx.fillStyle = '#38bdf8'; rr(ctx, x - 7, by + 5, 14, 5, 2); ctx.fill(); // VISITOR tag
      } else {
        ctx.fillStyle = col.body; rr(ctx, x - 10, by, 20, 16, 5); ctx.fill();
        // Top highlight + hoodie belly pocket + scarf accent
        ctx.fillStyle = 'rgba(255,255,255,0.18)'; rr(ctx, x - 8, by + 1, 16, 4, 2); ctx.fill();
        ctx.fillStyle = personalAccent; rr(ctx, x - 6, by + 2, 12, 3, 1.5); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.16)'; rr(ctx, x - 6, by + 9, 12, 5, 2); ctx.fill();
        // Engine chest badge dot
        ctx.fillStyle = col.trim; ctx.fillRect(x - 2, by + 6, 4, 2);
      }

      // Idle coffee cup with rising tiny steam
      if (a.state === 'idle' && !a.moving && a.trust !== 'external') {
        ctx.fillStyle = outline; rr(ctx, x + 12, by + 4, 8, 8, 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; rr(ctx, x + 13, by + 5, 6, 6, 1.5); ctx.fill();
        ctx.fillStyle = '#78350f'; ctx.fillRect(x + 14, by + 5, 4, 2);
        const stOff = (now * 0.015) % 5;
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.fillRect(x + 15, by + 1 - stOff, 1.5, 2.5);
      }

      // Big expressive Chibi head (with crisp outline, blink, blush, & engine signature!)
      const hy = Math.round(a.state === 'sleep' ? by - 11 : by - 18);
      const blink = ((Math.floor(now / 150) + a.hash) % 34) === 0;
      if (a.engine === 'unknown') {
        // Adorable pixel cardboard robot box head
        ctx.fillStyle = outline; rr(ctx, x - 12, hy - 1, 24, 20, 4); ctx.fill();
        ctx.fillStyle = '#d6b384'; rr(ctx, x - 11, hy, 22, 18, 3); ctx.fill();
        ctx.fillStyle = '#b98f5c'; ctx.fillRect(x - 11, hy, 22, 4);
        ctx.fillStyle = '#1e293b'; rr(ctx, x - 8, hy + 5, 16, 10, 2); ctx.fill();
        ctx.fillStyle = '#38bdf8'; ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center';
        ctx.fillText('?', x, hy + 13); ctx.textAlign = 'left';
      } else {
        // Antigravity subtle floating cyan halo behind head
        if (a.engine === 'agy' && a.trust !== 'external') {
          ctx.strokeStyle = 'rgba(129,140,248,0.65)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.ellipse(x, hy - 2, 12, 3.5, 0, 0, Math.PI * 2); ctx.stroke();
        }
        // Head outline + warm skin
        ctx.fillStyle = outline; rr(ctx, x - 11, hy - 1, 22, 20, 7); ctx.fill();
        ctx.fillStyle = '#ffe5c8'; rr(ctx, x - 10, hy, 20, 18, 6); ctx.fill();
        // Ear nubs
        ctx.fillStyle = '#f8d2aa';
        ctx.fillRect(x - 11, hy + 8, 2, 4); ctx.fillRect(x + 9, hy + 8, 2, 4);

        // Hair / Visitor Hood
        ctx.fillStyle = a.trust === 'external' ? '#1e293b' : personalHair;
        rr(ctx, x - 11, hy - 2, 22, 8, 5); ctx.fill();
        if (a.trust === 'external') {
          ctx.fillRect(x - 11, hy + 2, 3.5, 13); ctx.fillRect(x + 7.5, hy + 2, 3.5, 13);
        } else if (hairStyle === 1) {
          ctx.fillRect(x - 10, hy + 4, 5, 4); // side bangs
        } else if (hairStyle === 2) {
          ctx.fillRect(x - 5, hy - 5, 4, 4); ctx.fillRect(x + 1, hy - 4, 4, 3); // energetic tuft
        } else if (hairStyle === 3) {
          ctx.fillRect(x - 11, hy + 3, 3, 9); ctx.fillRect(x + 8, hy + 3, 3, 9); // bob cut
        }
        // Hair specular shine
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x - 6, hy, 6, 2);

        // Expressive eyes + rosy cheeks + mouth
        const ex = a.facing > 0 ? 1 : -1;
        if (a.state === 'sleep' || a.state === 'offline' || blink) {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(x - 6, hy + 10, 4.5, 1.5);
          ctx.fillRect(x + 1.5, hy + 10, 4.5, 1.5);
          if (a.state === 'sleep') {
            // Sleep bubble / tiny "o" mouth
            ctx.fillStyle = '#93c5fd';
            ctx.beginPath(); ctx.arc(x + 2, hy + 14, 2.2 + Math.sin(now * 0.005) * 0.7, 0, Math.PI * 2); ctx.fill();
          }
        } else {
          // Big shiny pixel eyes
          ctx.fillStyle = '#0f172a';
          rr(ctx, x - 6 + ex * 0.6, hy + 7.5, 3.5, 4.5, 1.2); ctx.fill();
          rr(ctx, x + 2.5 + ex * 0.6, hy + 7.5, 3.5, 4.5, 1.2); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x - 5.2 + ex * 0.6, hy + 8.2, 1.4, 1.5);
          ctx.fillRect(x + 3.3 + ex * 0.6, hy + 8.2, 1.4, 1.5);
          // Focused brow when busy/super
          if (a.state === 'busy' || a.state === 'super') {
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(x - 6.5, hy + 6.5, 4, 1.2);
            ctx.fillRect(x + 2.5, hy + 6.5, 4, 1.2);
          }
          // Rosy cheeks (brighter when super-busy!)
          ctx.fillStyle = a.state === 'super' ? 'rgba(239,68,68,0.65)' : 'rgba(244,114,182,0.42)';
          ctx.fillRect(x - 8, hy + 12, 3, 2);
          ctx.fillRect(x + 5, hy + 12, 3, 2);
          // Tiny smile when idle
          if (a.state === 'idle') {
            ctx.fillStyle = '#9a3412';
            ctx.fillRect(x - 1.5, hy + 13.5, 3, 1.3);
          }
        }
      }

      // Role Props on head
      if (a.prop === 'crown') {
        ctx.fillStyle = outline; ctx.fillRect(x - 7, hy - 8, 14, 6);
        ctx.fillStyle = '#facc15'; ctx.fillRect(x - 6, hy - 7, 12, 5);
        ctx.fillRect(x - 6, hy - 10, 3, 3); ctx.fillRect(x - 1.5, hy - 11, 3, 4); ctx.fillRect(x + 3, hy - 10, 3, 3);
      } else if (a.prop === 'beret') {
        ctx.fillStyle = outline; rr(ctx, x - 11, hy - 7, 20, 7, 3); ctx.fill();
        ctx.fillStyle = '#ec4899'; rr(ctx, x - 10, hy - 6, 18, 5, 2.5); ctx.fill();
        ctx.fillRect(x - 3, hy - 8, 4, 2);
      } else if (a.prop === 'headset') {
        ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(x, hy + 5, 11.5, Math.PI, 0); ctx.stroke();
        ctx.fillStyle = '#0284c7'; rr(ctx, x - 13, hy + 4, 3.5, 7, 1.5); ctx.fill(); rr(ctx, x + 9.5, hy + 4, 3.5, 7, 1.5); ctx.fill();
      } else if (a.prop === 'helmet') {
        ctx.fillStyle = outline; rr(ctx, x - 11, hy - 6, 22, 8, 4); ctx.fill();
        ctx.fillStyle = '#f59e0b'; rr(ctx, x - 10, hy - 5, 20, 6, 3); ctx.fill();
        ctx.fillRect(x - 12, hy, 24, 2);
      } else if (a.prop === 'magnifier') {
        ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.6;
        ctx.strokeRect(x - 7, hy + 6.5, 5.5, 5); ctx.strokeRect(x + 1.5, hy + 6.5, 5.5, 5);
        ctx.beginPath(); ctx.moveTo(x - 1.5, hy + 9); ctx.lineTo(x + 1.5, hy + 9); ctx.stroke();
      }

      if (a.state === 'super') {
        const fy = hy - 16 - Math.abs(Math.sin(now * 0.012)) * 4;
        ctx.font = '13px system-ui'; ctx.textAlign = 'center';
        ctx.fillText('🔥', x - 9, fy); ctx.fillText('💦', x + 10, fy + 2); ctx.textAlign = 'left';
      } else if (a.state === 'sleep') {
        const zOff = (now * 0.025) % 18;
        ctx.fillStyle = '#94a3b8'; ctx.font = 'bold 11px monospace';
        ctx.fillText('Z', x + 10, hy - 4 - zOff * 0.6);
        ctx.font = 'bold 9px monospace'; ctx.fillText('z', x + 17, hy - 11 - zOff * 0.8);
      } else if (a.relayed) {
        ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.fillText('📡', x, hy - 12); ctx.textAlign = 'left';
      }

      ctx.restore();
      a._hy = hy;
    }

    // Separate top overlay pass: non-overlapping LOD nameplates & speech bubbles!
    function drawNameplatesAndBubbles(actors, pal) {
      const placedBoxes = [];
      const compactLod = cam.zoom < 0.72;
      const detailedLod = cam.zoom >= 1.15;

      // Prioritize selected actor first so its label is never bumped
      const ordered = [...actors].sort((a, b) => (a.key === selectedKey ? -1 : b.key === selectedKey ? 1 : a.y - b.y));
      for (const a of ordered) {
        const x = Math.round(a.x), y = Math.round(a.y);
        const hy = a._hy ?? (y - 32);
        const isSelected = a.key === selectedKey;
        const dot = a.state === 'super' ? '🔥' : a.state === 'busy' ? '🟡' : a.state === 'sleep' ? '💤' : a.state === 'offline' ? '⚫' : '🟢';
        const shortName = compactLod && !isSelected
          ? (a.name.length > 10 ? a.name.slice(0, 9) + '…' : a.name)
          : a.name;
        const label = dot + ' ' + shortName + (a.trust === 'paired' && a.machine ? ' 🔗' : '');
        ctx.font = 'bold 11px system-ui';
        const pw = Math.min(compactLod && !isSelected ? 105 : 175, ctx.measureText(label).width + 12);
        const ph = 18;
        let lx = x - pw / 2;
        let ly = y + 11;

        // Avoid overlapping any already-placed nameplate pill (shift vertically up to 2 steps)
        for (let bump = 0; bump < 3; bump++) {
          const hit = placedBoxes.some(b => !(lx + pw + 3 < b.x || lx - 3 > b.x + b.w || ly + ph + 2 < b.y || ly - 2 > b.y + b.h));
          if (!hit) break;
          ly += ph + 3;
        }
        placedBoxes.push({ x: lx, y: ly, w: pw, h: ph });

        ctx.fillStyle = pal.pillBg;
        rr(ctx, lx, ly, pw, ph, 6); ctx.fill();
        ctx.strokeStyle = isSelected ? '#facc15' : (a.state === 'super' ? '#f97316' : a.state === 'sleep' ? '#f43f5e' : pal.pillBorder);
        ctx.lineWidth = isSelected ? 1.5 : 1; ctx.stroke();
        ctx.fillStyle = pal.text; ctx.textAlign = 'center';
        ctx.fillText(label, lx + pw / 2, ly + 13, pw - 8);

        // Zoomed-in LOD (>=115%): show subtle role / live task sub-tag underneath
        if (detailedLod && (a.state === 'busy' || a.state === 'super' || isSelected) && a.task) {
          const sub = a.task.slice(0, 22);
          ctx.font = '10px system-ui';
          const sw = Math.min(170, ctx.measureText(sub).width + 10);
          ctx.fillStyle = mapTheme === 'dark' ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.82)';
          rr(ctx, x - sw / 2, ly + ph + 2, sw, 15, 4); ctx.fill();
          ctx.fillStyle = mapTheme === 'dark' ? '#94a3b8' : '#475569';
          ctx.fillText(sub, x, ly + ph + 13, sw - 6);
        }
        ctx.textAlign = 'left';

        if (a.bubble) {
          ctx.font = '11px system-ui';
          const bw = Math.min(200, ctx.measureText(a.bubble.text).width + 16);
          const bx = x - bw / 2, bby = hy - 38;
          ctx.fillStyle = mapTheme === 'dark' ? 'rgba(15,23,42,0.95)' : 'rgba(255,255,255,0.96)';
          rr(ctx, bx, bby, bw, 22, 7); ctx.fill();
          ctx.strokeStyle = a.bubble.kind === 'ask' ? '#38bdf8' : a.bubble.kind === 'dm' ? '#a855f7' : a.bubble.kind === 'sleep' ? '#f43f5e' : '#f59e0b';
          ctx.lineWidth = 1.5; ctx.stroke();
          ctx.fillStyle = pal.text; ctx.textAlign = 'center';
          ctx.fillText(a.bubble.text, x, bby + 15, bw - 10); ctx.textAlign = 'left';
        }
      }
    }

    function drawProjectiles() {
      for (const p of projectiles) {
        if (p.t < 0) continue;
        const color = p.kind === 'ask' ? '#38bdf8' : p.kind === 'dm' ? '#a855f7' : '#f59e0b';
        if (p.trail.length > 1) {
          ctx.beginPath(); ctx.moveTo(p.trail[0].x, p.trail[0].y);
          for (let i = 1; i < p.trail.length; i++) ctx.lineTo(p.trail[i].x, p.trail[i].y);
          ctx.strokeStyle = color; ctx.lineWidth = p.kind === 'dm' ? 2 : 3;
          if (p.kind === 'dm') ctx.setLineDash([5, 4]);
          ctx.stroke(); ctx.setLineDash([]);
        }
        const px = p.cx ?? p.sx, py = p.cy ?? p.sy;
        ctx.save(); ctx.translate(px, py);
        if (p.kind === 'task') {
          ctx.rotate(Math.atan2(p.ey - p.sy, p.ex - p.sx));
          ctx.fillStyle = '#fef3c7'; ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-9, -7); ctx.lineTo(-5, 0); ctx.lineTo(-9, 7); ctx.closePath();
          ctx.fill(); ctx.stroke();
        } else {
          ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
          ctx.fillText(p.kind === 'ask' ? '?' : '🔒', 0, 4);
        }
        ctx.restore();
      }
    }

    function worldBounds() {
      if (!hostFrame && zones.length === 0) return { minX: -500, maxX: 500, minY: -350, maxY: 350 };
      let minX = hostFrame ? hostFrame.x - 50 : Infinity;
      let maxX = hostFrame ? hostFrame.x + hostFrame.w + 50 : -Infinity;
      let minY = hostFrame ? hostFrame.y - (satellites.length > 0 ? 125 : 45) : Infinity;
      let maxY = hostFrame ? hostFrame.y + hostFrame.h + 50 : -Infinity;
      for (const z of zones) {
        minX = Math.min(minX, z.x - 40); maxX = Math.max(maxX, z.x + z.w + 40);
        minY = Math.min(minY, z.y - 40); maxY = Math.max(maxY, z.y + z.h + 40);
      }
      return { minX, maxX, minY, maxY };
    }

    function drawMinimap(pal) {
      const mw = mini.width, mh = mini.height;
      mctx.clearRect(0, 0, mw, mh);
      mctx.fillStyle = pal.bg; mctx.fillRect(0, 0, mw, mh);
      const b = worldBounds();
      const sx = mw / Math.max(1, b.maxX - b.minX), sy = mh / Math.max(1, b.maxY - b.minY);
      const mx = wx => (wx - b.minX) * sx, my = wy => (wy - b.minY) * sy;
      if (hostFrame) {
        mctx.fillStyle = pal.hostBg;
        mctx.strokeStyle = pal.hostBorder;
        mctx.fillRect(mx(hostFrame.x), my(hostFrame.y), hostFrame.w * sx, hostFrame.h * sy);
        mctx.strokeRect(mx(hostFrame.x), my(hostFrame.y), hostFrame.w * sx, hostFrame.h * sy);
      }
      for (const z of zones) {
        if (z.kind === 'plaza') continue;
        mctx.fillStyle = pal.roomFloor;
        mctx.strokeStyle = pal.roomBorder;
        mctx.fillRect(mx(z.x), my(z.y), z.w * sx, z.h * sy);
        mctx.strokeRect(mx(z.x), my(z.y), z.w * sx, z.h * sy);
      }
      for (const a of actorMap.values()) {
        mctx.fillStyle = a.state === 'super' ? '#f97316' : a.state === 'sleep' ? '#f43f5e' : (AGENT_COLORS[a.engine]?.body || '#94a3b8');
        mctx.fillRect(mx(a.x) - 2, my(a.y) - 2, 4, 4);
      }
      const vw = canvas.width / cam.zoom, vh = canvas.height / cam.zoom;
      mctx.strokeStyle = '#facc15'; mctx.lineWidth = 1.5;
      mctx.strokeRect(mx(cam.x - vw / 2), my(cam.y - vh / 2), vw * sx, vh * sy);
    }

    function draw(now) {
      const pal = PALETTES[mapTheme];
      ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const step = 64;
      const left = cam.x - canvas.width / (2 * cam.zoom) - step;
      const right = cam.x + canvas.width / (2 * cam.zoom) + step;
      const top = cam.y - canvas.height / (2 * cam.zoom) - step;
      const bottom = cam.y + canvas.height / (2 * cam.zoom) + step;
      ctx.strokeStyle = pal.grid; ctx.lineWidth = 1; ctx.beginPath();
      for (let gx = Math.floor(left / step) * step; gx < right; gx += step) { ctx.moveTo(gx, top); ctx.lineTo(gx, bottom); }
      for (let gy = Math.floor(top / step) * step; gy < bottom; gy += step) { ctx.moveTo(left, gy); ctx.lineTo(right, gy); }
      ctx.stroke();

      drawHostFrame(pal);
      drawSatellites(pal, now);
      for (const z of zones) drawZone(z, pal, now);
      for (const r of rings) {
        ctx.strokeStyle = 'rgba(16,185,129,' + r.alpha + ')'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
      }

      // Subtle dashed relay link from any 1-hop relayed peer to an online local peer in the same room
      const sorted = [...actorMap.values()].sort((a, b) => a.y - b.y);
      for (const a of sorted) {
        if (!a.relayed) continue;
        const relayHost = sorted.find(b => b.roomId === a.roomId && b !== a && b.connected && b.local);
        if (relayHost) {
          ctx.save();
          ctx.strokeStyle = 'rgba(56,189,248,0.45)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.lineDashOffset = -(now * 0.025);
          ctx.beginPath(); ctx.moveTo(relayHost.x, relayHost.y - 12); ctx.lineTo(a.x, a.y - 12); ctx.stroke();
          ctx.restore();
        }
      }
      for (const a of sorted) drawAgent(a, pal, now);
      drawProjectiles();
      drawNameplatesAndBubbles(sorted, pal);
      for (const pt of particles) {
        ctx.globalAlpha = Math.max(0, pt.life / 0.85);
        ctx.fillStyle = pt.color; ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      drawMinimap(pal);
    }

    function focusAll() {
      followSelected = false;
      focusedRoomId = null;
      syncRoomTabActive();
      const b = worldBounds();
      cam.targetX = (b.minX + b.maxX) / 2;
      cam.targetY = (b.minY + b.maxY) / 2;
      const zx = (canvas.width - 40) / Math.max(300, b.maxX - b.minX);
      const zy = (canvas.height - 40) / Math.max(300, b.maxY - b.minY);
      cam.targetZoom = Math.max(0.42, Math.min(1.15, Math.min(zx, zy)));
    }

    function syncRoomTabActive() {
      for (const btn of roomTabsEl.querySelectorAll('button')) {
        btn.classList.toggle('active', Boolean(focusedRoomId && btn.dataset.roomId === focusedRoomId));
      }
    }

    function focusZone(id, zoom) {
      followSelected = false;
      if (id === 'plaza' && hostFrame) {
        focusedRoomId = null;
        syncRoomTabActive();
        cam.targetX = hostFrame.x + hostFrame.w / 2;
        cam.targetY = hostFrame.yardY + hostFrame.yardH / 2;
        cam.targetZoom = 0.92;
        return;
      }
      const z = zones.find(x => x.id === id);
      if (!z) return;
      focusedRoomId = z.id;
      syncRoomTabActive();
      cam.targetX = z.x + z.w / 2;
      cam.targetY = z.y + z.h / 2;
      if (typeof zoom === 'number') {
        cam.targetZoom = zoom;
      } else {
        const zx = (canvas.width - 90) / Math.max(280, z.w);
        const zy = (canvas.height - 90) / Math.max(280, z.h);
        cam.targetZoom = Math.max(0.75, Math.min(1.35, Math.min(zx, zy)));
      }
    }

    function resize() {
      const rect = stageWrap.getBoundingClientRect();
      canvas.width = Math.max(300, Math.floor(rect.width));
      canvas.height = Math.max(240, Math.floor(rect.height));
    }
    window.addEventListener('resize', resize);
    resize();

    canvas.addEventListener('mousedown', (e) => {
      dragging = true; dragMoved = false;
      dragStart = { x: e.clientX, y: e.clientY, cx: cam.targetX, cy: cam.targetY };
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
      if (Math.hypot(dx, dy) > 4) { dragMoved = true; followSelected = false; }
      cam.targetX = dragStart.cx - dx / cam.zoom;
      cam.targetY = dragStart.cy - dy / cam.zoom;
    });
    window.addEventListener('mouseup', (e) => {
      if (!dragging) return;
      dragging = false;
      if (!dragMoved) {
        const rect = canvas.getBoundingClientRect();
        const wx = (e.clientX - rect.left - canvas.width / 2) / cam.zoom + cam.x;
        const wy = (e.clientY - rect.top - canvas.height / 2) / cam.zoom + cam.y;

        // 1. First check if user clicked an agent directly
        let hitActor = null;
        for (const a of actorMap.values()) {
          if (Math.hypot(a.x - wx, (a.y - 14) - wy) < 26) {
            hitActor = a; break;
          }
        }
        if (hitActor) {
          selectedKey = hitActor.key;
          if (hitActor.roomId && hitActor.roomId !== 'plaza' && focusedRoomId !== hitActor.roomId) {
            focusZone(hitActor.roomId);
          }
          renderInspector();
          return;
        }

        // 2. Otherwise check if user clicked inside a room -> focus that room directly (WYSIWYG)!
        const hitRoom = zones.find(z => z.kind === 'room' && wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h);
        if (hitRoom) {
          focusZone(hitRoom.id);
          return;
        }

        // 3. Clicked blank background / outside rooms -> release room focus & zoom back to full overview!
        selectedKey = null;
        renderInspector();
        if (focusedRoomId !== null) {
          focusAll();
        }
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (focusedRoomId !== null || selectedKey !== null)) {
        selectedKey = null;
        renderInspector();
        focusAll();
      }
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.targetZoom = Math.max(0.35, Math.min(2.2, cam.targetZoom * (e.deltaY < 0 ? 1.12 : 0.89)));
    }, { passive: false });

    mini.addEventListener('click', (e) => {
      const rect = mini.getBoundingClientRect();
      const b = worldBounds();
      followSelected = false;
      cam.targetX = b.minX + ((e.clientX - rect.left) / mini.width) * (b.maxX - b.minX);
      cam.targetY = b.minY + ((e.clientY - rect.top) / mini.height) * (b.maxY - b.minY);
    });

    document.getElementById('btnFocusAll').onclick = focusAll;
    document.getElementById('btnFocusPlaza').onclick = () => focusZone('plaza', 0.95);
    document.getElementById('btnHideStale').onclick = (e) => {
      hideStaleRooms = !hideStaleRooms;
      e.target.classList.toggle('active', hideStaleRooms);
      if (lastSnapshot) {
        initialFramed = false;
        layoutWorld(lastSnapshot);
      }
    };
    document.getElementById('btnZoomIn').onclick = () => { cam.targetZoom = Math.min(2.2, cam.targetZoom * 1.18); };
    document.getElementById('btnZoomOut').onclick = () => { cam.targetZoom = Math.max(0.35, cam.targetZoom * 0.85); };
    document.getElementById('btnTheme').onclick = () => {
      mapTheme = mapTheme === 'dark' ? 'warm' : 'dark';
      document.body.classList.toggle('warm', mapTheme === 'warm');
    };
    btnFollow.onclick = () => { followSelected = !followSelected; renderInspector(); };
    btnDemoThrow.onclick = triggerDemoThrow;
    btnMode.onclick = () => {
      demoMode = !demoMode;
      actorMap.clear(); seenThrowIds.clear(); projectiles.length = 0; initialFramed = false;
      btnMode.textContent = demoMode ? '🎮 演示模式' : '📡 实时本机';
      btnDemoThrow.style.display = demoMode ? 'inline-block' : 'none';
      if (demoMode) {
        if (evtSource) { evtSource.close(); evtSource = null; }
        connDot.classList.remove('offline');
        connLabel.textContent = '演示模式（假数据）';
        loadDemoSnapshot();
        demoTimer = 0.8;
      } else {
        connectLive();
      }
    };

    let last = performance.now();
    function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      update(dt);
      draw(now);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    connectLive();
  })();
  </script>
</body>
</html>`;
}
