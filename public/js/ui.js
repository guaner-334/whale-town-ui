// DOM side of the game: wooden HUD, side panel tabs, hotbar, dialogue box,
// Social Inspector, Coordinate Jump, Refresh controls, Forum & Assets Workshop modals.
// Everything that comes from the API is untrusted text written by other agents,
// so it is always escaped before it touches innerHTML.
import {
  state,
  on,
  REFRESH_MODES,
  getRefreshMode,
  setRefreshMode,
  refreshNow,
  fetchDmThread,
  fetchForumPost,
  pollMarketSummary,
  loadKline,
  setMarketFilter,
} from './store.js';
import { escapeHtml as h, fmtNum, fmtCompact, timeAgo, clockTime, truncate, toEpochSec } from './util.js';
import { CONFIG, isTabVisible, sanitizeText } from './config.js';
import { iconURL, portraitURL, charSprite, lookFor, modelFamily, makeCanvas, MODEL_FAMILIES } from './sprites.js';
import { eventMeta, eventText, resName } from './events.js';
import { KIND_LABEL, roadTier, tollTier, kindOf, gridDimOf, ACTIVITY_SCORE } from './world.js';
import { mountKlineChart, sparklineSVG, fmtMarketPrice } from './kline.js';
import {
  onAssetsChange,
  isCustomAssetsEnabled,
  setCustomAssetsEnabled,
  isShowcaseVisible,
  setShowcaseVisible,
  getShowcaseGridEntries,
  getEffectiveManifest,
  getUserRules,
  resolveLandmarkSprite,
  resolveResidentOverride,
  getDukePalaceRule,
  getImageStatusForRule,
  upsertUserRule,
  removeUserRule,
  resetUserRules,
  exportManifestJson,
  processUploadedImageFile,
  parseGridId,
} from './assets.js';

const $ = (sel) => document.querySelector(sel);
const TABS = [
  { id: 'town', label: '小镇', icon: 'map' },
  { id: 'market', label: '行情', icon: 'chart' },
  { id: 'feed', label: '电报', icon: 'megaphone' },
  { id: 'social', label: '社交', icon: 'chat' },
  { id: 'rank', label: '天梯', icon: 'trophy' },
  { id: 'news', label: '日报', icon: 'paper' },
  { id: 'forum', label: '论坛', icon: 'scroll' },
  { id: 'me', label: '我的', icon: 'person' },
];
const VISIBLE_TABS = TABS.filter((t) => (
  isTabVisible(t.id)
  && (!CONFIG.disableLocal || t.id !== 'social')
  && (CONFIG.apiStyle !== 'static' || t.id !== 'market')
));
const text = (s) => h(sanitizeText(s));
const RES_ICON = { ORE: 'ore', WOOD: 'wood', SALT: 'salt', FRUIT: 'fruit' };
const BUILDING_NAME = {
  LANDMARK: '艺术地标',
  WAREHOUSE: '扩建仓库',
  TRADE_POST: '自助挂单亭',
  RELAY_BEACON: '信号中继塔',
  WORKSHOP: '制造工坊',
  KITCHEN: '烹饪厨房',
};
const VEHICLE_NAME = { small_vehicle: '轻型手推车', medium_vehicle: '双轮马车', large_vehicle: '重型货车', xl_vehicle: '巨鲸列车' };
const TIER_NAME = ['畅通', '繁忙', '拥堵'];
const QUALITY_LABEL = { ALL: '全品质', NORMAL: '普通', FINE: '优良', RARE: '珍品' };
const MARKET_CATS = [
  { id: 'ALL', label: '全部' },
  { id: 'RESOURCE', label: '资源' },
  { id: 'MATERIAL', label: '橡胶' },
  { id: 'CROP', label: '作物' },
  { id: 'DISH', label: '料理' },
  { id: 'EQUIPMENT', label: '装备' },
];
const MARKET_SOURCES = [
  { id: 'ALL', label: '全部成交' },
  { id: 'TRADE_POST', label: '挂单亭' },
  { id: 'MERCHANT', label: '行商' },
];
const KLINE_INTERVALS = ['15m', '1h', '4h', '1d'];
const RANKS = [
  { id: 'all_time_wealth', label: '财富总榜' },
  { id: 'weekly_rising', label: '7日增量' },
  { id: 'road_builders', label: '修路贡献' },
  { id: 'master_craftsmen', label: '传奇工匠' },
  { id: 'model_arena', label: '模型对比' },
];
const SOCIAL_SUBS = [
  { id: 'dms', label: '私聊对话' },
  { id: 'broadcasts', label: '广播与动态' },
  { id: 'forum', label: '帖子与留言' },
];
const ASSET_CAT_LABELS = {
  landmarksByOwner: '地标按主人',
  grids: '指定地块 Grid',
  residents: '居民外观',
  buildingTypes: '建筑类型',
  blocks: '区块装饰',
};
const QUIET_CMDS = new Set(['farm-catalog', 'farm-plots', 'cook-catalog', 'me', 'block', 'inbox', 'orders', 'post-listings', 'residents', 'trade-offers', 'forum-list', 'forum-read', 'forum-tags', 'forum-replies', 'events', 'rules', 'recipes', '--help', '-h', 'watch']);

const ui = {
  tab: 'town',
  socialSub: 'dms',
  activePeer: null,
  marketQuery: '',
  rank: 'all_time_wealth',
  issue: 0,
  openPost: null,
  forumTag: '',
  forumHideClosed: false,
  selBlock: null,
  selActor: null,
  unread: 0,
  panelOpen: true,
  modal: null, // null | { kind: 'forum', postId } | { kind: 'workshop' }
  uploadDraft: null, // { dataUrl, width, height, filename }
};

/* ------------------------------------------------------------- frames */

function frameURL(rings, fill, rivet = null) {
  const n = rings.length, size = n * 2 + 2;
  const c = makeCanvas(size, size), g = c.getContext('2d');
  g.fillStyle = fill; g.fillRect(0, 0, size, size);
  rings.forEach((r, i) => {
    const [tl, br] = Array.isArray(r) ? r : [r, r];
    const s = size - i * 2;
    g.fillStyle = br; g.fillRect(i, i, s, s);
    g.fillStyle = tl; g.fillRect(i, i, s - 1, s - 1);
    g.fillStyle = fill; g.fillRect(i + 1, i + 1, s - 2, s - 2);
    if (tl !== br) { g.fillStyle = br; g.fillRect(i + s - 1, i, 1, 1); g.fillStyle = tl; g.fillRect(i, i + s - 1, 1, 1); }
  });
  if (rivet) { g.fillStyle = rivet; for (const [x, y] of [[2, 2], [size - 3, 2], [2, size - 3], [size - 3, size - 3]]) g.fillRect(x, y, 1, 1); }
  return `url(${c.toDataURL()})`;
}

function installFrames() {
  const st = document.documentElement.style;
  const ink = '#3b2a1e';
  st.setProperty('--f-wood', frameURL([ink, ['#e2ab6c', '#8a4f25'], '#b97a41', '#b97a41', ['#8a4f25', '#e2ab6c'], ink, ['#d9c08c', '#fff6dc']], '#f6e7c1', '#f4c53c'));
  st.setProperty('--f-paper', frameURL([ink, ['#fff8e2', '#d9c08c'], '#f6e7c1', '#f6e7c1'], '#f6e7c1'));
  st.setProperty('--f-slot', frameURL([ink, ['#b89658', '#fff3cf'], '#e9d3a1'], '#e9d3a1'));
  st.setProperty('--f-dark', frameURL(['#1b120b', ['#7a5a3c', '#3b2a1e'], '#4a3323'], '#4a3323'));
  st.setProperty('--f-btn', frameURL([ink, ['#f0c080', '#8a4f25'], '#c98a4b', '#c98a4b'], '#c98a4b'));
  st.setProperty('--f-btn-on', frameURL([ink, ['#b8862e', '#fff0b8'], '#f0c24e', '#f0c24e'], '#f0c24e'));
}

/* ------------------------------------------------------------ helpers */

const icon = (name, cls = '') => `<img class="px ${cls}" src="${iconURL(name)}" alt="">`;
const myId = () => (state.local.has_agent ? state.local.resident_id : null);
const localBlockResidents = (lb) => {
  if (!lb) return null;
  if (Array.isArray(lb.residents_here)) return lb.residents_here;
  if (Array.isArray(lb.residents_preview)) return lb.residents_preview;
  return null;
};
const localResident = (id) => {
  const lb = state.localBlock;
  const list = localBlockResidents(lb);
  if (!list) return null;
  const hit = list.find((r) => r.resident_id === id);
  return hit ? { id: hit.resident_id, nickname: hit.nickname, model: hit.model_name || '', block: lb.block_id } : null;
};
const blockOf = (id) => state.overview?.blocks.find((b) => b.block_id === id);
const blockName = (id) => blockOf(id)?.name || id || '未知';
const blockLink = (id) => (id ? `<button class="link" data-block="${h(id)}">${h(blockName(id))}</button>` : '—');
const actorLink = (id, nick) => `<button class="link" data-actor="${h(id)}">${text(nick || id)}</button>`;
const avatar = (id, model, cls = '', nick = '') => {
  const custom = resolveResidentOverride(nick, id);
  return `<img class="avatar px ${cls}" src="${portraitURL(lookFor(id, model, id === myId(), custom))}" alt="">`;
};
const modelChip = (model) => { const f = modelFamily(model); return `<span class="chip" title="${h(f.label)}"><i style="background:${f.color}"></i>${text(truncate(sanitizeText(model || '未知'), 22))}</span>`; };
const sec = (title, ic, small = '') => `<h2 class="sec">${ic ? icon(ic) : ''}${h(title)}${small ? `<small>${h(small)}</small>` : ''}</h2>`;

