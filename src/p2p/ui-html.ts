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
    .stage { flex: 1; min-width: 0; position: relative; overflow: hidden; cursor: default; }
    .stage.free-cam { cursor: grab; }
    .stage.free-cam:active { cursor: grabbing; }
    .stage.pointer { cursor: pointer; }
    canvas#world { width: 100%; height: 100%; display: block; }
    .hud-bottom-left { position: absolute; left: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-start; gap: 7px; z-index: 14; pointer-events: none; max-width: min(370px, calc(100% - 230px)); }
    .hud-bottom-left > * { pointer-events: auto; }
    .legend-pop { display: none; flex-direction: column; gap: 6px; padding: 9px 11px; border-radius: 8px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 8px 24px rgba(0,0,0,0.32); font-size: 11px; max-width: 440px; }
    .legend-pop.open { display: flex; }
    .legend-row { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; }
    .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
    .dot-sw { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: 0; }
    .hud-chip-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .hud-hint { padding: 3px 8px; border-radius: 6px; background: var(--card); border: 1px solid var(--border); color: var(--muted); font-size: 11px; opacity: 0.9; }
    /* Transparent livestream-style bullet chat overlay bottom-left: zero opaque frame, messages slide in and fade out gently! */
    .live-feed-box { width: min(356px, 100%); display: flex; flex-direction: column; gap: 4px; background: transparent; border: none; pointer-events: none; }
    .live-feed-box.has-items:hover { pointer-events: auto; }
    .live-feed-bar { display: inline-flex; align-items: center; gap: 6px; padding: 2px 7px; border-radius: 999px; background: rgba(15,23,42,0.42); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); border: 1px solid rgba(148,163,184,0.16); font-size: 10.5px; color: var(--muted); pointer-events: auto; width: fit-content; }
    body.warm .live-feed-bar { background: rgba(247,241,227,0.58); border-color: rgba(187,163,122,0.45); }
    .live-dot { width: 6px; height: 6px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 6px #22c55e; }
    .live-feed-box.hidden .feed { display: none; }
    .feed { max-height: 210px; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 5px; pointer-events: none; mask-image: linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.88) 18%, rgba(0,0,0,1) 100%); -webkit-mask-image: linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.88) 18%, rgba(0,0,0,1) 100%); }
    .live-feed-item { align-self: flex-start; max-width: 100%; padding: 4px 9px; border-radius: 12px; background: rgba(15,23,42,0.50); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); border: 1px solid rgba(148,163,184,0.16); font-size: 11px; line-height: 1.38; color: #f1f5f9; text-shadow: 0 1px 2px rgba(0,0,0,0.45); transition: opacity .45s linear, transform .3s ease; will-change: opacity, transform; animation: liveFeedIn .24s ease-out; }
    body.warm .live-feed-item { background: rgba(247,241,227,0.72); border-color: rgba(187,163,122,0.5); color: #1e293b; text-shadow: none; }
    @keyframes liveFeedIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    .live-feed-item .feed-route { font-weight: 600; }
    .live-feed-item .feed-text { opacity: 0.88; margin-left: 4px; word-break: break-word; }
    .minimap-wrap { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; z-index: 12; }
    .zoom-bar { display: flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 7px; background: var(--card); border: 1px solid var(--border); font-family: ui-monospace, monospace; font-size: 11px; }
    .zoom-bar button { padding: 1px 6px; border: none; background: transparent; font-weight: 700; font-size: 13px; }
    .zoom-bar button:disabled { opacity: 0.35; cursor: not-allowed; }
    .zoom-bar .lock-btn { font-size: 11px; font-weight: 600; padding: 2px 6px; border-radius: 5px; border: 1px solid var(--border); background: var(--card-2); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .zoom-bar .lock-btn.active { background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #38bdf8; }
    canvas#minimap { border-radius: 8px; border: 1px solid var(--border); background: var(--card); cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,0.28); }
    /* Right member chat & output drawer: hidden by default (100% full-width canvas!), slides open when an actor is selected */
    aside#inspectorDrawer { position: absolute; top: 10px; right: 10px; bottom: 10px; width: clamp(380px, 34vw, 560px); max-width: calc(100% - 20px); display: flex; flex-direction: column; background: rgba(15,23,42,0.94); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid var(--border); border-radius: 12px; box-shadow: -8px 10px 30px rgba(0,0,0,0.44); z-index: 24; transform: translateX(calc(100% + 22px)); opacity: 0; pointer-events: none; transition: transform .2s cubic-bezier(0.22, 1, 0.36, 1), opacity .16s ease; overflow: hidden; }
    aside#inspectorDrawer.maximized { width: min(920px, calc(100% - 20px)) !important; }
    body.warm aside#inspectorDrawer { background: rgba(247,241,227,0.96); }
    aside#inspectorDrawer.open { transform: translateX(0); opacity: 1; pointer-events: auto; }
    .drawer-resize-handle { position: absolute; left: 0; top: 0; bottom: 0; width: 6px; cursor: ew-resize; z-index: 3; }
    .drawer-resize-handle:hover { background: rgba(56,189,248,0.28); }
    .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 12px; flex-shrink: 0; }
    .panel-head-actions { display: inline-flex; align-items: center; gap: 5px; }
    .btn-drawer-close { padding: 2px 7px; font-size: 12px; line-height: 1.2; border-radius: 6px; }
    .inspector { flex: 1; min-height: 0; padding: 0; line-height: 1.5; display: flex; flex-direction: column; overflow: hidden; }
    .drawer-meta { padding: 9px 12px 8px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
    .drawer-meta .title { font-size: 13px; font-weight: 700; margin-bottom: 3px; display: flex; align-items: center; gap: 6px; }
    .drawer-meta-details { color: var(--muted); font-size: 11px; margin-top: 4px; display: flex; flex-direction: column; gap: 1px; }
    .drawer-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 12px; border-bottom: 1px solid var(--border); background: rgba(15,23,42,0.26); flex-shrink: 0; flex-wrap: wrap; }
    body.warm .drawer-toolbar { background: rgba(237,226,202,0.55); }
    .filter-pills { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .filter-pill { padding: 2px 7px; border-radius: 999px; font-size: 10.5px; border: 1px solid var(--border); background: var(--card-2); color: var(--muted); cursor: pointer; }
    .filter-pill.active { background: rgba(56,189,248,0.2); border-color: #38bdf8; color: #38bdf8; font-weight: 600; }
    .stream-toggle-btn { padding: 2px 8px; border-radius: 999px; font-size: 10.5px; border: 1px solid var(--border); background: var(--card-2); color: var(--muted); cursor: pointer; }
    .stream-toggle-btn.active { background: rgba(34,197,94,0.18); border-color: #22c55e; color: #4ade80; font-weight: 600; }
    body.warm .stream-toggle-btn.active { color: #15803d; }
    .chat-timeline-wrap { position: relative; flex: 1; min-height: 120px; display: flex; flex-direction: column; overflow: hidden; }
    .chat-timeline { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; scrollbar-width: thin; user-select: text; }
    .chat-jump-btn { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(14,165,233,0.92); color: #fff; border: 1px solid #7dd3fc; box-shadow: 0 4px 14px rgba(0,0,0,0.35); display: none; z-index: 4; }
    .chat-jump-btn.show { display: inline-flex; align-items: center; gap: 4px; }
    .tl-empty { color: var(--muted); font-size: 11.5px; padding: 16px 6px; text-align: center; opacity: 0.85; }
    .tl-msg { max-width: 92%; padding: 7px 10px; border-radius: 10px; border: 1px solid var(--border); background: var(--card-2); font-size: 12px; line-height: 1.5; word-break: break-word; white-space: pre-wrap; user-select: text; }
    .tl-msg.mine { align-self: flex-end; background: rgba(14,165,233,0.18); border-color: rgba(56,189,248,0.45); }
    body.warm .tl-msg.mine { background: rgba(14,165,233,0.14); }
    .tl-msg.peer { align-self: flex-start; }
    .tl-msg-head { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--muted); margin-bottom: 3px; }
    .tl-msg-sender { font-weight: 600; color: var(--fg); }
    .tl-msg-time { margin-left: auto; font-family: ui-monospace, monospace; font-size: 10px; }
    .tl-msg-body { color: var(--fg); }
    .tl-thinking { align-self: stretch; border-radius: 8px; border: 1px dashed rgba(148,163,184,0.28); background: rgba(15,23,42,0.28); padding: 4px 8px; font-size: 11px; color: var(--muted); }
    body.warm .tl-thinking { background: rgba(237,226,202,0.5); }
    .tl-thinking summary { cursor: pointer; font-weight: 600; list-style: none; display: flex; align-items: center; gap: 5px; }
    .tl-thinking pre { margin: 5px 0 2px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: var(--muted); max-height: 220px; overflow-y: auto; }
    .tl-tool { align-self: stretch; border-radius: 8px; border: 1px solid rgba(56,189,248,0.24); background: rgba(15,23,42,0.34); padding: 4px 8px; font-size: 11px; }
    body.warm .tl-tool { background: rgba(237,226,202,0.62); }
    .tl-tool summary { cursor: pointer; display: flex; align-items: center; gap: 6px; list-style: none; color: var(--fg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
    .tl-tool pre { margin: 5px 0 2px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: var(--muted); max-height: 220px; overflow-y: auto; }
    .tl-sys { align-self: center; padding: 2px 9px; border-radius: 999px; background: rgba(148,163,184,0.14); color: var(--muted); font-size: 10.5px; }
    .chat-composer { flex-shrink: 0; padding: 8px 10px 10px; border-top: 1px solid var(--border); background: var(--card); display: flex; flex-direction: column; gap: 6px; }
    .chat-textarea { width: 100%; min-height: 52px; max-height: 132px; resize: vertical; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border); background: var(--card-2); color: var(--fg); font: 12px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; outline: none; user-select: text; }
    .chat-textarea:focus { border-color: var(--accent); }
    .chat-composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
    .tag { padding: 1px 6px; border-radius: 4px; background: var(--card-2); border: 1px solid var(--border); font-size: 11px; }
    .tag-cli { border-color: #22c55e; color: #4ade80; }
    .tag-gui { border-color: #38bdf8; color: #38bdf8; }
    .tag-leader { border-color: #f59e0b; background: rgba(245,158,11,0.16); color: #fbbf24; font-weight: 700; }
    body.warm .tag-cli { color: #15803d; }
    body.warm .tag-gui { color: #0369a1; }
    body.warm .tag-leader { color: #b45309; }
    .badge { padding: 0 5px; border-radius: 4px; font-weight: 600; font-size: 10px; line-height: 1.5; }
    .b-task { background: rgba(245,158,11,0.18); color: #fbbf24; }
    .b-ask  { background: rgba(56,189,248,0.18); color: #38bdf8; }
    .b-dm   { background: rgba(168,85,247,0.18); color: #c084fc; }
    .b-bc   { background: rgba(16,185,129,0.18); color: #34d399; }
    .b-sys  { background: rgba(148,163,184,0.18); color: #94a3b8; }
    .b-work { background: rgba(56,189,248,0.16); color: #7dd3fc; }
    body.warm .b-task { color: #b45309; }
    body.warm .b-ask  { color: #0369a1; }
    body.warm .b-dm   { color: #7e22ce; }
    body.warm .b-bc   { color: #047857; }
    body.warm .b-work { color: #0369a1; }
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
    /* Compact embedded mode (?embed=1) for T-Desk keep-alive iframe */
    body.embed header { padding: 4px 10px; min-height: 36px; gap: 6px; }
    body.embed .brand .pill#connLabel { display: none; }
    body.embed #btnMode,
    body.embed #btnDemoThrow,
    body.embed #btnHideStale,
    body.embed #btnRecompact,
    body.embed #btnTheme { display: none !important; }
    body.embed aside#inspectorDrawer { width: min(296px, calc(100% - 20px)); }
    body.embed.embed-no-aside aside#inspectorDrawer { display: none; }
    body.embed .hud-hint { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Direct click-to-command box in Inspector + compact floating command bar */
    .cmd-box { margin-top: 8px; padding: 8px; border-radius: 8px; background: var(--card-2); border: 1px solid rgba(56,189,248,0.42); display: flex; flex-direction: column; gap: 6px; }
    .cmd-box-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; font-weight: 600; color: var(--accent); }
    .cmd-row { display: flex; gap: 5px; align-items: center; }
    .cmd-input { flex: 1; min-width: 0; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--card); color: var(--fg); font-size: 11.5px; outline: none; user-select: text; }
    .cmd-input:focus { border-color: var(--accent); }
    .cmd-send { padding: 5px 9px; font-size: 11px; font-weight: 600; background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #38bdf8; flex-shrink: 0; }
    .cmd-send:disabled { opacity: 0.5; cursor: not-allowed; }
    .cmd-chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .cmd-chip { padding: 2px 6px; border-radius: 999px; font-size: 10.5px; background: var(--card); border: 1px solid var(--border); color: var(--muted); cursor: pointer; }
    .cmd-chip:hover { color: var(--fg); border-color: var(--accent); }
    .cmd-float-bar { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); z-index: 22; display: none; flex-direction: column; gap: 5px; width: min(520px, calc(100% - 28px)); padding: 8px 10px; border-radius: 10px; background: var(--card); border: 1px solid rgba(56,189,248,0.55); box-shadow: 0 10px 28px rgba(0,0,0,0.42); }
    .cmd-float-bar.open { display: flex; }
    body:not(.embed-no-aside) .cmd-float-bar { display: none !important; }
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
        <button id="btnViewLock" class="active" title="视角锁定中：默认全景，点击房间聚焦，点击空白回全景；点此解锁后可自由滚轮缩放与拖动画布">🔒 锁定视角</button>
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
        <div id="cmdFloatBar" class="cmd-float-bar"></div>

        <div class="hud-bottom-left">
          <div id="liveFeedBox" class="live-feed-box">
            <div id="feed" class="feed"></div>
          </div>
          <div id="legendPop" class="legend-pop">
            <div class="legend-row">
              <strong>阵营</strong>
              <span><i class="swatch" style="background:#e07a3f"></i>Claude</span>
              <span><i class="swatch" style="background:#22c55e"></i>Codex</span>
              <span><i class="swatch" style="background:#6366f1"></i>Antigravity</span>
              <span><i class="swatch" style="background:#7d54ec"></i>T-Coder</span>
              <span><i class="swatch" style="background:#0ea5e9"></i>T-Desk</span>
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
            <button id="btnToggleFeed" class="active" title="开启或隐藏左下角直播弹幕播报">直播弹幕</button>
            <label class="chk" style="padding:3px 7px;border-radius:6px;background:var(--card);border:1px solid var(--border)"><input id="chkPrivacy" type="checkbox" /> 脱敏</label>
            <span id="focusHint" class="hud-hint">拖拽小人进出房间 · 单击小人展开会话活动与指挥</span>
          </div>
        </div>

        <div class="minimap-wrap">
          <div class="zoom-bar">
            <button id="btnZoomLock" class="lock-btn active" title="切换视角锁定 / 自由滚动缩放">🔒 已锁</button>
            <button id="btnZoomOut" title="缩小（需先解锁视角）" disabled>−</button>
            <span id="zoomLabel">90%</span>
            <button id="btnZoomIn" title="放大（需先解锁视角）" disabled>+</button>
          </div>
          <canvas id="minimap" width="196" height="122"></canvas>
        </div>

        <aside id="inspectorDrawer" aria-hidden="true">
          <div id="drawerResizeHandle" class="drawer-resize-handle" title="拖拽调整右侧对话抽屉宽度"></div>
          <div class="panel-head">
            <span id="drawerTitle">成员对话与输出</span>
            <span class="panel-head-actions">
              <button id="btnFollow" style="display:none">跟随视角</button>
              <button id="btnMaxDrawer" class="btn-drawer-close" title="放大或还原抽屉宽度">⤢</button>
              <button id="btnCloseDrawer" class="btn-drawer-close" title="收起右侧抽屉 (Esc)">✕</button>
            </span>
          </div>
          <div id="inspector" class="inspector">
            <div style="color:var(--muted);padding:12px">点击任意小人或工位即可直接对话并查看输出。</div>
          </div>
        </aside>
      </div>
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
    const liveFeedBox = document.getElementById('liveFeedBox');
    const btnToggleFeed = document.getElementById('btnToggleFeed');
    const inspectorDrawer = document.getElementById('inspectorDrawer');
    const drawerResizeHandle = document.getElementById('drawerResizeHandle');
    const btnMaxDrawer = document.getElementById('btnMaxDrawer');
    const btnCloseDrawer = document.getElementById('btnCloseDrawer');
    const inspectorEl = document.getElementById('inspector');
    const btnFollow = document.getElementById('btnFollow');
    const zoomLabel = document.getElementById('zoomLabel');
    const btnViewLock = document.getElementById('btnViewLock');
    const btnZoomLock = document.getElementById('btnZoomLock');
    const btnZoomIn = document.getElementById('btnZoomIn');
    const btnZoomOut = document.getElementById('btnZoomOut');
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
    const cmdFloatBar = document.getElementById('cmdFloatBar');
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
    const urlParams = new URLSearchParams(window.location.search || '');
    const isEmbedMode = urlParams.get('embed') === '1' || urlParams.get('embed') === 'true';
    const initialRoomParam = (urlParams.get('room') || '').trim();
    const embedHideAside = urlParams.get('aside') === '0' || urlParams.get('compact') === '1';
    let pendingInitialRoom = initialRoomParam || null;
    if (isEmbedMode) {
      document.body.classList.add('embed');
      if (embedHideAside) document.body.classList.add('embed-no-aside');
    }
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
    let cameraLocked = true;
    let lockHintCooldownAt = 0;

    function syncCameraLockUi() {
      stageWrap.classList.toggle('free-cam', !cameraLocked);
      if (btnViewLock) {
        btnViewLock.classList.toggle('active', cameraLocked);
        btnViewLock.textContent = cameraLocked ? '🔒 锁定视角' : '🔓 自由视角';
        btnViewLock.title = cameraLocked
          ? '视角已锁定：默认全景，点击房间聚焦，移出/点空白回全景；点此解锁后可滚轮缩放与拖动画布'
          : '自由视角已开启：支持滚轮缩放与拖动画布；点此重新锁定视角';
      }
      if (btnZoomLock) {
        btnZoomLock.classList.toggle('active', cameraLocked);
        btnZoomLock.textContent = cameraLocked ? '🔒 已锁' : '🔓 自由';
      }
      if (btnZoomIn) btnZoomIn.disabled = cameraLocked;
      if (btnZoomOut) btnZoomOut.disabled = cameraLocked;
      renderRoomTabs();
    }

    function setCameraLocked(nextLocked, silent) {
      cameraLocked = Boolean(nextLocked);
      if (cameraLocked) {
        userHasCamera = false;
        followSelected = false;
        btnFollow.classList.remove('active');
        if (focusedRoomId && zoneById.has(focusedRoomId)) {
          focusRoom(focusedRoomId);
        } else {
          focusAll(false);
        }
      }
      syncCameraLockUi();
      if (!silent) {
        showToast(
          cameraLocked
            ? '已锁定视角：默认全景，点房间聚焦，点空白回到全景'
            : '已解锁视角：现在可以自由滚轮缩放与拖动画布',
          false,
        );
      }
    }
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
    /** Smooth visual interpolation states for room bounds, desks, and reorg flash bursts! */
    const zoneAnimState = new Map();
    const deskAnimState = new Map();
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
      claude:  { name: 'Claude',      short: 'Claude', pillBg: 'rgba(180,83,9,0.92)',   pillFg: '#fed7aa', jacket: '#d97236', trim: '#f5b076', dark: '#8d3f18', skin: '#f6d2b6', hair: '#3b2419', glow: '#f97316' },
      codex:   { name: 'Codex',       short: 'Codex',  pillBg: 'rgba(21,128,61,0.92)',  pillFg: '#bbf7d0', jacket: '#1ea355', trim: '#6ee7b7', dark: '#115e32', skin: '#f4d3b8', hair: '#1d293b', glow: '#22c55e' },
      agy:     { name: 'Antigravity', short: 'AGY',    pillBg: 'rgba(67,56,202,0.92)',  pillFg: '#c7d2fe', jacket: '#5755d6', trim: '#a5b4fc', dark: '#312e81', skin: '#f5d6be', hair: '#1f2347', glow: '#818cf8' },
      tcoder:  { name: 'T-Coder',     short: 'T-Coder',pillBg: 'rgba(85,0,200,0.92)',   pillFg: '#e9d5ff', jacket: '#7d54ec', trim: '#c9b3ff', dark: '#5500c8', skin: '#f5d6be', hair: '#2a1854', glow: '#a586f6' },
      tdesk:   { name: 'T-Desk',      short: 'T-Desk', pillBg: 'rgba(3,105,161,0.92)',  pillFg: '#bae6fd', jacket: '#0ea5e9', trim: '#7dd3fc', dark: '#0369a1', skin: '#f5d6be', hair: '#0c4a6e', glow: '#38bdf8' },
      cli:     { name: 'CLI',         short: 'CLI',    pillBg: 'rgba(51,65,85,0.92)',   pillFg: '#cbd5e1', jacket: '#64748b', trim: '#cbd5e1', dark: '#334155', skin: '#e6c5a7', hair: '#334155', glow: '#94a3b8' },
      unknown: { name: '未知/CLI',    short: 'CLI',    pillBg: 'rgba(76,63,50,0.92)',   pillFg: '#e2c496', jacket: '#7c6a56', trim: '#e2c496', dark: '#4c3f32', skin: '#d8b485', hair: '#4c3f32', glow: '#d6b384' },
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

    function remoteHostKeyForPeer(p, pairedHostToLabel) {
      if (p.local) return null;
      const ip = (p.remoteHost || '').trim();
      const matchedPairedLabel = p.pairedMachine
        ? (p.pairedMachineLabel || ip || '远程机器')
        : (ip && pairedHostToLabel && pairedHostToLabel.get(ip)) || '';
      if (matchedPairedLabel) {
        return 'paired:' + matchedPairedLabel;
      }
      return 'ext:' + (ip || p.pairedMachineLabel || '远程机器');
    }

    function computeRoomLayoutForPeers(roomKey, peers, hasCrossMachineLink, isStale, hasExternalVisitorZone) {
      const nPeers = peers || [];
      let slotMap = roomSeatSlots.get(roomKey);
      if (!slotMap) {
        slotMap = new Map();
        roomSeatSlots.set(roomKey, slotMap);
      }
      const slotCount = Math.max(1, allocateStickySlots(slotMap, nPeers.map(p => p.peerId)));
      const prevHW = roomHighWater.get(roomKey);
      const targetCols = slotCount <= 1 ? 1 : slotCount <= 2 ? 2 : slotCount <= 6 ? 3 : slotCount <= 12 ? 4 : 5;
      // Monotonically expand columns horizontally as more peers join (1 -> 2 -> 3 -> 4 -> 5), NEVER lock at 1 col!
      const cols = prevHW ? Math.max(prevHW.cols, targetCols) : targetCols;
      const expandedCols = Boolean(prevHW && cols > prevHW.cols);
      const neededRows = Math.max(1, Math.ceil(slotCount / cols));
      // When columns expand, recompute rows for the new wider matrix so no dead vertical void remains;
      // otherwise keep monotonic row height so existing desks never jump up/down.
      const rows = prevHW && !expandedCols ? Math.max(prevHW.rows, neededRows) : neededRows;
      const deskStepX = 116;
      const deskStepY = 98;
      const padX = 42;
      const visitorW = hasExternalVisitorZone ? 104 : (prevHW ? prevHW.visitorW : 0);
      const minRoomW = cols === 1 ? 248 : cols === 2 ? 324 : 370;
      const gridW = cols * deskStepX;
      const rawW = Math.max(minRoomW, padX * 2 + gridW + visitorW + (visitorW > 0 ? 18 : 0));
      const w = prevHW ? Math.max(prevHW.w, rawW) : rawW;
      const mainH = WALL_H + 56 + rows * deskStepY + 62;
      const rawH = Math.max(236, mainH);
      const h = prevHW && !expandedCols ? Math.max(prevHW.h, rawH) : rawH;
      roomHighWater.set(roomKey, { cols, rows, w, h, visitorW });
      return {
        peers: nPeers,
        hasRemote: Boolean(hasCrossMachineLink),
        cols, rows, deskStepX, deskStepY, visitorW, w, h, slotMap,
        expandedCols,
        stale: Boolean(isStale),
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
      if (peer.agentType === 'agy' || peer.agentType === 'tdesk') return 'gui';
      return 'cli';
    }

    function placeDeskSlot(z, d, idx, ownerId, ownerName, agentType, surface) {
      const animKey = ownerId ? ((z || 'room') + '\0' + ownerId) : null;
      const prev = animKey ? deskAnimState.get(animKey) : null;
      const movedDist = prev ? Math.hypot(prev.x - d.x, prev.y - d.y) : 0;
      const animX = prev ? prev.x : d.x;
      const animY = prev ? prev.y : d.y;
      const reorgFlash = prev && movedDist > 6 ? 1.0 : (prev ? (prev.reorgFlash || 0) : 0);
      if (animKey) {
        deskAnimState.set(animKey, { x: animX, y: animY, tx: d.x, ty: d.y, reorgFlash });
      }
      return {
        x: d.x,
        y: d.y,
        animX,
        animY,
        animKey,
        reorgFlash,
        slotIndex: idx,
        ownerId: ownerId || null,
        ownerName: ownerName || '',
        agentType: agentType || 'unknown',
        surface: surface || 'cli',
      };
    }

    function attachZoneAnimState(z, meta) {
      const prev = zoneAnimState.get(z.id);
      if (!prev) {
        const st = {
          animX: z.x, animY: z.y, animW: z.w, animH: z.h,
          reorgFlash: 0,
          reorgNoticeText: '',
          reorgNoticeTtl: 0,
        };
        zoneAnimState.set(z.id, st);
        z.animX = st.animX; z.animY = st.animY; z.animW = st.animW; z.animH = st.animH;
        z.reorgFlash = 0; z.reorgNoticeText = ''; z.reorgNoticeTtl = 0;
        return;
      }
      if (meta && meta.expandedCols) {
        prev.reorgFlash = 1.0;
        prev.reorgNoticeText = '✨ 自动扩建工位 (' + meta.cols + '列)';
        prev.reorgNoticeTtl = 2.4;
      }
      z.animX = prev.animX; z.animY = prev.animY; z.animW = prev.animW; z.animH = prev.animH;
      z.reorgFlash = prev.reorgFlash || 0;
      z.reorgNoticeText = prev.reorgNoticeText || '';
      z.reorgNoticeTtl = prev.reorgNoticeTtl || 0;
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

      // Separate local peers (inside local hostFrame) vs remote peers (inside each remote machine's OWN device frame!).
      // Cross-machine rooms appear as matching rooms inside each participating machine chassis, linked by glowing channels!
      // First pass: index every paired machine's remoteHost IP -> pairedMachineLabel so an offline peer on the SAME
      // paired machine (which lost its transient pairedMachine flag while disconnected) never splits into a fake
      // second "外部访客" chassis or creates a phantom "隔离访客区"!
      const pairedHostToLabel = new Map();
      for (const r of filteredRooms) {
        for (const p of (r.peers || [])) {
          if (!p.local && p.pairedMachine && p.remoteHost) {
            pairedHostToLabel.set(p.remoteHost.trim(), p.pairedMachineLabel || p.remoteHost.trim());
          }
        }
      }

      const activeRoomSlotKeys = new Set();
      const remoteHostBuckets = new Map();
      const localRoomEntries = [];

      for (const r of filteredRooms) {
        const allPeers = r.peers || [];
        const localPeers = allPeers.filter(p => p.local);
        const remotePeers = allPeers.filter(p => !p.local);
        const hasRemote = remotePeers.length > 0;
        const isPeerPairedMachine = (p) => Boolean(p.pairedMachine || (p.remoteHost && pairedHostToLabel.has(p.remoteHost.trim())));
        // Only genuinely untrusted, LIVE external guests warrant an isolation vestibule!
        const hasExternalRemote = remotePeers.some(p => !isPeerPairedMachine(p) && !(p.offline && !p.connected));
        const stale = isRoomStale(r, nowMs);
        activeRoomSlotKeys.add(r.roomId);
        localRoomEntries.push({
          room: r,
          localPeers,
          totalPeerCount: allPeers.length,
          hasRemote,
          hasExternalRemote,
          stale,
        });
        for (const p of remotePeers) {
          const isPaired = isPeerPairedMachine(p);
          const rKey = remoteHostKeyForPeer(p, pairedHostToLabel);
          const resolvedLabel = p.pairedMachineLabel || (p.remoteHost && pairedHostToLabel.get(p.remoteHost.trim())) || p.remoteHost || '远程机器';
          let hostRec = remoteHostBuckets.get(rKey);
          if (!hostRec) {
            hostRec = {
              key: rKey,
              label: resolvedLabel,
              remoteIp: p.remoteHost || '',
              paired: isPaired,
              rooms: new Map(),
              totalPeers: 0,
              onlinePeers: 0,
            };
            remoteHostBuckets.set(rKey, hostRec);
          }
          if (p.remoteHost && !hostRec.remoteIp) hostRec.remoteIp = p.remoteHost;
          if (isPaired) hostRec.paired = true;
          let rRoom = hostRec.rooms.get(r.roomId);
          if (!rRoom) {
            rRoom = { room: r, peers: [], stale };
            hostRec.rooms.set(r.roomId, rRoom);
          }
          rRoom.peers.push(p);
          hostRec.totalPeers++;
          if (!(p.offline && !p.connected)) hostRec.onlinePeers++;
          activeRoomSlotKeys.add(rKey + '::' + r.roomId);
        }
      }

      // Clean up sticky maps for rooms that completely disappeared from snapshot
      for (const rk of [...roomSeatSlots.keys()]) {
        if (!activeRoomSlotKeys.has(rk)) {
          roomSeatSlots.delete(rk);
          roomHighWater.delete(rk);
          zoneAnimState.delete(rk);
        }
      }

      const roomRects = [];
      let curX = hostPadX;
      let curY = hostHeadH + yardTopH;
      let rowH = 0;
      let contentRight = hostPadX + 520;

      for (const entry of localRoomEntries) {
        const m = computeRoomLayoutForPeers(entry.room.roomId, entry.localPeers, entry.hasRemote, entry.stale, entry.hasExternalRemote);
        if (curX > hostPadX && curX + m.w > maxRowW) {
          curX = hostPadX;
          curY += rowH + roomGapY;
          rowH = 0;
        }
        roomRects.push({
          room: entry.room,
          meta: m,
          totalPeerCount: entry.totalPeerCount,
          hasExternalRemote: entry.hasExternalRemote,
          x: curX,
          y: curY,
          w: m.w,
          h: m.h,
        });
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

      // Shared helper to instantiate or update a peer actor inside its owning machine's room zone
      const upsertRoomPeerActor = (room, z, p, myDesk) => {
        const aid = 'peer:' + room.roomId + ':' + p.peerId;
        seenIds.add(aid);
        const trust = inferTrust(p);
        const state = inferState(p);
        const surface = inferSurface(p);
        let homeX, homeY;
        if (myDesk) {
          const seat = seatPosForDesk(myDesk);
          homeX = seat.x; homeY = seat.y;
        } else {
          homeX = z.x + z.w * 0.5; homeY = z.y + z.h - 40;
        }

        let a = actorById.get(aid);
        if (!a) {
          let initX = homeX, initY = homeY;
          let dropBubble = null;
          let spawnedFresh = false;
          if (p.local) {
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
          }
          let spawnBeam = 0;
          if (!spawnedFresh && hasLoadedInitialSnapshot) {
            spawnBeam = 1.0;
            dropBubble = { text: p.local ? '报到！' : '跨机连入！', ttl: 2.2, maxTtl: 2.2, kind: 'chat', ambient: false };
            rings.push({ x: initX, y: initY - 6, r: 6, maxR: 46, alpha: 0.9, color: p.local ? '#22c55e' : '#38bdf8' });
            spawnParticles(initX, initY - 18, p.local ? '#34d399' : '#38bdf8', 14);
          }
          a = {
            id: aid,
            actorKind: 'peer',
            movable: Boolean(p.movable && p.local),
            peerId: p.peerId,
            sessionKey: p.sessionKey || '',
            roomId: room.roomId,
            homeZoneId: z.id,
            zoneId: z.id,
            zone: z,
            visitingZoneId: null,
            inCorridor: false,
            visitTimer: 0,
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
          const prevZoneX = a.homeZone ? a.homeZone.x : (a.zone ? a.zone.x : z.x);
          const prevZoneY = a.homeZone ? a.homeZone.y : (a.zone ? a.zone.y : z.y);
          const prevHomeX = a.homeX;
          const prevHomeY = a.homeY;
          const zoneMoved = Math.abs(prevZoneX - z.x) > 2 || Math.abs(prevZoneY - z.y) > 2;
          const switchedHomeZone = (a.homeZoneId || a.zone?.id) !== z.id;
          const seatShifted = Math.hypot(prevHomeX - homeX, prevHomeY - homeY) > 6;
          const layoutMoved = seatShifted || switchedHomeZone || zoneMoved;
          const prevState = a.state;
          a.homeZoneId = z.id;
          a.homeZone = z;
          if (!a.visitingZoneId && !a.inCorridor) {
            a.zone = z;
            a.zoneId = z.id;
          } else if (a.visitingZoneId && zoneById.has(a.visitingZoneId)) {
            a.zone = zoneById.get(a.visitingZoneId);
            a.zoneId = a.visitingZoneId;
          }
          a.actorKind = 'peer';
          a.movable = Boolean(p.movable && p.local);
          a.sessionKey = p.sessionKey || a.sessionKey || '';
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
            recordSessionActivity(a.peerId || a.id, {
              dedupKey: 'work:' + a.activitySummary + ':' + Math.floor((p.activity?.updatedAt || Date.now()) / 5000),
              kind: 'work',
              title: '开始工作',
              text: a.activitySummary,
              roomId: room.roomId,
              ts: (p.activity && p.activity.updatedAt) || Date.now(),
            });
            if (!a.bubble || a.bubble.ambient) {
              const txt = chkPrivacy.checked ? '处理任务中…' : shortLabel(a.activitySummary, 18);
              a.bubble = { text: txt, ttl: 3.4, maxTtl: 3.4, kind: 'work', ambient: true };
              a.chatterWait = 7.5 + Math.random() * 5;
            }
          } else if (prevState !== state && (state === 'busy' || state === 'idle' || state === 'sleep')) {
            const stText = state === 'busy' ? '进入忙碌工作态' : state === 'idle' ? '切换为空闲待命' : '窗口推送断开（睡眠）';
            recordSessionActivity(a.peerId || a.id, {
              dedupKey: 'st:' + state + ':' + Math.floor(Date.now() / 3000),
              kind: state === 'busy' ? 'work' : 'system',
              title: '状态变更',
              text: stText,
              roomId: room.roomId,
              ts: Date.now(),
            });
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
          if (layoutMoved && !a.inCorridor && !a.visitingZoneId) {
            if (switchedHomeZone) {
              a.x = homeX; a.y = homeY; a.tx = homeX; a.ty = homeY;
              a.waypoints = [];
            } else {
              if (zoneMoved) {
                a.x += (z.x - prevZoneX);
                a.y += (z.y - prevZoneY);
              }
              // Reorg flash & smooth slide: keep current (a.x, a.y) inside the expanded room, pop a subtle flash/ring,
              // and let the actor smoothly glide/walk to its new desk seat instead of snapping abruptly!
              const clampedX = Math.max(z.x + 16, Math.min(z.x + z.w - 16, a.x));
              const clampedY = Math.max(z.floorY + 16, Math.min(z.y + z.h - 16, a.y));
              a.x = clampedX;
              a.y = clampedY;
              if (seatShifted && hasLoadedInitialSnapshot) {
                a.hitFlash = Math.max(a.hitFlash || 0, 0.85);
                a.selectPop = Math.max(a.selectPop || 0, 0.65);
                a.reorgGlideTimer = 0.65;
                rings.push({ x: homeX, y: homeY - 6, r: 5, maxR: 34, alpha: 0.88, color: '#38bdf8' });
                spawnParticles(homeX, homeY - 14, '#7dd3fc', 8);
              }
              if (state !== 'idle' || a.idleMode === 'slack' || curfewMode) {
                a.waypoints = [{ x: homeX, y: homeY }];
                a.phaseTimer = Math.max(a.phaseTimer || 0, 0.85);
              } else {
                a.waypoints = [];
                resolveActorStaticCollisions(a);
              }
            }
          } else if (prevState === 'idle' && state !== 'idle') {
            a.headingToDeskTimer = 0;
            // Never clear waypoints mid-wire! Wait until the wire transit finishes, then head straight home.
            if (!a.inCorridor) a.waypoints = [];
          }
        }
      };

      // Build LOCAL rooms inside local hostFrame (only local peers have desks here; untrusted external guests get an isolation vestibule on the right edge!)
      for (const rr of roomRects) {
        const { room, meta, totalPeerCount, hasExternalRemote, x, y, w, h } = rr;
        const mainAreaW = w - meta.visitorW - (meta.visitorW > 0 ? 14 : 0);
        const gridW = meta.cols * meta.deskStepX;
        const gridOriginX = x + Math.max(24, (mainAreaW - gridW) / 2);
        const gridOriginY = y + WALL_H + 54;

        const desks = [];
        const deskByPeerId = new Map();
        for (let i = 0; i < meta.peers.length; i++) {
          const p = meta.peers[i];
          const slotIdx = meta.slotMap.get(p.peerId) ?? i;
          const col = slotIdx % meta.cols;
          const row = Math.floor(slotIdx / meta.cols);
          const dx = Math.round(gridOriginX + col * meta.deskStepX + meta.deskStepX * 0.5);
          const dy = Math.round(gridOriginY + row * meta.deskStepY);
          const desk = placeDeskSlot(room.roomId, { x: dx, y: dy }, slotIdx, p.peerId, p.displayName || p.peerId, p.agentType, inferSurface(p));
          desks.push(desk);
          deskByPeerId.set(p.peerId, desk);
        }

        const visitorArea = (hasExternalRemote || meta.visitorW > 0)
          ? { x: x + w - Math.max(96, meta.visitorW) - 10, y: y + WALL_H + 12, w: Math.max(96, meta.visitorW), h: h - WALL_H - 24 }
          : null;
        const portal = meta.hasRemote ? { x: x + w, y: Math.round(y + WALL_H + (h - WALL_H) * 0.5), side: 'right' } : null;

        const z = {
          id: room.roomId,
          roomId: room.roomId,
          label: room.roomId,
          type: 'room',
          isRemote: false,
          hostKey: 'local',
          hostLabel: hostFrame.hostName,
          locked: Boolean(room.locked),
          stale: meta.stale,
          hasRemote: meta.hasRemote,
          x, y, w, h,
          floorY: y + WALL_H,
          desks,
          visitorArea,
          portal,
          peerCount: meta.peers.length,
          totalPeerCount,
        };
        attachZoneAnimState(z, meta);
        zones.push(z);
        zoneById.set(z.id, z);

        for (const p of meta.peers) {
          upsertRoomPeerActor(room, z, p, deskByPeerId.get(p.peerId) || null);
        }
      }

      // Build REMOTE machine device frames on the right of hostFrame, each with its own real rooms & desks!
      const remoteGapFromHost = 128;
      const remoteChassisPadX = 28;
      const remoteChassisHeadH = 38;
      const remoteRoomGapY = 26;
      const remoteFrameX = hostFrame.x + hostFrame.w + remoteGapFromHost;
      let remoteFrameY = hostFrame.y;
      let globalChannelIdx = 0;

      for (const hostRec of remoteHostBuckets.values()) {
        const hostRooms = [...hostRec.rooms.values()];
        hostRooms.sort((a, b) => (roomOrderIndex.get(a.room.roomId) ?? 9999) - (roomOrderIndex.get(b.room.roomId) ?? 9999));

        const rRoomRects = [];
        let rCurY = remoteFrameY + remoteChassisHeadH + 22;
        let maxInnerW = 268;

        for (const rr of hostRooms) {
          const slotKey = hostRec.key + '::' + rr.room.roomId;
          const m = computeRoomLayoutForPeers(slotKey, rr.peers, true, rr.stale, false);
          rRoomRects.push({ room: rr.room, meta: m, x: remoteFrameX + remoteChassisPadX, y: rCurY, w: m.w, h: m.h });
          maxInnerW = Math.max(maxInnerW, m.w);
          rCurY += m.h + remoteRoomGapY;
        }

        const frameW = maxInnerW + remoteChassisPadX * 2;
        const frameH = Math.max(180, (rCurY - remoteRoomGapY) + 24 - remoteFrameY);
        const rFrame = {
          key: hostRec.key,
          label: hostRec.label,
          remoteIp: hostRec.remoteIp,
          paired: hostRec.paired,
          x: remoteFrameX,
          y: remoteFrameY,
          w: frameW,
          h: frameH,
          headH: remoteChassisHeadH,
          roomCount: hostRooms.length,
          peerCount: hostRec.onlinePeers,
          totalPeers: hostRec.totalPeers,
        };
        remoteIslands.push(rFrame);

        for (const rr of rRoomRects) {
          const { room, meta, x, y, w, h } = rr;
          const gridW = meta.cols * meta.deskStepX;
          const gridOriginX = x + Math.max(24, (w - gridW) / 2);
          const gridOriginY = y + WALL_H + 54;

          const desks = [];
          const deskByPeerId = new Map();
          for (let i = 0; i < meta.peers.length; i++) {
            const p = meta.peers[i];
            const slotIdx = meta.slotMap.get(p.peerId) ?? i;
            const col = slotIdx % meta.cols;
            const row = Math.floor(slotIdx / meta.cols);
            const dx = Math.round(gridOriginX + col * meta.deskStepX + meta.deskStepX * 0.5);
            const dy = Math.round(gridOriginY + row * meta.deskStepY);
            const desk = placeDeskSlot(hostRec.key + ':' + room.roomId, { x: dx, y: dy }, slotIdx, p.peerId, p.displayName || p.peerId, p.agentType, inferSurface(p));
            desks.push(desk);
            deskByPeerId.set(p.peerId, desk);
          }

          const remoteZoneId = 'remote:' + hostRec.key + ':' + room.roomId;
          const portal = { x: x, y: Math.round(y + WALL_H + (h - WALL_H) * 0.5), side: 'left' };
          const rz = {
            id: remoteZoneId,
            roomId: room.roomId,
            label: room.roomId,
            type: 'room',
            isRemote: true,
            paired: hostRec.paired,
            hostKey: hostRec.key,
            hostLabel: hostRec.label,
            locked: Boolean(room.locked),
            stale: meta.stale,
            hasRemote: true,
            x, y, w, h,
            floorY: y + WALL_H,
            desks,
            visitorArea: null,
            portal,
            peerCount: meta.peers.length,
            totalPeerCount: (room.peers || []).length,
          };
          attachZoneAnimState(rz, meta);
          zones.push(rz);
          zoneById.set(rz.id, rz);

          for (const p of meta.peers) {
            upsertRoomPeerActor(room, rz, p, deskByPeerId.get(p.peerId) || null);
          }

          // Collect raw local-to-remote channel specs first, then assign clean non-crossing corridor lanes
          // and deduplicated orthogonal tracks so wires never share horizontal segments or tangle!
          const localZ = zoneById.get(room.roomId);
          if (localZ && localZ.portal) {
            const localBlockers = zones.filter(
              oz => oz.type === 'room' && !oz.isRemote && oz.id !== localZ.id &&
                oz.x >= localZ.x + localZ.w - 4 &&
                localZ.portal.y >= oz.y - 10 && localZ.portal.y <= oz.y + oz.h + 10,
            );
            let exitY = localZ.portal.y;
            let gapStepX = null;
            if (localBlockers.length > 0) {
              gapStepX = localZ.x + localZ.w + 15 + (globalChannelIdx % 3) * 4;
              const laneOff = (globalChannelIdx % 4) * 5;
              const topAisleY = Math.min(localZ.y, ...localBlockers.map(b => b.y)) - 13 - laneOff;
              const botAisleY = Math.max(localZ.y + localZ.h, ...localBlockers.map(b => b.y + b.h)) + 13 + laneOff;
              const isHorizontalClear = (ay) => !zones.some(
                oz => oz.type === 'room' && !oz.isRemote &&
                  oz.x + oz.w > gapStepX - 4 && oz.x < hostFrame.x + hostFrame.w &&
                  ay >= oz.y - 6 && ay <= oz.y + oz.h + 6,
              );
              const topClear = topAisleY > hostFrame.y + hostFrame.headH + 4 && isHorizontalClear(topAisleY);
              const botClear = isHorizontalClear(botAisleY);
              if (topClear && botClear) {
                exitY = Math.abs(topAisleY - rz.portal.y) <= Math.abs(botAisleY - rz.portal.y) ? topAisleY : botAisleY;
              } else if (botClear) {
                exitY = botAisleY;
              } else if (topClear) {
                exitY = topAisleY;
              } else {
                exitY = hostFrame.y + hostFrame.headH + 10 + laneOff;
              }
            }
            remoteCables.push({
              localZoneId: localZ.id,
              remoteZoneId: rz.id,
              fromX: localZ.portal.x,
              fromY: localZ.portal.y,
              exitY,
              gapStepX,
              toX: rz.portal.x,
              toY: rz.portal.y,
              corridorX: hostFrame.x + hostFrame.w + 48,
              points: [],
              paired: hostRec.paired,
              roomId: room.roomId,
              label: room.roomId,
              remoteHostLabel: hostRec.label,
            });
            globalChannelIdx++;
          }
        }

        remoteFrameY += frameH + 30;
      }

      // Assign exterior vertical corridor lanes to MINIMIZE crossings AND keep every wire strictly distinct (zero overlapping T-junctions!):
      // - Wires going UP (toY < exitY) or sitting higher in the corridor take lanes closer to the target side (right)
      //   so wires going DOWN (toY > exitY) turn down earlier (left) without crossing!
      if (remoteCables.length > 0) {
        const laneLeft = hostFrame.x + hostFrame.w + 26;
        const laneRight = remoteFrameX - 26;
        const nCables = remoteCables.length;
        // Sort so downward wires (exitY < toY) with higher exitY turn earliest on the left,
        // and upward/upper-target wires sit cleanly on the right -> zero crossings in typical 2-room & multi-room layouts!
        const sortedForLanes = [...remoteCables].sort((a, b) => {
          const aDown = a.toY >= a.exitY ? 0 : 1;
          const bDown = b.toY >= b.exitY ? 0 : 1;
          if (aDown !== bDown) return aDown - bDown;
          if (aDown === 0) return (b.exitY - a.exitY) || (a.toY - b.toY);
          return (a.exitY - b.exitY) || (a.toY - b.toY);
        });
        const sampleCubic = (p0, p1, p2, p3, steps) => {
          const out = [];
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
            const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
            out.push({ x, y });
          }
          return out;
        };
        const sampleRoundedCorners = (pts, radius) => {
          if (pts.length <= 2) return pts.slice();
          const out = [pts[0]];
          for (let k = 1; k < pts.length - 1; k++) {
            const a = pts[k - 1], b = pts[k], d = pts[k + 1];
            const v1x = a.x - b.x, v1y = a.y - b.y;
            const v2x = d.x - b.x, v2y = d.y - b.y;
            const l1 = Math.hypot(v1x, v1y);
            const l2 = Math.hypot(v2x, v2y);
            const r = Math.min(radius, l1 * 0.45, l2 * 0.45);
            if (r < 1.5) {
              out.push(b);
              continue;
            }
            const sPt = { x: b.x + (v1x / l1) * r, y: b.y + (v1y / l1) * r };
            const ePt = { x: b.x + (v2x / l2) * r, y: b.y + (v2y / l2) * r };
            for (let j = 0; j <= 6; j++) {
              const t = j / 6;
              const mt = 1 - t;
              out.push({
                x: mt * mt * sPt.x + 2 * mt * t * b.x + t * t * ePt.x,
                y: mt * mt * sPt.y + 2 * mt * t * b.y + t * t * ePt.y,
              });
            }
          }
          out.push(pts[pts.length - 1]);
          return out;
        };

        sortedForLanes.forEach((c, idx) => {
          const frac = nCables === 1 ? 0.5 : (idx + 0.5) / nCables;
          c.corridorX = Math.round(laneLeft + (laneRight - laneLeft) * frac);
          const hostExitX = hostFrame.x + hostFrame.w + 6;
          let sampled;
          if (c.gapStepX !== null) {
            // Gutter-routed curve: hug the clear inter-room gap & horizontal aisle with smooth rounded arcs
            // (radius <= 11px keeps curve strictly inside the 34px gap, mathematically clear of every room!),
            // then sweep cleanly across the open exterior corridor via a silky cubic Bezier S-curve!
            const gutterPts = sampleRoundedCorners(
              [
                { x: c.fromX, y: c.fromY },
                { x: c.gapStepX, y: c.fromY },
                { x: c.gapStepX, y: c.exitY },
                { x: hostExitX, y: c.exitY },
              ],
              11,
            );
            const sCurve = sampleCubic(
              { x: hostExitX, y: c.exitY },
              { x: c.corridorX, y: c.exitY },
              { x: c.corridorX, y: c.toY },
              { x: c.toX, y: c.toY },
              18,
            );
            sampled = [...gutterPts, ...sCurve.slice(1)];
          } else if (Math.abs(c.fromY - c.toY) <= 2) {
            // Already aligned horizontally -> crisp gentle straight wire (zero bends!)
            sampled = [
              { x: c.fromX, y: c.fromY },
              { x: c.toX, y: c.toY },
            ];
          } else {
            // Unobstructed direct link -> silky horizontal-tangent cubic Bezier S-curve!
            // Stays strictly inside the convex hull [fromX..toX] x [minY..maxY], guaranteed clear of all rooms!
            const cp1x = Math.max(c.fromX + 18, c.corridorX);
            const cp2x = Math.min(c.toX - 18, c.corridorX);
            sampled = sampleCubic(
              { x: c.fromX, y: c.fromY },
              { x: cp1x, y: c.fromY },
              { x: cp2x, y: c.toY },
              { x: c.toX, y: c.toY },
              22,
            );
          }
          // Deduplicate consecutive near-identical points
          const clean = [sampled[0]];
          for (let k = 1; k < sampled.length; k++) {
            const prev = clean[clean.length - 1];
            if (Math.hypot(sampled[k].x - prev.x, sampled[k].y - prev.y) >= 1.5 || k === sampled.length - 1) {
              clean.push(sampled[k]);
            }
          }
          c.points = clean;
        });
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
      attachZoneAnimState(plazaZone, null);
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
              if (drop.agent === s.agentType && (!cleanDrop || (s.displayName || '').includes(cleanDrop) || cleanDrop.includes((s.displayName || '').replace(/^Claude·|^Codex·|^Agy·|^T-Coder·|^T-Desk·/i, '')))) {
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
            zoneId: plazaZone.id,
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
          a.zoneId = plazaZone.id;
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
      const wasFirstLoad = !hasLoadedInitialSnapshot;
      hasLoadedInitialSnapshot = true;

      // Sync recent throws (deduped; populate per-session logs and only show fresh ones on livestream overlay)
      for (const ev of (snap.recentThrows || [])) {
        if (!seenThrowIds.has(ev.id)) {
          seenThrowIds.add(ev.id);
          appendFeedItem(ev, { historyOnly: wasFirstLoad });
        }
      }

      let pendingRoomJustFocused = false;
      if (pendingInitialRoom && zoneById.has(pendingInitialRoom)) {
        focusedRoomId = pendingInitialRoom;
        pendingInitialRoom = null;
        pendingRoomJustFocused = true;
      }

      if (focusedRoomId && !zoneById.has(focusedRoomId)) {
        focusedRoomId = null;
        if (cameraLocked) focusAll(false);
      }

      renderRoomTabs();
      updateHeaderStats(rawRooms, filteredRooms, solos);
      emptyBanner.style.display = (rawRooms.length === 0 && solos.length === 0) ? 'block' : 'none';
      if (selectedId) renderInspector();
      if (pendingRoomJustFocused && focusedRoomId && zoneById.has(focusedRoomId)) {
        // Smooth camera push-in when host requested abg:focus-room for a newly spawned room!
        focusRoom(focusedRoomId, false);
      } else if (cameraLocked) {
        if (focusedRoomId && zoneById.has(focusedRoomId)) {
          focusRoom(focusedRoomId, wasFirstLoad);
        } else {
          focusAll(wasFirstLoad);
        }
      } else if (!userHasCamera) {
        focusAll(true);
      }
    }

    function updateHeaderStats(rawRooms, filteredRooms, solos) {
      const busyCount = actors.filter(a => a.state === 'busy' || a.state === 'super').length;
      const hiddenNote = rawRooms.length > filteredRooms.length ? ' (已滤' + (rawRooms.length - filteredRooms.length) + ')' : '';
      statsLabel.textContent = filteredRooms.length + ' 房' + hiddenNote + ' · ' + actors.length + ' 智能体 (' + busyCount + ' 忙)';
    }

    function renderRoomTabs() {
      roomTabsEl.innerHTML = '';
      for (const z of zones) {
        if (z.type !== 'room' || z.isRemote) continue;
        const btn = document.createElement('button');
        const total = typeof z.totalPeerCount === 'number' ? z.totalPeerCount : z.peerCount;
        btn.textContent = z.label + ' (' + total + (z.hasRemote ? ' · 跨机' : '') + ')';
        if (focusedRoomId === z.roomId) btn.classList.add('active');
        if (z.stale) btn.style.opacity = '0.62';
        btn.onclick = () => {
          if (focusedRoomId === z.roomId) focusAll(false);
          else focusRoom(z.roomId);
        };
        roomTabsEl.appendChild(btn);
      }
      focusHint.textContent = focusedRoomId
        ? ('已聚焦: ' + (zoneById.get(focusedRoomId)?.label || focusedRoomId) + ' · 点击房间外空白/按 Esc 回全景 · 双击小人跳窗口')
        : (cameraLocked
          ? '锁定视角：默认全景 · 点击房间聚焦 · 双击小人跳窗口 · 点右上「🔒 锁定视角」解锁自由缩放'
          : '自由视角：滚轮缩放 · 拖动画布平移 · 双击小人跳窗口 · 点房间右上 × 关闭');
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

    function focusRoom(roomId, instant) {
      const targetZones = zones.filter(z => z.id === roomId || (z.type === 'room' && z.roomId === roomId));
      if (targetZones.length === 0) return;
      if (!cameraLocked) userHasCamera = true;
      focusedRoomId = targetZones[0].type === 'room' ? targetZones[0].roomId : targetZones[0].id;
      followSelected = false;
      btnFollow.classList.remove('active');
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const z of targetZones) {
        minX = Math.min(minX, z.x);
        minY = Math.min(minY, z.y);
        maxX = Math.max(maxX, z.x + z.w);
        maxY = Math.max(maxY, z.y + z.h);
      }
      focusRect(minX - 24, minY - 24, (maxX - minX) + 48, (maxY - minY) + 48, Boolean(instant));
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
      // Zero volume collision while walking across the cross-machine skybridge corridor!
      if (a.inCorridor) return;
      const z = a.zone;
      if (!z) return;
      const pad = ACTOR_RADIUS + 3;
      const minX = z.x + pad;
      const maxX = z.x + z.w - pad;
      const minY = z.floorY + pad;
      const maxY = z.y + z.h - pad;

      // Untrusted external guests visiting the local room are strictly confined to the right-side isolation zone!
      if (a.trust === 'external' && z.visitorArea && !z.isRemote) {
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

    function lineClearInZone(z, x0, y0, x1, y1, actor, blockSeatedPeers) {
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(2, Math.ceil(dist / 10));
      const peerClear = ACTOR_RADIUS * 2 + 4;
      for (let i = 1; i < steps; i++) {
        const u = i / steps;
        const px = x0 + (x1 - x0) * u;
        const py = y0 + (y1 - y0) * u;
        for (const d of z.desks) {
          const pad = (actor && actor.desk === d) ? (ACTOR_RADIUS - 4) : (ACTOR_RADIUS + 1);
          if (isPointInsideDesk(px, py, d, pad)) return false;
        }
        if (blockSeatedPeers) {
          for (const other of actors) {
            if (other === actor || other.inCorridor || other.zoneId !== z.id) continue;
            // Treat anchored/seated peers as solid obstacles during string-pulling so shortcuts never cut into a seated neighbor!
            const anchored = (other.state !== 'idle' || other.idleMode === 'slack' || other.idleMode === 'chat') && !other.moving;
            if (!anchored) continue;
            if (Math.hypot(px - other.x, py - other.y) < peerClear) return false;
          }
        }
      }
      return true;
    }

    function planRoomPath(z, sx, sy, gx, gy, actor, opts) {
      const ignorePeers = Boolean(opts && opts.ignorePeers);
      const cell = 14;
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
            const pad = own ? (ACTOR_RADIUS - 4) : (ACTOR_RADIUS + 1);
            if (isPointInsideDesk(w.x, w.y, d, pad)) {
              blocked[idx] = 1;
              break;
            }
          }
        }
      }

      // Seated / anchored peers (busy, sleep, slacking at desk, chatting) act as hard obstacles on the
      // primary pass so walkers route cleanly around another person's desk+seat pair instead of wedging
      // into the narrow gap between a seated peer and the row behind them! Moving roamers add soft cost.
      if (!ignorePeers) {
        const hardPeerDist = ACTOR_RADIUS * 2 + 2;
        const softPeerDist = ACTOR_RADIUS * 2 + 16;
        for (const other of actors) {
          if (other === actor || other.inCorridor || other.zoneId !== z.id) continue;
          const anchored = (other.state !== 'idle' || other.idleMode === 'slack' || other.idleMode === 'chat') && !other.moving;
          const oc = toCell(other.x, other.y);
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const nx = oc.cx + dx, ny = oc.cy + dy;
              if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
              const nIdx = ny * gw + nx;
              const w = toWorld(nx, ny);
              const dist = Math.hypot(w.x - other.x, w.y - other.y);
              if (anchored && dist < hardPeerDist) {
                blocked[nIdx] = 1;
              } else if (dist < softPeerDist) {
                softCost[nIdx] += anchored ? 8.0 : (dist < hardPeerDist ? 5.5 : 1.8);
              }
            }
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
      while (open.length > 0 && expanded < 2800) {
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
          // Prevent diagonal corner-cutting across blocked desk/seat corners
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

      // If strict peer-avoidance found no route (e.g. crowded room), fall back to desk-only A*
      if (!found) {
        if (!ignorePeers) return planRoomPath(z, sx, sy, gx, gy, actor, { ignorePeers: true });
        return null;
      }

      const raw = [];
      let trace = goalIdx;
      while (trace !== -1 && trace !== startIdx) {
        raw.push(toWorld(trace % gw, (trace / gw) | 0));
        trace = cameFrom[trace];
      }
      raw.reverse();
      if (raw.length === 0) return [{ x: gx, y: gy }];
      raw[raw.length - 1] = { x: gx, y: gy };

      // Line-of-sight string pulling for natural non-zig-zag walking (also respects seated peers!)
      const smooth = [];
      let anchorX = sx, anchorY = sy;
      let idx = 0;
      while (idx < raw.length) {
        let furthest = idx;
        for (let probe = raw.length - 1; probe > idx; probe--) {
          if (lineClearInZone(z, anchorX, anchorY, raw[probe].x, raw[probe].y, actor, !ignorePeers)) {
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
          if (other === actor || other.zoneId !== z.id) continue;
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
        const crossMachine = fromActor.zoneId !== toActor.zoneId;
        const dist = Math.hypot(toActor.x - fromActor.x, toActor.y - fromActor.y);
        // When crossing between two machine device frames, route the projectile through the room's channel portals!
        let viaPoints = null;
        if (crossMachine && fromActor.zone && toActor.zone && fromActor.zone.portal && toActor.zone.portal) {
          const cable = findCorridorBetweenZones(fromActor.zone, toActor.zone) || remoteCables.find(c => c.roomId === ev.roomId);
          if (cable && cable.points && cable.points.length >= 2) {
            const goingRight = fromActor.zone.id === cable.localZoneId;
            const wirePts = goingRight ? cable.points : [...cable.points].reverse();
            viaPoints = [
              { x: fromActor.x, y: fromActor.y - 26 },
              ...wirePts.map(pt => ({ x: pt.x, y: pt.y })),
              { x: toActor.x, y: toActor.y - 24 },
            ];
          }
        }
        projectiles.push({
          from: fromActor,
          to: toActor,
          sx: fromActor.x, sy: fromActor.y - 26,
          ex: toActor.x, ey: toActor.y - 24,
          cx: fromActor.x, cy: fromActor.y - 26,
          angle: 0,
          t: -idx * 0.08,
          duration: crossMachine ? Math.max(0.75, Math.min(1.25, dist / 420)) : Math.max(0.42, Math.min(0.95, dist / 340)),
          arc: crossMachine ? 18 : Math.min(95, 34 + dist * 0.14),
          kind: ev.kind,
          crossMachine,
          viaPoints,
          trail: [],
        });
      });
    }

    function resolvePeerDisplayName(roomId, peerId) {
      if (peerId === '*') return '全体';
      const found = actors.find(a => a.roomId === roomId && a.peerId === peerId);
      return found ? found.name : peerId;
    }

    // Full session-scoped activity history (peerId or soloId -> chronological activity entries)
    // Used by the right inspector drawer to show everything THIS session did (tasks, messages, work summaries, presence).
    const sessionActivityLogs = new Map();
    const liveFeedItems = [];
    const LIVE_FEED_HOLD_MS = 10_000;
    const LIVE_FEED_FADE_MS = 4_000;
    const LIVE_FEED_MAX_VISIBLE = 6;
    let liveFeedTickAt = 0;

    function recordSessionActivity(key, entry) {
      if (!key) return;
      let list = sessionActivityLogs.get(key);
      if (!list) {
        list = [];
        sessionActivityLogs.set(key, list);
      }
      const last = list[list.length - 1];
      if (entry.dedupKey && last && last.dedupKey === entry.dedupKey) return;
      list.push(entry);
      if (list.length > 60) list.shift();
      // Mirror non-chat work/presence events cleanly into the unified single-timeline chat drawer
      if (entry.kind === 'work' || entry.kind === 'system') {
        appendSessionTimelineEntry(key, {
          dedupKey: entry.dedupKey ? ('act:' + entry.dedupKey) : undefined,
          category: 'system',
          title: entry.title || '动态',
          text: entry.text || '',
          ts: entry.ts || Date.now(),
        });
      }
    }

    function pushLiveFeedEntry(entry) {
      if (!feedEl) return;
      const now = Date.now();
      const item = { ...entry, addedAt: now };
      liveFeedItems.push(item);
      while (liveFeedItems.length > LIVE_FEED_MAX_VISIBLE) {
        liveFeedItems.shift();
      }
      renderLiveFeedOverlay(now);
    }

    function renderLiveFeedOverlay(nowMs) {
      if (!feedEl) return;
      const now = nowMs || Date.now();
      const totalTtl = LIVE_FEED_HOLD_MS + LIVE_FEED_FADE_MS;
      for (let i = liveFeedItems.length - 1; i >= 0; i--) {
        if (now - liveFeedItems[i].addedAt >= totalTtl) {
          liveFeedItems.splice(i, 1);
        }
      }
      if (liveFeedBox) {
        liveFeedBox.classList.toggle('has-items', liveFeedItems.length > 0);
      }
      if (liveFeedItems.length === 0) {
        if (feedEl.childElementCount > 0) feedEl.innerHTML = '';
        return;
      }
      const kindMap = {
        task: ['任务', 'b-task'],
        ask:  ['问询', 'b-ask'],
        dm:   ['私信', 'b-dm'],
        broadcast: ['广播', 'b-bc'],
        system: ['动态', 'b-sys'],
        work: ['工作', 'b-work'],
      };
      const frag = document.createDocumentFragment();
      for (const it of liveFeedItems) {
        const age = now - it.addedAt;
        let alpha = 1;
        if (age > LIVE_FEED_HOLD_MS) {
          alpha = Math.max(0, 1 - (age - LIVE_FEED_HOLD_MS) / LIVE_FEED_FADE_MS);
        }
        const [label, cls] = kindMap[it.kind] || ['消息', 'b-task'];
        const text = chkPrivacy.checked ? (it.kind === 'system' ? it.text : '[隐私脱敏]') : (it.text || '');
        const div = document.createElement('div');
        div.className = 'live-feed-item';
        div.style.opacity = alpha.toFixed(3);
        div.innerHTML =
          '<span class="badge ' + cls + '">' + label + '</span> ' +
          '<span class="feed-route">' + escapeHtml(it.title || '') + '</span>' +
          (text ? '<span class="feed-text">' + escapeHtml(shortLabel(text, 64)) + '</span>' : '');
        frag.appendChild(div);
      }
      feedEl.innerHTML = '';
      feedEl.appendChild(frag);
    }

    function tickLiveFeedFade() {
      if (liveFeedItems.length === 0) return;
      const now = Date.now();
      if (now - liveFeedTickAt < 350) return;
      liveFeedTickAt = now;
      renderLiveFeedOverlay(now);
    }

    function appendFeedItem(ev, opts) {
      const silentOverlay = Boolean(opts && opts.historyOnly);
      const toIds = Array.isArray(ev.toPeerIds) && ev.toPeerIds.length > 0 ? ev.toPeerIds : ['*'];
      const toNames = toIds.map(id => resolvePeerDisplayName(ev.roomId, id)).join(', ');
      const fromLabel = ev.fromName || ev.fromPeerId || '成员';
      const ts = ev.ts || Date.now();
      const summary = ev.summary || '';

      // 1. Always record into sender's & recipient(s)' per-session activity history for the right drawer!
      if (ev.fromPeerId) {
        recordSessionActivity(ev.fromPeerId, {
          dedupKey: 'out:' + ev.id,
          kind: ev.kind || 'task',
          dir: 'out',
          title: '发给 ' + toNames,
          text: summary,
          roomId: ev.roomId,
          ts,
        });
      }
      if (toIds.includes('*')) {
        for (const a of actors) {
          if (a.roomId === ev.roomId && a.peerId && a.peerId !== ev.fromPeerId) {
            recordSessionActivity(a.peerId, {
              dedupKey: 'in:' + ev.id + ':' + a.peerId,
              kind: ev.kind || 'broadcast',
              dir: 'in',
              title: '收到 ' + fromLabel + ' 广播',
              text: summary,
              roomId: ev.roomId,
              ts,
            });
          }
        }
      } else {
        for (const tid of toIds) {
          if (!tid || tid === ev.fromPeerId) continue;
          recordSessionActivity(tid, {
            dedupKey: 'in:' + ev.id + ':' + tid,
            kind: ev.kind || 'task',
            dir: 'in',
            title: '收到 ' + fromLabel,
            text: summary,
            roomId: ev.roomId,
            ts,
          });
        }
      }

      // 2. Push fresh events onto the transparent auto-fading livestream overlay (skip stale snapshot replays > 25s old)
      if (!silentOverlay && Date.now() - ts < 25_000) {
        pushLiveFeedEntry({
          kind: ev.kind || 'task',
          title: fromLabel + ' → ' + toNames,
          text: summary,
          ts,
        });
      }
    }

    function renderFeedList() {
      renderLiveFeedOverlay(Date.now());
      if (selectedId) {
        const sel = actorById.get(selectedId);
        if (sel) refreshSelectedSessionLogDom(sel);
      }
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
      const who = ev.displayName || ev.peerId;
      const presLabel =
        ev.kind === 'join' ? '加入房间 ' + ev.roomId
        : ev.kind === 'kicked' ? '被移出房间 ' + ev.roomId
        : ev.kind === 'window_closed' ? '窗口关闭下线'
        : ev.kind === 'timeout' ? '心跳超时断开'
        : '离开房间 ' + ev.roomId;
      recordSessionActivity(ev.peerId, {
        dedupKey: 'pres:' + ev.kind + ':' + ev.roomId + ':' + Math.floor((ev.ts || Date.now()) / 2000),
        kind: 'system',
        title: ev.kind === 'join' ? '入房报到' : '离房动态',
        text: presLabel,
        roomId: ev.roomId,
        ts: ev.ts || Date.now(),
      });
      pushLiveFeedEntry({
        kind: 'system',
        title: who,
        text: presLabel,
        ts: ev.ts || Date.now(),
      });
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

    /** Build a collision-free cross-machine wire path from fromZone to toZone and land inside destPoint. */
    function buildCrossMachineWalk(fromZone, toZone, cable, actor, destPoint) {
      if (!fromZone || !toZone || !cable) return null;
      const goingRight = fromZone.id === cable.localZoneId;
      const exitDoor = goingRight
        ? { x: fromZone.x + fromZone.w - 18, y: cable.fromY }
        : { x: fromZone.x + 18, y: cable.toY };
      const enterDoor = goingRight
        ? { x: toZone.x + 18, y: cable.toY }
        : { x: toZone.x + toZone.w - 18, y: cable.fromY };
      const rawPts = (cable.points && cable.points.length >= 2)
        ? cable.points
        : [
            { x: cable.fromX, y: cable.fromY },
            { x: cable.corridorX, y: cable.fromY },
            { x: cable.corridorX, y: cable.toY },
            { x: cable.toX, y: cable.toY },
          ];
      const orderedPts = goingRight ? rawPts : [...rawPts].reverse();
      const bridgePts = orderedPts.map(pt => ({ x: pt.x, y: pt.y, corridor: true }));
      const leg1 = planRoomPath(fromZone, actor.x, actor.y, exitDoor.x, exitDoor.y, actor) || [exitDoor];
      const leg3 = planRoomPath(toZone, enterDoor.x, enterDoor.y, destPoint.x, destPoint.y, actor) || [destPoint];
      const taggedLeg3 = leg3.map((pt, idx) => ({
        x: pt.x,
        y: pt.y,
        corridor: false,
        enterZoneId: idx === 0 ? toZone.id : undefined,
      }));
      return [...leg1, ...bridgePts, ...taggedLeg3];
    }

    /**
     * Smoothly finish or reverse an active wire transit without EVER derailing off the wire!
     * - If the actor was already heading home on the wire -> keep its remaining wire waypoints intact.
     * - If the actor was heading OUT to visit -> reverse cleanly back along the wire toward home!
     */
    function rerouteMidWireToHome(a, homeZ) {
      if (!a.inCorridor || !homeZ) return false;
      const wps = a.waypoints || [];
      const enterIdx = wps.findIndex(w => w.enterZoneId);
      const enterTargetId = enterIdx >= 0 ? wps[enterIdx].enterZoneId : null;
      const homeDoor = homeZ.portal
        ? { x: homeZ.portal.side === 'right' ? homeZ.x + homeZ.w - 18 : homeZ.x + 18, y: homeZ.portal.y }
        : { x: a.homeX, y: a.homeY };
      const legHome = (planRoomPath(homeZ, homeDoor.x, homeDoor.y, a.homeX, a.homeY, a) || [{ x: a.homeX, y: a.homeY }]).map((pt, idx) => ({
        x: pt.x,
        y: pt.y,
        corridor: false,
        enterZoneId: idx === 0 ? homeZ.id : undefined,
      }));

      if (enterTargetId === homeZ.id) {
        // Already heading home along the wire -> keep remaining wire points & replace only the final room leg to desk!
        const remWire = wps.slice(0, enterIdx).filter(w => w.corridor);
        a.waypoints = [...remWire, ...legHome];
        return true;
      }

      // Heading away from home on the wire -> find nearest point on the wire and zip smoothly BACK toward home!
      const cable = remoteCables.find(c => c.localZoneId === homeZ.id || c.remoteZoneId === homeZ.id);
      if (cable && cable.points && cable.points.length >= 2) {
        const homeIsLocal = cable.localZoneId === homeZ.id;
        // Points ordered TOWARD home
        const towardHome = homeIsLocal ? [...cable.points].reverse() : [...cable.points];
        // Pick the closest segment on towardHome and keep all subsequent vertices leading home
        let bestSeg = 0;
        let bestD = Infinity;
        for (let i = 0; i < towardHome.length - 1; i++) {
          const ax = towardHome[i].x, ay = towardHome[i].y;
          const bx = towardHome[i + 1].x, by = towardHome[i + 1].y;
          const vx = bx - ax, vy = by - ay;
          const l2 = vx * vx + vy * vy || 1;
          const t = Math.max(0, Math.min(1, ((a.x - ax) * vx + (a.y - ay) * vy) / l2));
          const px = ax + vx * t, py = ay + vy * t;
          const d = Math.hypot(a.x - px, a.y - py);
          if (d < bestD) { bestD = d; bestSeg = i; }
        }
        const remBack = towardHome.slice(bestSeg + 1).map(pt => ({ x: pt.x, y: pt.y, corridor: true }));
        a.waypoints = [...remBack, ...legHome];
        return true;
      }
      return false;
    }

    function findCorridorBetweenZones(zA, zB) {
      if (!zA || !zB) return null;
      return remoteCables.find(
        c => (c.localZoneId === zA.id && c.remoteZoneId === zB.id) || (c.remoteZoneId === zA.id && c.localZoneId === zB.id),
      ) || null;
    }

    function sendActorHome(a) {
      const homeZ = zoneById.get(a.homeZoneId) || a.homeZone || a.zone;
      if (!homeZ) return;
      if (a.inCorridor) {
        if (rerouteMidWireToHome(a, homeZ)) return;
      }
      if (a.zone && a.zone.id !== homeZ.id) {
        const cable = findCorridorBetweenZones(a.zone, homeZ);
        if (cable) {
          const path = buildCrossMachineWalk(a.zone, homeZ, cable, a, { x: a.homeX, y: a.homeY });
          if (path && path.length > 0) {
            a.waypoints = path;
            return;
          }
        }
        // Fallback if corridor disappeared
        a.zone = homeZ; a.zoneId = homeZ.id; a.visitingZoneId = null; a.inCorridor = false;
        a.x = a.homeX; a.y = a.homeY; a.waypoints = [];
        return;
      }
      const p = planRoomPath(homeZ, a.x, a.y, a.homeX, a.homeY, a);
      if (p && p.length > 0) {
        a.waypoints = p;
      } else {
        // Fallback: never leave a returning actor stranded without waypoints!
        a.phaseTimer = Math.max(a.phaseTimer || 0, 1.8);
        a.waypoints = [{ x: a.homeX, y: a.homeY }];
      }
    }

    // ------------------------------------------------------------
    // Simulation Tick
    // ------------------------------------------------------------
    function updateSim(dt) {
      time += dt;
      // Smoothly expand/slide room boundaries, desks, and decay reorg flash effects!
      const layoutLerp = 1 - Math.exp(-10 * dt);
      for (const z of zones) {
        const st = zoneAnimState.get(z.id);
        if (st) {
          st.animX += (z.x - st.animX) * layoutLerp;
          st.animY += (z.y - st.animY) * layoutLerp;
          st.animW += (z.w - st.animW) * layoutLerp;
          st.animH += (z.h - st.animH) * layoutLerp;
          if (Math.abs(z.x - st.animX) < 0.35) st.animX = z.x;
          if (Math.abs(z.y - st.animY) < 0.35) st.animY = z.y;
          if (Math.abs(z.w - st.animW) < 0.35) st.animW = z.w;
          if (Math.abs(z.h - st.animH) < 0.35) st.animH = z.h;
          if (st.reorgFlash > 0) st.reorgFlash = Math.max(0, st.reorgFlash - dt * 1.35);
          if (st.reorgNoticeTtl > 0) st.reorgNoticeTtl = Math.max(0, st.reorgNoticeTtl - dt);
          z.animX = st.animX;
          z.animY = st.animY;
          z.animW = st.animW;
          z.animH = st.animH;
          z.reorgFlash = st.reorgFlash;
          z.reorgNoticeText = st.reorgNoticeText;
          z.reorgNoticeTtl = st.reorgNoticeTtl;
        }
        for (const d of z.desks) {
          const dst = d.animKey ? deskAnimState.get(d.animKey) : null;
          if (dst) {
            dst.x += (d.x - dst.x) * layoutLerp;
            dst.y += (d.y - dst.y) * layoutLerp;
            if (Math.abs(d.x - dst.x) < 0.35) dst.x = d.x;
            if (Math.abs(d.y - dst.y) < 0.35) dst.y = d.y;
            if (dst.reorgFlash > 0) dst.reorgFlash = Math.max(0, dst.reorgFlash - dt * 1.6);
            d.animX = dst.x;
            d.animY = dst.y;
            d.reorgFlash = dst.reorgFlash;
          } else {
            d.animX = d.x;
            d.animY = d.y;
          }
        }
      }

      cam.x += (cam.tx - cam.x) * Math.min(1, dt * 8.5);
      cam.y += (cam.ty - cam.y) * Math.min(1, dt * 8.5);
      cam.zoom += (cam.tzoom - cam.zoom) * Math.min(1, dt * 8.5);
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
        const homeZ = zoneById.get(a.homeZoneId) || a.homeZone || z;
        if (!z) continue;

        if (a.state !== 'idle') {
          if (a.chatPartnerId) clearChatPair(a);
          a.headingToDeskTimer = 0;
          a.idleMode = 'roam';
          if (a.inCorridor) {
            // Smoothly finish or reverse along the wire toward home — NEVER drop off the wire!
            const enterIdx = (a.waypoints || []).findIndex(w => w.enterZoneId);
            if (enterIdx < 0 || a.waypoints[enterIdx].enterZoneId !== homeZ.id) {
              rerouteMidWireToHome(a, homeZ);
            }
          } else {
            const awayFromHomeZone = homeZ && a.zoneId !== homeZ.id;
            const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
            if (awayFromHomeZone || distHome > 6) {
              if (!a.waypoints || a.waypoints.length === 0) {
                sendActorHome(a);
              }
            } else {
              a.x = a.homeX; a.y = a.homeY;
              a.inCorridor = false; a.visitingZoneId = null;
              a.waypoints = [];
            }
          }
        } else if (a.headingToDeskTimer > 0 && a.desk) {
          a.headingToDeskTimer = Math.max(0, a.headingToDeskTimer - dt);
          if (a.chatPartnerId) clearChatPair(a);
          a.idleMode = 'heading';
          if (a.inCorridor) {
            const enterIdx = (a.waypoints || []).findIndex(w => w.enterZoneId);
            if (enterIdx < 0 || a.waypoints[enterIdx].enterZoneId !== homeZ.id) {
              rerouteMidWireToHome(a, homeZ);
            }
          } else {
            const awayFromHomeZone = homeZ && a.zoneId !== homeZ.id;
            const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
            if (awayFromHomeZone || distHome > 6) {
              if (!a.waypoints || a.waypoints.length === 0) {
                sendActorHome(a);
              }
            } else {
              a.x = a.homeX; a.y = a.homeY;
              a.inCorridor = false; a.visitingZoneId = null;
              a.waypoints = [];
              a.moving = false;
              if (a.headingToDeskTimer <= 0) {
                a.idleMode = 'slack';
                a.idleModeTimer = 6 + Math.random() * 6;
              }
            }
          }
        } else if (curfewMode) {
          if (a.chatPartnerId && a.idleMode === 'chat') {
            const partner = actorById.get(a.chatPartnerId);
            const bothAtHome = partner && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 10 && Math.hypot(partner.x - partner.homeX, partner.y - partner.homeY) <= 10;
            if (!bothAtHome) clearChatPair(a);
          }
          if (a.idleMode !== 'chat') a.idleMode = a.desk ? 'slack' : 'roam';
          if (a.inCorridor) {
            const enterIdx = (a.waypoints || []).findIndex(w => w.enterZoneId);
            if (enterIdx < 0 || a.waypoints[enterIdx].enterZoneId !== homeZ.id) {
              rerouteMidWireToHome(a, homeZ);
            }
          } else {
            const awayFromHomeZone = homeZ && a.zoneId !== homeZ.id;
            const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
            if (awayFromHomeZone || distHome > 6) {
              if (!a.waypoints || a.waypoints.length === 0) {
                sendActorHome(a);
              }
            } else {
              a.x = a.homeX; a.y = a.homeY;
              a.inCorridor = false; a.visitingZoneId = null;
              a.waypoints = [];
              a.moving = false;
            if (a.idleMode === 'chat' && a.chatPartnerId) {
              const partner = actorById.get(a.chatPartnerId);
              if (!partner || partner.zoneId !== a.zoneId || partner.state !== 'idle' || partner.chatPartnerId !== a.id) {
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
            const awayFromHomeZone = homeZ && a.zoneId !== homeZ.id;
            const distHome = Math.hypot(a.homeX - a.x, a.homeY - a.y);
            if (awayFromHomeZone || distHome > 6) {
              if (!a.waypoints || a.waypoints.length === 0) {
                sendActorHome(a);
              }
            } else {
              a.x = a.homeX; a.y = a.homeY;
              a.inCorridor = false; a.visitingZoneId = null;
              a.waypoints = [];
              if (a.idleModeTimer <= 0) {
                a.idleMode = 'roam';
                a.idleModeTimer = 7 + Math.random() * 9;
                a.wanderWait = 0.3;
              }
            }
          } else {
            // 'roam' mode: stroll inside own room OR cross the walkable skybridge to visit linked machine's room!
            if (a.visitingZoneId && a.visitingZoneId !== a.homeZoneId) {
              a.visitTimer = (a.visitTimer ?? 14) - dt;
            }
            if (a.idleModeTimer <= 0 && (!a.waypoints || a.waypoints.length === 0)) {
              const roll = Math.random();
              if (a.visitingZoneId && a.visitingZoneId !== a.homeZoneId && (a.visitTimer <= 0 || roll < 0.5)) {
                // Head back home across the skybridge!
                a.idleMode = a.desk ? 'slack' : 'roam';
                a.idleModeTimer = 9 + Math.random() * 10;
                sendActorHome(a);
              } else if (a.desk && roll < 0.44) {
                a.idleMode = 'slack';
                a.idleModeTimer = 9 + Math.random() * 11;
              } else {
                a.idleModeTimer = 7 + Math.random() * 8;
              }
            }
            if (a.idleMode === 'roam' && (!a.waypoints || a.waypoints.length === 0)) {
              a.wanderWait -= dt;
              if (a.wanderWait <= 0) {
                let chosen = null;
                // Cross-machine skybridge visiting!
                // - Trusted (local or paired) agents can walk freely across the corridor straight into the partner room!
                // - Untrusted external guests can cross the corridor ONLY into the local room's isolation/visitor zone!
                if (!a.visitingZoneId && a.roomId !== '__plaza__' && Math.random() < 0.42) {
                  const linkedCables = remoteCables.filter(
                    c => c.roomId === a.roomId && (c.localZoneId === z.id || c.remoteZoneId === z.id),
                  );
                  if (linkedCables.length > 0) {
                    const cable = linkedCables[Math.floor(Math.random() * linkedCables.length)];
                    const targetZId = cable.localZoneId === z.id ? cable.remoteZoneId : cable.localZoneId;
                    const targetZ = zoneById.get(targetZId);
                    // Local agents only cross into paired rooms (or visit to greet); external guests enter isolation zone only!
                    const allowed = targetZ && (
                      a.trust === 'paired' ||
                      (a.trust === 'local' && targetZ.paired) ||
                      (a.trust === 'external' && !targetZ.isRemote && Boolean(targetZ.visitorArea))
                    );
                    if (allowed) {
                      const dest = pickWalkablePoint(targetZ, a.trust === 'external', a);
                      const crossPath = buildCrossMachineWalk(z, targetZ, cable, a, dest);
                      if (crossPath && crossPath.length > 0) {
                        chosen = crossPath;
                        a.visitTimer = 11 + Math.random() * 10;
                        portalFlashes.set(a.roomId, 0.7);
                      }
                    }
                  }
                }
                if (!chosen && a.greetCooldown <= 0 && Math.random() < 0.35) {
                  const buddies = actors.filter(o => o !== a && !o.inCorridor && o.zoneId === a.zoneId && o.state === 'idle' && o.idleMode === 'roam' && !o.chatPartnerId && o.greetCooldown <= 0);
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
                    const dest = pickWalkablePoint(z, a.trust === 'external' && !z.isRemote, a);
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
        if (wp) {
          a.tx = wp.x; a.ty = wp.y;
          if (wp.corridor) {
            if (!a.inCorridor) {
              // Entering the wire! Flash spark + ring at the socket terminal
              const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
              rings.push({ x: a.x, y: a.y - 8, r: 4, maxR: 26, alpha: 0.9, color: '#38bdf8' });
              spawnParticles(a.x, a.y - 8, style.glow || '#38bdf8', 8);
              portalFlashes.set(a.roomId, 1.0);
            }
            a.inCorridor = true;
          } else if (wp.enterZoneId) {
            const nz = zoneById.get(wp.enterZoneId);
            if (nz) {
              a.zone = nz;
              a.zoneId = nz.id;
              a.visitingZoneId = (nz.id === a.homeZoneId) ? null : nz.id;
            }
            if (a.inCorridor) {
              // Popping out of the wire into the room! Crisp electric rematerialize burst
              const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
              rings.push({ x: a.x, y: a.y - 6, r: 5, maxR: 32, alpha: 0.95, color: '#38bdf8' });
              spawnParticles(a.x, a.y - 12, style.glow || '#38bdf8', 10);
              a.selectPop = 0.65;
              portalFlashes.set(a.roomId, 1.0);
            }
            a.inCorridor = false;
          }
        } else {
          a.inCorridor = false;
        }
        const dx = a.tx - a.x, dy = a.ty - a.y;
        const dist = Math.hypot(dx, dy);
        a._preDist = dist;
        const speed = a.inCorridor
          ? 270
          : a.state === 'super'
            ? 175
            : a.state === 'busy'
              ? 142
              : (a.headingToDeskTimer > 0 ? 48 : 56);
        if (wp && dist > 5) {
          const step = Math.min(dist, speed * dt);
          a.x += (dx / dist) * step;
          a.y += (dy / dist) * step;
          if (!a.inCorridor) resolveActorStaticCollisions(a);
          a.facing = dx >= 0 ? 1 : -1;
          a.walkPhase += dt * (a.inCorridor ? 18 : a.state === 'super' ? 16 : a.state === 'busy' ? 13.5 : a.headingToDeskTimer > 0 ? 6.2 : 7.2);
          a.moving = true;
        } else {
          if (a.waypoints && a.waypoints.length > 0) a.waypoints.shift();
          a.moving = Boolean(a.waypoints && a.waypoints.length > 0);
          if (!a.moving) a.inCorridor = false;
          a.walkPhase += dt * (a.state === 'super' ? 22 : a.state === 'busy' ? 11 : 2.2);
        }
      }

      // Helper: is this actor actively trying to return to its own desk?
      const isReturningHome = (actor) => {
        if (!actor || !actor.desk) return false;
        const wantsDesk = actor.state !== 'idle' || actor.idleMode === 'slack' || actor.headingToDeskTimer > 0 || curfewMode;
        if (!wantsDesk) return false;
        const hz = zoneById.get(actor.homeZoneId) || actor.homeZone || actor.zone;
        return (hz && actor.zoneId !== hz.id) || Math.hypot(actor.homeX - actor.x, actor.homeY - actor.y) > 6;
      };

      // Iterative Circle-vs-Circle + Circle-vs-Desk solver (3 passes) — ZERO volume collision inside corridors!
      // Actors in short ghost/phase-through mode (phaseTimer > 0, triggered only if genuinely wedged returning home)
      // briefly slip past seated neighbors cleanly so nobody EVER gets permanently trapped behind another desk!
      const minPairDist = ACTOR_RADIUS * 2 + 4;
      const isAnchored = (actor) => (actor.state !== 'idle' || actor.idleMode === 'slack' || actor.idleMode === 'chat') && !actor.moving;
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < actors.length; i++) {
          const a = actors[i];
          if (!a.zone || a.inCorridor || (a.phaseTimer || 0) > 0) continue;
          for (let j = i + 1; j < actors.length; j++) {
            const b = actors[j];
            if (b.inCorridor || (b.phaseTimer || 0) > 0 || b.zoneId !== a.zoneId || !b.zone) continue;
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
              // Yield rule: only idle ROAMERS yield — NEVER clear waypoints of an actor heading back to its own desk!
              if (iter === 0 && a.state === 'idle' && b.state === 'idle') {
                const endA = a.waypoints && a.waypoints.length ? a.waypoints[a.waypoints.length - 1] : null;
                const endB = b.waypoints && b.waypoints.length ? b.waypoints[b.waypoints.length - 1] : null;
                if (endA && !isReturningHome(a) && Math.hypot(endA.x - b.x, endA.y - b.y) < minPairDist + 6) {
                  a.waypoints = []; a.wanderWait = 0.9 + Math.random() * 1.4;
                } else if (endB && !isReturningHome(b) && Math.hypot(endB.x - a.x, endB.y - a.y) < minPairDist + 6) {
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
        tcoder: ['T-Coder 编码中…', '执行任务中…', '核对上下文'],
        tdesk:  ['传神思考中…', '整理事项中…', '处理桌面会话…'],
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
          zoneAmbientCount.set(a.zoneId, (zoneAmbientCount.get(a.zoneId) || 0) + 1);
        }
      }

      for (const a of actors) {
        if (a.greetCooldown > 0) a.greetCooldown = Math.max(0, a.greetCooldown - dt);
        if (a.state !== 'offline' && !a.bubble) {
          a.chatterWait = (a.chatterWait ?? 5) - dt;
          if (a.chatterWait <= 0) {
            const maxPerZone = a.roomId === '__plaza__' ? 3 : 2;
            const curCnt = zoneAmbientCount.get(a.zoneId) || 0;
            if (curCnt < maxPerZone) {
              if (a.state === 'busy' || a.state === 'super') {
                const rawSum = (a.activitySummary || '').trim();
                const pool = WORK_FALLBACK[a.agent] || WORK_FALLBACK.unknown;
                const text = rawSum
                  ? (chkPrivacy.checked ? '处理任务中…' : shortLabel(rawSum, 18))
                  : pool[(a.hash + Math.floor(time)) % pool.length];
                a.bubble = { text, ttl: 3.4, maxTtl: 3.4, kind: 'work', ambient: true };
                zoneAmbientCount.set(a.zoneId, curCnt + 1);
                a.chatterWait = 6.5 + Math.random() * 5.5;
              } else if (a.state === 'idle' && a.idleMode !== 'chat') {
                const isSlack = a.idleMode === 'slack' && !a.moving && a.desk;
                const pool = isSlack ? SLACK_LINES : IDLE_LINES;
                const text = pool[(a.hash + Math.floor(time * 0.7)) % pool.length];
                a.bubble = { text, ttl: 2.9, maxTtl: 2.9, kind: isSlack ? 'slack' : 'idle', ambient: true };
                zoneAmbientCount.set(a.zoneId, curCnt + 1);
                a.chatterWait = isSlack ? (7.5 + Math.random() * 7) : (10 + Math.random() * 9);
              } else if (a.state === 'sleep' && a.mailboxCount > 0) {
                a.bubble = { text: '信筒有 ' + a.mailboxCount + ' 条待看', ttl: 3.0, maxTtl: 3.0, kind: 'sleep', ambient: true };
                zoneAmbientCount.set(a.zoneId, curCnt + 1);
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

      // Pair up two idle agents for multi-turn chat (never interrupt anyone currently zipping inside a wire!)
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i];
        if (a.inCorridor || a.state !== 'idle' || a.chatPartnerId || a.greetCooldown > 0) continue;
        if (!curfewMode && a.idleMode !== 'roam') continue;
        if (curfewMode && (a.moving || Math.hypot(a.x - a.homeX, a.y - a.homeY) > 10)) continue;
        const curCnt = zoneAmbientCount.get(a.zoneId) || 0;
        if (curCnt >= 2) continue;
        for (let j = i + 1; j < actors.length; j++) {
          const b = actors[j];
          if (b.inCorridor || b.zoneId !== a.zoneId || b.state !== 'idle' || b.chatPartnerId || b.greetCooldown > 0) continue;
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
            zoneAmbientCount.set(a.zoneId, curCnt + 1);
            break;
          }
        }
      }

      // Post-solver stall & orbit detector (skip actors currently zipping unobstructed along a wire!)
      for (const a of actors) {
        if (a.phaseTimer > 0) a.phaseTimer = Math.max(0, a.phaseTimer - dt);
        if (a.inCorridor) { a.stuckTime = 0; a.homeStuckCount = 0; continue; }
        const headingHome = isReturningHome(a);
        if (a.moving && a.waypoints && a.waypoints.length > 0) {
          const postDist = Math.hypot(a.tx - a.x, a.ty - a.y);
          const goalProgress = (a._preDist ?? postDist) - postDist;
          const moveSpeed = a.state === 'super' ? 175 : a.state === 'busy' ? 142 : (a.headingToDeskTimer > 0 ? 48 : 56);
          const expected = moveSpeed * dt;
          if (goalProgress < expected * 0.25) {
            a.stuckTime = (a.stuckTime || 0) + dt;
            if (a.stuckTime > 0.45) {
              a.stuckTime = 0;
              if (headingHome && a.zone) {
                a.homeStuckCount = (a.homeStuckCount || 0) + 1;
                const homeZ = zoneById.get(a.homeZoneId) || a.homeZone || a.zone;
                if (a.zone.id !== homeZ.id) {
                  sendActorHome(a);
                } else if (a.homeStuckCount === 1) {
                  // First stall: replan cleanly around seated peers with fine grid
                  const replanned = planRoomPath(homeZ, a.x, a.y, a.homeX, a.homeY, a);
                  if (replanned && replanned.length > 0) a.waypoints = replanned;
                  else a.phaseTimer = 1.6;
                } else if (a.homeStuckCount === 2) {
                  // Second stall: briefly slip past blocking peers (keep desk AABB solid!) along a desk-only path
                  a.phaseTimer = 1.8;
                  const replanned = planRoomPath(homeZ, a.x, a.y, a.homeX, a.homeY, a, { ignorePeers: true });
                  a.waypoints = (replanned && replanned.length > 0) ? replanned : [{ x: a.homeX, y: a.homeY }];
                } else {
                  // Final safety net: never stay permanently wedged — seat cleanly at own desk
                  a.x = a.homeX; a.y = a.homeY; a.waypoints = []; a.moving = false;
                  a.homeStuckCount = 0; a.phaseTimer = 0;
                }
              } else {
                // Idle roamer got blocked -> pause briefly and pick a fresh roam point
                a.waypoints = [];
                a.wanderWait = 0.5 + Math.random() * 0.9;
                a.homeStuckCount = 0;
              }
            }
          } else {
            a.stuckTime = Math.max(0, (a.stuckTime || 0) - dt * 2);
            if (goalProgress > expected * 0.6) {
              a.homeStuckCount = 0;
            }
          }
        } else {
          a.stuckTime = 0;
          if (!headingHome) a.homeStuckCount = 0;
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
        let px, py, dpx, dpy;
        if (p.viaPoints && p.viaPoints.length >= 2) {
          p.viaPoints[p.viaPoints.length - 1] = { x: p.ex, y: p.ey };
          let totalLen = 0;
          const segLens = [];
          for (let k = 0; k < p.viaPoints.length - 1; k++) {
            const sl = Math.hypot(p.viaPoints[k + 1].x - p.viaPoints[k].x, p.viaPoints[k + 1].y - p.viaPoints[k].y);
            segLens.push(sl);
            totalLen += sl;
          }
          let targetD = u * Math.max(1, totalLen);
          let segIdx = 0;
          while (segIdx < segLens.length - 1 && targetD > segLens[segIdx]) {
            targetD -= segLens[segIdx];
            segIdx++;
          }
          const segL = Math.max(1, segLens[segIdx]);
          const su = Math.min(1, targetD / segL);
          const aPt = p.viaPoints[segIdx];
          const bPt = p.viaPoints[segIdx + 1];
          px = aPt.x + (bPt.x - aPt.x) * su;
          py = aPt.y + (bPt.y - aPt.y) * su;
          dpx = bPt.x - aPt.x;
          dpy = bPt.y - aPt.y;
        } else {
          px = p.sx + (p.ex - p.sx) * u;
          py = p.sy + (p.ey - p.sy) * u - Math.sin(u * Math.PI) * p.arc;
          dpx = p.ex - p.sx;
          dpy = (p.ey - p.sy) - Math.cos(u * Math.PI) * Math.PI * p.arc;
        }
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
            if (target.state === 'idle' && (awayFromDesk || target.inCorridor)) {
              // Start heading back to desk upon receiving a message!
              // CRITICAL: If currently inside a cross-machine wire, NEVER clear waypoints (that would derail off the wire)!
              // Instead smoothly reverse/continue along the wire directly to home!
              if (target.chatPartnerId) clearChatPair(target);
              target.headingToDeskTimer = 12;
              target.idleMode = 'heading';
              if (target.inCorridor) {
                const homeZ = zoneById.get(target.homeZoneId) || target.homeZone || target.zone;
                rerouteMidWireToHome(target, homeZ);
              } else {
                target.waypoints = [];
              }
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

    /** Crisp 10px pixel vector brand emblem so Agent type is recognizable visually without lengthening the nameplate! */
    function drawAgentEmblem(c, x, y, agent, size) {
      const s = size || 5.2;
      c.save();
      c.translate(x, y);
      if (agent === 'claude') {
        // Claude orange 6-ray starburst spark
        c.strokeStyle = '#fb923c';
        c.lineWidth = 1.5;
        c.lineCap = 'round';
        for (let k = 0; k < 3; k++) {
          const ang = (k * Math.PI) / 3;
          c.beginPath();
          c.moveTo(-Math.cos(ang) * s, -Math.sin(ang) * s);
          c.lineTo(Math.cos(ang) * s, Math.sin(ang) * s);
          c.stroke();
        }
        c.fillStyle = '#fde68a';
        c.beginPath();
        c.arc(0, 0, 1.5, 0, Math.PI * 2);
        c.fill();
      } else if (agent === 'codex') {
        // Codex emerald hexagon node
        c.fillStyle = '#15803d';
        c.strokeStyle = '#4ade80';
        c.lineWidth = 1.3;
        c.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k * Math.PI) / 3 - Math.PI / 6;
          const px = Math.cos(ang) * s;
          const py = Math.sin(ang) * s;
          if (k === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = '#bbf7d0';
        c.beginPath();
        c.arc(0, 0, 1.5, 0, Math.PI * 2);
        c.fill();
      } else if (agent === 'agy') {
        // Antigravity indigo delta-A + orbit ring
        c.strokeStyle = '#a5b4fc';
        c.lineWidth = 1.25;
        c.beginPath();
        c.ellipse(0, 0.4, s * 1.15, s * 0.45, -0.35, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = '#818cf8';
        c.beginPath();
        c.moveTo(0, -s);
        c.lineTo(s * 0.72, s * 0.75);
        c.lineTo(-s * 0.72, s * 0.75);
        c.closePath();
        c.fill();
        c.fillStyle = '#e0e7ff';
        c.fillRect(-1, -1.2, 2, 2);
      } else if (agent === 'tcoder') {
        // T-Coder Transsion-purple crisp 'T' emblem inside rounded badge
        c.fillStyle = '#5500c8';
        c.strokeStyle = '#c9b3ff';
        c.lineWidth = 1.2;
        drawRoundRect(c, -s, -s, s * 2, s * 2, 2.2);
        c.fill();
        c.stroke();
        c.fillStyle = '#ffffff';
        c.fillRect(-s * 0.62, -s * 0.56, s * 1.24, s * 0.34);
        c.fillRect(-s * 0.18, -s * 0.25, s * 0.36, s * 0.85);
      } else if (agent === 'tdesk') {
        // T-Desk ocean-cyan rounded desktop badge with crisp 'D' / desktop glyph
        c.fillStyle = '#0369a1';
        c.strokeStyle = '#7dd3fc';
        c.lineWidth = 1.2;
        drawRoundRect(c, -s, -s, s * 2, s * 2, 2.4);
        c.fill();
        c.stroke();
        c.fillStyle = '#ffffff';
        c.fillRect(-s * 0.58, -s * 0.54, s * 0.34, s * 1.08);
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(1.1, s * 0.3);
        c.beginPath();
        c.arc(-s * 0.24, 0, s * 0.44, -Math.PI * 0.5, Math.PI * 0.5);
        c.stroke();
      } else {
        // Generic CLI terminal mini-box (prompt glyph)
        c.fillStyle = '#334155';
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 1.1;
        drawRoundRect(c, -s, -s * 0.8, s * 2, s * 1.6, 2);
        c.fill();
        c.stroke();
        c.strokeStyle = '#cbd5e1';
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(-s * 0.55, -s * 0.35);
        c.lineTo(-s * 0.1, 0);
        c.lineTo(-s * 0.55, s * 0.35);
        c.moveTo(s * 0.1, s * 0.35);
        c.lineTo(s * 0.58, s * 0.35);
        c.stroke();
      }
      c.restore();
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
      const isFocused = focusedRoomId && (focusedRoomId === z.id || (z.type === 'room' && focusedRoomId === z.roomId));
      const isHovered = hoveredTarget && hoveredTarget.type === 'zone' && hoveredTarget.zone === z;
      const zx = typeof z.animX === 'number' ? z.animX : z.x;
      const zy = typeof z.animY === 'number' ? z.animY : z.y;
      const zw = typeof z.animW === 'number' ? z.animW : z.w;
      const zh = typeof z.animH === 'number' ? z.animH : z.h;
      const rf = z.reorgFlash || 0;

      ctx.save();
      if (z.stale && !isFocused) ctx.globalAlpha = 0.64;

      // When dragging a movable actor, softly guide valid local drop zones (rooms + courtyard) so user immediately sees where they can drop!
      if (dragActor.active && dragActor.actor && !z.isRemote && z.id !== dragActor.actor.roomId) {
        const canDrop = z.type === 'room' || (z.type === 'plaza' && dragActor.actor.actorKind === 'peer');
        if (canDrop && dragActor.dropZone !== z) {
          ctx.save();
          ctx.strokeStyle = z.type === 'plaza' ? 'rgba(244,63,94,0.45)' : 'rgba(34,197,94,0.45)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          drawRoundRect(ctx, zx - 3, zy - 3, zw + 6, zh + 6, 12);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (z.type === 'plaza') {
        const isDropHere = dragActor.active && dragActor.dropZone === z && dragActor.actor && dragActor.actor.roomId !== '__plaza__';
        ctx.fillStyle = floorPatternCache.yard || P.plazaFloor;
        drawRoundRect(ctx, zx, zy, zw, zh, 12);
        ctx.fill();
        if (isDropHere) {
          ctx.fillStyle = 'rgba(244,63,94,0.14)';
          drawRoundRect(ctx, zx, zy, zw, zh, 12);
          ctx.fill();
        }
        ctx.strokeStyle = isDropHere ? '#f43f5e' : isFocused ? '#38bdf8' : isHovered ? '#34d399' : P.plazaBorder;
        ctx.lineWidth = isDropHere ? 3 : isFocused ? 2.5 : 1.5;
        ctx.setLineDash([7, 5]);
        drawRoundRect(ctx, zx, zy, zw, zh, 12);
        ctx.stroke();
        ctx.setLineDash([]);

        // Courtyard label plaque
        ctx.fillStyle = P.plaqueBg;
        drawRoundRect(ctx, zx + 12, zy + 8, isDropHere ? 210 : 172, 20, 5);
        ctx.fill();
        ctx.fillStyle = isDropHere ? '#f43f5e' : '#34d399';
        ctx.beginPath();
        ctx.arc(zx + 23, zy + 18, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = P.plaqueText;
        ctx.font = '700 11px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(isDropHere ? '松手退回庭院（退出原房间）' : ('未入房庭院 (' + z.peerCount + ')'), zx + 32, zy + 18.5);

        drawPixelPlant(ctx, zx + zw - 24, zy + 24);
        drawPixelPlant(ctx, zx + 24, zy + zh - 18);
        ctx.restore();
        return;
      }

      // 2.5D Room with North Back-Wall Facade & Interior Cast Shadow
      ctx.fillStyle = floorPatternCache.room || P.roomFloor;
      drawRoundRect(ctx, zx, zy, zw, zh, 10);
      ctx.fill();

      // Reorg expansion cyan/gold shimmer sweep across room floor when columns auto-expand!
      if (rf > 0.01) {
        ctx.save();
        ctx.beginPath();
        drawRoundRect(ctx, zx, zy, zw, zh, 10);
        ctx.clip();
        const sweepPos = (1 - rf) * (zw + 140) - 70;
        const swGrad = ctx.createLinearGradient(zx + sweepPos - 60, zy, zx + sweepPos + 60, zy + zh * 0.4);
        swGrad.addColorStop(0, 'rgba(56,189,248,0)');
        swGrad.addColorStop(0.5, 'rgba(125,211,252,' + (rf * 0.28).toFixed(3) + ')');
        swGrad.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = swGrad;
        ctx.fillRect(zx, zy, zw, zh);
        ctx.restore();
      }

      // North back wall
      ctx.fillStyle = P.roomWall;
      ctx.beginPath();
      ctx.roundRect(zx + 1, zy + 1, zw - 2, WALL_H, [9, 9, 0, 0]);
      ctx.fill();
      ctx.fillStyle = P.roomWallCap;
      ctx.fillRect(zx + 1, zy + WALL_H, zw - 2, 2);

      // Subtle architectural cast shadow below north wall
      const shGrad = ctx.createLinearGradient(0, zy + WALL_H + 2, 0, zy + WALL_H + 14);
      shGrad.addColorStop(0, P.roomShadow);
      shGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shGrad;
      ctx.fillRect(zx + 2, zy + WALL_H + 2, zw - 4, 12);

      // Wall fixtures (mini whiteboard / server LEDs) on wider rooms
      if (zw >= 340) {
        const wbX = zx + zw - (z.hasRemote ? 114 : 76);
        ctx.fillStyle = mapTheme === 'warm' ? '#f8f5ee' : '#0f172a';
        ctx.fillRect(wbX, zy + 5, 42, 12);
        ctx.strokeStyle = P.roomWallCap;
        ctx.lineWidth = 1;
        ctx.strokeRect(wbX, zy + 5, 42, 12);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(wbX + 4, zy + 9, 14, 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(wbX + 4, zy + 13, 22, 2);
      }

      // Visitor isolation vestibule (only when untrusted external remote guests are linked to this room)
      if (z.visitorArea) {
        const v = z.visitorArea;
        ctx.fillStyle = P.visitorFloor;
        drawRoundRect(ctx, v.x, v.y, v.w, v.h, 7);
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        drawRoundRect(ctx, v.x, v.y, v.w, v.h, 7);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fbbf24';
        ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('隔离访客区', v.x + v.w * 0.5, v.y + 5);
      }

      // Subtle room prop in bottom-left corner
      if (zw >= 320 && zh >= 240) {
        drawPixelCoffeeStation(ctx, zx + 24, zy + zh - 20);
      }

      // Clean wire jack / socket terminal on the room wall where the cross-machine cable plugs in!
      if (z.portal) {
        const fl = portalFlashes.get(z.roomId || z.id) || 0;
        const px = z.portal.side === 'right' ? (zx + zw) : zx;
        const py = zy + WALL_H + (zh - WALL_H) * 0.5;
        const wireCol = z.isRemote && z.paired === false ? '#f59e0b' : '#38bdf8';
        ctx.save();
        // Outer glow pulse when an agent or message zips through the wire
        ctx.fillStyle = fl > 0
          ? 'rgba(56,189,248,0.42)'
          : (z.isRemote && z.paired === false ? 'rgba(245,158,11,0.18)' : 'rgba(56,189,248,0.18)');
        ctx.beginPath();
        ctx.arc(px, py, 9 + fl * 5, 0, Math.PI * 2);
        ctx.fill();
        // Socket ring + bright core
        ctx.fillStyle = mapTheme === 'warm' ? '#f8fafc' : '#0f172a';
        ctx.strokeStyle = fl > 0 ? '#7dd3fc' : wireCol;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = fl > 0 ? '#ffffff' : wireCol;
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Room border (highlighted on drop-target / reorg flash / focus / hover)
      const isDropRoom = !z.isRemote && dragActor.active && dragActor.dropZone === z && dragActor.actor && dragActor.actor.roomId !== z.id;
      if (isDropRoom) {
        ctx.fillStyle = 'rgba(56,189,248,0.14)';
        drawRoundRect(ctx, zx, zy, zw, zh, 10);
        ctx.fill();
      }
      ctx.strokeStyle = isDropRoom ? '#22c55e' : rf > 0.05 ? '#7dd3fc' : isFocused ? '#38bdf8' : isHovered ? '#7dd3fc' : (z.isRemote ? (z.paired ? 'rgba(56,189,248,0.68)' : '#64748b') : P.roomBorder);
      ctx.lineWidth = isDropRoom ? 3.2 : rf > 0.05 ? (2.2 + rf * 2.2) : isFocused ? 2.8 : isHovered ? 2 : 1.5;
      if (z.isRemote && z.paired === false) ctx.setLineDash([5, 4]);
      drawRoundRect(ctx, zx, zy, zw, zh, 10);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rf > 0.05) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251,191,36,' + (rf * 0.55).toFixed(3) + ')';
        ctx.lineWidth = 1.5;
        drawRoundRect(ctx, zx - 3 * rf, zy - 3 * rf, zw + 6 * rf, zh + 6 * rf, 12);
        ctx.stroke();
        ctx.restore();
      }

      // Wall plaque title (concise, no extra tag bloat)
      const titleText = isDropRoom
        ? ('松手加入 · ' + z.label)
        : (z.label + '  ·  ' + z.peerCount);
      ctx.font = '700 11.5px -apple-system, system-ui, sans-serif';
      const tw = Math.min(zw - (z.isRemote ? 24 : 58), ctx.measureText(titleText).width + 32);
      ctx.fillStyle = isDropRoom ? '#065f46' : P.plaqueBg;
      drawRoundRect(ctx, zx + 10, zy + 3, tw, 17, 4);
      ctx.fill();
      drawPixelLock(ctx, zx + 20, zy + 12, z.locked);
      ctx.fillStyle = P.plaqueText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shortLabel(titleText, 26), zx + 30, zy + 12);

      // Subtle floating reorg pill next to room title when columns auto-expand!
      if (z.reorgNoticeTtl > 0 && z.reorgNoticeText) {
        const na = Math.min(1, z.reorgNoticeTtl * 1.4);
        ctx.save();
        ctx.globalAlpha = na;
        ctx.font = '600 10px -apple-system, system-ui, sans-serif';
        const nw = ctx.measureText(z.reorgNoticeText).width + 14;
        const nx = zx + 10 + tw + 6;
        if (nx + nw < zx + zw - 28) {
          ctx.fillStyle = 'rgba(14,165,233,0.24)';
          ctx.strokeStyle = 'rgba(125,211,252,0.75)';
          ctx.lineWidth = 1;
          drawRoundRect(ctx, nx, zy + 3.5, nw, 16, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(z.reorgNoticeText, nx + 7, zy + 12);
        }
        ctx.restore();
      }

      // Room Close button ONLY on local machine rooms (never close remote machine rooms!)
      if (!z.isRemote) {
        const closeX = zx + zw - 22;
        const closeY = zy + 3;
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
      } else {
        z.closeBtn = null;
      }

      if (z.stale) {
        ctx.fillStyle = 'rgba(148,163,184,0.85)';
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText('24h+ 静默', zx + zw - 28, zy + 12);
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
      const dxOff = (typeof d.animX === 'number' ? d.animX : d.x) - d.x;
      const dyOff = (typeof d.animY === 'number' ? d.animY : d.y) - d.y;
      const drf = d.reorgFlash || 0;

      ctx.save();
      if (Math.abs(dxOff) > 0.1 || Math.abs(dyOff) > 0.1) {
        ctx.translate(dxOff, dyOff);
      }

      // Soft cyan reorg flash ring under desk while sliding into expanded grid position
      if (drf > 0.02) {
        ctx.strokeStyle = 'rgba(125,211,252,' + (drf * 0.72).toFixed(3) + ')';
        ctx.lineWidth = 1.8;
        drawRoundRect(ctx, d.x - DESK_HALF_W - 4 * drf, d.y - DESK_HALF_H - 4 * drf, (DESK_HALF_W + 4 * drf) * 2, (DESK_HALF_H + 4 * drf) * 2, 7);
        ctx.stroke();
      }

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

      // Desk brand emblem on front-left corner of desk so each workstation visually signals Claude / Codex / AGY / CLI!
      drawAgentEmblem(ctx, d.x - DESK_HALF_W + 10, d.y + 7, d.agentType, 3.8);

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

    const SKIN_TONES = [
      { base: '#fde2cf', blush: 'rgba(244,114,182,0.44)', dark: false }, // porcelain fair
      { base: '#f5cfa8', blush: 'rgba(244,114,182,0.42)', dark: false }, // warm ivory / East Asian
      { base: '#e2ae7d', blush: 'rgba(232,112,132,0.38)', dark: false }, // golden olive / tan
      { base: '#c48655', blush: 'rgba(220,96,112,0.34)',  dark: false }, // caramel bronze
      { base: '#9b633c', blush: 'rgba(235,120,130,0.30)', dark: true  }, // rich chestnut brown
      { base: '#6e4228', blush: 'rgba(240,135,145,0.28)', dark: true  }, // deep espresso brown
    ];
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
      const skinPal = SKIN_TONES[Math.floor(h / 7) % SKIN_TONES.length];
      const hairPal = HAIR_COLORS[h % HAIR_COLORS.length];
      return {
        skin: skinPal.base,
        blush: skinPal.blush,
        darkSkin: skinPal.dark,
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

      // Torso / Engine Silhouette — ALWAYS render real Agent outfit (even for external guests!)
      // so remote Claude / Codex / AGY / CLI look identical to local agents, plus a crisp brand logo pin on chest!
      const torsoY = -17 - bob;
      if (a.agent === 'agy') {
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
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        ctx.fillStyle = style.trim;
        ctx.fillRect(-5, torsoY + 1, 10, 2.2);
      } else if (a.agent === 'claude') {
        // Claude warm terracotta cardigan + cream shirt
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        if (!seated) {
          ctx.fillStyle = '#fef3c7';
          ctx.fillRect(-2.2, torsoY + 1, 4.4, 10.5);
        } else {
          ctx.fillStyle = style.trim;
          ctx.fillRect(-4, torsoY + 1, 8, 2);
        }
      } else if (a.agent === 'codex') {
        // Codex emerald tech-jacket + mint stripe
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        ctx.fillStyle = style.dark;
        ctx.fillRect(-1, torsoY, 2, 13);
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 2, 4, 2);
        ctx.fillRect(2, torsoY + 8, 4, 1.8);
      } else if (a.agent === 'tcoder') {
        // T-Coder Transsion-purple jacket + lavender shoulder bar
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        ctx.fillStyle = style.dark;
        ctx.fillRect(-8, torsoY, 16, 3);
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 1, 12, 1.4);
      } else if (a.agent === 'tdesk') {
        // T-Desk ocean-cyan jacket + sky-blue V-lapel & cuff trim
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        ctx.fillStyle = style.dark;
        ctx.fillRect(-8, torsoY + 9.5, 16, 3.5);
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 1, 4.5, 2);
        ctx.fillRect(1.5, torsoY + 1, 4.5, 2);
      } else {
        ctx.fillStyle = style.jacket;
        drawRoundRect(ctx, -8, torsoY, 16, 13, 3);
        ctx.fill();
        ctx.strokeStyle = a.trust === 'external' ? '#f59e0b' : outline;
        ctx.lineWidth = a.trust === 'external' ? 1.2 : 0.8;
        ctx.stroke();
        ctx.fillStyle = style.trim;
        ctx.fillRect(-6, torsoY + 2, 12, 2.2);
      }
      // Subtle visual brand logo emblem right on the character's chest/back so Agent type is worn on the body (NOT stuffed into the nameplate!)
      drawAgentEmblem(ctx, 0, torsoY + 6.8, a.agent, 3.6);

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
      const skinColor = tr.skin || style.skin;
      const armSwing = a.moving ? Math.sin(a.walkPhase) * 3.2 : 0;
      if (waveActive && !working) {
        const wv = Math.sin(time * 18) * 2.4;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5, 3.2, 6.5);
        // Right arm raised high waving hello!
        ctx.fillRect(7.3, torsoY - 5.5 + wv * 0.4, 3.2, 7.5);
        ctx.fillStyle = skinColor;
        ctx.fillRect(-10.2, torsoY + 7.5, 2.6, 2.4);
        ctx.fillRect(7.6, torsoY - 7.5 + wv * 0.4, 2.8, 2.6);
      } else if (working && seated) {
        const tapL = Math.sin(time * 22 + a.hash) > 0 ? -1.2 : 1;
        const tapR = -tapL;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1 + tapL, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1 + tapR, 3.2, 6.5);
        ctx.fillStyle = skinColor;
        ctx.fillRect(-10.2, torsoY + 0.5 + tapL, 2.6, 2.2);
        ctx.fillRect(7.6, torsoY + 0.5 + tapR, 2.6, 2.2);
      } else if (slacking && seated) {
        // Relaxed sway / sipping coffee at desk
        const sip = Math.sin(time * 2.4 + a.hash) * 1.8;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 2, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 0.5 + sip, 3.2, 6.5);
        ctx.fillStyle = skinColor;
        ctx.fillRect(-10.2, torsoY + 8, 2.6, 2.2);
        ctx.fillRect(7.6, torsoY + 0 + sip, 2.6, 2.2);
      } else if (chatting) {
        // Expressive talking gesture
        const gest = Math.sin(time * 7 + a.hash) * 2.2;
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5 + gest * 0.5, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1.5 - gest, 3.2, 6.5);
        ctx.fillStyle = skinColor;
        ctx.fillRect(-10.2, torsoY + 7.2 + gest * 0.5, 2.6, 2.4);
        ctx.fillRect(7.6, torsoY + 7.2 - gest, 2.6, 2.4);
      } else {
        ctx.fillStyle = style.jacket;
        ctx.fillRect(-10.5, torsoY + 1.5 + armSwing, 3.2, 6.5);
        ctx.fillRect(7.3, torsoY + 1.5 - armSwing, 3.2, 6.5);
        ctx.fillStyle = skinColor;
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

        // Face / Head base (diverse global skin tones!)
        ctx.fillStyle = skinColor;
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

          // Expressive eyes + occasional blink + blush (crisp eye contrast across all skin tones!)
          const ex = a.facing > 0 ? 1 : -1;
          const blinking = Math.floor(time * 0.8 + (a.hash % 17)) % 11 === 0 && (time * 0.8 + (a.hash % 17)) % 1 < 0.14;
          if (blinking || a.state === 'sleep') {
            ctx.fillStyle = tr.darkSkin ? '#1e1b2e' : '#0f172a';
            ctx.fillRect(-4.2 + ex, headY + 7.2, 2.8, 1.2);
            ctx.fillRect(1.6 + ex, headY + 7.2, 2.8, 1.2);
          } else {
            // Subtle sclera glint on deeper skin tones so eyes pop brightly at every zoom level
            if (tr.darkSkin) {
              ctx.fillStyle = 'rgba(255,255,255,0.88)';
              ctx.fillRect(-4.3 + ex, headY + 5.9, 2.9, 2.8);
              ctx.fillRect(1.5 + ex, headY + 5.9, 2.9, 2.8);
            }
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(-4 + ex, headY + 6, 2.3, 2.6);
            ctx.fillRect(1.8 + ex, headY + 6, 2.3, 2.6);
            // Tiny eye catchlight pixel
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-3.6 + ex, headY + 6.2, 0.9, 0.9);
            ctx.fillRect(2.2 + ex, headY + 6.2, 0.9, 0.9);
          }
          // Rosy cheek pixels tailored to skin tone
          ctx.fillStyle = tr.blush || 'rgba(244,114,182,0.45)';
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

      // Ultra-clean nameplate: ONLY status LED + short name!
      // All agent-type / CLI-GUI / leader cues live visually on the character & workstation (zero tag clutter!).
      const showTag = cam.zoom >= 0.54 || isSelected || isHovered || a.isLeader || a.state === 'busy' || a.state === 'super';
      if (showTag) {
        const maxChars = cam.zoom < 0.72 ? 9 : 13;
        const text = shortLabel(a.name, maxChars);
        ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
        const tw = ctx.measureText(text).width;
        const tagW = tw + 18;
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
        ctx.arc(tagX + 6.5, tagY + 7.5, 2.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = '600 9.5px -apple-system, system-ui, sans-serif';
        ctx.fillStyle = P.labelText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, tagX + 12.5, tagY + 7.8);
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

      // Draw full-featured REMOTE MACHINE DEVICE CHASSIS frames (visually symmetric with local hostFrame!)
      for (const rf of remoteIslands) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.26)';
        ctx.shadowBlur = 20;
        ctx.fillStyle = P.remoteBg;
        drawRoundRect(ctx, rf.x, rf.y, rf.w, rf.h, 14);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = rf.paired ? P.remoteBorder : '#64748b';
        ctx.lineWidth = 2;
        if (!rf.paired) ctx.setLineDash([6, 4]);
        drawRoundRect(ctx, rf.x, rf.y, rf.w, rf.h, 14);
        ctx.stroke();
        ctx.setLineDash([]);

        // Remote chassis title header bar
        ctx.fillStyle = P.hostBar;
        ctx.beginPath();
        ctx.roundRect(rf.x + 1, rf.y + 1, rf.w - 2, rf.headH, [13, 13, 0, 0]);
        ctx.fill();
        ctx.fillStyle = rf.paired ? 'rgba(56,189,248,0.45)' : P.hostBorder;
        ctx.fillRect(rf.x + 1, rf.y + rf.headH, rf.w - 2, 1);

        // Remote hardware LED (sky-blue for paired machine, slate for external guest)
        const pulse = 0.7 + 0.3 * Math.sin(time * 3 + 1.2);
        ctx.fillStyle = rf.paired
          ? ('rgba(56,189,248,' + pulse.toFixed(2) + ')')
          : ('rgba(148,163,184,' + pulse.toFixed(2) + ')');
        ctx.beginPath();
        ctx.arc(rf.x + 18, rf.y + rf.headH * 0.5, 4.5, 0, Math.PI * 2);
        ctx.fill();

        const titleStr = rf.remoteIp && rf.remoteIp !== rf.label
          ? (rf.label + '  ·  ' + rf.remoteIp)
          : rf.label;
        ctx.fillStyle = P.hostText;
        ctx.font = '700 12.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortLabel(titleStr, 28), rf.x + 31, rf.y + rf.headH * 0.5);

        const roleBadge = rf.paired ? '跨机绑定 · ' : '外部访客 · ';
        const offlineCnt = Math.max(0, (rf.totalPeers || 0) - (rf.peerCount || 0));
        const countLabel = offlineCnt > 0
          ? (rf.peerCount + ' 在线 / ' + offlineCnt + ' 离线')
          : (rf.peerCount + ' 在线');
        ctx.fillStyle = rf.paired ? '#38bdf8' : '#94a3b8';
        ctx.font = '600 10.5px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(roleBadge + countLabel, rf.x + rf.w - 14, rf.y + rf.headH * 0.5);
        ctx.restore();
      }
    }

    function drawCrossMachineChannels(P) {
      if (remoteCables.length === 0) return;

      // Clean glowing orthogonal wires with subtle bridge hops if two wires ever cross (zero fake T-junctions!)
      const WIRE_COLORS = ['#38bdf8', '#34d399', '#a78bfa', '#f472b6', '#fbbf24'];
      const traceSmoothWire = (pts) => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) {
          ctx.lineTo(pts[k].x, pts[k].y);
        }
      };

      remoteCables.forEach((c, idx) => {
        const fl = portalFlashes.get(c.roomId) || 0;
        const isFocused = focusedRoomId && focusedRoomId === c.roomId;
        const pts = (c.points && c.points.length >= 2)
          ? c.points
          : [
              { x: c.fromX, y: c.fromY },
              { x: c.toX, y: c.toY },
            ];
        const baseCol = c.paired ? WIRE_COLORS[idx % WIRE_COLORS.length] : '#f59e0b';
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // 0. Dark casing halo behind upper wires so if two wires ever cross, they stay visually separate
        if (idx > 0) {
          ctx.strokeStyle = P.bg;
          ctx.lineWidth = 7.5;
          traceSmoothWire(pts);
          ctx.stroke();
        }

        // 1. Subtle outer wire glow
        ctx.strokeStyle = fl > 0 ? 'rgba(186,230,253,0.48)' : (c.paired ? 'rgba(56,189,248,0.16)' : 'rgba(245,158,11,0.18)');
        ctx.lineWidth = fl > 0 ? 8 : (isFocused ? 6.5 : 5);
        traceSmoothWire(pts);
        ctx.stroke();

        // 2. Crisp core wire (distinct subtle hue per room channel)
        ctx.strokeStyle = fl > 0 ? '#e0f2fe' : baseCol;
        ctx.lineWidth = fl > 0 ? 2.6 : (isFocused ? 2.3 : 1.8);
        traceSmoothWire(pts);
        ctx.stroke();

        // 3. Flowing electric pulse dashes along the smooth curve
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = fl > 0 ? 0.92 : 0.48;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 14]);
        ctx.lineDashOffset = -time * (fl > 0 ? 64 : 26);
        traceSmoothWire(pts);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      });
    }

    /** Draw an agent zipping through the cross-machine wire as a glowing electric energy orb + brand emblem! */
    function drawWireTraveler(a) {
      const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
      const col = style.glow || '#38bdf8';
      ctx.save();
      ctx.translate(a.x, a.y);
      // Outer electric surge halo
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 18);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, col);
      g.addColorStop(1, 'rgba(56,189,248,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();
      // Electric crackle ring
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 9.5 + Math.sin(time * 28 + a.hash) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      // Tiny brand logo right inside the zipping energy packet
      drawAgentEmblem(ctx, 0, 0, a.agent, 4.4);
      ctx.restore();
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

      // Draw room bases first, then walkable skybridge corridors right on top of walls so doorways connect seamlessly!
      for (const z of zones) {
        drawZoneBase(z, P);
      }
      drawCrossMachineChannels(P);

      // Map owner actors by desk for quick lookup
      const ownerByDesk = new Map();
      for (const a of actors) {
        if (a.desk) ownerByDesk.set(a.desk, a);
      }

      // Draw Y-sorted desks and in-room actors inside each zone
      for (const z of zones) {
        const drawList = [];
        for (const d of z.desks) {
          const dySort = (typeof d.animY === 'number' ? d.animY : d.y) + 8;
          drawList.push({ y: dySort, kind: 'desk', d, owner: ownerByDesk.get(d) || null });
        }
        for (const a of actors) {
          if (!a.inCorridor && a.zoneId === z.id) {
            drawList.push({ y: a.y, kind: 'actor', a });
          }
        }
        drawList.sort((u, v) => u.y - v.y);

        for (const item of drawList) {
          if (item.kind === 'desk') drawDeskCluster(item.d, item.owner, P);
          else {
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

        // Gently dim non-focused rooms when user clicked to focus a room (keep BOTH local & linked remote rooms lit!)
        const zMatchesFocus = focusedRoomId === z.id || (z.type === 'room' && focusedRoomId === z.roomId);
        if (focusedRoomId && !zMatchesFocus) {
          ctx.fillStyle = P.dimMask;
          drawRoundRect(ctx, z.x, z.y, z.w, z.h, z.type === 'plaza' ? 12 : 10);
          ctx.fill();
        }
      }

      // Draw actors currently zipping across the cross-machine wire as electric energy pulses!
      const corridorActors = actors.filter(a => a.inCorridor);
      for (const ca of corridorActors) {
        drawWireTraveler(ca);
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

    const QUICK_CMD_PRESETS = [
      { label: '汇报进度', text: '请简要汇报当前执行进度与产物链接' },
      { label: '核查阻塞', text: '请核查当前是否有阻塞项或失败用例，并给出修复建议' },
      { label: '继续推进', text: '请继续按既定方案推进并在完成后在房间回报结论' },
    ];
    let cmdDraftByActorId = new Map();
    let cmdSending = false;

    function formatActorCommandTarget(a) {
      const cleanName = String(a.name || a.peerId || '').replace(/^#\d+\s+/, '').trim();
      const tag = typeof a.joinNumber === 'number' && a.joinNumber > 0
        ? ('#' + String(a.joinNumber).padStart(2, '0') + ' ')
        : '';
      return '@' + tag + (cleanName || a.peerId || '成员');
    }

    async function sendDirectCommandToActor(a, rawText, inputEl, sendBtnEl) {
      const text = String(rawText || '').trim();
      if (!text || !a || a.actorKind !== 'peer' || !a.roomId || a.roomId === '__plaza__') return;
      if (cmdSending) return;
      cmdSending = true;
      if (sendBtnEl) sendBtnEl.disabled = true;
      try {
        const ok = await callUiAction({
          action: 'send_command',
          roomId: a.roomId,
          targetPeerId: a.peerId,
          text,
        });
        if (ok) {
          cmdDraftByActorId.delete(a.id);
          if (inputEl) inputEl.value = '';
          const syncInputs = document.querySelectorAll('.cmd-input[data-actor-id]');
          for (const el of syncInputs) {
            if (el.getAttribute('data-actor-id') === a.id) el.value = '';
          }
          showToast('已向 ' + formatActorCommandTarget(a) + ' 下发指令', false);
        }
      } finally {
        cmdSending = false;
        if (sendBtnEl) sendBtnEl.disabled = false;
      }
    }

    function buildCommandBoxHtml(a, prefix) {
      if (demoMode || !a || a.actorKind !== 'peer' || !a.roomId || a.roomId === '__plaza__') return '';
      const targetLabel = formatActorCommandTarget(a);
      const draft = cmdDraftByActorId.get(a.id) || '';
      const chipsHtml = QUICK_CMD_PRESETS.map(
        (c, idx) => '<button type="button" class="cmd-chip" data-cmd-prefix="' + prefix + '" data-cmd-idx="' + idx + '">' + escapeHtml(c.label) + '</button>'
      ).join('');
      const openBtn = (prefix === 'float' && a.trust === 'local')
        ? '<button type="button" id="btnFloatOpenSession" class="cmd-chip" style="border-color:#38bdf8;color:#38bdf8">↗ 打开会话</button>'
        : '';
      return (
        '<div class="cmd-box">' +
          '<div class="cmd-box-head">' +
            '<span>⚡ 向 ' + escapeHtml(targetLabel) + ' 下发指令</span>' +
            openBtn +
          '</div>' +
          '<div class="cmd-row">' +
            '<input id="' + prefix + 'CmdInput" class="cmd-input" data-actor-id="' + escapeHtml(a.id) + '" type="text" placeholder="输入指令按 Enter 立即投递…" value="' + escapeHtml(draft) + '" autocomplete="off" />' +
            '<button type="button" id="' + prefix + 'CmdSend" class="cmd-send">发送</button>' +
          '</div>' +
          '<div class="cmd-chips">' + chipsHtml + '</div>' +
        '</div>'
      );
    }

    function bindCommandBoxEvents(a, prefix, rootEl) {
      if (!a || !rootEl) return;
      const inputEl = rootEl.querySelector('#' + prefix + 'CmdInput');
      const sendBtnEl = rootEl.querySelector('#' + prefix + 'CmdSend');
      if (inputEl) {
        inputEl.oninput = () => {
          cmdDraftByActorId.set(a.id, inputEl.value);
        };
        inputEl.onkeydown = (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter' && !ev.isComposing) {
            ev.preventDefault();
            void sendDirectCommandToActor(a, inputEl.value, inputEl, sendBtnEl);
          } else if (ev.key === 'Escape') {
            inputEl.blur();
          }
        };
      }
      if (sendBtnEl) {
        sendBtnEl.onclick = () => {
          void sendDirectCommandToActor(a, inputEl ? inputEl.value : '', inputEl, sendBtnEl);
        };
      }
      const chips = rootEl.querySelectorAll('.cmd-chip[data-cmd-prefix="' + prefix + '"]');
      for (const chip of chips) {
        chip.onclick = () => {
          const idx = Number(chip.getAttribute('data-cmd-idx'));
          const preset = QUICK_CMD_PRESETS[idx];
          if (!preset) return;
          if (inputEl) {
            inputEl.value = preset.text;
            cmdDraftByActorId.set(a.id, preset.text);
            inputEl.focus();
          }
        };
      }
      const floatOpenBtn = rootEl.querySelector('#btnFloatOpenSession');
      if (floatOpenBtn) {
        floatOpenBtn.onclick = () => triggerFocusSession(a);
      }
    }

    function renderFloatingCommandBar(a) {
      if (!cmdFloatBar) return;
      if (!a || demoMode || a.actorKind !== 'peer' || !a.roomId || a.roomId === '__plaza__') {
        cmdFloatBar.classList.remove('open');
        cmdFloatBar.innerHTML = '';
        return;
      }
      // Preserve live user focus/typing inside floating command input across periodic 3s SSE refreshes!
      const activeInput = document.activeElement;
      if (activeInput && cmdFloatBar.contains(activeInput) && activeInput.getAttribute('data-actor-id') === a.id) {
        cmdFloatBar.classList.add('open');
        return;
      }
      cmdFloatBar.innerHTML = buildCommandBoxHtml(a, 'float');
      cmdFloatBar.classList.add('open');
      bindCommandBoxEvents(a, 'float', cmdFloatBar);
    }

    // Per-session timeline store (merges full-text roomMessage events, local process output events, and status events)
    const sessionTimelineMap = new Map();
    const sessionTimelineDedup = new Map();
    const liveStreamEnabledKeys = new Set();
    let activeOutputStreamAbort = null;
    let activeOutputStreamKey = null;
    let drawerRenderedActorId = null;
    let drawerFilter = 'all'; // 'all' | 'chat' | 'tool' | 'thinking'
    let drawerStickyBottom = true;
    let drawerUnreadCount = 0;
    let pendingTimelineFlushRaf = null;
    let pendingTimelineNodes = [];

    function timelineKeyForActor(a) {
      return a ? (a.peerId || a.soloId || a.id) : '';
    }

    function matchesDrawerFilter(entry) {
      if (drawerFilter === 'all') return true;
      if (drawerFilter === 'chat') return entry.category === 'chat' || entry.category === 'system';
      if (drawerFilter === 'tool') return entry.category === 'tool';
      if (drawerFilter === 'thinking') return entry.category === 'thinking';
      return true;
    }

    function buildTimelineNode(entry) {
      const text = chkPrivacy.checked && entry.category !== 'system'
        ? '[隐私脱敏]'
        : (entry.text || '');

      if (entry.category === 'system') {
        const div = document.createElement('div');
        div.className = 'tl-sys';
        div.textContent = (entry.title ? entry.title + ' · ' : '') + (text || '') + '  ' + formatTime(entry.ts);
        return div;
      }

      if (entry.category === 'thinking') {
        const det = document.createElement('details');
        det.className = 'tl-thinking';
        const sum = document.createElement('summary');
        sum.innerHTML = '<span>💭 思考过程</span><span class="tl-msg-time">' + formatTime(entry.ts) + '</span>';
        const pre = document.createElement('pre');
        pre.textContent = text;
        det.appendChild(sum);
        det.appendChild(pre);
        return det;
      }

      if (entry.category === 'tool') {
        const det = document.createElement('details');
        det.className = 'tl-tool';
        const icon = entry.status === 'error' ? '✗' : entry.status === 'ok' ? '✓' : '⚙';
        const dur = typeof entry.durationMs === 'number' ? (' · ' + (entry.durationMs / 1000).toFixed(1) + 's') : '';
        const sum = document.createElement('summary');
        sum.innerHTML =
          '<span>' + icon + ' ' + escapeHtml(entry.tool || entry.title || '工具') + escapeHtml(dur) + '</span>' +
          '<span class="tl-msg-time">' + formatTime(entry.ts) + '</span>';
        if (text) {
          const pre = document.createElement('pre');
          pre.textContent = text;
          det.appendChild(sum);
          det.appendChild(pre);
        } else {
          det.appendChild(sum);
        }
        return det;
      }

      const div = document.createElement('div');
      div.className = 'tl-msg ' + (entry.mine ? 'mine' : 'peer');
      const badgeCls = entry.kind === 'dm' ? 'b-dm' : entry.kind === 'broadcast' ? 'b-bc' : entry.kind === 'ask' ? 'b-ask' : 'b-task';
      const badgeTxt = entry.mine ? '👤 我' : (entry.badge || (entry.kind === 'dm' ? '私信' : entry.kind === 'broadcast' ? '广播' : '回复'));
      div.innerHTML =
        '<div class="tl-msg-head">' +
          '<span class="badge ' + badgeCls + '">' + escapeHtml(badgeTxt) + '</span>' +
          '<span class="tl-msg-sender">' + escapeHtml(entry.title || '') + '</span>' +
          '<span class="tl-msg-time">' + formatTime(entry.ts) + '</span>' +
        '</div>' +
        '<div class="tl-msg-body">' + escapeHtml(text) + '</div>';
      return div;
    }

    function flushPendingTimelineNodes() {
      pendingTimelineFlushRaf = null;
      const listEl = document.getElementById('chatTimeline');
      if (!listEl || pendingTimelineNodes.length === 0) {
        pendingTimelineNodes = [];
        return;
      }
      const emptyEl = listEl.querySelector('.tl-empty');
      if (emptyEl) emptyEl.remove();

      const frag = document.createDocumentFragment();
      let addedCount = 0;
      for (const entry of pendingTimelineNodes) {
        if (!matchesDrawerFilter(entry)) continue;
        frag.appendChild(buildTimelineNode(entry));
        addedCount++;
      }
      pendingTimelineNodes = [];
      if (addedCount === 0) return;

      listEl.appendChild(frag);
      while (listEl.childElementCount > 200) {
        listEl.removeChild(listEl.firstElementChild);
      }

      if (drawerStickyBottom) {
        listEl.scrollTop = listEl.scrollHeight;
      } else {
        drawerUnreadCount += addedCount;
        const jumpBtn = document.getElementById('chatJumpBtn');
        if (jumpBtn) {
          jumpBtn.textContent = '↓ ' + drawerUnreadCount + ' 条新内容';
          jumpBtn.classList.add('show');
        }
      }
    }

    function appendSessionTimelineEntry(key, entry) {
      if (!key) return;
      let dedup = sessionTimelineDedup.get(key);
      if (!dedup) {
        dedup = new Set();
        sessionTimelineDedup.set(key, dedup);
      }
      if (entry.dedupKey) {
        if (dedup.has(entry.dedupKey)) return;
        dedup.add(entry.dedupKey);
        if (dedup.size > 400) {
          const first = dedup.values().next().value;
          if (first) dedup.delete(first);
        }
      }
      let list = sessionTimelineMap.get(key);
      if (!list) {
        list = [];
        sessionTimelineMap.set(key, list);
      }
      list.push(entry);
      if (list.length > 200) list.shift();

      if (selectedId) {
        const sel = actorById.get(selectedId);
        if (sel && timelineKeyForActor(sel) === key && drawerRenderedActorId === sel.id) {
          pendingTimelineNodes.push(entry);
          if (!pendingTimelineFlushRaf) {
            pendingTimelineFlushRaf = requestAnimationFrame(flushPendingTimelineNodes);
          }
        }
      }
    }

    function handleRoomMessageEvent(ev) {
      if (!ev || !ev.roomId || !ev.id) return;
      const mentions = Array.isArray(ev.mentions) ? ev.mentions : [];
      const isHuman = ev.originKind === 'human' || String(ev.fromName || '').includes('HumanUI');
      const cleanText = String(ev.text || '').replace(/^\[人类控制台\]\s*/, '');
      const fromLabel = isHuman ? '人类控制台' : (ev.fromName || ev.fromPeerId || '成员');
      const toTargets = ev.dmTo ? [ev.dmTo] : (mentions.length > 0 ? mentions : ['*']);

      // Record on sender's timeline
      if (ev.fromPeerId) {
        const toLabel = toTargets.map(id => resolvePeerDisplayName(ev.roomId, id)).join(', ');
        appendSessionTimelineEntry(ev.fromPeerId, {
          dedupKey: 'rm:out:' + ev.id,
          category: 'chat',
          kind: ev.kind || 'task',
          mine: false,
          badge: '发出',
          title: fromLabel + ' → ' + toLabel,
          text: cleanText,
          ts: ev.ts || Date.now(),
        });
      }

      // Record on each recipient's timeline (if sent by HumanUI, mark mine=true so it renders on the right!)
      if (toTargets.includes('*')) {
        for (const a of actors) {
          if (a.roomId === ev.roomId && a.peerId && a.peerId !== ev.fromPeerId) {
            appendSessionTimelineEntry(a.peerId, {
              dedupKey: 'rm:in:' + ev.id + ':' + a.peerId,
              category: 'chat',
              kind: ev.kind || 'broadcast',
              mine: isHuman,
              badge: isHuman ? '👤 我' : '收到广播',
              title: isHuman ? '我 → ' + a.name : fromLabel,
              text: cleanText,
              ts: ev.ts || Date.now(),
            });
          }
        }
      } else {
        for (const tid of toTargets) {
          if (!tid || tid === ev.fromPeerId) continue;
          appendSessionTimelineEntry(tid, {
            dedupKey: 'rm:in:' + ev.id + ':' + tid,
            category: 'chat',
            kind: ev.kind || 'task',
            mine: isHuman,
            badge: isHuman ? '👤 我' : '收到',
            title: isHuman ? '我' : fromLabel,
            text: cleanText,
            ts: ev.ts || Date.now(),
          });
        }
      }
    }

    function stopSessionOutputStream() {
      if (activeOutputStreamAbort) {
        try { activeOutputStreamAbort.abort(); } catch {}
        activeOutputStreamAbort = null;
      }
      activeOutputStreamKey = null;
    }

    async function fetchRoomMessagesHistoryForActor(a) {
      if (!a || demoMode || a.actorKind !== 'peer' || !a.roomId || a.roomId === '__plaza__') return;
      try {
        const qs = new URLSearchParams({ roomId: a.roomId, peerId: a.peerId, limit: '100' });
        const res = await fetch('/ui/room-messages?' + qs.toString(), { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.messages)) {
          for (const m of data.messages) {
            handleRoomMessageEvent(m);
          }
        }
      } catch {}
    }

    async function startSessionOutputStream(a) {
      stopSessionOutputStream();
      if (!a || demoMode) return;
      const key = a.sessionKey || a.peerId || a.soloId || '';
      if (!key) return;
      const timelineKey = timelineKeyForActor(a);
      const ac = new AbortController();
      activeOutputStreamAbort = ac;
      activeOutputStreamKey = timelineKey;

      const qs = new URLSearchParams({ key });
      if (a.roomId && a.roomId !== '__plaza__') qs.set('roomId', a.roomId);
      if (a.actorKind === 'solo') qs.set('allowSolo', '1');

      try {
        const res = await fetch('/ui/session-output/stream?' + qs.toString(), {
          method: 'GET',
          headers: { 'X-ABG-UI-Token': uiActionToken },
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          appendSessionTimelineEntry(timelineKey, {
            dedupKey: 'out-err:' + Date.now(),
            category: 'system',
            title: '过程透视',
            text: '无法开启实时过程透视 (' + res.status + ')',
            ts: Date.now(),
          });
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (!ac.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let sep = buf.indexOf('\\n\\n');
          while (sep !== -1) {
            const block = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            let evName = 'message';
            let dataStr = '';
            for (const line of block.split('\\n')) {
              if (line.startsWith('event:')) evName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              try {
                const payload = JSON.parse(dataStr);
                if (evName === 'meta') {
                  if (payload.source === 'unsupported') {
                    appendSessionTimelineEntry(timelineKey, {
                      dedupKey: 'out-meta:' + timelineKey + ':unsupported',
                      category: 'system',
                      title: '过程透视',
                      text: payload.reason || '该类型会话不支持本地过程流，已显示房间完整回复',
                      ts: Date.now(),
                    });
                  } else {
                    appendSessionTimelineEntry(timelineKey, {
                      dedupKey: 'out-meta:' + timelineKey + ':' + payload.source,
                      category: 'system',
                      title: '过程透视已连接',
                      text: '数据源: ' + payload.source + '（自动脱敏）',
                      ts: Date.now(),
                    });
                  }
                } else if (evName === 'output' && Array.isArray(payload.events)) {
                  for (const oev of payload.events) {
                    const cat =
                      oev.kind === 'thinking' ? 'thinking'
                      : (oev.kind === 'tool_call' || oev.kind === 'tool_result') ? 'tool'
                      : oev.kind === 'turn_end' ? 'system'
                      : 'chat';
                    appendSessionTimelineEntry(timelineKey, {
                      dedupKey: 'so:' + timelineKey + ':' + oev.seq + ':' + oev.kind,
                      category: cat,
                      kind: oev.kind === 'user' ? 'task' : 'broadcast',
                      mine: oev.kind === 'user',
                      badge: oev.kind === 'user' ? '输入' : '实时输出',
                      title: oev.kind === 'user' ? '会话输入' : (oev.tool || a.name),
                      tool: oev.tool,
                      status: oev.status,
                      durationMs: oev.durationMs,
                      text: oev.text || '',
                      ts: oev.ts || Date.now(),
                    });
                  }
                }
              } catch {}
            }
            sep = buf.indexOf('\\n\\n');
          }
        }
      } catch {
        /* aborted or closed */
      }
    }

    function rerenderFullChatTimeline(a) {
      const listEl = document.getElementById('chatTimeline');
      if (!listEl || !a) return;
      const key = timelineKeyForActor(a);
      const items = (sessionTimelineMap.get(key) || []).filter(matchesDrawerFilter);
      listEl.innerHTML = '';
      drawerUnreadCount = 0;
      const jumpBtn = document.getElementById('chatJumpBtn');
      if (jumpBtn) jumpBtn.classList.remove('show');
      if (items.length === 0) {
        listEl.innerHTML = '<div class="tl-empty">暂无记录。直接在下方输入消息即可向 ' + escapeHtml(a.name) + ' 发起对话；本地 Claude / Codex / T-Coder 还可点击上方「开启过程透视」实时查看思考与工具输出。</div>';
        return;
      }
      const frag = document.createDocumentFragment();
      for (const it of items) {
        frag.appendChild(buildTimelineNode(it));
      }
      listEl.appendChild(frag);
      drawerStickyBottom = true;
      listEl.scrollTop = listEl.scrollHeight;
    }

    function refreshSelectedSessionLogDom(a) {
      // Kept for compatibility when privacy toggle changes
      if (a && drawerRenderedActorId === a.id) rerenderFullChatTimeline(a);
    }

    function closeInspectorDrawer() {
      stopSessionOutputStream();
      selectedId = null;
      drawerRenderedActorId = null;
      followSelected = false;
      btnFollow.classList.remove('active');
      renderInspector();
    }

    function updateDrawerMetaOnly(a) {
      const metaEl = document.getElementById('drawerMetaBox');
      if (!metaEl || !a) return;
      const style = AGENT_STYLE[a.agent] || AGENT_STYLE.unknown;
      const stateLabels = { idle: '空闲休息', busy: '忙碌工作', super: '高频爆忙', sleep: '待恢复(推送未连)', offline: '已离线' };
      const surfLabel = a.surface === 'gui' ? 'GUI' : 'CLI';
      const surfClass = a.surface === 'gui' ? 'tag tag-gui' : 'tag tag-cli';
      const roomLabel = a.roomId === '__plaza__' ? '未入房庭院' : a.roomId;
      const idleLongText = (a.state !== 'busy' && a.state !== 'super' && a.lastWorkedAt)
        ? formatIdleDuration(a.lastWorkedAt, false)
        : '';
      metaEl.innerHTML =
        '<div class="title"><span class="dot-sw" style="background:' + (STATUS_COLOR[a.state] || '#94a3b8') + '"></span>' + escapeHtml(a.name) + '</div>' +
        '<div class="tags">' +
          (a.isLeader ? '<span class="tag tag-leader">★ Leader</span>' : '') +
          '<span class="tag">' + escapeHtml(style.name) + '</span>' +
          '<span class="' + surfClass + '">' + surfLabel + '</span>' +
          '<span class="tag">' + (stateLabels[a.state] || a.state) + '</span>' +
          '<span class="tag">' + escapeHtml(roomLabel) + '</span>' +
        '</div>' +
        '<div class="drawer-meta-details">' +
          (a.role ? '<div>职责: ' + escapeHtml(a.role) + '</div>' : '') +
          (a.activitySummary ? '<div>动态: ' + escapeHtml(a.activitySummary) + '</div>' : '') +
          (idleLongText ? '<div style="color:' + ((Date.now() - a.lastWorkedAt) >= 24 * 3600 * 1000 ? '#f43f5e' : '#f59e0b') + '">空闲时长: ' + escapeHtml(idleLongText) + '</div>' : '') +
          (a.mailboxCount > 0 ? '<div style="color:#f43f5e">离线信筒积压: ' + a.mailboxCount + ' 条</div>' : '') +
        '</div>' +
        buildInspectorActionsHtml(a);
      bindInspectorActions(a);
    }

    function renderInspector() {
      const a = selectedId ? actorById.get(selectedId) : null;
      if (!a) {
        stopSessionOutputStream();
        drawerRenderedActorId = null;
        if (inspectorDrawer) {
          inspectorDrawer.classList.remove('open');
          inspectorDrawer.setAttribute('aria-hidden', 'true');
        }
        btnFollow.style.display = 'none';
        inspectorEl.innerHTML = '<div style="color:var(--muted);padding:12px">点击任意小人或工位即可直接对话并查看输出。</div>';
        renderFloatingCommandBar(null);
        return;
      }
      if (inspectorDrawer) {
        inspectorDrawer.classList.add('open');
        inspectorDrawer.setAttribute('aria-hidden', 'false');
      }
      btnFollow.style.display = 'inline-block';

      // If the SAME actor is already mounted in the drawer, ONLY refresh the top metadata strip —
      // NEVER clobber the chat timeline scroll position or the user's typing textarea!
      if (drawerRenderedActorId === a.id && document.getElementById('chatTimeline')) {
        updateDrawerMetaOnly(a);
        renderFloatingCommandBar(a);
        return;
      }

      drawerRenderedActorId = a.id;
      drawerStickyBottom = true;
      drawerUnreadCount = 0;
      const tKey = timelineKeyForActor(a);
      const streamOn = liveStreamEnabledKeys.has(tKey);
      const canChat = !demoMode && a.actorKind === 'peer' && a.roomId && a.roomId !== '__plaza__';
      const draft = cmdDraftByActorId.get(a.id) || '';
      const chipsHtml = QUICK_CMD_PRESETS.map(
        (c, idx) => '<button type="button" class="cmd-chip" data-cmd-prefix="insp" data-cmd-idx="' + idx + '">' + escapeHtml(c.label) + '</button>'
      ).join('');

      inspectorEl.innerHTML =
        '<div id="drawerMetaBox" class="drawer-meta"></div>' +
        '<div class="drawer-toolbar">' +
          '<div class="filter-pills">' +
            '<button type="button" class="filter-pill' + (drawerFilter === 'all' ? ' active' : '') + '" data-tl-filter="all">全部</button>' +
            '<button type="button" class="filter-pill' + (drawerFilter === 'chat' ? ' active' : '') + '" data-tl-filter="chat">对话</button>' +
            '<button type="button" class="filter-pill' + (drawerFilter === 'tool' ? ' active' : '') + '" data-tl-filter="tool">工具</button>' +
            '<button type="button" class="filter-pill' + (drawerFilter === 'thinking' ? ' active' : '') + '" data-tl-filter="thinking">思考</button>' +
          '</div>' +
          '<button type="button" id="btnStreamOutput" class="stream-toggle-btn' + (streamOn ? ' active' : '') + '" title="按需开启本机 Claude / Codex / T-Coder 实时思考与工具过程输出透视">' +
            (streamOn ? '● 过程透视中' : '○ 开启过程透视') +
          '</button>' +
        '</div>' +
        '<div class="chat-timeline-wrap">' +
          '<div id="chatTimeline" class="chat-timeline"></div>' +
          '<button type="button" id="chatJumpBtn" class="chat-jump-btn">↓ 新内容</button>' +
        '</div>' +
        (canChat
          ? ('<div class="chat-composer">' +
              '<div class="cmd-chips">' + chipsHtml + '</div>' +
              '<textarea id="inspCmdInput" class="chat-textarea" data-actor-id="' + escapeHtml(a.id) + '" placeholder="向 ' + escapeHtml(formatActorCommandTarget(a)) + ' 发消息（Enter 发送 · Shift+Enter 换行）…">' + escapeHtml(draft) + '</textarea>' +
              '<div class="chat-composer-foot">' +
                '<span style="font-size:10.5px;color:var(--muted)">以 👤 人类控制台 独立身份发送</span>' +
                '<button type="button" id="inspCmdSend" class="cmd-send">发送消息</button>' +
              '</div>' +
            '</div>')
          : '');

      updateDrawerMetaOnly(a);
      rerenderFullChatTimeline(a);

      // Bind filter pills
      const pills = inspectorEl.querySelectorAll('.filter-pill[data-tl-filter]');
      for (const pill of pills) {
        pill.onclick = () => {
          drawerFilter = pill.getAttribute('data-tl-filter') || 'all';
          for (const p of pills) p.classList.toggle('active', p === pill);
          rerenderFullChatTimeline(a);
        };
      }

      // Bind sticky-bottom scroll watcher + jump button
      const listEl = document.getElementById('chatTimeline');
      const jumpBtn = document.getElementById('chatJumpBtn');
      if (listEl) {
        listEl.onscroll = () => {
          const distFromBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight;
          drawerStickyBottom = distFromBottom <= 48;
          if (drawerStickyBottom && jumpBtn) {
            drawerUnreadCount = 0;
            jumpBtn.classList.remove('show');
          }
        };
      }
      if (jumpBtn && listEl) {
        jumpBtn.onclick = () => {
          drawerStickyBottom = true;
          drawerUnreadCount = 0;
          jumpBtn.classList.remove('show');
          listEl.scrollTop = listEl.scrollHeight;
        };
      }

      // Bind opt-in process output stream toggle
      const btnStream = document.getElementById('btnStreamOutput');
      if (btnStream) {
        btnStream.onclick = () => {
          if (liveStreamEnabledKeys.has(tKey)) {
            liveStreamEnabledKeys.delete(tKey);
            stopSessionOutputStream();
            btnStream.classList.remove('active');
            btnStream.textContent = '○ 开启过程透视';
          } else {
            liveStreamEnabledKeys.add(tKey);
            btnStream.classList.add('active');
            btnStream.textContent = '● 过程透视中';
            void startSessionOutputStream(a);
          }
        };
      }

      // Bind textarea composer (Enter sends, Shift+Enter newline)
      if (canChat) {
        const inputEl = document.getElementById('inspCmdInput');
        const sendBtnEl = document.getElementById('inspCmdSend');
        if (inputEl) {
          inputEl.oninput = () => { cmdDraftByActorId.set(a.id, inputEl.value); };
          inputEl.onkeydown = (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
              ev.preventDefault();
              void sendDirectCommandToActor(a, inputEl.value, inputEl, sendBtnEl);
            } else if (ev.key === 'Escape') {
              inputEl.blur();
            }
          };
        }
        if (sendBtnEl) {
          sendBtnEl.onclick = () => {
            void sendDirectCommandToActor(a, inputEl ? inputEl.value : '', inputEl, sendBtnEl);
          };
        }
        const chips = inspectorEl.querySelectorAll('.cmd-chip[data-cmd-prefix="insp"]');
        for (const chip of chips) {
          chip.onclick = () => {
            const idx = Number(chip.getAttribute('data-cmd-idx'));
            const preset = QUICK_CMD_PRESETS[idx];
            if (!preset || !inputEl) return;
            inputEl.value = preset.text;
            cmdDraftByActorId.set(a.id, preset.text);
            inputEl.focus();
          };
        }
      }

      renderFloatingCommandBar(a);
      void fetchRoomMessagesHistoryForActor(a);
      if (streamOn) {
        void startSessionOutputStream(a);
      } else {
        stopSessionOutputStream();
      }
    }

    function buildInspectorActionsHtml(a) {
      if (demoMode) return '';
      const jumpBtn = a.trust === 'local'
        ? '<button id="btnFocusSession" class="active" title="' +
          (isEmbedMode ? '在宿主窗口中直接打开该会话' : '直接切换到该会话对应的终端标签或桌面窗口') +
          '">' + (isEmbedMode ? '↗ 打开会话' : '↗ 跳转到会话窗口') + '</button>'
        : '';
      if (!a.movable) {
        return '<div class="inspector-actions">' + jumpBtn + '</div>' +
          '<div style="color:var(--muted);font-size:11px;margin-top:6px">（' +
          (a.trust !== 'local' ? '远程成员无法从本机直接拖拽或跳转' : '独立终端进程支持跳转窗口；加房请在该终端运行 /abg join') + '）</div>';
      }
      const otherRooms = zones.filter(z => z.type === 'room' && !z.isRemote && z.id !== a.roomId);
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

    function buildOpenSessionPayload(a) {
      const sessionKey = (a.sessionKey || '').trim();
      const colonIdx = sessionKey.indexOf(':');
      const rawId = colonIdx >= 0 ? sessionKey.slice(colonIdx + 1) : (a.soloId || a.peerId || '');
      const joinTag = typeof a.joinNumber === 'number' && a.joinNumber > 0
        ? ('#' + String(a.joinNumber).padStart(2, '0'))
        : '';
      const shortName = String(a.name || a.peerId || '').replace(/^#\d+\s+/, '');
      return {
        type: 'abg:open-session',
        peerId: a.peerId || '',
        sessionKey,
        agentType: a.agent || 'unknown',
        rawId,
        roomId: a.roomId || '',
        shortName,
        joinTag,
      };
    }

    function triggerFocusSession(a) {
      if (!a || a.trust !== 'local') {
        showToast('远程会话无法在本机打开窗口', true);
        return;
      }
      // In embedded T-Desk iframe mode, delegate session opening to the T-Desk host via postMessage
      // (zero external Ghostty/terminal popups — opens V2 Chat or CodingPage directly inside T-Desk!).
      if (isEmbedMode && window.parent && window.parent !== window) {
        const payload = buildOpenSessionPayload(a);
        try {
          window.parent.postMessage(payload, '*');
          showToast('已在宿主打开会话：' + (payload.shortName || payload.peerId), false);
          return;
        } catch {
          /* fall back to gateway focus_session */
        }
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
          if (!dragActor.active && cameraLocked && focusedRoomId) {
            // Pulling an actor out of a focused room automatically zooms out to overview so all target rooms & yard are visible!
            focusAll(false);
          }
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
            if (dz.isRemote) mode = 'invalid';
            else if (dz.id === dragActor.actor.roomId) mode = 'same';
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
        if (pointer.moved && !cameraLocked) {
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
          const prevX = da.x, prevY = da.y, prevRoom = da.roomId, prevZoneId = da.zoneId, prevZone = da.zone, prevDesk = da.desk;
          da.x = dropX; da.y = dropY; da.homeX = dropX; da.homeY = dropY; da.desk = null;
          da.waypoints = []; da.moving = false;
          da.roomId = '__plaza__'; da.zoneId = dz.id; da.zone = dz;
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
              da.roomId = prevRoom; da.zoneId = prevZoneId; da.zone = prevZone; da.desk = prevDesk; da.x = prevX; da.y = prevY;
              if (prevDesk) { const s = seatPosForDesk(prevDesk); da.homeX = s.x; da.homeY = s.y; }
              snapBacks.push({ actor: da, fx: dropX, fy: dropY, t: 0, dur: 0.28 });
            }
          });
        } else if (mode === 'join' && dz.type === 'room') {
          // True WYSIWYG drag-in to room: immediately place actor at drop point while backend joins!
          const prevX = da.x, prevY = da.y, prevRoom = da.roomId, prevZoneId = da.zoneId, prevZone = da.zone, prevDesk = da.desk;
          da.x = Math.max(dz.x + 20, Math.min(dz.x + dz.w - 20, dropX));
          da.y = Math.max(dz.floorY + 20, Math.min(dz.y + dz.h - 20, dropY));
          da.homeX = da.x; da.homeY = da.y; da.desk = null;
          da.waypoints = []; da.moving = false;
          da.roomId = dz.id; da.zoneId = dz.id; da.zone = dz;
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
              da.roomId = prevRoom; da.zoneId = prevZoneId; da.zone = prevZone; da.desk = prevDesk; da.x = prevX; da.y = prevY;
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
        // Clicking an actor selects it ONLY — never trigger camera zoom here so double-clicking
        // an actor from overview or inside a room NEVER shifts coordinates under the cursor!
        selectActorWithFeedback(hit.actor);
      } else if (hit && hit.type === 'desk') {
        const owner = actors.find(a => a.desk === hit.desk);
        if (owner) selectActorWithFeedback(owner);
      } else if (hit && hit.type === 'zone') {
        const targetFocus = hit.zone.type === 'room' ? hit.zone.roomId : hit.zone.id;
        // Clicking empty floor inside a room closes the member drawer; stays in room if already focused!
        if (selectedId) closeInspectorDrawer();
        if (focusedRoomId !== targetFocus) {
          focusRoom(targetFocus);
        }
      } else {
        closeInspectorDrawer();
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

    // Zoom to mouse cursor position (only when camera lock is released!)
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (cameraLocked) {
        const now = Date.now();
        if (now - lockHintCooldownAt > 2600) {
          lockHintCooldownAt = now;
          showToast('当前已锁定视角：点右上「🔒 锁定视角」解锁后才能自由滚轮缩放', false);
        }
        return;
      }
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
      if (cameraLocked) {
        const hitZ = findZoneAtWorld(wx, wy);
        if (hitZ) focusRoom(hitZ.type === 'room' ? hitZ.roomId : hitZ.id);
        else focusAll(false);
        return;
      }
      userHasCamera = true;
      followSelected = false;
      btnFollow.classList.remove('active');
      cam.tx = wx; cam.ty = wy;
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (selectedId) {
          closeInspectorDrawer();
          return;
        }
        focusAll(false);
      }
    });

    // ------------------------------------------------------------
    // Toolbar Actions & Demo Mode
    // ------------------------------------------------------------
    document.getElementById('btnFocusAll').onclick = () => { if (!cameraLocked) userHasCamera = true; focusAll(false); };
    document.getElementById('btnFocusPlaza').onclick = () => {
      if (focusedRoomId === '__plaza__') focusAll(false);
      else focusRoom('__plaza__');
    };
    if (btnViewLock) btnViewLock.onclick = () => setCameraLocked(!cameraLocked, false);
    if (btnZoomLock) btnZoomLock.onclick = () => setCameraLocked(!cameraLocked, false);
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
          if (cameraLocked || !userHasCamera) {
            if (focusedRoomId && zoneById.has(focusedRoomId)) focusRoom(focusedRoomId);
            else focusAll(false);
          }
          showToast('已重新整理工位布局与房间尺寸', false);
        }
      };
    }
    if (btnZoomIn) btnZoomIn.onclick = () => {
      if (cameraLocked) return;
      userHasCamera = true;
      cam.tzoom = Math.min(2.4, cam.tzoom * 1.18);
    };
    if (btnZoomOut) btnZoomOut.onclick = () => {
      if (cameraLocked) return;
      userHasCamera = true;
      cam.tzoom = Math.max(0.28, cam.tzoom / 1.18);
    };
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
            if (curfewMode) {
              a.idleMode = a.desk ? 'slack' : 'roam';
              a.chatPartnerId = null; a.chatScript = null;
              if (a.inCorridor) {
                const homeZ = zoneById.get(a.homeZoneId) || a.homeZone || a.zone;
                rerouteMidWireToHome(a, homeZ);
              } else {
                a.waypoints = [];
              }
            } else {
              if (!a.inCorridor) a.waypoints = [];
              a.idleMode = 'roam';
              a.idleModeTimer = 4 + Math.random() * 6;
              a.wanderWait = 0.5 + Math.random() * 1.8;
            }
          }
        }
        showToast(curfewMode ? '已开启宵禁模式：全员回工位坐好（摸鱼与隔桌聊天不受影响）' : '已解除宵禁：空闲小人可以自由走动了', false);
      };
    }
    if (btnCloseDrawer) {
      btnCloseDrawer.onclick = () => closeInspectorDrawer();
    }
    if (btnMaxDrawer && inspectorDrawer) {
      btnMaxDrawer.onclick = () => {
        const maxed = inspectorDrawer.classList.toggle('maximized');
        btnMaxDrawer.textContent = maxed ? '⤡' : '⤢';
      };
    }
    // Restore saved drawer width & support smooth left-edge dragging
    if (inspectorDrawer) {
      try {
        const savedW = Number(localStorage.getItem('abg_ui_drawer_w'));
        if (Number.isFinite(savedW) && savedW >= 340 && savedW <= 760) {
          inspectorDrawer.style.width = savedW + 'px';
        }
      } catch {}
    }
    if (drawerResizeHandle && inspectorDrawer) {
      let resizingDrawer = false;
      drawerResizeHandle.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        resizingDrawer = true;
        inspectorDrawer.classList.remove('maximized');
        if (btnMaxDrawer) btnMaxDrawer.textContent = '⤢';
      });
      window.addEventListener('mousemove', (ev) => {
        if (!resizingDrawer) return;
        const rect = stageWrap.getBoundingClientRect();
        const nextW = Math.max(340, Math.min(Math.min(760, rect.width - 40), Math.round(rect.right - ev.clientX - 10)));
        inspectorDrawer.style.width = nextW + 'px';
      });
      window.addEventListener('mouseup', () => {
        if (!resizingDrawer) return;
        resizingDrawer = false;
        try {
          const w = parseInt(inspectorDrawer.style.width, 10);
          if (Number.isFinite(w) && w >= 340) localStorage.setItem('abg_ui_drawer_w', String(w));
        } catch {}
      });
    }
    if (btnToggleFeed && liveFeedBox) {
      btnToggleFeed.onclick = () => {
        const hidden = liveFeedBox.classList.toggle('hidden');
        btnToggleFeed.classList.toggle('active', !hidden);
      };
    }
    if (chkPrivacy) {
      chkPrivacy.onchange = () => renderFeedList();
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
      es.addEventListener('roomMessage', (e) => {
        if (demoMode) return;
        try { handleRoomMessageEvent(JSON.parse(e.data)); } catch {}
      });
      es.addEventListener('presence', (e) => {
        if (demoMode) return;
        try { handlePresenceEvent(JSON.parse(e.data)); } catch {}
      });
    }

    function resize() {
      const rect = stageWrap.getBoundingClientRect();
      // When hidden via display:none (e.g. T-Desk keep-alive tab switch), skip shrinking canvas to 0x0!
      if (rect.width < 16 || rect.height < 16) return;
      const nextW = Math.max(320, Math.floor(rect.width));
      const nextH = Math.max(240, Math.floor(rect.height));
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (nextW === viewW && nextH === viewH && nextDpr === dpr && canvas.width === Math.floor(nextW * nextDpr)) {
        return;
      }
      viewW = nextW;
      viewH = nextH;
      dpr = nextDpr;
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
      if (cameraLocked && hasLoadedInitialSnapshot) {
        if (focusedRoomId && zoneById.has(focusedRoomId)) focusRoom(focusedRoomId, true);
        else focusAll(true);
      }
    }
    window.addEventListener('resize', resize);
    if (typeof ResizeObserver !== 'undefined') {
      const stageResizeObserver = new ResizeObserver(() => resize());
      stageResizeObserver.observe(stageWrap);
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) resize();
    });

    // Bidirectional host <-> embed postMessage contract (T-Desk host -> ABG /ui)
    window.addEventListener('message', (e) => {
      const data = e && e.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'abg:focus-room') {
        const rid = typeof data.roomId === 'string' ? data.roomId.trim() : '';
        if (!rid || rid === '*' || rid === 'all') {
          pendingInitialRoom = null;
          focusAll(false);
        } else if (zoneById.has(rid)) {
          pendingInitialRoom = null;
          focusRoom(rid, false);
        } else {
          pendingInitialRoom = rid;
        }
      } else if (data.type === 'abg:focus-peer') {
        const targetKey = typeof data.sessionKey === 'string' ? data.sessionKey.trim() : '';
        const targetPeerId = typeof data.peerId === 'string' ? data.peerId.trim() : '';
        const match = actors.find((a) =>
          (targetKey && (a.sessionKey === targetKey || a.peerId === targetKey)) ||
          (targetPeerId && a.peerId === targetPeerId),
        );
        if (match) {
          selectedId = match.id;
          match.selectPop = 1.0;
          match.waveTimer = 1.1;
          rings.push({ x: match.x, y: match.y - 6, r: 8, maxR: 42, alpha: 0.95, color: '#38bdf8' });
          renderInspector();
          const z = match.zone;
          if (z) {
            const targetFocus = z.type === 'room' ? z.roomId : z.id;
            focusRoom(targetFocus, false);
          }
        }
      }
    });

    resize();
    syncCameraLockUi();

    let lastTs = performance.now();
    function loop(now) {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      updateSim(dt);
      tickLiveFeedFade();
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
