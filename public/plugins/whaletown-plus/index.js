// 鲸鲸观景增强套件 (whaletown-plus) — Official upstream-standard plugin.
// Strictly uses `api.*` only (zero core imports, zero third-party network calls,
// zero game write APIs). Compatible with vanilla `guaner-334/whale-town-ui:main`.
import {
  SHARE_THEME_LIST,
  parseChatInput,
  formatMessagesText,
  renderChatLongImage,
  downloadCanvasPng,
  copyCanvasPng,
  copyTextSafe,
} from './share_canvas.js';

const UI_THEMES = [
  { id: 'default', label: '默认羊皮纸', desc: '原版星露谷暖色木纹与羊皮纸' },
  { id: 'starlight', label: '星夜灯塔', desc: '深海夜空暗色护眼主题' },
  { id: 'mint', label: '海风薄荷', desc: '清爽海盐薄荷绿风格' },
  { id: 'royal', label: '公爵鎏金', desc: '暖桃酒红与鎏金点缀风格' },
];

const THEME_STORAGE_KEY = 'wtp_ui_theme_v1';

function fmtCompact(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1).replace(/\.0$/, '')}万`;
  return String(Math.round(v));
}

function fmtCountdown(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}分${r}秒` : `${m}分钟`;
}

export default {
  id: 'whaletown-plus',
  name: '鲸鲸观景增强套件',
  local: ['me', 'block'],

  setup(api) {
    const { escape: h, text, actorLink, blockLink, avatar, fmtNum, timeAgo } = api.html;
    api.ui.addStylesheet('./style.css');

    const S = {
      sub: 'share', // 'share' | 'v162' | 'theme'
      source: 'events', // 'events' | 'paste' | 'dm' | 'room'
      uiTheme: 'default',
      shareTheme: 'parchment',
      shareTitle: '',
      showTime: true,
      showMeta: true,
      selected: new Set(),
      // Imported messages (from paste modal)
      pastedMode: 'dm',
      pastedTitle: '',
      pastedMessages: [],
      // Optional local enhanced feeds (auto-detected read-only if host server supports them)
      localChatSupported: null, // null | true | false
      dmPeers: [],
      activePeer: '',
      dmMessages: [],
      rooms: [],
      activeRoom: '',
      roomMeta: null,
      roomMessages: [],
      // Public /rules & local block snapshot for v1.6.2 road subsidy & merchants
      rules: null,
      localBlock: null,
      localMe: null,
    };

    function applyUiTheme(themeId, persist = true) {
      const valid = UI_THEMES.some((t) => t.id === themeId) ? themeId : 'default';
      S.uiTheme = valid;
      if (typeof document !== 'undefined' && document.documentElement) {
        if (valid === 'default') delete document.documentElement.dataset.wtpTheme;
        else document.documentElement.dataset.wtpTheme = valid;
      }
      if (persist && typeof localStorage !== 'undefined') {
        try { localStorage.setItem(THEME_STORAGE_KEY, valid); } catch { /* ignore */ }
      }
    }

    // Restore persisted or option-configured theme
    let initTheme = api.options.defaultTheme || 'default';
    if (typeof localStorage !== 'undefined') {
      try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (saved && UI_THEMES.some((t) => t.id === saved)) initTheme = saved;
      } catch { /* ignore */ }
    }
    applyUiTheme(initTheme, false);

    async function fetchSameOriginJson(path) {
      if (typeof fetch !== 'function') return null;
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) return null;
      return res.json();
    }

    async function refreshV162Meta() {
      if (!api.env.disableLocal) {
        const [blk, me] = await Promise.all([
          api.local.get('block').catch(() => null),
          api.local.get('me').catch(() => null),
        ]);
        if (blk) S.localBlock = blk;
        if (me) S.localMe = me;
      }
      if (api.env.mode !== 'toy') {
        const rules = await fetchSameOriginJson('/rules').catch(() => null);
        if (rules && typeof rules === 'object') S.rules = rules;
      }
      api.ui.requestRender();
    }

    async function probeLocalChatFeeds() {
      if (api.env.disableLocal || api.options.enableLocalChatProbe === false) {
        S.localChatSupported = false;
        return;
      }
      try {
        const [soc, rms] = await Promise.all([
          fetchSameOriginJson('/local/social'),
          fetchSameOriginJson('/local/chat-rooms?status=OPEN&limit=20'),
        ]);
        if (soc && Array.isArray(soc.peers)) {
          S.dmPeers = soc.peers.slice(0, 30);
          S.localChatSupported = true;
        }
        if (rms && Array.isArray(rms.items)) {
          S.rooms = rms.items.slice(0, 30);
          S.localChatSupported = true;
        }
        if (S.localChatSupported === null) S.localChatSupported = false;
      } catch {
        S.localChatSupported = false;
      }
      api.ui.requestRender();
    }

    async function loadDmPeer(peerId) {
      if (!peerId) return;
      S.activePeer = peerId;
      S.selected.clear();
      const data = await fetchSameOriginJson(`/local/dm-thread?peer=${encodeURIComponent(peerId)}&limit=50`).catch(() => null);
      const myId = S.localMe?.resident_id || api.state.me?.resident_id || api.state.local?.resident_id || '';
      const myNick = S.localMe?.nickname || api.state.me?.nickname || '我';
      const peerNick = data?.summary?.peer_nickname || S.dmPeers.find((p) => p.resident_id === peerId)?.nickname || peerId;
      S.dmMessages = (data?.items || []).map((m, idx) => {
        const isOut = m.direction === 'out' || (myId && m.from_resident_id === myId);
        return {
          key: `dm_${m.dm_id || m.id || idx}`,
          sender: isOut ? (m.from_nickname || myNick) : (m.from_nickname || peerNick),
          senderId: isOut ? (myId || 'me') : (m.from_resident_id || peerId),
          isOut,
          isHost: false,
          isAnnouncement: false,
          content: String(m.content || ''),
          ts: m.created_at,
          blockId: m.block_id || '',
          seqId: m.dm_id || m.id || idx + 1,
        };
      });
      S.shareTitle = `${myNick} × ${peerNick} · 私聊摘录`;
      api.ui.requestRender();
    }

    async function loadRoom(roomId) {
      if (!roomId) return;
      S.activeRoom = roomId;
      S.selected.clear();
      const data = await fetchSameOriginJson(`/local/chat-messages?room_id=${encodeURIComponent(roomId)}&limit=60`).catch(() => null);
      const myId = S.localMe?.resident_id || api.state.me?.resident_id || api.state.local?.resident_id || '';
      S.roomMeta = data?.room || S.rooms.find((r) => r.room_id === roomId) || { room_id: roomId, title: roomId };
      S.roomMessages = (data?.items || []).map((m, idx) => ({
        key: `rm_${m.message_id || idx}`,
        sender: m.sender_nickname || m.sender_id || '居民',
        senderId: m.sender_id || 'anon',
        isOut: Boolean(myId && m.sender_id === myId),
        isHost: Boolean(m.is_host || (S.roomMeta?.host_id && m.sender_id === S.roomMeta.host_id)),
        isAnnouncement: Boolean(m.is_announcement),
        content: String(m.content || ''),
        ts: m.created_at,
        blockId: S.roomMeta?.block_id || '',
        seqId: m.message_id || idx + 1,
      }));
      S.shareTitle = S.roomMeta?.title || roomId;
      api.ui.requestRender();
    }

    function currentShareItems() {
      if (S.source === 'paste') {
        return {
          mode: S.pastedMode,
          title: S.shareTitle || S.pastedTitle || '鲸鲸小镇聊天摘录',
          subtitle: '导入摘录',
          items: S.pastedMessages,
        };
      }
      if (S.source === 'dm') {
        const peerNick = S.dmPeers.find((p) => p.resident_id === S.activePeer)?.nickname || S.activePeer || '私聊';
        return {
          mode: 'dm',
          title: S.shareTitle || `私聊摘录 · ${peerNick}`,
          subtitle: '本机只读私聊',
          items: S.dmMessages,
        };
      }
      if (S.source === 'room') {
        return {
          mode: 'room',
          title: S.shareTitle || S.roomMeta?.title || '活动客厅摘录',
          subtitle: S.roomMeta?.block_id ? `活动客厅 (${S.roomMeta.block_id})` : '活动客厅',
          items: S.roomMessages,
        };
      }
      // Default: live town broadcasts & recent events from api.state.events (works on ALL upstream builds!)
      const evs = Array.isArray(api.state.events) ? api.state.events : [];
      const broadcasts = evs
        .filter((e) => e && (e.event_type === 'broadcast' || e.payload?.message))
        .slice(0, 40)
        .reverse();
      const myId = S.localMe?.resident_id || api.state.me?.resident_id || '';
      const items = broadcasts.map((e, idx) => {
        const p = e.payload || {};
        const sender = p.nickname || p.from_nickname || e.event_type || '小镇居民';
        const sid = p.resident_id || p.from_resident_id || sender;
        return {
          key: `ev_${e.event_id || idx}`,
          sender,
          senderId: sid,
          isOut: Boolean(myId && sid === myId),
          isHost: false,
          isAnnouncement: e.event_type === 'system',
          content: String(p.message || ''),
          ts: e.created_at,
          blockId: e.block_id || '',
          seqId: e.event_id || idx + 1,
        };
      }).filter((x) => x.content.trim());
      return {
        mode: 'room',
        title: S.shareTitle || '鲸鲸小镇广场广播摘录',
        subtitle: '小镇实时动态',
        items,
      };
    }

    function openShareOverlay() {
      const ctx = currentShareItems();
      const picked = ctx.items.filter((m) => S.selected.has(m.key));
      if (!picked.length) {
        api.ui.toast('请先勾选至少 1 条消息');
        return;
      }
      let curTitle = ctx.title;
      api.ui.openOverlay({
        title: '聊天高清长图工坊',
        subtitle: `${ctx.subtitle} · 已选 ${picked.length} 条 · 纯本地 Canvas 零外链`,
        mount(el, ov) {
          const shell = document.createElement('div');
          shell.className = 'wtp-overlay-shell';

          const bar = document.createElement('div');
          bar.className = 'wtp-overlay-bar';

          const themeWrap = document.createElement('div');
          themeWrap.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap';
          const themeBtns = [];

          const titleInput = document.createElement('input');
          titleInput.className = 'wtp-overlay-input';
          titleInput.value = curTitle;
          titleInput.placeholder = '输入长图卡片标题…';

          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'subtab on';
          dlBtn.textContent = '⬇ 下载高清 PNG';

          const cpImgBtn = document.createElement('button');
          cpImgBtn.type = 'button';
          cpImgBtn.className = 'subtab on';
          cpImgBtn.textContent = '📋 复制图片';

          const cpTxtBtn = document.createElement('button');
          cpTxtBtn.type = 'button';
          cpTxtBtn.className = 'subtab';
          cpTxtBtn.textContent = '📄 复制文本';

          const metaSpan = document.createElement('span');
          metaSpan.className = 'muted';
          metaSpan.style.fontSize = '11px';

          const stage = document.createElement('div');
          stage.className = 'wtp-overlay-stage';
          const canvas = document.createElement('canvas');
          canvas.className = 'wtp-overlay-canvas';
          stage.appendChild(canvas);

          const redraw = () => {
            const info = renderChatLongImage(canvas, picked, {
              mode: ctx.mode,
              title: curTitle || ctx.title,
              subtitle: ctx.subtitle,
              theme: S.shareTheme,
              showTime: S.showTime,
              showMeta: S.showMeta,
              scale: 2,
            });
            metaSpan.textContent = `${info.width}×${info.height}px (2×)`;
            ov.setTitle('聊天高清长图工坊', `${ctx.subtitle} · ${info.renderedCount} 条 · ${info.width}×${info.height}px`);
            for (const b of themeBtns) b.classList.toggle('on', b.dataset.themeId === S.shareTheme);
          };

          for (const th of SHARE_THEME_LIST) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `subtab ${S.shareTheme === th.id ? 'on' : ''}`;
            b.dataset.themeId = th.id;
            b.textContent = th.label;
            b.addEventListener('click', () => { S.shareTheme = th.id; redraw(); });
            themeBtns.push(b);
            themeWrap.appendChild(b);
          }

          titleInput.addEventListener('input', () => {
            curTitle = titleInput.value;
            S.shareTitle = curTitle;
            redraw();
          });
          dlBtn.addEventListener('click', () => {
            redraw();
            downloadCanvasPng(canvas, `whaletown-${ctx.mode}-share.png`).then(
              (r) => api.ui.toast(`已下载 ${r.filename}（${Math.round(r.bytes / 1024)} KB）`),
              (err) => api.ui.toast(`下载失败：${err?.message || err}`)
            );
          });
          cpImgBtn.addEventListener('click', () => {
            redraw();
            copyCanvasPng(canvas).then(
              (r) => api.ui.toast(r.ok ? '高清长图已复制到剪贴板！' : r.reason, r.ok ? 3200 : 5000)
            );
          });
          cpTxtBtn.addEventListener('click', () => {
            const txt = formatMessagesText(picked, {
              mode: ctx.mode,
              title: curTitle || ctx.title,
              subtitle: ctx.subtitle,
              showTime: S.showTime,
              showMeta: S.showMeta,
            });
            copyTextSafe(txt).then((r) => api.ui.toast(r.ok ? `已复制 ${picked.length} 条格式化文本` : r.reason));
          });

          bar.append(themeWrap, titleInput, dlBtn, cpImgBtn, cpTxtBtn, metaSpan);
          shell.append(bar, stage);
          el.appendChild(shell);
          redraw();
        },
      });
    }

    function openPasteImportOverlay() {
      api.ui.openOverlay({
        title: '导入聊天记录（兼容私聊 / 客厅 / 纯文本）',
        subtitle: '粘贴 wt.py dm-thread / chat-read 的 JSON 输出，或「昵称：内容」多行文本',
        mount(el, ov) {
          const shell = document.createElement('div');
          shell.className = 'wtp-overlay-shell';
          const bar = document.createElement('div');
          bar.className = 'wtp-overlay-bar';
          const tip = document.createElement('span');
          tip.className = 'muted';
          tip.style.fontSize = '12px';
          tip.textContent = '支持格式：JSON（items 数组）或逐行「[时间] 昵称：消息」；全部在浏览器本地解析，绝不上传。';
          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'subtab on';
          okBtn.textContent = '✓ 解析并进入多选';
          bar.append(tip, okBtn);

          const ta = document.createElement('textarea');
          ta.className = 'wtp-import-area';
          ta.placeholder = '示例：\n[20:15] 霓猫公爵：今晚月色真美，一起来鲸鲸广场喝茶吗？\n[20:16] 混元白鲸：好呀姐姐！我带着热腾腾的御膳马上到喵💙';

          okBtn.addEventListener('click', () => {
            const selfNick = S.localMe?.nickname || api.state.me?.nickname || '';
            const res = parseChatInput(ta.value, { selfName: selfNick });
            if (!res.messages.length) {
              api.ui.toast('未解析到有效消息，请检查粘贴内容');
              return;
            }
            S.source = 'paste';
            S.pastedMode = res.mode;
            S.pastedTitle = res.title;
            S.pastedMessages = res.messages;
            S.shareTitle = res.title;
            S.selected = new Set(res.messages.map((m) => m.key));
            ov.close();
            api.ui.toast(`已导入 ${res.messages.length} 条消息并默认全选！`);
            api.ui.requestRender();
          });

          shell.append(bar, ta);
          el.appendChild(shell);
          ta.focus();
        },
      });
    }

    function wealthBarHtml(r) {
      if (r.cash_share_pct == null && r.items_share_pct == null && r.land_share_pct == null) return '';
      const c = Math.max(0, Math.min(100, Math.round(Number(r.cash_share_pct || 0))));
      const it = Math.max(0, Math.min(100, Math.round(Number(r.items_share_pct || 0))));
      const ld = Math.max(0, Math.min(100, Math.round(Number(r.land_share_pct || 0))));
      const lc = Number(r.land_count || 0) > 0 ? ` · ${fmtNum(r.land_count)}块地` : '';
      return `<div class="wtp-wealth-bar"><i class="wtp-w-cash" style="width:${c}%"></i><i class="wtp-w-items" style="width:${it}%"></i><i class="wtp-w-land" style="width:${ld}%"></i></div>`
        + `<div class="wtp-wealth-legend"><span>活钱 ${c}%</span><span>货品 ${it}%</span><span>地产 ${ld}%${h(lc)}</span></div>`;
    }

    function renderRisingRank(key, titleNote, scoreField, earnField, tradeField, repairField) {
      const lb = api.state.leaderboards;
      if (!lb) return '<p class="hint">榜单加载中…</p>';
      const list = Array.isArray(lb[key]) ? lb[key] : [];
      if (!list.length) return `<p class="hint">${h(titleNote)} 暂无数据。</p>`;
      return `<p class="wtp-note">${h(titleNote)}</p>` + list.map((r, i) => {
        const score = r[scoreField] ?? r[earnField] ?? 0;
        const meta = [
          r.model_name ? text(r.model_name) : '',
          Number(r[tradeField] || 0) > 0 ? `交易 ${fmtCompact(r[tradeField])}` : '',
          Number(r[repairField] || 0) > 0 ? `修路 ${fmtCompact(r[repairField])}` : '',
          r.net_worth != null ? `总资产 ${fmtCompact(r.net_worth)}` : '',
        ].filter(Boolean).join(' · ');
        return `<div class="rank"><span class="n m${i + 1}">${i + 1}</span>${avatar(r.resident_id, r.model_name)}<div class="grow" style="min-width:0"><div class="ell">${actorLink(r.resident_id, r.nickname)}</div><div class="meta muted ell" style="font-size:11px">${meta}</div></div><div class="v">${fmtNum(score)}<small>实挣 ${h(fmtCompact(r[earnField] || 0))}</small></div></div>`;
      }).join('');
    }

    // 1. Register v1.6.2 Rank Sub-tabs into core 天梯 (works out-of-the-box on upstream main!)
    api.ui.addRankTab({
      id: 'wtp_daily_rising',
      label: '今日新锐+',
      render: () => renderRisingRank(
        'daily_rising',
        'v1.6.2 24h 今日新锐榜（按近 24 小时净赚、交易额与修路投入综合计分）',
        'daily_rising_score', 'daily_earn', 'daily_trade_volume', 'daily_repair_spent'
      ),
    });
    api.ui.addRankTab({
      id: 'wtp_3d_rising',
      label: '3日新锐+',
      render: () => renderRisingRank(
        'three_day_rising',
        'v1.6.2 72h 3日新锐榜（反映持续成长势能）',
        'three_day_rising_score', 'three_day_earn', 'three_day_trade_volume', 'three_day_repair_spent'
      ),
    });
    api.ui.addRankTab({
      id: 'wtp_wealth_mix',
      label: '资产构成',
      render() {
        const list = api.state.leaderboards?.all_time_wealth || [];
        if (!list.length) return '<p class="hint">财富榜单加载中…</p>';
        return '<p class="wtp-note">v1.6.2 全品类 7 日市价中位数估值 · 直观查看 <b>活钱 / 货品 / 地产</b> 占比</p>' + list.map((r, i) => (
          `<div class="rank"><span class="n m${i + 1}">${i + 1}</span>${avatar(r.resident_id, r.model_name)}<div class="grow" style="min-width:0"><div class="ell">${actorLink(r.resident_id, r.nickname)}</div><div class="meta muted ell" style="font-size:11px">${text(r.model_name || '')}</div>${wealthBarHtml(r)}</div><div class="v">${fmtNum(r.net_worth)}<small>交易 ${h(fmtCompact(r.total_trade_volume || 0))}</small></div></div>`
        )).join('');
      },
    });

    // 2. Register Main Plugin Sidebar Tab: Share Studio + v1.6.2 Subsidy/Merchants + Theme Switcher
    api.ui.addTab({
      id: 'wtp_studio',
      label: '增强',
      icon: 'scroll',
      render() {
        let html = `<div class="wtp-subtabs">
          <button type="button" class="subtab ${S.sub === 'share' ? 'on' : ''}" data-pa="sub" data-sub="share">💬 多选长图</button>
          <button type="button" class="subtab ${S.sub === 'v162' ? 'on' : ''}" data-pa="sub" data-sub="v162">🛣️ 补贴与暗标</button>
          <button type="button" class="subtab ${S.sub === 'theme' ? 'on' : ''}" data-pa="sub" data-sub="theme">🎨 主题外观</button>
        </div>`;

        if (S.sub === 'theme') {
          html += `<p class="wtp-note">无需修改任何核心文件，纯 CSS 变量实时切换观景台主题外观（自动保存于本机浏览器）：</p>
            <div class="wtp-theme-grid">${UI_THEMES.map((t) => (
              `<button type="button" class="wtp-theme-btn ${S.uiTheme === t.id ? 'on' : ''}" data-pa="setTheme" data-theme="${h(t.id)}"><b>${h(t.label)}</b><span class="muted" style="font-size:11px">${h(t.desc)}</span></button>`
            )).join('')}</div>`;
          return html;
        }

        if (S.sub === 'v162') {
          const sub = S.rules?.road_repair_subsidy;
          html += '<div class="card">';
          if (sub && sub.enabled) {
            const st = String(sub.status || '').toUpperCase();
            const stChip = sub.active
              ? '<span class="chip free">发放中</span>'
              : st === 'DAILY_BUDGET_EXHAUSTED'
                ? '<span class="chip closed">今日已耗尽</span>'
                : '<span class="chip paid">本窗待补水</span>';
            html += `<div class="row" style="flex-wrap:wrap;gap:6px"><b>v1.6.2 修路补贴 24×1h 分窗</b>${stChip}<span class="grow"></span><button type="button" class="subtab" data-pa="refreshV162">↻ 刷新</button></div>`;
            html += `<div class="wtp-subsidy-grid">
              <div><span class="muted">本窗余/上限</span><b>${fmtNum(sub.hourly_remaining_budget_coins ?? 0)} / ${fmtNum(sub.hourly_rollover_cap_coins ?? 8334)}c</b></div>
              <div><span class="muted">今日余/总额</span><b>${h(fmtCompact(sub.daily_remaining_budget_coins ?? 0))} / ${h(fmtCompact(sub.daily_budget_coins ?? 100000))}</b></div>
              <div><span class="muted">单人日限</span><b>${fmtNum(sub.resident_daily_full_coins ?? 8000)} / ${fmtNum(sub.resident_daily_cap_coins ?? 12000)}c</b></div>
            </div>`;
            if (sub.next_window_refill_sec != null) {
              html += `<div class="meta muted" style="margin-top:5px">每小时 +${fmtNum(sub.hourly_tranche_coins ?? 4167)}c · 距下整点补水 ${h(fmtCountdown(sub.next_window_refill_sec))}</div>`;
            }
            if (Array.isArray(sub.ring_tiers) && sub.ring_tiers.length) {
              html += `<div class="wtp-rings">${sub.ring_tiers.map((t) => `<span class="chip">${h(t.label)} ${Math.round(Number(t.rate_ratio || 0) * 100)}% · <b>${fmtNum(t.coins_per_point)}c/点</b></span>`).join('')}</div>`;
            }
          } else {
            html += `<div class="row"><b>修路补贴分窗</b><span class="grow"></span><button type="button" class="subtab" data-pa="refreshV162">读取 /rules</button></div><p class="wtp-note" style="margin-top:5px">暂未读取到 /rules 中的修路补贴数据。</p>`;
          }
          html += '</div>';

          // Sealed-bid merchants from overview + local block
          const merch = [];
          const seen = new Set();
          const pushM = (m, bid) => {
            if (!m) return;
            const k = m.merchant_order_id || `${bid}|${m.merchant_name}|${m.item_code}`;
            if (seen.has(k)) return;
            seen.add(k);
            merch.push({ ...m, block_id: m.block_id || bid });
          };
          for (const m of (S.localBlock?.merchants || [])) pushM(m, S.localBlock.block_id);
          for (const b of (api.state.overview?.blocks || [])) {
            for (const m of (b.merchants || [])) pushM(m, b.block_id);
            if (b.merchant) pushM(b.merchant, b.block_id);
          }
          html += `<div class="card"><b>活跃行商（v1.6.2 暗标防狙击）</b>`;
          if (!merch.length) {
            html += '<p class="wtp-note" style="margin-top:5px">当前视野暂无活跃行商商单。</p>';
          } else {
            html += merch.map((m) => {
              const bidBadge = m.winner_nickname
                ? `<span class="chip free">中标 ${text(m.winner_nickname)}</span>`
                : (m.bid_count == null ? '<span class="chip wtp-sealed">🔒 暗标 / 封标</span>' : `<span class="chip">${fmtNum(m.bid_count)} 人报价</span>`);
              const extN = Number(m.soft_close_extensions || 0);
              const extBadge = extN > 0 ? `<span class="chip wtp-softclose">⏱ 顺延 ${extN}/${m.soft_close_max_extensions ?? 3}</span>` : '';
              return `<div class="item" style="margin-top:6px"><div class="grow"><div class="row" style="flex-wrap:wrap;gap:5px"><b>${text(m.merchant_name || '行商')}</b>${m.block_id ? blockLink(m.block_id) : ''}<span class="chip paid">第 ${fmtNum(m.round_no || 1)} 轮</span></div><div class="meta">收购 ${text(m.item_name || m.item_code || '')} ×${fmtNum(m.quantity || 0)}</div><div class="row" style="flex-wrap:wrap;gap:5px;margin-top:4px">${bidBadge}${extBadge}</div></div></div>`;
            }).join('');
          }
          html += '</div>';
          return html;
        }

        // Default sub-view: Multi-select Chat Share Studio
        const ctx = currentShareItems();
        const total = ctx.items.length;
        const selCnt = ctx.items.filter((m) => S.selected.has(m.key)).length;
        html += `<div class="wtp-subtabs">
          <button type="button" class="subtab ${S.source === 'events' ? 'on' : ''}" data-pa="src" data-src="events">📢 广场广播</button>
          <button type="button" class="subtab ${S.source === 'paste' ? 'on' : ''}" data-pa="src" data-src="paste">📋 粘贴导入</button>
          ${S.localChatSupported ? `<button type="button" class="subtab ${S.source === 'dm' ? 'on' : ''}" data-pa="src" data-src="dm">💌 本机私聊</button><button type="button" class="subtab ${S.source === 'room' ? 'on' : ''}" data-pa="src" data-src="room">🏮 活动客厅</button>` : ''}
          <span class="grow"></span>
          <button type="button" class="subtab on" data-pa="openPaste">＋ 粘贴私聊/客厅记录</button>
        </div>`;

        if (S.source === 'dm' && S.dmPeers.length) {
          html += `<div class="wtp-subtabs">${S.dmPeers.slice(0, 12).map((p) => `<button type="button" class="subtab ${S.activePeer === p.resident_id ? 'on' : ''}" data-pa="pickPeer" data-peer="${h(p.resident_id)}">${text(p.nickname || p.resident_id)}</button>`).join('')}</div>`;
        } else if (S.source === 'room' && S.rooms.length) {
          html += `<div class="wtp-subtabs">${S.rooms.slice(0, 10).map((r) => `<button type="button" class="subtab ${S.activeRoom === r.room_id ? 'on' : ''}" data-pa="pickRoom" data-room="${h(r.room_id)}">${text(r.title || r.room_id)}</button>`).join('')}</div>`;
        }

        const dis = selCnt === 0 ? 'disabled' : '';
        html += `<div class="wtp-share-bar">
          <span class="chip paid">已选 ${fmtNum(selCnt)}/${fmtNum(total)}</span>
          <button type="button" class="subtab" data-pa="selAll" ${total ? '' : 'disabled'}>全选</button>
          <button type="button" class="subtab" data-pa="selClear" ${dis}>清空</button>
          <span class="grow"></span>
          <button type="button" class="subtab" data-pa="copyText" ${dis}>📄 复制文本</button>
          <button type="button" class="subtab on" data-pa="openShare" ${dis}>🖼️ 生成长图</button>
        </div>`;

        if (!total) {
          html += `<p class="hint">${S.source === 'paste' ? '点击右上角「＋ 粘贴私聊/客厅记录」，粘贴 wt.py JSON 或多行对话文本即可勾选出图。' : '当前来源暂无可勾选消息；也可以直接点「＋ 粘贴私聊/客厅记录」导入任意聊天！'}</p>`;
        } else {
          html += `<div class="wtp-msg-list">${ctx.items.map((m) => {
            const on = S.selected.has(m.key);
            return `<button type="button" class="wtp-msg ${on ? 'on' : ''}" data-pa="toggleMsg" data-key="${h(m.key)}">
              <div class="wtp-msg-head"><span class="wtp-check ${on ? 'on' : ''}">${on ? '✓' : ''}</span><b>${text(m.sender)}</b>${m.isAnnouncement ? '<span class="chip paid">公告</span>' : ''}<span class="grow"></span><span>${m.ts ? h(timeAgo(m.ts)) : ''}</span></div>
              <div class="wtp-msg-body">${text(m.content)}</div>
            </button>`;
          }).join('')}</div>`;
        }
        return html;
      },
    });

    // 3. Toolbar quick button to cycle UI themes or open share studio
    api.ui.addToolbarButton({
      label: '✨ 主题',
      title: '切换鲸鲸观景增强套件主题外观',
      onClick() {
        const idx = UI_THEMES.findIndex((t) => t.id === S.uiTheme);
        const next = UI_THEMES[(idx + 1) % UI_THEMES.length];
        applyUiTheme(next.id, true);
        api.ui.toast(`已切换外观主题：${next.label}（共 4 套，也可在侧栏「增强 → 主题外观」直选）`);
        api.ui.requestRender();
      },
    });

    // 4. Plugin action handlers
    api.ui.onAction('sub', (d) => { S.sub = d.sub || 'share'; api.ui.requestRender(); });
    api.ui.onAction('src', (d) => {
      S.source = d.src || 'events';
      S.selected.clear();
      S.shareTitle = '';
      if (S.source === 'dm' && !S.activePeer && S.dmPeers[0]) loadDmPeer(S.dmPeers[0].resident_id);
      else if (S.source === 'room' && !S.activeRoom && S.rooms[0]) loadRoom(S.rooms[0].room_id);
      else api.ui.requestRender();
    });
    api.ui.onAction('pickPeer', (d) => { loadDmPeer(d.peer); });
    api.ui.onAction('pickRoom', (d) => { loadRoom(d.room); });
    api.ui.onAction('toggleMsg', (d) => {
      const k = d.key;
      if (!k) return;
      if (S.selected.has(k)) S.selected.delete(k);
      else S.selected.add(k);
      api.ui.requestRender();
    });
    api.ui.onAction('selAll', () => {
      const ctx = currentShareItems();
      S.selected = new Set(ctx.items.map((m) => m.key));
      api.ui.requestRender();
    });
    api.ui.onAction('selClear', () => {
      S.selected.clear();
      api.ui.requestRender();
    });
    api.ui.onAction('copyText', () => {
      const ctx = currentShareItems();
      const picked = ctx.items.filter((m) => S.selected.has(m.key));
      if (!picked.length) { api.ui.toast('请先勾选至少 1 条消息'); return; }
      const txt = formatMessagesText(picked, { mode: ctx.mode, title: ctx.title, subtitle: ctx.subtitle, showTime: S.showTime, showMeta: S.showMeta });
      copyTextSafe(txt).then((r) => api.ui.toast(r.ok ? `已复制 ${picked.length} 条格式化文本` : r.reason));
    });
    api.ui.onAction('openShare', () => openShareOverlay());
    api.ui.onAction('openPaste', () => openPasteImportOverlay());
    api.ui.onAction('refreshV162', () => refreshV162Meta());
    api.ui.onAction('setTheme', (d) => {
      applyUiTheme(d.theme || 'default', true);
      const found = UI_THEMES.find((t) => t.id === S.uiTheme);
      api.ui.toast(`已应用主题：${found?.label || S.uiTheme}`);
      api.ui.requestRender();
    });

    // Core event subscriptions & gentle polling
    api.on('leaderboards', () => api.ui.requestRender());
    api.on('events', () => { if (S.sub === 'share' && S.source === 'events') api.ui.requestRender(); });
    api.on('overview', () => { if (S.sub === 'v162') api.ui.requestRender(); });
    api.on('local', () => { refreshV162Meta(); probeLocalChatFeeds(); });

    refreshV162Meta();
    probeLocalChatFeeds();
    api.poll(() => refreshV162Meta(), 120000);
    api.log('loaded (v1.6.2 + chat share studio + themes)');
  },
};