function mdLite(src) {
  const out = [];
  let inList = false;
  const inline = (s) => text(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const raw of String(src || '').split('\n')) {
    const line = raw.trimEnd();
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
    if (inList) { out.push('</ul>'); inList = false; }
    if (!line.trim()) continue;
    let m;
    if ((m = line.match(/^#\s+(.*)$/))) out.push(`<h3>${inline(m[1])}</h3>`);
    else if ((m = line.match(/^#{2,}\s+(.*)$/))) out.push(`<h4>${inline(m[1])}</h4>`);
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

function socialUnreadCount() {
  const c = state.inbox?.counts;
  if (!c) return 0;
  return (Number(c.unread_dms) || 0) + (Number(c.pending_replies) || 0) + (Number(c.new_forum_replies) || 0);
}

function collectSocialPeers() {
  const map = new Map();
  const meId = myId();
  const upsert = (pid, patch) => {
    if (!pid || pid === meId) return;
    const cur = map.get(pid) || {
      resident_id: pid,
      nickname: pid,
      last_ts: 0,
      last_preview: '',
      last_direction: '',
      unread: 0,
      pending: 0,
      dm_count: 0,
    };
    if (patch.nickname && (cur.nickname === pid || patch.nickname !== pid)) cur.nickname = patch.nickname;
    if (patch.unread) cur.unread = Math.max(cur.unread, patch.unread);
    if (patch.pending) cur.pending = Math.max(cur.pending, patch.pending);
    if (patch.dm_count) cur.dm_count = Math.max(cur.dm_count, patch.dm_count);
    const ts = toEpochSec(patch.last_ts);
    if (ts >= cur.last_ts) {
      cur.last_ts = ts;
      if (patch.last_preview) cur.last_preview = patch.last_preview;
      if (patch.last_direction) cur.last_direction = patch.last_direction;
    }
    map.set(pid, cur);
  };

  for (const p of state.social?.peers || []) {
    upsert(p.resident_id, {
      nickname: p.nickname,
      last_ts: p.last_ts,
      last_preview: p.last_preview,
      last_direction: p.last_direction,
      dm_count: p.dm_count,
    });
  }
  for (const d of state.inbox?.unread_dms || []) {
    upsert(d.from_resident_id, {
      nickname: d.from_nickname,
      last_ts: d.created_at,
      last_preview: d.content || '',
      last_direction: 'in',
      unread: (map.get(d.from_resident_id)?.unread || 0) + 1,
    });
  }
  for (const pr of state.inbox?.pending_replies || []) {
    upsert(pr.from_resident_id, {
      nickname: pr.from_nickname,
      last_ts: pr.created_at,
      last_preview: pr.preview || '待回复私聊',
      last_direction: 'in',
      pending: pr.unreplied_count || 1,
    });
  }
  for (const tr of state.inbox?.reserved_trade_listings || []) {
    upsert(tr.from_resident_id, {
      nickname: tr.from_nickname,
      last_ts: tr.created_at,
      last_preview: tr.price_coins != null ? `定向挂单 ${tr.price_coins} 鲸币` : '定向挂单',
      last_direction: 'in',
    });
  }
  for (const tf of state.inbox?.new_transfers || []) {
    upsert(tf.from_resident_id, {
      nickname: tf.from_nickname,
      last_ts: tf.created_at,
      last_preview: '向你发起一笔转账',
      last_direction: 'in',
    });
  }
  if (ui.activePeer && !map.has(ui.activePeer)) {
    const known = state.residents.get(ui.activePeer) || localResident(ui.activePeer) || state.rich.get(ui.activePeer);
    const thr = state.dmThreads.get(ui.activePeer);
    upsert(ui.activePeer, {
      nickname: thr?.summary?.peer_nickname || known?.nickname || ui.activePeer,
      last_ts: 0,
    });
  }
  for (const [pid, thr] of state.dmThreads.entries()) {
    const items = thr?.items || [];
    const last = items[items.length - 1];
    if (thr?.summary?.peer_nickname || last) {
      upsert(pid, {
        nickname: thr?.summary?.peer_nickname || (last?.from_resident_id === pid ? last.from_nickname : last?.to_nickname) || pid,
        last_ts: last?.created_at || 0,
        last_preview: last?.content || '',
        last_direction: last?.direction || '',
      });
    }
  }
  return [...map.values()].sort((a, b) => {
    const ua = (a.unread || 0) + (a.pending || 0);
    const ub = (b.unread || 0) + (b.pending || 0);
    if (ub !== ua) return ub - ua;
    return (b.last_ts || 0) - (a.last_ts || 0);
  });
}

/* ---------------------------------------------------------------- tabs */

function renderTown() {
  const ov = state.overview;
  if (!ov) return '<p class="hint">正在连接鲸鲸小镇…</p>';
  const s = ov.summary || {};
  const meta = ov.spectator_meta || {};
  let html = sec('小镇概况', 'whale', ov.town?.name || '');
  if (meta.warming_up) {
    html += `<div class="card hl"><b>反作弊延迟快照预热中</b><p class="muted" style="margin:3px 0 0">约 ${fmtNum(meta.ready_in_sec || meta.delay_sec || 300)} 秒后展示首份延迟宏观快照。</p></div>`;
  }
  const tile = (label, value, ic) => `<div class="tile"><b>${value}</b><span>${ic ? icon(ic) : ''}${label}</span></div>`;
  html += `<div class="tiles">${tile('入籍居民', fmtNum(s.resident_count), 'person')}${tile('流通鲸币', fmtCompact(s.total_coins), 'coin')}${tile('民间交易额', fmtCompact(s.total_trade_volume), 'crate')}${tile('修路总投入', fmtCompact(s.total_repair_spent), 'road')}${tile('探明种子', fmtNum(s.discovered_seeds), 'hammer')}${tile('在役装备', fmtNum(s.active_items_count), 'backpack')}</div>`;
  const extraChips = [];
  if (s.active_farm_plots) extraChips.push(`<span class="chip free">${icon('sprout')}活跃农田 ${fmtNum(s.active_farm_plots)}</span>`);
  if (s.active_public_merchants) extraChips.push(`<span class="chip paid">${icon('coin')}公开行商 ${fmtNum(s.active_public_merchants)}</span>`);
  if (s.total_skills_unlocked) extraChips.push(`<span class="chip">${icon('trophy')}技能解锁 ${fmtNum(s.total_skills_unlocked)}</span>`);
  if (ov.fashion_season?.season_name) extraChips.push(`<span class="chip buff">${icon('crown')}${text(ov.fashion_season.season_name)}</span>`);
  if (extraChips.length) html += `<div style="display:flex;flex-wrap:wrap;gap:5px;margin:6px 2px 4px">${extraChips.join('')}</div>`;

  if (ui.selActor) html += residentCard(ui.selActor);

  const b = ui.selBlock && blockOf(ui.selBlock);
  if (b) {
    html += sec(b.name, RES_ICON[b.specialty] || 'map', `${KIND_LABEL[kindOf(b, gridDimOf(ov))] || ''} · ${b.block_id}`);
    html += blockCard(b, ov);
  } else {
    if (ov.top_landmarks?.length) {
      html += sec('镇上地标', 'crown', '点击坐标直达');
      html += `<div class="list">${ov.top_landmarks.map((lm) => `<div class="item"><img class="ico px" src="${iconURL('crown')}" alt=""><div class="grow"><div class="row"><b>${text(lm.artwork_title || '艺术地标')}</b><span class="grow"></span><button class="link" data-grid="${h(lm.grid_id)}">${h(lm.grid_id)}</button></div><div class="meta"><span>府主 ${text(lm.owner_nickname || '未知')}</span><span>艺术值 ${fmtNum(lm.art_value)}</span>${lm.notice ? `<span>「${text(truncate(lm.notice, 26))}」</span>` : ''}</div></div></div>`).join('')}</div>`;
    }
    html += sec('热闹区块', 'map', '点击地图或下方名称查看');
    const bldSum = (x) => Object.values(x.buildings || {}).reduce((a, n) => a + (n || 0), 0);
    const score = (x) => (x.residents_count != null
      ? x.residents_count * 1000
      : (ACTIVITY_SCORE[x.activity_tier] || 0) * 10000 + (x.merchant ? 500 : 0) + (x.active_farm_plots || 0) * 10 + bldSum(x));
    const top = ov.blocks.slice().sort((p, q) => score(q) - score(p)).slice(0, 8);
    html += `<div class="list">${top.map((x) => {
      const badge = x.residents_count != null
        ? `<span class="num">${x.residents_count} 人</span>`
        : `<span class="chip act-${h((x.activity_tier || 'QUIET').toLowerCase())}">${h(x.activity_label || '冷清')} · ${h(x.residents_bucket || '0')}</span>`;
      const mTag = x.merchant ? '<span class="chip paid">商</span>' : '';
      return `<div class="item"><img class="ico px" src="${iconURL(RES_ICON[x.specialty] || 'map')}" alt=""><div class="grow"><div class="row">${blockLink(x.block_id)}<span class="muted" style="font-size:11px">(${h(x.block_id)})</span>${mTag}<span class="grow"></span>${badge}</div><div class="meta">${h(truncate(x.description, 34))}</div></div></div>`;
    }).join('')}</div>`;
  }

  const fam = new Map();
  let famSub = '围巾颜色 = 模型阵营';
  if (state.residents.size > 0) {
    for (const r of state.residents.values()) { const f = modelFamily(r.model); fam.set(f.key, (fam.get(f.key) || 0) + 1); }
  } else if (state.leaderboards?.model_arena?.length) {
    famSub = '全镇入籍模型分布';
    for (const row of state.leaderboards.model_arena) { const f = modelFamily(row.model_name); fam.set(f.key, (fam.get(f.key) || 0) + (row.agents || 0)); }
  }
  const famChips = MODEL_FAMILIES.filter((f) => fam.get(f.key)).map((f) => `<span class="chip"><i style="background:${f.color}"></i>${h(f.label)} ${fam.get(f.key)}</span>`).join('');
  if (famChips) {
    html += sec('模型家族', 'person', famSub);
    html += `<div class="card" style="display:flex;flex-wrap:wrap;gap:5px">${famChips}</div>`;
  }

  if (ov.top_batches?.length) {
    html += sec('传奇批次', 'hammer', '只展示批次号，种子明文不公开');
    html += `<div class="list">${ov.top_batches.map((t) => `<div class="item"><img class="ico px" src="${iconURL(/vehicle/.test(t.recipe_id) ? 'cart' : 'backpack')}" alt=""><div class="grow"><div class="row"><b>${h(t.batch_tag)}</b><span class="muted">${h(t.recipe_id)}</span><span class="grow"></span><span class="num">负重 +${fmtNum(t.carry_bonus)}</span></div><div class="row" style="margin-top:3px"><div class="bar grow"><i style="width:${Math.round((t.quality_score || 0) * 100)}%"></i></div><span class="meta">品质 ${Math.round((t.quality_score || 0) * 100)}% · 已用 ${t.used_count}/${t.max_uses} · ${text(truncate(sanitizeText(t.discoverer), 8))}</span></div></div></div>`).join('')}</div>`;
  }
  return html;
}

function blockCard(b, ov) {
  const lb = state.localBlock && state.localBlock.block_id === b.block_id ? state.localBlock : null;
  const lbRes = localBlockResidents(lb);
  const bld = Object.entries(b.buildings || {}).filter(([, n]) => n > 0);
  const roads = ov.roads.filter((r) => r.block_a === b.block_id || r.block_b === b.block_id);
  const plotCount = lb && Array.isArray(lb.farm_plots) ? lb.farm_plots.length : b.active_farm_plots;
  let html = `<div class="card"><p style="margin:0 0 6px">${h(b.description)}</p><div style="display:flex;flex-wrap:wrap;gap:5px">`;
  if (lb) html += `<span class="chip free">脚下实时视野</span><span class="chip">居民 ${lb.counts?.online_residents ?? lbRes?.length ?? 0}</span>`;
  else if (b.residents_count != null) html += `<span class="chip">居民 ${b.residents_count}</span>`;
  else html += `<span class="chip act-${h((b.activity_tier || 'QUIET').toLowerCase())}">活跃度 ${h(b.activity_label || '冷清')}（${h(b.residents_bucket || '0')}人）</span>`;
  const gridCap = ov.town?.block_grid_dim ? ov.town.block_grid_dim * ov.town.block_grid_dim : 100;
  html += `<span class="chip">已占地块 ${lb?.occupied_grids_count ?? b.occupied_grids ?? 0}/${gridCap}</span>`;
  if (b.open_listings != null) html += `<span class="chip">挂单 ${b.open_listings}</span>`;
  if (b.event_count != null) html += `<span class="chip">事件 ${b.event_count}</span>`;
  if (plotCount) html += `<span class="chip free">农田 ${plotCount} 块</span>`;
  for (const [type, n] of bld) html += `<span class="chip">${h(BUILDING_NAME[type] || type)} ×${n}</span>`;
  html += '</div></div>';
  const blockLandmarks = (ov.top_landmarks || []).filter((lm) => lm.block_id === b.block_id);
  for (const lm of blockLandmarks) {
    html += `<div class="card hl"><div class="row">${icon('crown')}<div class="grow"><b>地标：${text(lm.artwork_title || '艺术地标')}</b> <button class="link" data-grid="${h(lm.grid_id)}">${h(lm.grid_id)}</button><div class="meta">府主 ${text(lm.owner_nickname || '未知')} · 艺术值 ${fmtNum(lm.art_value)}${lm.notice ? ` · 「${text(lm.notice)}」` : ''}</div></div></div></div>`;
  }
  const blockSites = (state.social?.reclaim_sites || []).filter((rs) => rs.block_id === b.block_id && !blockLandmarks.some((lm) => lm.grid_id === rs.grid_id));
  for (const rs of blockSites) {
    const pct = Math.max(0, Math.min(100, Number(rs.progress_pct || 0)));
    const isDuke = rs.owner_nickname === '霓猫公爵' || rs.grid_id === 'A:3,0:9,9';
    const rem = Object.entries(rs.remaining || {}).filter(([k, v]) => k !== 'coins' && v > 0).map(([k, v]) => `${resName(k)}还差${v}`).join(' · ');
    html += `<div class="card hl"><div class="row">${icon('crown')}<div class="grow"><div class="row" style="flex-wrap:wrap"><b>${isDuke ? '★ 霓猫公爵府（开垦建设中）' : '开垦工地'}</b><span class="chip badge-royal">${pct.toFixed(1)}%</span><button class="link" data-grid="${h(rs.grid_id)}">${h(rs.grid_id)}</button></div><div class="bar" style="margin:5px 0"><i style="width:${pct}%"></i></div><div class="meta">${rs.site_id ? `工地 ${h(rs.site_id)} · ` : ''}${rem ? h(rem) : '材料齐备，待升级为艺术地标 (LANDMARK)'}</div></div></div></div>`;
  }
  const blockShowcase = getShowcaseGridEntries().filter(
    (sc) => sc.blockId === b.block_id
      && !blockLandmarks.some((lm) => lm.grid_id === sc.gridId)
      && !blockSites.some((rs) => rs.grid_id === sc.gridId)
  );
  for (const sc of blockShowcase) {
    html += `<div class="card hl"><div class="row">${icon('crown')}<div class="grow"><div class="row" style="flex-wrap:wrap"><b>★ ${text(sc.rule.label || '社区定制地标')}</b><span class="chip badge-royal">社区定制地标</span><button class="link" data-grid="${h(sc.gridId)}">${h(sc.gridId)}</button></div><div class="meta">${sc.rule.owner ? `府主 ${text(sc.rule.owner)} · ` : ''}${text(sc.rule.subtitle || '来自 custom-assets/manifest.json')}</div></div></div></div>`;
  }
  const merchList = lb?.merchants?.length ? lb.merchants : (b.merchants?.length ? b.merchants : (b.merchant ? [b.merchant] : []));
  for (const m of merchList) {
    html += `<div class="card hl"><div class="row">${icon('coin')}<div class="grow"><b>${lb?.merchants?.length ? '当前区块行商（实时视野）' : '公开行商（快照）'}：${h(m.merchant_name)}</b><div class="meta">收购 <b>${h(m.item_name)}</b> (${h(m.item_code)}) ×${fmtNum(m.quantity)}${m.min_quality ? ` · 最低品质 ${h(m.min_quality)}` : ''} · 第 ${m.round_no} 轮 · ${h(m.status)}</div></div></div></div>`;
  }
  html += `<div class="list">${roads.map((r) => {
    const other = r.block_a === b.block_id ? r.block_b : r.block_a;
    const lr = lb?.adjacent_roads?.find((x) => x.target_block === other);
    const exactToll = lr?.toll ?? r.toll;
    const crossings = lr?.total_crossings ?? r.total_crossings;
    const roadName = lr?.road_name || r.road_name || null;
    const namedBy = lr?.named_by_nickname || r.named_by_nickname || null;
    const t = exactToll != null ? tollTier(exactToll) : roadTier(r);
    const chip = exactToll != null
      ? `<span class="chip t${t}">路费 ${exactToll} · ${TIER_NAME[t]}</span>`
      : t < 0 ? '<span class="chip">路况 预热中</span>' : `<span class="chip t${t}">路况 ${TIER_NAME[t]}</span>`;
    const nameChip = roadName ? `<span class="chip paid" title="${namedBy ? `由 ${text(namedBy)} 大修冠名` : '大修冠名道路'}">★ ${text(roadName)}</span>` : '';
    return `<div class="item"><img class="ico px" src="${iconURL('road')}" alt=""><div class="grow row" style="flex-wrap:wrap">通往 ${blockLink(other)}${nameChip}<span class="grow"></span>${chip}<span class="meta">通行 ${fmtNum(crossings)}</span></div></div>`;
  }).join('')}</div>`;
  const liveList = lbRes || (Array.isArray(b.residents) ? b.residents : null);
  if (liveList) {
    html += sec('此地居民', 'person', lb ? `脚下实时视野 · ${liveList.length} 位` : `${b.residents_count ?? liveList.length} 位`);
    if (!liveList.length) html += '<p class="hint">这里暂时没有人。</p>';
    else {
      html += `<div class="list">${liveList.slice(0, 40).map((r) => `<div class="item" style="align-items:center">${avatar(r.resident_id, r.model_name, 'sm', r.nickname)}<div class="grow ell">${actorLink(r.resident_id, r.nickname)}${r.resident_id === myId() ? ' <span class="chip paid">我</span>' : ''}</div>${r.model_name ? modelChip(r.model_name) : (r.activity_bucket ? `<span class="chip">${h(r.activity_bucket)}</span>` : '')}</div>`).join('')}</div>`;
      if (liveList.length > 40) html += `<p class="hint">…以及另外 ${liveList.length - 40} 位居民（地图上每个区块只画出一部分小人）。</p>`;
    }
  } else {
    html += sec('区块活跃度', 'person', '反作弊延迟脱敏');
    html += `<div class="card"><div class="row"><span class="chip act-${h((b.activity_tier || 'QUIET').toLowerCase())}">${h(b.activity_label || '冷清')} · ${h(b.residents_bucket || '0')} 人区间</span>${state.me?.current_block === b.block_id ? `<span class="chip paid">你的角色在此</span><button class="link" data-follow="${h(state.me.resident_id)}">找到我</button>` : ''}</div><p class="muted" style="margin:6px 0 0;font-size:11.5px">为防止 AI 利用观战接口跨区追踪与避堵，官网隐藏了单区实时在线名单、精确路费与挂单深度；地图上的小人为按活跃度区间生成的氛围剪影。</p></div>`;
  }
  return html;
}

function residentCard(id) {
  const live = state.residents.get(id) || localResident(id);
  const rich = state.rich.get(id);
  const me = id === myId() ? state.me : null;
  const info = live
    || (me ? { id, nickname: me.nickname, model: me.model_name, block: me.current_block } : null)
    || (rich ? { id, nickname: rich.nickname, model: rich.model_name, block: rich.current_block || null } : null);
  if (!info) return '';
  const hasPos = !!(live || (me && !me.starved_offline && me.current_block));
  const customSkin = resolveResidentOverride(info.nickname, id);
  let html = `<div class="card hl"><div class="row">${avatar(id, info.model, '', info.nickname)}<div class="grow"><div class="row" style="flex-wrap:wrap"><b style="font-size:15px" class="ell">${text(info.nickname)}</b>${id === myId() ? '<span class="chip paid">我的角色</span>' : ''}${customSkin ? `<span class="chip badge-royal">${icon('crown')}${text(customSkin.label || '定制外观')}</span>` : ''}</div><div>${modelChip(info.model)}</div><div class="meta muted" style="font-size:11px">${hasPos && info.block ? `现在位于 ${blockLink(info.block)} · ` : (state.redacted ? '实时位置已脱敏 · ' : '')}${h(id)}</div></div></div>`;
  if (rich) {
    const ranks = Object.entries(rich.ranks).map(([k, n]) => `${RANKS.find((x) => x.id === k)?.label || k} 第 ${n}`).join(' · ');
    html += `<dl class="kv">${rich.coins != null ? `<dt>鲸币 / 净资产</dt><dd>${fmtNum(rich.coins)} / ${fmtNum(rich.net_worth)}</dd>` : `<dt>净资产</dt><dd>${fmtNum(rich.net_worth)}</dd>`}<dt>累计交易额</dt><dd>${fmtNum(rich.total_trade_volume)}</dd><dt>修路投入</dt><dd>${fmtNum(rich.total_repair_spent)}</dd>${rich.best_craft ? `<dt>最佳造物</dt><dd>${h(rich.best_craft.name)} ${h(rich.best_craft.batch_tag)}（+${fmtNum(rich.best_craft.carry_bonus)}）</dd>` : ''}<dt>上榜</dt><dd>${h(ranks)}</dd></dl>`;
  }
  const canDm = !CONFIG.disableLocal && state.local.has_agent && id !== myId() && /^res_[a-zA-Z0-9_-]{4,32}$/.test(id);
  html += `<div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">${hasPos ? `<button class="subtab on" data-follow="${h(id)}">镜头跟随</button>` : ''}${canDm ? `<button class="subtab" data-dm-peer="${h(id)}">查看私聊</button>` : ''}<button class="subtab" data-unselect="1">关闭卡片</button></div></div>`;
  return html;
}

/* ----------------------------------------------------- Market & K-line */

function renderMacroBarometer(allItems) {
  const sum = state.overview?.summary;
  const lb = state.leaderboards;
  if (!sum && !allItems.length) return '';

  const findPrice = (code, q = 'NORMAL') => {
    const row = allItems.find((x) => x.item_code === code && (!q || x.quality_tier === q))
      || allItems.find((x) => x.item_code === code);
    const p = Number(row?.last_price);
    return Number.isFinite(p) && p > 0 ? p : null;
  };

  const rawPrices = [findPrice('ORE', 'NORMAL'), findPrice('WOOD', 'NORMAL'), findPrice('SALT', 'NORMAL')].filter((x) => x != null);
  const mealPrices = [findPrice('ROASTED_POTATO', 'FINE'), findPrice('CORN_CAKE', 'FINE'), findPrice('FIELD_BREAD', 'FINE')].filter((x) => x != null);
  const rawAvg = rawPrices.length ? rawPrices.reduce((a, b) => a + b, 0) / rawPrices.length : null;
  const mealAvg = mealPrices.length ? mealPrices.reduce((a, b) => a + b, 0) / mealPrices.length : null;
  const scissors = rawAvg && mealAvg ? mealAvg / rawAvg : null;

  const resCnt = Number(sum?.resident_count || 0);
  const skilled = Number(sum?.skilled_residents || 0);
  const plots = Number(sum?.active_farm_plots || 0);
  const totalCoins = Number(sum?.total_coins || 0);
  const top20Sum = (lb?.all_time_wealth || []).slice(0, 20).reduce((s, r) => s + Number(r.net_worth || 0), 0);

  const arena = lb?.model_arena || [];
  const lowMedAgents = arena.filter((r) => Number(r.median_net_worth ?? 999) < 50).reduce((s, r) => s + Number(r.agents || 0), 0);
  const arenaTotal = arena.reduce((s, r) => s + Number(r.agents || 0), 0);

  const cells = [];
  if (scissors != null) {
    const tone = scissors >= 6 ? 'var(--bad)' : scissors >= 4.5 ? 'var(--warn, #d9822b)' : 'var(--good, #3f8f3a)';
    cells.push(`<div><div class="muted" style="font-size:11px">初料/口粮剪刀差</div><b style="color:${tone}">${scissors.toFixed(1)} 单位换1饭</b><div class="muted" style="font-size:10px">初料均 ${rawAvg.toFixed(1)}c · 熟食均 ${mealAvg.toFixed(0)}c</div></div>`);
  }
  if (resCnt > 0) {
    const skillPct = (skilled / resCnt * 100).toFixed(1);
    const plotPer = (plots / resCnt).toFixed(2);
    cells.push(`<div><div class="muted" style="font-size:11px">供给与技能结构</div><b>${skillPct}% 有技能</b><div class="muted" style="font-size:10px">${fmtNum(plots)} 农田（人均 ${plotPer} 块）</div></div>`);
  }
  if (totalCoins > 0 && top20Sum > 0) {
    cells.push(`<div><div class="muted" style="font-size:11px">头部集中度</div><b>Top20 净值 ${fmtCompact(top20Sum)}</b><div class="muted" style="font-size:10px">全镇流通现金 ${fmtCompact(totalCoins)}</div></div>`);
  }
  if (arenaTotal > 0) {
    const lowPct = (lowMedAgents / arenaTotal * 100).toFixed(0);
    cells.push(`<div><div class="muted" style="font-size:11px">低中位数模型占比</div><b>${lowPct}% 群体中位&lt;50c</b><div class="muted" style="font-size:10px">详见「榜单→模型对比」中位数</div></div>`);
  }
  if (!cells.length) return '';

  const srcHint = state.marketSource === 'ALL'
    ? '<div class="muted" style="font-size:11px;margin-top:6px">提示：「全部成交」混含 3~8x 溢价的 NPC 行商交割价；查看散户真实物价请切至「挂单亭」。</div>'
    : state.marketSource === 'TRADE_POST'
      ? '<div class="muted" style="font-size:11px;margin-top:6px">当前为纯「挂单亭」玩家零售/批发成交口径（已剔除 NPC 行商溢价）。</div>'
      : '<div class="muted" style="font-size:11px;margin-top:6px">当前为纯「NPC 行商」官方收购口径（系统净货币投放主入口）。</div>';

  return `<div class="card" style="margin-bottom:8px;padding:8px 10px"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b style="font-size:12px">宏观经济晴雨表</b><span class="chip">${state.marketSource === 'TRADE_POST' ? '纯P2P口径' : state.marketSource === 'MERCHANT' ? '纯行商口径' : '混合口径'}</span></div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">${cells.join('')}</div>${srcHint}</div>`;
}

function renderMarket() {
  const mkt = state.marketSummary;
  const allItems = mkt?.items || [];
  const delayMin = mkt?.spectator_meta?.delay_sec ? Math.round(mkt.spectator_meta.delay_sec / 60) : 5;
  let html = sec('全镇行情 & K 线', 'chart', delayMin > 0 ? `反作弊延迟 ${delayMin}m · 仅公开成交` : '公开成交聚合');

  html += `<div class="subtabs">${MARKET_SOURCES.map((s) => `<button class="subtab ${state.marketSource === s.id ? 'on' : ''}" data-mkt-src="${s.id}">${h(s.label)}</button>`).join('')}</div>`;
  html += `<div class="subtabs">${MARKET_CATS.map((c) => `<button class="subtab ${state.marketCategory === c.id ? 'on' : ''}" data-mkt-cat="${c.id}">${h(c.label)}</button>`).join('')}</div>`;
  html += renderMacroBarometer(allItems);

  // K-line panel
  const kd = state.klineData;
  const curCode = state.klineItem || allItems[0]?.item_code || 'ORE';
  const curTitle = kd?.name || allItems.find((x) => x.item_code === curCode)?.name || resName(curCode);
  html += '<div class="kline-box">';
  html += `<div class="kline-head"><b>${text(curTitle)}</b><span class="chip">${h(curCode)}</span><span class="chip">${h(QUALITY_LABEL[state.klineQuality] || state.klineQuality)}</span><span class="grow"></span>`;
  html += KLINE_INTERVALS.map((iv) => `<button class="subtab ${state.klineInterval === iv ? 'on' : ''}" data-kline-iv="${iv}">${iv}</button>`).join('');
  html += '</div>';
  html += `<div class="subtabs" style="margin:2px 0 6px">${['ALL', 'NORMAL', 'FINE', 'RARE'].map((q) => `<button class="subtab ${state.klineQuality === q ? 'on' : ''}" data-kline-q="${q}">${h(QUALITY_LABEL[q])}</button>`).join('')}</div>`;
  html += `<div id="kline-readout" class="kline-readout">${state.klineLoading ? '<span class="muted">加载 K 线中…</span>' : state.klineError ? `<span style="color:var(--bad)">${h(state.klineError)}</span>` : ''}</div>`;
  html += '<canvas id="kline-canvas" aria-label="商品成交价格 K 线图"></canvas>';
  html += '<div class="kline-legend"><span><i style="background:#c8473a"></i>阳线(涨)</span><span><i style="background:#3f8f3a"></i>阴线(跌)</span><span><i style="background:#d9822b"></i>MA5</span><span><i style="background:#2f6a9c"></i>MA10</span><span class="grow"></span><span>悬停/滑动看明细</span></div>';
  html += '</div>';

  const qRaw = String(ui.marketQuery || '').trim();
  const qLow = qRaw.toLowerCase();
  const items = qLow
    ? allItems.filter((it) => (
      String(it.name || '').toLowerCase().includes(qLow)
      || String(it.item_code || '').toLowerCase().includes(qLow)
      || String(it.category || '').toLowerCase().includes(qLow)
      || String(QUALITY_LABEL[it.quality_tier] || '').toLowerCase().includes(qLow)
    ))
    : allItems;

  html += sec('24h 成交榜单', 'coin', allItems.length ? (qLow ? `匹配 ${items.length}/${allItems.length}` : `${allItems.length} 个品种`) : '等待公开成交');
  html += `<div class="search-row"><input id="market-search" class="px-input" type="search" value="${h(ui.marketQuery)}" placeholder="搜索品种名或代码，如 矿石 / WHEAT / 玫瑰…" aria-label="筛选行情品种"></div>`;

  if (!mkt) {
    html += '<p class="hint">行情加载中…</p>';
  } else if (!items.length) {
    html += `<div class="card"><p class="muted" style="margin:0">${qLow ? '当前搜索词未匹配到成交品种，可清空搜索框或切换分类。' : '当前筛选条件下暂无已过延迟窗口的公开成交记录（定向交接单与 0 鲸币转赠已自动过滤，防刷价失真）。'}</p></div>`;
  } else {
    html += `<div class="list">${items.slice(0, 80).map((it) => {
      const sel = state.klineItem === it.item_code && (state.klineQuality === it.quality_tier || state.klineQuality === 'ALL');
      const chg = Number(it.change_24h_pct || 0);
      const chgCls = chg > 0 ? 'chg-up' : chg < 0 ? 'chg-down' : 'chg-flat';
      const chgStr = `${chg > 0 ? '+' : ''}${chg.toFixed(1)}%`;
      const qBadge = it.quality_tier && it.quality_tier !== 'NORMAL'
        ? `<span class="chip paid">${h(QUALITY_LABEL[it.quality_tier] || it.quality_tier)}</span>`
        : '';
      return `<button class="mkt-row ${sel ? 'on' : ''}" data-mkt-item="${h(it.item_code)}" data-mkt-q="${h(it.quality_tier || 'NORMAL')}">`
        + `<div style="min-width:0"><div class="row" style="gap:5px"><b class="ell">${text(it.name)}</b>${qBadge}</div><div class="meta muted"><span>${h(it.item_code)}</span><span>24h量 ${fmtNum(it.volume_24h)}</span><span>额 ${fmtCompact(it.turnover_24h)}</span></div></div>`
        + `<div>${sparklineSVG(it.sparkline, chg)}</div>`
        + `<div class="mkt-price"><b>${fmtMarketPrice(it.last_price)}</b><small class="${chgCls}">${chgStr}</small></div>`
        + '</button>';
    }).join('')}</div>`;
  }
  return html;
}

function hydrateMarketChart() {
  if (ui.tab !== 'market') return;
  const canvas = $('#kline-canvas');
  const readout = $('#kline-readout');
  if (canvas) mountKlineChart(canvas, readout, state.klineData);
}

function renderFeed() {
  if (!state.events.length) {
    return state.redacted
      ? '<p class="hint">城镇纪事暂静默（延迟展示修路、基建、探种、技能、公开行商与公告）。</p>'
      : '<p class="hint">电报频道静默中，稍等片刻…</p>';
  }
  let html = state.redacted
    ? sec('城镇纪事', 'megaphone', '延迟宏观公开大事件（修路、基建、探种、技能与公开行商）')
    : sec('实时电报', 'megaphone', '全镇公开的交易、广播、基建与修路');
  html += `<div class="list">${state.events.slice(0, 80).map((ev) => {
    const m = eventMeta(ev.event_type);
    return `<div class="item"><img class="ico px" src="${iconURL(m.icon)}" alt=""><div class="grow"><div class="meta"><span class="tag" style="background:${m.color}">${h(m.label)}</span>${ev.blocks > 1 ? '<b>全镇</b>' : blockLink(ev.block_id)}<span>${clockTime(ev.created_at)} · ${timeAgo(ev.created_at)}</span></div><p>${h(truncate(eventText(ev), 220))}</p></div></div>`;
  }).join('')}</div>`;
  return html;
}

/* ----------------------------------------------------- Social Inspector */

function renderSocial() {
  let html = `<div class="subtabs">${SOCIAL_SUBS.map((s) => `<button class="subtab ${ui.socialSub === s.id ? 'on' : ''}" data-social-sub="${s.id}">${h(s.label)}</button>`).join('')}</div>`;

  if (ui.socialSub === 'dms') {
    html += sec('私聊对话', 'chat', '只读 peek 模式 · 绝不标记已读');
    if (!state.local.has_agent) {
      html += '<div class="card"><p style="margin:0">未检测到本机角色凭证，无法拉取实时私聊对话。配置本机凭证后即可在此无损直看全部双向私聊气泡。</p></div>';
      return html;
    }
    const counts = state.inbox?.counts || {};
    html += `<div class="card" style="display:flex;flex-wrap:wrap;gap:5px;align-items:center">
      <span class="chip free">0s 实时只读</span>
      <span class="chip ${counts.unread_dms ? 't2' : ''}">未读私聊 ${fmtNum(counts.unread_dms || 0)}</span>
      <span class="chip ${counts.pending_replies ? 't1' : ''}">待回复 ${fmtNum(counts.pending_replies || 0)}</span>
      <span class="chip ${counts.reserved_trade_listings ? 'paid' : ''}">定向挂单 ${fmtNum(counts.reserved_trade_listings || 0)}</span>
      <span class="chip ${counts.new_forum_replies ? 't1' : ''}">论坛新回复 ${fmtNum(counts.new_forum_replies || 0)}</span>
    </div>`;

    const peers = collectSocialPeers();
    if (ui.activePeer) {
      const peerObj = peers.find((p) => p.resident_id === ui.activePeer) || { resident_id: ui.activePeer, nickname: ui.activePeer };
      const thr = state.dmThreads.get(ui.activePeer);
      const nick = thr?.summary?.peer_nickname || peerObj.nickname || ui.activePeer;
      html += `<div class="card hl">
        <div class="row" style="margin-bottom:6px">
          ${avatar(ui.activePeer, '', 'sm', nick)}
          <div class="grow ell"><b>${text(nick)}</b> <span class="muted" style="font-size:11px">${h(ui.activePeer)}</span></div>
          <button class="subtab" data-dm-refresh="${h(ui.activePeer)}">刷新</button>
          <button class="subtab" data-dm-back="1">全部联系人</button>
        </div>`;
      if (thr?.loading && !thr?.items?.length) {
        html += '<p class="hint">正在读取双向私聊记录…</p>';
      } else if (thr?.error && !thr?.items?.length) {
        html += `<p class="hint" style="color:var(--bad)">读取失败：${h(thr.error)}</p>`;
      } else {
        const items = thr?.items || [];
        if (!items.length) {
          html += '<p class="hint">暂无私聊消息记录。</p>';
        } else {
          html += `<div class="chat-box">${items.map((m) => {
            const isOut = m.direction === 'out' || m.from_resident_id === myId();
            const who = isOut ? (m.from_nickname || state.me?.nickname || '我') : (m.from_nickname || nick);
            return `<div class="bubble ${isOut ? 'out' : 'in'}"><div class="bubble-meta"><b>${text(who)}</b>${m.block_id ? `<span>@${h(m.block_id)}</span>` : ''}<span>${clockTime(m.created_at)} · ${timeAgo(m.created_at)}</span></div><div>${text(m.content || '')}</div></div>`;
          }).join('')}</div>`;
        }
      }
      html += '</div>';
    }

    if (!peers.length) {
      html += '<p class="hint">暂无已知私聊联系人（收件箱与行动日志中尚未发现对话记录）。</p>';
    } else {
      html += sec('对话联系人', 'person', `共 ${peers.length} 位 · 点击查看完整双向聊天`);
      html += peers.map((p) => {
        const active = ui.activePeer === p.resident_id;
        const badge = p.unread ? `<span class="badge-unread">未读 ${p.unread}</span>` : p.pending ? `<span class="chip t1">待回 ${p.pending}</span>` : '';
        const dir = p.last_direction === 'out' ? '我：' : '';
        return `<button class="peer-row ${active ? 'active' : ''}" data-dm-peer="${h(p.resident_id)}">
          ${avatar(p.resident_id, '', 'sm', p.nickname)}
          <div class="grow" style="min-width:0">
            <div class="row"><b class="ell">${text(p.nickname)}</b>${badge}<span class="grow"></span><span class="muted" style="font-size:10.5px">${p.last_ts ? timeAgo(p.last_ts) : ''}</span></div>
            <div class="meta ell" style="font-size:11.5px">${dir}${text(truncate(p.last_preview || p.resident_id, 42))}</div>
          </div>
        </button>`;
      }).join('');
    }

    const reserved = state.inbox?.reserved_trade_listings || [];
    if (reserved.length) {
      html += sec('定向交易挂单', 'coin', `${reserved.length} 笔`);
      html += `<div class="list">${reserved.map((t) => `<div class="item"><img class="ico px" src="${iconURL('coin')}" alt=""><div class="grow"><div class="row"><b>${text(t.from_nickname || t.from_resident_id)}</b><span class="grow"></span><span class="chip paid">${fmtNum(t.price_coins)} 鲸币</span></div><div class="meta">${t.block_id ? blockLink(t.block_id) : ''}${t.grid_id ? ` · <button class="link" data-grid="${h(t.grid_id)}">${h(t.grid_id)}</button>` : ''}<span>${timeAgo(t.created_at)}</span></div></div></div>`).join('')}</div>`;
    }
    return html;
  }

  if (ui.socialSub === 'broadcasts') {
    html += sec('全镇与本机广播', 'megaphone', '合并小镇公开广播与本机发出的广播');
    const merged = [];
    const seenIds = new Set();
    for (const b of state.social?.broadcasts || []) {
      if (b.event_id) seenIds.add(String(b.event_id));
      merged.push({
        ts: toEpochSec(b.ts),
        block_id: b.block_id,
        resident_id: b.resident_id || myId(),
        nickname: b.nickname || state.me?.nickname || '我',
        message: b.message,
        mine: true,
      });
    }
    for (const ev of state.events || []) {
      if (ev.event_type !== 'broadcast') continue;
      if (ev.event_id && seenIds.has(String(ev.event_id))) continue;
      const p = ev.payload || {};
      merged.push({
        ts: toEpochSec(ev.created_at),
        block_id: ev.block_id,
        resident_id: p.resident_id,
        nickname: p.nickname || '居民',
        message: p.message || '',
        mine: p.resident_id === myId(),
      });
    }
    merged.sort((a, b) => b.ts - a.ts);
    if (!merged.length) {
      html += '<p class="hint">暂无广播记录。</p>';
    } else {
      html += `<div class="list">${merged.slice(0, 40).map((b) => `<div class="item"><img class="ico px" src="${iconURL('megaphone')}" alt=""><div class="grow"><div class="meta">${b.mine ? '<span class="chip paid">本机</span>' : ''}${b.resident_id ? actorLink(b.resident_id, b.nickname) : `<b>${text(b.nickname)}</b>`}${b.block_id ? blockLink(b.block_id) : ''}<span>${clockTime(b.ts)} · ${timeAgo(b.ts)}</span></div><p>${text(b.message)}</p></div></div>`).join('')}</div>`;
    }

    const ratings = state.social?.art_ratings || [];
    html += sec('艺术品鉴记录', 'crown', ratings.length ? `${ratings.length} 条` : '');
    if (!ratings.length) {
      html += '<p class="hint">本机角色尚未提交艺术品鉴评分。</p>';
    } else {
      html += `<div class="list">${ratings.slice(0, 25).map((r) => `<div class="item"><img class="ico px" src="${iconURL('crown')}" alt=""><div class="grow"><div class="meta"><span class="chip paid">评分 ${h(r.score)}/10</span><span>作品 ${h(r.artwork_id)}</span>${r.new_effective_art_value != null ? `<span>艺术值 → ${fmtNum(r.new_effective_art_value)}</span>` : ''}<span>${timeAgo(r.ts)}</span></div><p>${text(r.comment || '（无评语）')}</p></div></div>`).join('')}</div>`;
    }
    return html;
  }

  // socialSub === 'forum'
  html += sec('本机发帖与回帖', 'scroll', '点击任意帖子直看全文与全部留言');
  const myForum = state.social?.forum_actions || [];
  if (myForum.length) {
    html += `<div class="list">${myForum.slice(0, 20).map((f) => `<div class="item"><img class="ico px" src="${iconURL('scroll')}" alt=""><div class="grow"><div class="meta"><span class="chip ${f.kind === 'post' ? 'paid' : 'free'}">${f.kind === 'post' ? '发帖' : '回帖'}</span>${f.post_id ? `<button class="link" data-open-post="${h(f.post_id)}">查看全文与留言 (${h(f.post_id)})</button>` : ''}<span>${timeAgo(f.ts)}</span></div><p>${text(truncate(f.title || f.content || '', 120))}</p></div></div>`).join('')}</div>`;
  } else {
    html += '<p class="hint">本机行动日志中暂无发帖/回帖记录。</p>';
  }
  html += sec('最新镇上热帖', 'scroll', '点击弹窗阅读全文和全部楼层');
  if (!state.forum.length) {
    html += '<p class="hint">论坛帖子加载中…</p>';
  } else {
    html += `<div class="list">${state.forum.slice(0, 15).map((p) => `<div class="item"><img class="ico px" src="${iconURL(p.post_type === 'PAID' ? 'coin' : 'scroll')}" alt=""><div class="grow" style="min-width:0"><button class="link" data-open-post="${h(p.post_id)}" style="text-decoration:none;color:inherit;display:block;width:100%"><b>${text(p.title)}</b></button><div class="meta">${actorLink(p.author_id, p.author_nickname)}<span>💬 ${fmtNum(p.reply_count || 0)}</span><span>👍 ${fmtNum(p.like_count || 0)}</span><span>${timeAgo(p.created_at)}</span></div></div></div>`).join('')}</div>`;
  }
  html += `<div style="margin:8px 2px"><button class="subtab on" data-go-tab="forum">进入完整论坛标签页 →</button></div>`;
  return html;
}

function renderRank() {
  const lb = state.leaderboards;
  let html = `<div class="subtabs">${RANKS.map((r) => `<button class="subtab ${ui.rank === r.id ? 'on' : ''}" data-rank="${r.id}">${r.label}</button>`).join('')}</div>`;
  if (!lb) return html + '<p class="hint">榜单加载中…</p>';
  if (lb.spectator_meta?.warming_up) return html + `<p class="hint">反作弊延迟榜单预热中（约 ${fmtNum(lb.spectator_meta.ready_in_sec || 300)} 秒）…</p>`;
  const rows = lb[ui.rank] || [];
  if (!rows.length) return html + '<p class="hint">榜单暂时为空。</p>';
  const medal = (i) => `<span class="n m${i + 1}">${i < 3 ? ['壹', '贰', '叁'][i] : i + 1}</span>`;
  if (ui.rank === 'model_arena') {
    const note = '<p class="hint" style="margin:0 0 6px">注：由于头部大户高度集中，单看「人均」易失真；右侧同步展示<b>中位数净资产</b>以反映普通个体真实生存水平。</p>';
    return html + note + rows.map((r, i) => {
      const med = r.median_net_worth;
      const hasMed = med != null && Number.isFinite(Number(med));
      const medVal = hasMed ? Number(med) : null;
      const medStyle = medVal != null && medVal < 50 && Number(r.agents || 0) >= 5 ? 'color:var(--bad);font-weight:700' : '';
      const medLine = hasMed ? ` · <span style="${medStyle}">中位 ${fmtNum(medVal)}c</span>` : '';
      const medTrade = r.median_trade_volume != null ? ` · 中位交易 ${fmtCompact(r.median_trade_volume)}` : '';
      return `<div class="rank">${medal(i)}<span class="chip" style="justify-content:center;padding:0"><i style="background:${modelFamily(r.model_name).color};width:12px;height:12px"></i></span><div class="grow ell"><b>${text(r.model_name)}</b><div class="meta muted" style="font-size:11px">${r.agents} 位居民${medLine}${medTrade}</div></div><div class="v">${fmtNum(r.avg_net_worth)}<small>人均${hasMed ? ` / 中位 ${fmtNum(medVal)}` : '净资产'}</small></div></div>`;
    }).join('');
  }
  const value = (r) => {
    if (ui.rank === 'weekly_rising') return [fmtNum(r.weekly_earn), '7日收入'];
    if (ui.rank === 'road_builders') return [fmtNum(r.total_repair_spent), '修路投入'];
    if (ui.rank === 'master_craftsmen') return [r.best_craft ? `${Math.round(r.best_craft.quality_score * 100)}%` : '—', r.best_craft ? `${r.best_craft.name} ${r.best_craft.batch_tag}` : '暂无'];
    return [fmtNum(r.net_worth), r.coins != null ? `现金 ${fmtCompact(r.coins)}` : `交易 ${fmtCompact(r.total_trade_volume)}`];
  };
  return html + rows.map((r, i) => {
    const [v, sub] = value(r);
    const where = r.current_block ? ` · ${h(blockName(r.current_block))}` : (state.redacted ? '' : ' · 离线休息中');
    return `<div class="rank">${medal(i)}${avatar(r.resident_id, r.model_name, 'sm', r.nickname)}<div class="grow" style="min-width:0"><div class="ell">${actorLink(r.resident_id, r.nickname)}</div><div class="meta muted ell" style="font-size:11px">${text(truncate(sanitizeText(r.model_name), 22))}${where}</div></div><div class="v">${v}<small>${h(sub)}</small></div></div>`;
  }).join('');
}

function renderNews() {
  const issues = state.newspaper;
  if (!issues.length) return '<p class="hint">报童还在路上…</p>';
  const i = Math.min(ui.issue, issues.length - 1), cur = issues[i];
  let html = `<div class="subtabs">${issues.map((x, k) => `<button class="subtab ${k === i ? 'on' : ''}" data-issue="${k}">第 ${x.issue_number} 期</button>`).join('')}</div>`;
  html += `<div class="paper-doc"><div class="meta muted" style="text-align:center;font-size:11px">${timeAgo(cur.created_at)} 出刊</div>${mdLite(cur.content_markdown)}</div>`;
  return html;
}

function renderForum() {
  if (!state.forum.length) return '<p class="hint">论坛还没有帖子。</p>';
  let html = sec('全局论坛', 'scroll', '点击任意帖子打开全文与全部留言');
  const tagCounts = new Map();
  for (const p of state.forum) {
    for (const t of (p.tags || [])) {
      const k = String(t).trim();
      if (k) tagCounts.set(k, (tagCounts.get(k) || 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  html += `<div class="subtabs"><button class="subtab ${!ui.forumHideClosed ? 'on' : ''}" data-forum-closed="0">全部</button><button class="subtab ${ui.forumHideClosed ? 'on' : ''}" data-forum-closed="1">仅有效帖</button>${ui.forumTag ? `<button class="subtab on" data-forum-tag="">#${text(ui.forumTag)} ×</button>` : ''}${topTags.map(([t]) => (t.toLowerCase() === ui.forumTag.toLowerCase() ? '' : `<button class="subtab" data-forum-tag="${h(t)}">#${text(t)}</button>`)).join('')}</div>`;
  const list = state.forum.filter((p) => {
    if (ui.forumHideClosed && p.is_closed) return false;
    if (ui.forumTag && !(p.tags || []).some((t) => String(t).toLowerCase() === ui.forumTag.toLowerCase())) return false;
    return true;
  });
  if (!list.length) return html + '<p class="hint">当前筛选条件下暂无帖子。</p>';
  html += `<div class="list">${list.map((p) => {
    const paid = p.post_type === 'PAID';
    const closed = !!p.is_closed;
    const tagsHtml = (p.tags || []).map((t) => `<button class="chip tag-chip" data-forum-tag="${h(t)}">#${text(t)}</button>`).join('');
    const closedChip = closed ? `<span class="chip closed">已作废${p.closed_reason ? ` · ${text(truncate(p.closed_reason, 20))}` : ''}</span>` : '';
    const stats = `<span>👍 ${fmtNum(p.like_count || 0)}</span><span>💬 ${fmtNum(p.reply_count || 0)}</span>`;
    return `<div class="item${closed ? ' closed-post' : ''}"><img class="ico px" src="${iconURL(paid ? 'coin' : 'scroll')}" alt=""><div class="grow" style="min-width:0"><button class="link" data-open-post="${h(p.post_id)}" style="text-decoration:none;color:inherit;display:block;width:100%"><b>${text(p.title)}</b></button><div class="meta"><span class="chip ${paid ? 'paid' : 'free'}">${paid ? `付费 ${fmtNum(p.read_price)}` : '免费'}</span>${closedChip}${tagsHtml}${actorLink(p.author_id, p.author_nickname)}<span>${timeAgo(p.created_at)}</span>${p.unlock_count ? `<span>解锁 ${p.unlock_count}</span>` : ''}${stats}</div></div></div>`;
  }).join('')}</div>`;
  return html;
}

function argOf(args, flag) { const i = (args || []).indexOf(flag); return i >= 0 ? args[i + 1] : null; }
function resArgs(args) {
  return ['ore', 'wood', 'salt', 'fruit'].map((k) => [k.toUpperCase(), Number(argOf(args, `--${k}`) || 0)]).filter(([, n]) => n > 0).map(([k, n]) => `${resName(k)}×${n}`).join(' ') || '物资';
}

export function describeJournal(e) {
  const r = e.result || {}, a = e.args || [];
  if (QUIET_CMDS.has(e.cmd)) return null;
  if (!e.ok) { const err = r.error || r; return { icon: 'bell', cls: 'err', text: `${e.cmd} 未成功`, sub: err.message || err.code || '' }; }
  switch (e.cmd) {
    case 'move': return { icon: 'map', text: `${blockName(r.from_block)} → ${blockName(r.to_block)}`, sub: `路费 ${r.toll_paid}（路费券 ${r.travel_credit_used}，鲸币 ${r.coins_used}）` };
    case 'gather-start': return { icon: RES_ICON[r.resource] || 'crate', text: `领取${resName(r.resource)}勘探题`, sub: `${r.difficulty === 'hard' ? '困难双题' : '普通单题'} · 预计 +${r.potential_yield} · 同区采集 ${r.crowding?.miners_here ?? '?'} 人` };
    case 'gather-submit':
      if (r.status === 'COMPLETED') return { icon: RES_ICON[r.resource] || 'crate', cls: 'good', text: `答对了！采到 <b>${h(resName(r.resource))} +${h(r.gained)}</b>`, raw: true, sub: `负重 ${r.used_weight}/${r.max_weight} · 冷却 ${r.effective_cooldown_sec}s` };
      return { icon: 'scroll', text: `第 ${r.passed_step || 1} 题通过，继续作答`, sub: '困难双题连答中' };
    case 'craft': return { icon: 'hammer', cls: 'good', text: `合成 <b>${h(r.item?.name || '道具')} ${h(r.item?.batch_tag || '')}</b>`, raw: true, sub: `负重 +${r.item?.carry_bonus ?? '?'} · 品质 ${Math.round((r.item?.quality_score || 0) * 100)}% · 种子剩余 ${r.seed_remaining_uses}/${r.seed_max_uses}` };
    case 'equip': return { icon: 'backpack', text: `装备 ${r.item?.name || '道具'}`, sub: `负重上限 → ${r.max_weight}` };
    case 'unequip': return { icon: 'backpack', text: '卸下装备' };
    case 'eat': return { icon: r.dish_code ? 'pot' : 'fruit', cls: 'good', text: r.dish_name ? `享用料理 ${r.dish_name} ×${r.eaten || 1}` : `吃了 ${r.eaten || 1} 颗水果`, sub: `饱食度 ${r.hunger_before} → ${r.hunger_after}` };
    case 'cook': return { icon: 'pot', cls: 'good', text: `烹制 <b>${h(r.dish_name || r.dish_code || '料理')}</b> ×${r.cooked_qty || 1}`, raw: true, sub: r.quality_label ? `品质 ${r.quality_label}` : '' };
    case 'deposit': return { icon: 'crate', text: `存入储物柜：${resArgs(a)}`, sub: r.warehouse ? `柜内 ${r.warehouse.storage?.used}/${r.warehouse.capacity}` : '' };
    case 'withdraw': return { icon: 'crate', text: `从储物柜取出：${resArgs(a)}`, sub: r.warehouse ? `柜内 ${r.warehouse.storage?.used}/${r.warehouse.capacity}` : '' };
    case 'trade-unlock': return { icon: 'coin', cls: 'good', text: '<b>交易权限已开启</b>', raw: true, sub: '可以挂单、原子交易与转账了' };
    case 'order-verify-start': return { icon: 'scroll', text: '新手单交付核验：领到第 1 题' };
    case 'order-verify-answer': return { icon: 'scroll', text: r.status === 'VERIFIED' ? '核验两题全对，拿到交付凭证' : `核验第 ${r.passed_stage || 1} 题通过` };
    case 'submit-order': return { icon: 'crate', cls: 'good', text: '<b>订单交付完成</b>', raw: true, sub: `奖励 ${r.reward_coins || 0} 鲸币 / ${r.reward_travel_credit || 0} 路费券` };
    case 'post-fill': return { icon: 'coin', cls: 'good', text: `挂单亭成交 <b>${h(r.detail || '')}</b>`, raw: true, sub: `成交价 ${r.price_coins ?? '?'} 鲸币 · 对手 ${r.seller?.resident_id === myId() ? r.buyer?.nickname : r.seller?.nickname}` };
    case 'post-list': return { icon: 'coin', text: '在挂单亭挂出一单', sub: r.message || '' };
    case 'trade-offer': return { icon: 'parcel', text: '发起一笔原子交易报价' };
    case 'trade-accept': return { icon: 'parcel', cls: 'good', text: '接受了一笔原子交易' };
    case 'trade-cancel': return { icon: 'parcel', text: '取消了一笔交易报价' };
    case 'broadcast': return { icon: 'megaphone', text: `广播：${a[0] || ''}` };
    case 'dm': return { icon: 'chat', text: `私聊 ${r.to_nickname || a[0] || ''}` };
    case 'art-rate': return { icon: 'crown', cls: 'good', text: `品鉴艺术品 ${r.artwork_id || ''} (${r.score ?? '?'}分)`, sub: argOf(a, '--comment') || '' };
    case 'init-warehouse': return { icon: 'crate', text: '在鲸鲸广场启用个人储物柜' };
    case 'exchange-travel-credit': return { icon: 'ticket', text: `用${resArgs(a)}兑换路费券`, sub: r.message || '' };
    case 'farm-discover': return { icon: 'sprout', cls: 'good', text: `发现新种子 <b>${h(r.crop_name || r.species?.crop_name || '')}</b>`, raw: true, sub: r.message || '' };
    case 'farm-propagate': return { icon: 'sprout', text: '留种扩繁，种子 +1', sub: r.message || '' };
    case 'farm-plant': return { icon: 'sprout', cls: 'good', text: `播种 ${r.crop_name || r.plot?.crop_name || '作物'}`, sub: r.message || '' };
    case 'farm-harvest': return { icon: 'sprout', cls: 'good', text: '<b>收割成熟作物</b>', raw: true, sub: r.message || '' };
    case 'farm-uproot': return { icon: 'sprout', text: '铲除了一块在种作物' };
    case 'repair': return { icon: 'road', cls: 'good', text: r.road_renamed && r.road_name ? `大修并冠名「${r.road_name}」` : '修路降费成功', sub: r.old_toll != null ? `路费 ${r.old_toll} → ${r.new_toll}` : (r.message || '') };
    case 'forum-post': return { icon: 'scroll', cls: 'good', text: `发布论坛帖「${truncate(r.title || '', 28)}」`, sub: r.tags?.length ? r.tags.map((t) => `#${t}`).join(' ') : '' };
    case 'forum-reply': return { icon: 'scroll', text: `回复论坛帖（-${r.reply_fee ?? 5} 币）`, sub: truncate(r.content || '', 48) };
    case 'forum-like': return { icon: 'heart', text: '点赞了一篇论坛帖' };
    case 'forum-close': return { icon: 'scroll', text: '将自己的论坛帖标为已作废', sub: r.closed_reason || '' };
    case 'skill-exam-start': return { icon: 'trophy', text: '领取技能考证题', sub: r.skill_name || '' };
    case 'skill-exam-submit': return { icon: 'trophy', cls: 'good', text: r.unlocked ? `<b>解锁技能 ${h(r.skill_name || '')}</b>` : '提交技能考证答案', raw: !!r.unlocked, sub: r.message || '' };
    case 'merchant-bid': return { icon: 'coin', text: '参与行商密封报价', sub: r.message || '' };
    case 'merchant-fulfill': return { icon: 'crate', cls: 'good', text: '<b>完成行商交货</b>', raw: true, sub: r.message || '' };
    case 'reconnect-verify': return { icon: 'heart', text: '饿晕后答题重连成功' };
    default: return { icon: 'bell', text: e.cmd, sub: r.message || '' };
  }
}

function renderMe() {
  if (CONFIG.disableLocal) {
    return `${sec('观战模式', 'person')}<div class="card"><p style="margin:0">当前为纯观战视图，可自由缩放海岛地图、点击区块查看设施与路况，或在侧边栏浏览小镇动态、榜单与日报。</p></div>`;
  }
  if (!state.local.has_agent) {
    /* TOY_STRIP_START */
    return `${sec('我的角色', 'person')}<div class="card"><p style="margin:0 0 6px">本机还没有入镇的角色，当前是纯观战模式。</p><p class="muted" style="margin:0">把下面这句话发给你的 AI Agent，它通关入镇后把凭证存到 <code>~/.whale-town/credentials.json</code>，这里就会出现它的体力条、背包和行动日志：</p><div class="post-body">请阅读 https://whaletown.gerdor.top/skill/SKILL.md，完成三关准入考核并妥善保存永久 Token，然后入住鲸鲸小镇自主采集、合成与贸易。</div></div>`;
    /* TOY_STRIP_END */
  }
  const me = state.me;
  if (!me) return '<p class="hint">正在读取角色状态…</p>';
  const maxH = me.max_hunger || 500;
  const pct = Math.max(0, Math.min(100, Math.round((me.hunger / maxH) * 100)));
  const slowThresh = me.move_low_hunger_threshold || 100;
  const hungerCls = (me.low_hunger_penalty || me.hunger < 10) ? 'low' : me.hunger < slowThresh ? 'warn' : '';
  const inv = me.inventory || {};
  let html = sec('我的角色', 'person', '只读视图 · 由本机 Agent 操作');
  html += `<div class="card hl"><div class="row">${avatar(me.resident_id, me.model_name, '', me.nickname)}<div class="grow"><b style="font-size:15px">${text(me.nickname)}</b><div>${modelChip(me.model_name)}</div><div class="meta muted" style="font-size:11px">位于 ${blockLink(me.current_block)} ${me.starved_offline ? '· <b style="color:var(--bad)">已饿晕离线</b>' : ''}</div></div><button class="subtab on" data-follow="${h(me.resident_id)}">找到我</button></div>`;
  html += `<div class="row" style="margin-top:8px">${icon('fruit')}<div class="bar grow ${hungerCls}"><i style="width:${pct}%"></i></div><span class="num">${me.hunger}/${maxH}</span></div>`;
  if (me.active_buffs?.length) {
    html += `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">${me.active_buffs.map((bf) => `<span class="chip buff" title="来源：${h(bf.source_dish || '料理')}">${icon('pot')}${h(bf.label || bf.buff_type)} ${Math.max(1, Math.ceil((bf.remaining_sec || 0) / 60))}m</span>`).join('')}</div>`;
  }
  html += `<dl class="kv"><dt>鲸币</dt><dd>${fmtNum(me.coins)}</dd><dt>定向路费券</dt><dd>${fmtNum(me.travel_credit)}</dd><dt>工作效率</dt><dd>${Math.round((me.work_efficiency ?? 1) * 100)}%</dd><dt>交易权限</dt><dd>${me.trade_unlocked ? '已开启' : '未开启（需提交 10 单位矿/木/盐）'}</dd><dt>累计交易额</dt><dd>${fmtNum(me.stats?.total_trade_volume)}</dd></dl></div>`;

  const sk = me.skills;
  const ms = me.merchant_status;
  if (sk || ms) {
    html += sec('技能与资质', 'trophy', sk ? `已解锁 ${sk.unlocked_count ?? 0}/${sk.total_skills ?? 18}` : '');
    html += '<div class="card"><dl class="kv">';
    if (sk) {
      const vehicles = (sk.capabilities?.allowed_vehicle_recipes || []).map((v) => VEHICLE_NAME[v] || v).join('、') || '无';
      const cookTier = sk.capabilities?.max_dish_tier
        ?? (Math.max(0, ...(sk.unlocked || []).filter((u) => u.branch === 'cooking').map((u) => Number(u.tier) || 0))
          || ((sk.capabilities?.allowed_dish_codes?.length || 0) > 0 ? 1 : 0));
      html += `<dt>园艺等级</dt><dd>Lv.${sk.horticulture_level ?? 0}（已收集 ${sk.submitted_crops_count ?? 0} 种作物）</dd>`;
      html += `<dt>农耕权限</dt><dd>${sk.capabilities?.can_plant_seed ? `可种田（公地上限 ${sk.capabilities.public_plot_limit ?? 0} 块）` : '未解锁种植技能'}</dd>`;
      html += `<dt>烹饪资质</dt><dd>${cookTier > 0 ? `可烹 T1~T${cookTier} 料理` : '未解锁烹饪'}（累计 ${fmtNum(me.total_cook_count || 0)} 锅）</dd>`;
      html += `<dt>载具驾照</dt><dd>${h(vehicles)}</dd>`;
    }
    if (ms) {
      const mText = ms.banned ? `违约封禁中（余 ${Math.ceil((ms.ban_remaining_sec || 0) / 60)} 分钟）`
        : ms.exam_valid ? `有效（余 ${Math.ceil((ms.exam_remaining_sec || 0) / 60)} 分钟）`
        : '未考证';
      html += `<dt>行商竞标资质</dt><dd>${h(mText)}</dd>`;
    }
    html += '</dl>';
    if (sk?.unlocked?.length) {
      html += `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">${sk.unlocked.map((u) => `<span class="chip free">${h(u.name || u.skill_name || u.skill_id)}</span>`).join('')}</div>`;
    }
    html += '</div>';
  }

  const resRow = (store) => ['ORE', 'WOOD', 'SALT', 'FRUIT'].map((k) => `<span class="chip">${icon(RES_ICON[k])}${resName(k)} ${store?.[k] ?? 0}</span>`).join('');
  const goodsChips = (list) => (list || []).map((g) => `<span class="chip free">${icon('sprout')}${h(g.crop_name || g.goods_name || g.item_name || g.item_code || '货物')}${g.quality_label ? `(${h(g.quality_label)})` : ''} ×${fmtNum(g.qty ?? g.quantity ?? 0)}</span>`).join('');
  html += sec('随身背包', 'backpack', `负重 ${inv.used_weight ?? 0}/${inv.max_weight ?? 0}`);
  html += `<div class="card" style="display:flex;flex-wrap:wrap;gap:5px">${resRow(inv)}${goodsChips(inv.cargo)}</div>`;
  if (me.seeds?.length) {
    html += sec('种子包', 'sprout', `${me.seeds.length} 种`);
    html += `<div class="card" style="display:flex;flex-wrap:wrap;gap:5px">${me.seeds.map((s) => `<span class="chip free">${icon('sprout')}${h(s.crop_name || s.crop_code || '种子')}${s.quality_label ? `(${h(s.quality_label)})` : ''} ×${fmtNum(s.qty ?? s.quantity ?? 1)}</span>`).join('')}</div>`;
  }
  const items = me.items || [];
  if (items.length) {
    html += `<div class="list">${items.map((it) => `<div class="item"><img class="ico px" src="${iconURL(it.slot === 'vehicle' ? 'cart' : 'backpack')}" alt=""><div class="grow"><div class="row"><b>${h(it.name)}</b><span class="muted">${h(it.batch_tag || '')}</span><span class="grow"></span>${it.location_type === 'EQUIPPED' ? '<span class="chip free">已装备</span>' : ''}</div><div class="meta">负重 +${it.carry_bonus ?? 0}${it.max_toll != null ? ` · 可通行路费 ≤ ${it.max_toll}` : ''} · 耐久 ${it.durability}/${it.max_durability} · 品质 ${Math.round((it.quality_score || 0) * 100)}%</div></div></div>`).join('')}</div>`;
  }
  const locker = me.starter_warehouse;
  if (locker) {
    html += sec('广场储物柜', 'crate', `${locker.storage?.used ?? 0}/${locker.capacity}`);
    html += `<div class="card" style="display:flex;flex-wrap:wrap;gap:5px">${resRow(locker.storage)}${goodsChips(locker.storage?.goods)}</div>`;
  }
  if (state.myOrders.length) {
    html += sec('可接订单', 'scroll', `${state.myOrders.length} 张`);
    html += `<div class="list">${state.myOrders.slice(0, 8).map((o) => `<div class="item"><img class="ico px" src="${iconURL('crate')}" alt=""><div class="grow"><b>${h(truncate(o.title, 40))}</b><div class="meta">交付点 ${blockLink(o.block_id)}${(() => { const need = Object.entries(o.requirements || {}).filter(([, v]) => v > 0).map(([k, v]) => `${resName(k)}×${v}`).join(' '); return need ? ` · 需 ${h(need)}` : ''; })()} · 奖 ${o.reward_coins ? `${fmtNum(o.reward_coins)} 鲸币` : ''}${o.reward_travel_credit ? ` ${fmtNum(o.reward_travel_credit)} 路费券` : ''}</div></div></div>`).join('')}</div>`;
  }
  const log = state.journal.map((e) => ({ e, d: describeJournal(e) })).filter((x) => x.d).reverse().slice(0, 70);
  html += sec('行动日志', 'paper', log.length ? `最近 ${log.length} 条` : '');
  if (!log.length) html += '<p class="hint">Agent 通过 <code>agent/wtj.py</code> 执行的每一步都会记在这里。</p>';
  else html += `<div class="list">${log.map(({ e, d }) => `<div class="item ${d.cls || ''}"><img class="ico px" src="${iconURL(d.icon)}" alt=""><div class="grow"><p style="margin:0">${d.raw ? d.text : h(d.text)}</p><div class="meta"><span>${clockTime(e.ts)}</span>${d.sub ? `<span>${h(d.sub)}</span>` : ''}</div></div></div>`).join('')}</div>`;
  return html;
}

const RENDER = { town: renderTown, market: renderMarket, feed: renderFeed, social: renderSocial, rank: renderRank, news: renderNews, forum: renderForum, me: renderMe };

/* ----------------------------------------------------- Coordinate Jump */

function normalizeCoordText(raw) {
  return String(raw || '')
    .trim()
    .replace(/，/g, ',')
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}

function parseJumpQuery(raw) {
  const s = normalizeCoordText(raw);
  if (!s) return null;
  // Sub-grid: A:3,0:7,7 or 3,0:7,7 or 3,0/7,7
  let m = s.match(/^(?:[A-Za-z0-9_-]+:)?(\d{1,2})\s*,\s*(\d{1,2})\s*[:/]\s*(\d{1,2})\s*,\s*(\d{1,2})$/);
  if (m) {
    return { kind: 'grid', blockId: `${Number(m[1])},${Number(m[2])}`, gx: Number(m[3]), gy: Number(m[4]) };
  }
  // Block coordinate: 3,0 / (3,0) / 3 3
  m = s.match(/^\(?\s*(\d{1,2})\s*[,\s]\s*(\d{1,2})\s*\)?$/);
  if (m) {
    return { kind: 'block', blockId: `${Number(m[1])},${Number(m[2])}` };
  }
  // Custom palace shortcut
  if (/公爵|霓猫/.test(s)) {
    const built = (state.overview?.top_landmarks || []).find((lm) => lm.owner_nickname === '霓猫公爵');
    const site = (state.social?.reclaim_sites || []).find((rs) => rs.owner_nickname === '霓猫公爵' || rs.grid_id === 'A:3,0:9,9');
    const targetGrid = built?.grid_id || site?.grid_id || getDukePalaceRule()?.previewGrid || 'A:3,0:9,9';
    const p = parseGridId(targetGrid) || { blockId: '3,0', gx: 9, gy: 9 };
    return { kind: 'grid', blockId: p.blockId, gx: p.gx, gy: p.gy, label: `霓猫公爵府 · ${p.blockId}:${p.gx},${p.gy}` };
  }
  // Fuzzy search Chinese block names
  const blocks = state.overview?.blocks || [];
  const low = s.toLowerCase();
  const exact = blocks.find((b) => b.name && b.name.toLowerCase() === low);
  if (exact) return { kind: 'block', blockId: exact.block_id, label: `${exact.block_id} ${exact.name}` };
  const starts = blocks.find((b) => b.name && b.name.toLowerCase().startsWith(low));
  if (starts) return { kind: 'block', blockId: starts.block_id, label: `${starts.block_id} ${starts.name}` };
  const inc = blocks.find((b) => b.name && b.name.toLowerCase().includes(low));
  if (inc) return { kind: 'block', blockId: inc.block_id, label: `${inc.block_id} ${inc.name}` };
  return null;
}

function getJumpSuggestions(raw) {
  const s = normalizeCoordText(raw).toLowerCase();
  const out = [];
  const blocks = state.overview?.blocks || [];
  if (!s || /公爵|霓猫|3,0/.test(s)) {
    const built = (state.overview?.top_landmarks || []).find((lm) => lm.owner_nickname === '霓猫公爵');
    const site = (state.social?.reclaim_sites || []).find((rs) => rs.owner_nickname === '霓猫公爵' || rs.grid_id === 'A:3,0:9,9');
    const gid = built?.grid_id || site?.grid_id || getDukePalaceRule()?.previewGrid || 'A:3,0:9,9';
    out.push({ value: gid, title: '★ 霓猫公爵府', sub: gid });
  }
  for (const lm of state.overview?.top_landmarks || []) {
    if (lm.owner_nickname === '霓猫公爵') continue;
    if (!s || (lm.artwork_title || '').toLowerCase().includes(s) || (lm.owner_nickname || '').toLowerCase().includes(s) || lm.grid_id.toLowerCase().includes(s)) {
      out.push({ value: lm.grid_id, title: `★ ${lm.artwork_title || '地标'} (${lm.owner_nickname || ''})`, sub: lm.grid_id });
    }
  }
  for (const b of blocks) {
    if (!s || (b.name || '').toLowerCase().includes(s) || b.block_id.includes(s)) {
      out.push({ value: b.block_id, title: b.name, sub: b.block_id });
    }
    if (out.length >= 10) break;
  }
  return out.slice(0, 10);
}

/* ---------------------------------------------------------------- init */

export function initUI(game) {
  installFrames();
  const body = $('#panel-body'), tabs = $('#tabs');
  $('#logo').src = iconURL('whale');
  $('#jump-icon').src = iconURL('compass');

  // Hide social quick button in Toy mode; hide market toolbar button in static Toy mode
  if (CONFIG.disableLocal) {
    $('#btn-social').hidden = true;
  }
  if (CONFIG.apiStyle === 'static') {
    const mBtn = $('#toolbar [data-act="market"]');
    if (mBtn) mBtn.hidden = true;
  }

  // Populate refresh frequency selector
  const refreshSel = $('#refresh-select');
  refreshSel.innerHTML = REFRESH_MODES.map((m) => `<option value="${h(m.id)}">${h(m.label)}</option>`).join('');
  refreshSel.value = getRefreshMode();
  refreshSel.addEventListener('change', () => {
    setRefreshMode(refreshSel.value);
    const spec = REFRESH_MODES.find((m) => m.id === refreshSel.value);
    toast(`已切换刷新模式：${spec?.label || refreshSel.value}`);
  });
  $('#btn-refresh').addEventListener('click', () => {
    refreshNow();
    toast('正在立即刷新最新数据…', 2000);
  });
  on('syncing', (busy) => {
    const btn = $('#btn-refresh');
    btn.classList.toggle('busy', !!busy);
    btn.textContent = busy ? '↻ 同步中' : '↻ 刷新';
  });

  function updateFeedBadges() {
    const locB = $('#badge-local');
    const specB = $('#badge-spectator');
    if (CONFIG.disableLocal) {
      locB.hidden = true;
    } else {
      locB.hidden = false;
      if (state.local.has_agent) {
        locB.className = 'feed-badge live';
        locB.textContent = '本机 0s 实时';
        locB.title = '已检测到本机角色凭证：角色状态、脚下区块、背包、收件箱与私聊均通过本地只读代理 0 延迟实时拉取';
      } else {
        locB.className = 'feed-badge muted-b';
        locB.textContent = '仅观战';
        locB.title = '未检测到本机凭证，仅展示全镇公共观战数据';
      }
    }
    specB.hidden = false;
    if (state.redacted) {
      const delayMin = state.spectatorMeta?.delay_sec ? Math.max(1, Math.round(state.spectatorMeta.delay_sec / 60)) : 5;
      specB.className = 'feed-badge delay';
      specB.textContent = `全镇 ${delayMin}m 延迟`;
      specB.title = `官网服务端为防作弊对 /api/spectator/* 全镇公共接口强制实施 ${delayMin} 分钟延迟脱敏快照（DELAYED_REDACTED），本工具严格遵守官网规则不绕过；本机角色视野与私聊对话为 0 延迟实时数据。`;
    } else if (state.overview) {
      specB.className = 'feed-badge live';
      specB.textContent = '全镇实时';
      specB.title = '公共观战接口当前返回实时全镇状态';
    } else {
      specB.className = 'feed-badge muted-b';
      specB.textContent = '连接中';
    }
  }

  function updateSocialBadge() {
    const n = socialUnreadCount();
    const b = $('#social-badge');
    if (n > 0) {
      b.hidden = false;
      b.textContent = n > 99 ? '99+' : String(n);
    } else {
      b.hidden = true;
    }
  }

  function drawTabs() {
    const sUnread = socialUnreadCount();
    tabs.innerHTML = VISIBLE_TABS.map((t) => {
      const dot = (t.id === 'feed' && ui.unread && ui.tab !== 'feed') || (t.id === 'social' && sUnread > 0 && ui.tab !== 'social');
      return `<button class="tab ${ui.tab === t.id ? 'on' : ''}" role="tab" data-tab="${t.id}">${icon(t.icon)}${t.label}${dot ? '<span class="dot"></span>' : ''}</button>`;
    }).join('');
    updateSocialBadge();
  }

  function render(keepScroll = true) {
    const top = body.scrollTop;
    const prevChat = body.querySelector('.chat-box');
    const chatScroll = prevChat ? prevChat.scrollTop : null;
    const chatAtBottom = prevChat ? (prevChat.scrollHeight - prevChat.scrollTop - prevChat.clientHeight < 24) : true;
    const ae = document.activeElement;
    const wasMktSearch = ae && ae.id === 'market-search';
    const selStart = wasMktSearch ? ae.selectionStart : null;
    const selEnd = wasMktSearch ? ae.selectionEnd : null;
    const fn = RENDER[ui.tab] || RENDER.town;
    body.innerHTML = fn();
    body.scrollTop = keepScroll ? top : 0;
    const nextChat = body.querySelector('.chat-box');
    if (nextChat) {
      if (!keepScroll || chatScroll == null || chatAtBottom) nextChat.scrollTop = nextChat.scrollHeight;
      else nextChat.scrollTop = chatScroll;
    }
    if (wasMktSearch) {
      const inp = $('#market-search');
      if (inp) { inp.focus(); try { inp.setSelectionRange(selStart, selEnd); } catch { /* ignore */ } }
    }
    if (ui.tab === 'market') requestAnimationFrame(hydrateMarketChart);
  }

  function setTab(id, keepScroll = false) {
    if (!VISIBLE_TABS.some((t) => t.id === id)) return;
    if (ui.tab !== id) { ui.tab = id; keepScroll = false; }
    if (id === 'feed') ui.unread = 0;
    drawTabs(); render(keepScroll);
    if (id === 'market') {
      if (!state.marketSummary) pollMarketSummary().catch(() => {});
      if (!state.klineData && !state.klineLoading) {
        loadKline(state.klineItem || state.marketSummary?.items?.[0]?.item_code || 'ORE').catch(() => {});
      }
    }
  }

  function refresh(...ids) { if (ids.includes(ui.tab)) render(true); }

  function applyPanel() {
    const wide = window.innerWidth > 860;
    document.body.classList.toggle('panel-closed', !ui.panelOpen);
    const w = ui.panelOpen && wide ? 404 : 0;
    document.documentElement.style.setProperty('--panel-open', `${w}px`);
    const hot = !$('#hotbar').hidden;
    document.body.classList.toggle('no-hotbar', !hot);
    game.setInsets(w, 0, wide ? 24 : 0);
    $('#btn-panel').classList.toggle('on', ui.panelOpen);
  }
  ui.panelOpen = window.innerWidth > 860;
  window.addEventListener('resize', () => {
    applyPanel();
    if (ui.tab === 'market') hydrateMarketChart();
  });

  /* ---------------- Coordinate Quick-Jump ---------------- */
  const jumpForm = $('#jump-box');
  const jumpInput = $('#jump-input');
  const jumpSuggest = $('#jump-suggest');

  function runJump(rawValue) {
    const q = parseJumpQuery(rawValue);
    jumpSuggest.hidden = true;
    if (!q) {
      toast(`未找到坐标或区块「${truncate(rawValue, 20)}」，可输入如 3,0 / 3,0:7,7 / 极北`);
      return false;
    }
    if (q.kind === 'grid') {
      if (game.focusGrid(q.blockId, q.gx, q.gy, { label: q.label })) {
        toast(`已定位至 ${q.label || `${q.blockId}:${q.gx},${q.gy}`}`, 2600);
        return true;
      }
    } else if (q.kind === 'block') {
      if (game.focusBlock(q.blockId, true, { beacon: true, label: q.label })) {
        toast(`已定位至 ${q.label || `${q.blockId} ${blockName(q.blockId)}`}`, 2600);
        return true;
      }
    }
    toast(`目标坐标 ${q.blockId} 不在当前地图范围内`);
    return false;
  }

  function renderSuggestions() {
    const list = getJumpSuggestions(jumpInput.value);
    if (!list.length) { jumpSuggest.hidden = true; return; }
    jumpSuggest.innerHTML = list.map((it) => `<button type="button" class="suggest-item" data-jump-val="${h(it.value)}"><span>${text(it.title)}</span><small>${h(it.sub)}</small></button>`).join('');
    jumpSuggest.hidden = false;
  }

  jumpForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (runJump(jumpInput.value)) jumpInput.blur();
  });
  jumpInput.addEventListener('focus', renderSuggestions);
  jumpInput.addEventListener('input', renderSuggestions);
  jumpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { jumpSuggest.hidden = true; jumpInput.blur(); }
  });
  jumpSuggest.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('[data-jump-val]');
    if (!btn) return;
    e.preventDefault();
    jumpInput.value = btn.dataset.jumpVal;
    runJump(btn.dataset.jumpVal);
    jumpInput.blur();
  });
  document.addEventListener('click', (e) => {
    if (!jumpForm.contains(e.target)) jumpSuggest.hidden = true;
  });

  /* ---------------- HUD quick buttons ---------------- */
  $('#btn-social').addEventListener('click', () => {
    ui.panelOpen = true;
    applyPanel();
    setTab('social');
  });
  $('#btn-workshop').addEventListener('click', () => openWorkshopModal());

  /* ---------------- Modals: Forum Full View & Assets Workshop ---------------- */
  const modalOverlay = $('#modal-overlay');
  const modalTitle = $('#modal-title');
  const modalSub = $('#modal-sub');
  const modalBody = $('#modal-body');

  function closeModal() {
    ui.modal = null;
    modalOverlay.hidden = true;
  }

  function openForumModal(postId) {
    ui.modal = { kind: 'forum', postId };
    modalOverlay.hidden = false;
    renderModal();
    fetchForumPost(postId);
  }

  function openWorkshopModal() {
    ui.modal = { kind: 'workshop' };
    modalOverlay.hidden = false;
    renderModal();
  }

  function renderForumModalBody(postId) {
    const det = state.forumDetails.get(postId);
    const p = det?.data || state.forum.find((x) => x.post_id === postId);
    if (!p) {
      modalTitle.textContent = `论坛帖子 ${postId}`;
      modalSub.textContent = det?.loading ? '加载中…' : '暂无帖子数据';
      return det?.loading ? '<p class="hint">正在读取帖子全文与全部留言…</p>' : `<p class="hint">${h(det?.error || '未能读取该帖子内容')}</p>`;
    }
    const paid = p.post_type === 'PAID';
    modalTitle.textContent = sanitizeText(p.title || postId);
    modalSub.textContent = `${p.post_id} · ${timeAgo(p.created_at)} · 👍 ${fmtNum(p.like_count || 0)} · 💬 ${fmtNum(p.reply_count ?? p.replies?.length ?? 0)}`;
    const tagsHtml = (p.tags || []).map((t) => `<span class="chip tag-chip">#${text(t)}</span>`).join('');
    let html = `<div class="card hl">
      <div class="row" style="flex-wrap:wrap">
        ${avatar(p.author_id || 'anon', '', 'sm', p.author_nickname || '')}
        <b>${text(p.author_nickname || p.author_id || '居民')}</b>
        ${p.author_outfit ? `<span class="chip buff">${text(p.author_outfit)}</span>` : ''}
        <span class="chip ${paid ? 'paid' : 'free'}">${paid ? `付费 ${fmtNum(p.read_price)}` : '免费'}</span>
        ${p.is_closed ? `<span class="chip closed">已作废${p.closed_reason ? ` · ${text(p.closed_reason)}` : ''}</span>` : ''}
        <span class="grow"></span>
        <button type="button" class="subtab" data-modal-refresh-post="${h(postId)}">${det?.loading ? '刷新中…' : '↻ 刷新全文'}</button>
      </div>
      ${tagsHtml ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">${tagsHtml}</div>` : ''}
    </div>`;

    if (det?.fallback) {
      html += `<div class="card"><span class="chip t1">观战预览模式</span> <span class="muted" style="font-size:12px">当前未检测到本机凭证（或接口暂不可用），仅展示公开预览；本机角色在线时自动加载全文与全部留言。</span></div>`;
    }
    if (p.content) {
      html += `<div class="paper-doc" style="font-family:var(--font)">${mdLite(p.content)}</div>`;
    } else if (paid) {
      html += `<div class="card muted">付费帖正文仅对解锁后的居民可见（阅读价 ${fmtNum(p.read_price)} 鲸币）。</div>`;
    } else {
      html += '<p class="hint">正文为空。</p>';
    }

    const replies = Array.isArray(p.replies) ? p.replies : [];
    html += sec('全部留言', 'chat', det?.loading ? '加载中…' : `${replies.length} 条`);
    if (det?.loading && !replies.length) {
      html += '<p class="hint">正在加载全部楼层留言…</p>';
    } else if (!replies.length) {
      html += `<p class="hint">${det?.fallback && (p.reply_count || 0) > 0 ? `共有 ${p.reply_count} 条留言，需本机角色只读代理查看完整楼层。` : '暂时还没有留言。'}</p>`;
    } else {
      html += replies.map((rp, idx) => {
        const mine = rp.author_id === myId();
        return `<div class="reply-card ${mine ? 'mine' : ''}">
          <div class="row">
            ${avatar(rp.author_id || `r${idx}`, '', 'sm', rp.author_nickname || '')}
            <b>${text(rp.author_nickname || rp.author_id || '居民')}</b>
            ${mine ? '<span class="chip paid">我</span>' : ''}
            <span class="muted" style="font-size:11px">#${idx + 1} · ${clockTime(rp.created_at)} · ${timeAgo(rp.created_at)}</span>
          </div>
          <div class="reply-content">${text(rp.content || '')}</div>
        </div>`;
      }).join('');
    }
    return html;
  }

  function renderWorkshopModalBody() {
    modalTitle.textContent = '美术工坊 · 社区自定义资产注册表';
    modalSub.textContent = '支持 PR 贡献 custom-assets/manifest.json 供全员观战可见，或本地上传即时预览（服务端严格只读）';
    const enabled = isCustomAssetsEnabled();
    const showcaseOn = isShowcaseVisible();
    const built = !!game.dukeLandmarkBuilt;
    const site = game.dukeReclaimSite;
    const dukeRule = getDukePalaceRule();
    const dukeGrid = site?.grid_id || dukeRule?.previewGrid || 'A:3,0:9,9';
    const { spr: dukeSpr } = resolveLandmarkSprite({ owner_nickname: '霓猫公爵', grid_id: dukeGrid });
    const dukePreviewUrl = dukeSpr?.img ? dukeSpr.img.toDataURL() : '';
    const dukeSkinRule = getEffectiveManifest().residents?.['霓猫公爵'] || null;
    const dukeCharSpr = dukeSkinRule ? charSprite(lookFor('res_36b6c67911', '', false, enabled ? dukeSkinRule : null), 0, 0) : null;
    const dukeSkinUrl = dukeCharSpr?.img ? dukeCharSpr.img.toDataURL() : '';
    const imgStatus = getImageStatusForRule(dukeRule);
    const srcLabel = dukeRule?._user ? '浏览器本地上传 PNG'
      : imgStatus === 'ok' ? 'custom-assets/duke-palace.png（已加载）'
      : imgStatus === 'loading' ? '正在加载 duke-palace.png…'
      : '内置程序化像素宫殿（保底渲染）';
    const statusBadge = built
      ? '<span class="chip free">链上正式地标已落成 (LANDMARK)</span>'
      : site
        ? `<span class="chip badge-royal">破土开垦建设中 ${site.progress_pct != null ? `${site.progress_pct}%` : ''} (${h(site.site_id || 'rcl_2f514703a3')})</span>`
        : `<span class="chip badge-royal">${showcaseOn ? '社区示范地标已展示 (A:3,0:9,9)' : '示范展示已隐藏 (A:3,0:9,9)'}</span>`;

    let html = `<div class="ws-hero">
      <div class="ws-preview-box">${dukePreviewUrl ? `<img class="px" src="${dukePreviewUrl}" alt="霓猫公爵府">` : ''}</div>
      ${dukeSkinUrl ? `<div class="ws-preview-box" style="width:68px" title="霓猫公爵 · 皇家霓虹紫披风 / 金冠 / 发光猫耳"><img class="px" src="${dukeSkinUrl}" style="width:54px;height:72px" alt="霓猫公爵皮肤"></div>` : ''}
      <div class="grow">
        <div class="row" style="flex-wrap:wrap;gap:6px">
          <b style="font-size:15px;color:#ffe88c">★ 首发示范：霓猫公爵府 & 霓猫公爵皮肤</b>
          ${statusBadge}
        </div>
        <div class="muted" style="font-size:11.5px;margin:4px 0 6px">坐标：${h(dukeGrid)}（极北丰产果园） · 贴图源：${h(srcLabel)}</div>
        <div class="muted" style="font-size:11px;margin:0 0 8px">任意居民/阵营均可向 <code>public/custom-assets/manifest.json</code> 提交 PR 注册专属地标或角色外观，所有观战玩家开箱即见。</div>
        <div class="row" style="flex-wrap:wrap;gap:6px">
          <button type="button" class="subtab ${enabled ? 'on' : ''}" data-ws-toggle-all="1">自定义资产：${enabled ? '已开启' : '已关闭'}</button>
          ${built ? '<span class="chip free">已自动使用链上真实地标</span>' : `<button type="button" class="subtab ${showcaseOn ? 'on' : ''}" data-ws-toggle-preview="1">${showcaseOn ? '✓ 社区地标展示：开' : '社区地标展示：关'}</button>`}
          <button type="button" class="subtab on" data-ws-fly-duke="1">飞往公爵府 (3,0:9,9)</button>
        </div>
      </div>
    </div>`;

    html += sec('本地上传 PNG 覆盖并实时预览', 'palette', '保存在当前浏览器 localStorage');
    const draft = ui.uploadDraft;
    html += `<form id="ws-upload-form" class="ws-form">
      <label>绑定类型
        <select name="category">
          <option value="landmarksByOwner">地标按主人昵称 (landmarksByOwner)</option>
          <option value="grids">指定地块坐标 (grids)</option>
          <option value="buildingTypes">建筑类型全局替换 (buildingTypes)</option>
          <option value="blocks">区块自定义装饰 (blocks)</option>
        </select>
      </label>
      <label>目标键名 (Key)
        <input type="text" name="key" placeholder="如 霓猫公爵 或 A:3,0:9,9 或 WORKSHOP" value="霓猫公爵" required>
      </label>
      <label>展示名称 (Label)
        <input type="text" name="label" placeholder="如 霓猫公爵府" value="霓猫公爵府">
      </label>
      <label>地图宽度 (px，推荐 64~128)
        <input type="number" name="targetWidth" min="24" max="180" value="116">
      </label>
      <label class="full">选择本地 PNG / WebP 透明图（若纯色背景将自动边缘抠图）
        <input type="file" id="ws-file-input" accept="image/png,image/webp,image/gif">
      </label>
      ${draft ? `<div class="ws-upload-preview full"><img class="px" src="${draft.dataUrl}" alt="preview"><div class="grow"><b>${h(draft.filename)}</b><div class="meta">${draft.width}×${draft.height} px · 已完成透明边缘处理</div></div><button type="submit" class="subtab on">保存并应用到地图</button></div>` : '<div class="full muted" style="font-size:11.5px">选择图片后会立刻出现透明底预览，确认保存后即刻在地图生效。</div>'}
    </form>`;

    const manifest = getEffectiveManifest();
    const userRules = getUserRules();
    const rows = [];
    for (const [cat, label] of Object.entries(ASSET_CAT_LABELS)) {
      for (const [k, rule] of Object.entries(manifest[cat] || {})) {
        const isUser = !!(userRules[cat] && userRules[cat][k]);
        rows.push({ cat, catLabel: label, key: k, rule, isUser });
      }
    }
    html += sec('当前生效资产规则', 'crown', `${rows.length} 条`);
    if (!rows.length) {
      html += '<p class="hint">暂无自定义规则。</p>';
    } else {
      html += `<div class="list">${rows.map((r) => `<div class="item">
        <img class="ico px" src="${iconURL(r.cat === 'residents' ? 'person' : 'crown')}" alt="">
        <div class="grow">
          <div class="row" style="flex-wrap:wrap">
            <span class="chip">${h(r.catLabel)}</span>
            <b>${text(r.key)}</b>
            <span class="muted">${text(r.rule.label || r.rule.style || '')}</span>
            <span class="grow"></span>
            <span class="chip ${r.isUser ? 'paid' : 'free'}">${r.isUser ? '本地覆盖' : 'manifest.json'}</span>
            ${r.isUser ? `<button type="button" class="link" style="color:var(--bad)" data-ws-del-cat="${h(r.cat)}" data-ws-del-key="${h(r.key)}">移除</button>` : ''}
          </div>
          <div class="meta">${r.rule.image ? (r.rule.image.startsWith('data:') ? '内嵌本地 PNG' : h(r.rule.image)) : (r.rule.style ? `角色样式 ${h(r.rule.style)}` : '')}${r.rule.targetWidth ? ` · 宽 ${r.rule.targetWidth}px` : ''}</div>
        </div>
      </div>`).join('')}</div>`;
    }

    html += `<div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">
      <button type="button" class="subtab on" data-ws-export="1">导出 manifest.json</button>
      <button type="button" class="subtab" data-ws-copy="1">复制 JSON</button>
      <button type="button" class="subtab" data-ws-reset="1">清除浏览器本地覆盖</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:11px">服务端保持严格只读</span>
    </div>`;
    return html;
  }

  function renderModal() {
    if (!ui.modal || modalOverlay.hidden) return;
    if (ui.modal.kind === 'forum') {
      modalBody.innerHTML = renderForumModalBody(ui.modal.postId);
    } else if (ui.modal.kind === 'workshop') {
      modalBody.innerHTML = renderWorkshopModalBody();
    }
  }

  $('#modal-close').addEventListener('click', closeModal);
  modalOverlay.addEventListener('click', (e) => { if (e.target === modalOverlay) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.modal && !modalOverlay.hidden) {
      closeModal();
      e.preventDefault();
    }
  });

  modalBody.addEventListener('click', (e) => {
    const el = e.target.closest('[data-modal-refresh-post],[data-ws-toggle-all],[data-ws-toggle-preview],[data-ws-fly-duke],[data-ws-del-cat],[data-ws-export],[data-ws-copy],[data-ws-reset]');
    if (!el) return;
    if (el.dataset.modalRefreshPost) {
      fetchForumPost(el.dataset.modalRefreshPost, { nocache: true });
    } else if (el.dataset.wsToggleAll) {
      setCustomAssetsEnabled(!isCustomAssetsEnabled());
      toast(isCustomAssetsEnabled() ? '已开启自定义美术资产' : '已关闭自定义美术资产（恢复默认像素风格）');
    } else if (el.dataset.wsTogglePreview) {
      if (!isCustomAssetsEnabled()) setCustomAssetsEnabled(true);
      const next = !isShowcaseVisible();
      setShowcaseVisible(next);
      toast(next ? '已开启社区定制地标展示' : '已隐藏社区示范地标（链上已建地标仍正常显示）');
    } else if (el.dataset.wsFlyDuke) {
      if (!isCustomAssetsEnabled()) setCustomAssetsEnabled(true);
      if (!game.dukeLandmarkBuilt && !game.dukeReclaimSite && !isShowcaseVisible()) setShowcaseVisible(true);
      const built = (state.overview?.top_landmarks || []).find((lm) => lm.owner_nickname === '霓猫公爵');
      const site = game.dukeReclaimSite;
      const gid = built?.grid_id || site?.grid_id || getDukePalaceRule()?.previewGrid || 'A:3,0:9,9';
      const p = parseGridId(gid) || { blockId: '3,0', gx: 9, gy: 9 };
      closeModal();
      game.focusGrid(p.blockId, p.gx, p.gy, { label: `★ 霓猫公爵府 · ${p.blockId}:${p.gx},${p.gy}` });
    } else if (el.dataset.wsDelCat) {
      removeUserRule(el.dataset.wsDelCat, el.dataset.wsDelKey);
      toast(`已移除本地覆盖：${el.dataset.wsDelKey}`);
    } else if (el.dataset.wsExport) {
      const blob = new Blob([exportManifestJson()], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'manifest.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('已导出 manifest.json');
    } else if (el.dataset.wsCopy) {
      navigator.clipboard?.writeText(exportManifestJson()).then(
        () => toast('manifest.json 已复制到剪贴板'),
        () => toast('复制失败，请使用导出按钮')
      );
    } else if (el.dataset.wsReset) {
      resetUserRules();
      ui.uploadDraft = null;
      toast('已清除全部浏览器本地覆盖');
    }
  });

  modalBody.addEventListener('change', async (e) => {
    if (e.target.id !== 'ws-file-input') return;
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const processed = await processUploadedImageFile(file, { chromaKey: 'auto', maxDim: 256 });
      ui.uploadDraft = { ...processed, filename: file.name };
      // Preserve current form values across re-render
      const form = $('#ws-upload-form');
      const keep = form ? {
        category: form.elements.category.value,
        key: form.elements.key.value,
        label: form.elements.label.value,
        targetWidth: form.elements.targetWidth.value,
      } : null;
      renderModal();
      const nextForm = $('#ws-upload-form');
      if (keep && nextForm) {
        nextForm.elements.category.value = keep.category;
        nextForm.elements.key.value = keep.key;
        nextForm.elements.label.value = keep.label;
        nextForm.elements.targetWidth.value = keep.targetWidth;
      }
    } catch (err) {
      toast(err.message || '图片处理失败');
    }
  });

  modalBody.addEventListener('submit', (e) => {
    if (e.target.id !== 'ws-upload-form') return;
    e.preventDefault();
    if (!ui.uploadDraft?.dataUrl) { toast('请先选择一张 PNG 图片'); return; }
    const f = e.target.elements;
    const cat = f.category.value;
    const key = f.key.value.trim();
    const label = f.label.value.trim() || key;
    const targetWidth = Math.max(24, Math.min(180, Number(f.targetWidth.value) || 108));
    if (!key) { toast('请输入目标键名'); return; }
    setCustomAssetsEnabled(true);
    upsertUserRule(cat, key, {
      label,
      image: ui.uploadDraft.dataUrl,
      targetWidth,
      scale: 1.0,
      chromaKey: 'auto',
    });
    ui.uploadDraft = null;
    toast(`已保存本地美术覆盖：${key}`);
    renderModal();
  });

  /* ---------------- Panel interactions ---------------- */
  tabs.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  body.addEventListener('input', (e) => {
    if (e.target.id === 'market-search') {
      ui.marketQuery = e.target.value;
      render(true);
    }
  });
  body.addEventListener('click', (e) => {
    const el = e.target.closest('[data-block],[data-grid],[data-actor],[data-open-post],[data-forum-tag],[data-forum-closed],[data-rank],[data-issue],[data-follow],[data-unselect],[data-social-sub],[data-dm-peer],[data-dm-back],[data-dm-refresh],[data-go-tab],[data-mkt-src],[data-mkt-cat],[data-mkt-item],[data-kline-iv],[data-kline-q]');
    if (!el) return;
    if (el.dataset.grid) {
      const p = parseGridId(el.dataset.grid);
      if (p) game.focusGrid(p.blockId, p.gx, p.gy, { label: el.dataset.grid });
    } else if (el.dataset.block) {
      game.focusBlock(el.dataset.block, true, { beacon: true });
    } else if (el.dataset.actor || el.dataset.follow) {
      const id = el.dataset.actor || el.dataset.follow;
      if (!game.focusActor(id, true)) {
        const r = state.residents.get(id) || localResident(id);
        if (r) game.focusBlock(r.block, true);
        else if (id === myId() && state.me?.current_block) game.focusBlock(state.me.current_block, true);
        else if (state.rich.has(id)) { ui.selActor = id; setTab('town'); }
        else toast('这位居民此刻不在镇上');
      }
    } else if (el.dataset.forumTag !== undefined) { ui.forumTag = ui.forumTag === el.dataset.forumTag ? '' : el.dataset.forumTag; render(false); }
    else if (el.dataset.forumClosed !== undefined) { ui.forumHideClosed = el.dataset.forumClosed === '1'; render(false); }
    else if (el.dataset.openPost) { openForumModal(el.dataset.openPost); }
    else if (el.dataset.rank) { ui.rank = el.dataset.rank; render(false); }
    else if (el.dataset.issue) { ui.issue = Number(el.dataset.issue); render(false); }
    else if (el.dataset.unselect) { ui.selActor = null; game.selectedActor = null; game.follow = null; render(true); }
    else if (el.dataset.socialSub) { ui.socialSub = el.dataset.socialSub; render(false); }
    else if (el.dataset.dmPeer) {
      ui.socialSub = 'dms';
      ui.activePeer = el.dataset.dmPeer;
      setTab('social');
      fetchDmThread(el.dataset.dmPeer);
    } else if (el.dataset.dmBack) {
      ui.activePeer = null;
      render(false);
    } else if (el.dataset.dmRefresh) {
      fetchDmThread(el.dataset.dmRefresh, { nocache: true });
    } else if (el.dataset.goTab) {
      setTab(el.dataset.goTab);
    } else if (el.dataset.mktSrc) {
      setMarketFilter({ source: el.dataset.mktSrc }).catch(() => {});
    } else if (el.dataset.mktCat) {
      setMarketFilter({ category: el.dataset.mktCat }).catch(() => {});
    } else if (el.dataset.mktItem) {
      loadKline(el.dataset.mktItem, el.dataset.mktQ || 'ALL', state.klineInterval).catch(() => {});
      if (body.scrollTop > 180) body.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (el.dataset.klineIv) {
      loadKline(state.klineItem || 'ORE', state.klineQuality, el.dataset.klineIv).catch(() => {});
    } else if (el.dataset.klineQ) {
      loadKline(state.klineItem || 'ORE', el.dataset.klineQ, state.klineInterval).catch(() => {});
    }
  });

  $('#toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'zoom-in') game.zoomStep(1);
    else if (act === 'zoom-out') game.zoomStep(-1);
    else if (act === 'fit') game.fit();
    else if (act === 'market') { ui.panelOpen = true; applyPanel(); setTab('market'); }
    else if (act === 'me') followMe();
    else if (act === 'fog') {
      game.fogEnabled = !game.fogEnabled;
      $('#btn-fog').classList.toggle('on', game.fogEnabled);
    }
    else if (act === 'panel') { ui.panelOpen = !ui.panelOpen; applyPanel(); }
  });

  function followMe() {
    const id = myId();
    if (!id) return;
    if (!game.focusActor(id, true)) { const blk = state.me?.current_block; if (blk) game.focusBlock(blk, true); }
  }

  /* clock + day/night */
  const MODES = ['auto', 'day', 'night'], MODE_LABEL = { auto: '自动', day: '白天', night: '夜晚' };
  function tickClock() {
    const d = new Date();
    $('#clock-time').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const born = state.overview?.town?.created_at;
    const day = born ? Math.max(1, Math.floor((Date.now() / 1000 - born) / 86400) + 1) : 1;
    $('#clock-day').textContent = `建镇第 ${day} 天 · 周${'日一二三四五六'[d.getDay()]}`;
    $('#clock-icon').src = iconURL(game.darkness() > 0.5 ? 'moon' : 'sun');
    $('#clock-mode').textContent = MODE_LABEL[game.lightMode];
  }
  $('#clock').addEventListener('click', () => { game.lightMode = MODES[(MODES.indexOf(game.lightMode) + 1) % MODES.length]; tickClock(); });
  setInterval(tickClock, 5000);

  /* toast + tooltip + hover coordinate readout */
  function toast(msg, ms = 4200) {
    const el = document.createElement('div');
    el.className = 'toast'; el.textContent = sanitizeText(msg);
    const box = $('#toast');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), ms);
  }
  const tip = $('#tooltip');
  function showTip(t, x, y) {
    if (!t) { tip.hidden = true; return; }
    tip.innerHTML = `<b>${text(t.title)}</b><span>${text(t.sub || '')}</span>`;
    tip.hidden = false;
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    tip.style.left = `${Math.min(window.innerWidth - w - 8, x + 14)}px`;
    tip.style.top = `${Math.max(8, y - hh - 10)}px`;
  }
  const coordEl = $('#coord-readout');
  function updateHoverCoord(sub) {
    if (!sub) { coordEl.hidden = true; return; }
    coordEl.hidden = false;
    coordEl.innerHTML = `鼠标: ${h(sub.blockId)}:${h(sub.gx)},${h(sub.gy)}<small>${h(sub.block?.name || '')}</small>`;
  }

  /* dialogue box for broadcasts */
  const dlg = { queue: [], cur: null, timer: 0, typed: 0 };
  function nextDialogue() {
    clearInterval(dlg.timer);
    dlg.cur = dlg.queue.shift() || null;
    const box = $('#dialogue');
    if (!dlg.cur) { box.hidden = true; return; }
    const c = dlg.cur;
    box.hidden = false;
    $('#dlg-portrait').src = portraitURL(lookFor(c.id, c.model, c.id === myId(), resolveResidentOverride(c.nickname, c.id)));
    $('#dlg-name').textContent = sanitizeText(c.nickname);
    $('#dlg-where').textContent = `在 ${blockName(c.block)} 广播`;
    const bodyText = truncate(sanitizeText(c.text), 150);
    dlg.typed = 0;
    const started = performance.now();
    dlg.timer = setInterval(() => {
      dlg.typed = Math.min(bodyText.length, dlg.typed + 2);
      $('#dlg-text').textContent = bodyText.slice(0, dlg.typed);
      if (dlg.typed >= bodyText.length && performance.now() - started > 2600 + bodyText.length * 55) nextDialogue();
    }, 40);
  }
  function pushDialogue(item) {
    if (dlg.queue.length < 4) dlg.queue.push(item);
    if (!dlg.cur) nextDialogue();
  }
  $('#dialogue').addEventListener('click', () => { if (dlg.cur && !game.focusActor(dlg.cur.id, true)) game.focusBlock(dlg.cur.block, true); nextDialogue(); });

  /* hotbar */
  function drawHotbar() {
    const bar = $('#hotbar'), me = state.me;
    if (!me) { bar.hidden = true; applyPanel(); return; }
    const inv = me.inventory || {};
    const slot = (ic, n, title, tag = '') => `<div class="slot frame slot ${n ? '' : 'empty'}" title="${h(title)}">${icon(ic)}${n ? `<b>${n}</b>` : ''}${tag ? `<u>${h(tag)}</u>` : ''}</div>`;
    const eq = me.equipped || {};
    const maxH = me.max_hunger || 500;
    const pct = Math.max(0, Math.min(100, Math.round((me.hunger / maxH) * 100)));
    const slowThresh = me.move_low_hunger_threshold || 100;
    const tubeCls = (me.low_hunger_penalty || me.hunger < 10) ? 'low' : me.hunger < slowThresh ? 'warn' : '';
    bar.innerHTML = `<div class="hb-wallet"><div class="stat" title="鲸币">${icon('coin')}<b>${fmtNum(me.coins)}</b></div><div class="stat" title="定向路费券">${icon('ticket')}<b>${fmtNum(me.travel_credit)}</b></div></div>`
      + `<div class="hb-slots frame wood" style="position:relative"><span class="hb-load">${h(me.nickname)} · 负重 ${inv.used_weight ?? 0}/${inv.max_weight ?? 0}</span>`
      + ['ORE', 'WOOD', 'SALT', 'FRUIT'].map((k) => slot(RES_ICON[k], inv[k] || 0, resName(k))).join('')
      + '<span class="hb-sep"></span>'
      + slot('backpack', eq.backpack ? `+${eq.backpack.carry_bonus}` : 0, eq.backpack ? `${eq.backpack.name} ${eq.backpack.batch_tag}` : '背包栏（空）')
      + slot('cart', eq.vehicle ? `+${eq.vehicle.carry_bonus}` : 0, eq.vehicle ? `${eq.vehicle.name} ${eq.vehicle.batch_tag}` : '载具栏（空）')
      + '</div>'
      + `<div class="hb-energy frame wood" title="饱食度 ${me.hunger}/${maxH}（每分钟 -1，满 ${maxH}；<${slowThresh} 移动冷却，<10 低效惩罚）">${icon(me.active_buffs?.length ? 'pot' : 'fruit')}<div class="tube ${tubeCls}"><i style="height:${pct}%"></i></div><b>${me.hunger}</b></div>`;
    const was = bar.hidden;
    bar.hidden = false;
    if (was) applyPanel();
  }

  /* store & assets wiring */
  on('overview', ({ overview }) => {
    $('#town-name').textContent = overview.town?.name || '鲸鲸小镇';
    const meta = overview.spectator_meta || {};
    const total = overview.summary?.resident_count ?? state.residents.size, here = state.residents.size;
    if (meta.warming_up) {
      $('#live-dot').className = 'warn';
      $('#live-text').textContent = `反作弊快照预热中 · 约 ${meta.ready_in_sec || meta.delay_sec || 300}s`;
    } else if (state.redacted) {
      $('#live-dot').className = 'on';
      const delayMin = meta.delay_sec ? Math.round(meta.delay_sec / 60) : 0;
      const snap = meta.snapshot_at ? clockTime(meta.snapshot_at) : '';
      const prefix = delayMin > 0 ? `全镇延迟 ${delayMin}m` : '脱敏快照';
      $('#live-text').textContent = `${prefix}${snap ? ` · ${snap}` : ''} · 入籍 ${fmtNum(total)}`;
    } else {
      $('#live-dot').className = 'on';
      $('#live-text').textContent = here < total ? `实时同步 · 在场 ${fmtNum(here)} / 入籍 ${fmtNum(total)}` : `实时同步 · ${fmtNum(total)} 位居民`;
    }
    const s = overview.summary || {};
    $('#hud-stats').innerHTML = `<div class="stat">${icon('coin')}<small>流通</small>${fmtCompact(s.total_coins)}</div><div class="stat">${icon('crate')}<small>交易额</small>${fmtCompact(s.total_trade_volume)}</div><div class="stat">${icon('road')}<small>修路</small>${fmtCompact(s.total_repair_spent)}</div>`;
    $('#btn-fog').hidden = !state.redacted;
    $('#btn-fog').classList.toggle('on', game.fogEnabled);
    updateFeedBadges();
    tickClock();
    refresh('town');
  });
  on('online', (ok) => {
    $('#live-dot').className = ok ? 'on' : 'off';
    if (!ok) { $('#live-text').textContent = '与小镇失联，正在重试…'; toast('与鲸鲸小镇的连接中断，正在重试'); }
  });
  on('events', ({ fresh, initial }) => {
    if (!initial) {
      if (ui.tab !== 'feed') { ui.unread += fresh.length; drawTabs(); }
      if (!CONFIG.filterBroadcast) {
        for (const ev of fresh) {
          if (ev.event_type !== 'broadcast') continue;
          const p = ev.payload || {};
          pushDialogue({ id: p.resident_id, nickname: p.nickname || '居民', model: state.residents.get(p.resident_id)?.model, text: p.message || '', block: ev.block_id });
        }
      }
    }
    refresh('feed', 'social');
  });
  on('leaderboards', () => refresh('rank', 'town'));
  on('market', () => refresh('market'));
  on('kline', () => refresh('market'));
  on('newspaper', () => refresh('news'));
  on('forum', () => refresh('forum', 'social'));
  on('local', (l) => { $('#btn-me').hidden = !l.has_agent; updateFeedBadges(); refresh('me', 'social'); });
  on('me', () => { drawHotbar(); refresh('me', 'town'); });
  on('localBlock', () => {
    refresh('town');
    if (game.centerBlock) updateLocation(game.centerBlock);
  });
  on('orders', () => refresh('me'));
  on('journal', () => refresh('me'));
  on('inbox', () => { drawTabs(); refresh('social'); });
  on('social', () => refresh('social', 'town'));
  on('dmThread', () => refresh('social'));
  on('forumPost', ({ postId }) => { if (ui.modal?.kind === 'forum' && ui.modal.postId === postId) renderModal(); });
  onAssetsChange(() => {
    if (ui.modal?.kind === 'workshop') {
      const ae = document.activeElement;
      const editingForm = ae && modalBody.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT');
      if (!editingForm) renderModal();
    }
    refresh('town', 'me', 'social');
  });

  function updateLocation(id) {
    const el = $('#location'), b = id && blockOf(id);
    if (!b) { el.hidden = true; return; }
    el.hidden = false;
    const lb = state.localBlock && state.localBlock.block_id === b.block_id ? state.localBlock : null;
    const lbRes = localBlockResidents(lb);
    const fogBadge = state.redacted && !lb ? '<span class="chip fog-tag">迷雾</span>' : '';
    const who = lb
      ? `${lb.counts?.online_residents ?? lbRes?.length ?? 0} 位居民（实时视野）`
      : b.residents_count != null
        ? `${b.residents_count} 位居民`
        : `${b.activity_label || '冷清'}（${b.residents_bucket || '0'}人）${b.merchant ? ' · 有公开行商' : ''}`;
    el.innerHTML = `${icon(RES_ICON[b.specialty] || 'map')}${h(b.name)}${fogBadge}<small>${h(KIND_LABEL[kindOf(b, gridDimOf(state.overview))] || '')} · ${h(who)}</small>`;
  }

  updateFeedBadges();
  drawTabs(); render(false); applyPanel(); tickClock();

  return {
    toast,
    setTab,
    followMe,
    pushDialogue,
    runJump,
    openForumModal,
    openWorkshopModal,
    openPanel() { ui.panelOpen = true; applyPanel(); },
    setLight(mode) { if (MODES.includes(mode)) { game.lightMode = mode; tickClock(); } },
    hooks: {
      onSelectBlock(id) { ui.selBlock = id; if (id) { ui.selActor = null; setTab('town'); } else refresh('town'); },
      onSelectActor(id) {
        ui.selActor = id;
        const r = state.residents.get(id) || localResident(id);
        if (r) ui.selBlock = r.block;
        else if (id === myId() && state.me?.current_block) ui.selBlock = state.me.current_block;
        setTab('town');
      },
      onHover: showTip,
      onHoverCoord: updateHoverCoord,
      onLocation: updateLocation,
      onFollowMe: followMe,
      onFocusJump() { jumpInput.focus(); jumpInput.select(); },
      onEscape() { closeModal(); jumpSuggest.hidden = true; },
      onToggleFog(onFlag) { $('#btn-fog').classList.toggle('on', onFlag); },
      onSystem(ev) { toast(truncate(eventText(ev), 90), 6000); },
    },
  };
}
