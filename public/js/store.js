// Polls the read-only spectator API (and the optional local-agent endpoints)
// and keeps a single shared state object the rest of the client reads from.
import { toEpochSec } from './util.js';
import { CONFIG, isTabVisible } from './config.js';

const SPECTATOR_PATHS = {
  overview: { proxy: '/api/spectator/overview', static: '/overview.json' },
  events: { proxy: '/api/spectator/events?limit=100', static: '/events.json' },
  leaderboards: { proxy: '/api/spectator/leaderboards', static: '/leaderboards.json' },
  newspaper: { proxy: '/api/spectator/newspaper', static: '/newspaper.json' },
  forum: { proxy: '/api/spectator/forum?limit=30', static: '/forum.json' },
};

const REFRESH_STORAGE_KEY = 'wt_refresh_mode_v1';

export const REFRESH_MODES = [
  { id: 'live', label: '即时 (本地2s实时)', short: '即时2s', localMs: 2000, spectatorMs: 5000, slowMs: 30000, maxAgeLocal: 2, maxAgeSpec: 5 },
  { id: '10s', label: '10秒刷新', short: '10秒', localMs: 10000, spectatorMs: 10000, slowMs: 45000, maxAgeLocal: 10, maxAgeSpec: 10 },
  { id: '30s', label: '30秒刷新', short: '30秒', localMs: 30000, spectatorMs: 30000, slowMs: 60000, maxAgeLocal: 30, maxAgeSpec: 30 },
  { id: '60s', label: '1分钟刷新', short: '1分钟', localMs: 60000, spectatorMs: 60000, slowMs: 120000, maxAgeLocal: 60, maxAgeSpec: 60 },
  { id: '300s', label: '5分钟刷新', short: '5分钟', localMs: 300000, spectatorMs: 300000, slowMs: 300000, maxAgeLocal: 300, maxAgeSpec: 300 },
];

function loadInitialMode() {
  const fallback = CONFIG.mode === 'toy' ? '30s' : 'live';
  try {
    const saved = localStorage.getItem(REFRESH_STORAGE_KEY);
    if (saved && REFRESH_MODES.some((m) => m.id === saved)) return saved;
  } catch { /* ignore */ }
  return fallback;
}

function modeSpec(id = state.refreshMode) {
  return REFRESH_MODES.find((m) => m.id === id) || REFRESH_MODES[0];
}

function appendCacheParam(url, maxAge, forceNoCache = false) {
  const sep = url.includes('?') ? '&' : '?';
  if (forceNoCache) return `${url}${sep}nocache=1`;
  if (maxAge != null) return `${url}${sep}max_age=${Math.max(1, Math.round(maxAge))}`;
  return url;
}

function spectatorUrl(name, forceNoCache = false) {
  const base = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  const style = CONFIG.apiStyle === 'static' ? 'static' : 'proxy';
  const raw = `${base}${SPECTATOR_PATHS[name][style]}`;
  if (style === 'static') return raw;
  const ms = modeSpec();
  return appendCacheParam(raw, ms.maxAgeSpec, forceNoCache);
}

function localUrl(path, forceNoCache = false) {
  const ms = modeSpec();
  return appendCacheParam(path, ms.maxAgeLocal, forceNoCache);
}

const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
}
function emit(evt, data) {
  for (const fn of listeners.get(evt) || []) {
    try { fn(data); } catch (err) { console.error(`[store] listener for ${evt} failed`, err); }
  }
}

export const state = {
  townId: new URLSearchParams(location.search).get('town_id') || 'A',
  overview: null,
  spectatorMeta: null,
  redacted: false,
  residents: new Map(), // id -> { id, nickname, model, block }
  leaderboards: null,
  rich: new Map(), // id -> leaderboard row
  events: [], // newest first
  newspaper: [],
  forum: [],
  // Market & K-line (public read-only spectator market endpoints)
  marketSummary: null,
  marketSource: 'ALL',
  marketCategory: 'ALL',
  marketQuality: 'ALL',
  klineItem: null,
  klineQuality: 'ALL',
  klineInterval: '1h',
  klineData: null,
  klineLoading: false,
  klineError: null,
  local: { has_agent: false },
  me: null,
  localBlock: null,
  myOrders: [],
  journal: [],
  inbox: null,
  social: null,
  dmThreads: new Map(), // peerId -> { summary, items, pagination, fetchedAt, loading, error }
  forumDetails: new Map(), // postId -> { data, fetchedAt, loading, error, fallback }
  refreshMode: loadInitialMode(),
  online: true,
  lastSync: 0,
  lastLocalSync: 0,
  syncing: false,
};

async function getJSON(path) {
  const res = await fetch(path, {
    headers: { Accept: 'application/json' },
    cache: CONFIG.fetchCache || 'no-store',
  });
  if (!res.ok) {
    const err = new Error(`${path} -> HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

let seenEventId = 0;
let firstEvents = true;
let journalCursor = 0;

async function pollOverview(force = false) {
  const ov = await getJSON(spectatorUrl('overview', force));
  if (!ov || !Array.isArray(ov.blocks)) throw new Error('bad overview');
  const meta = ov.spectator_meta || null;
  const hasLists = ov.blocks.some((b) => Array.isArray(b.residents));
  const redacted = meta?.mode === 'DELAYED_REDACTED' || !hasLists;
  const next = new Map();
  if (hasLists) {
    for (const b of ov.blocks) {
      for (const r of b.residents || []) next.set(r.resident_id, { id: r.resident_id, nickname: r.nickname, model: r.model_name, block: b.block_id });
    }
  }
  const prev = state.residents;
  const moved = [], arrived = [], left = [];
  if (state.overview && hasLists) {
    for (const [id, r] of next) {
      const old = prev.get(id);
      if (!old) arrived.push(r);
      else if (old.block !== r.block) moved.push({ ...r, from: old.block });
    }
    for (const [id, r] of prev) if (!next.has(id)) left.push(r);
  }
  state.overview = ov;
  if (ov.town?.town_id) state.townId = ov.town.town_id;
  state.spectatorMeta = meta;
  state.redacted = redacted;
  state.residents = next;
  state.lastSync = Date.now();
  setOnline(true);
  emit('overview', { overview: ov, moved, arrived, left });
}

// A town-wide announcement is delivered once per block; show it once.
function collapseAnnouncements(list) {
  const out = [], seen = new Map();
  for (const e of list) {
    if (e.event_type === 'system') {
      const key = `${e.payload?.message}|${Math.round((e.created_at || 0) / 20)}`;
      const first = seen.get(key);
      if (first) { first.blocks += 1; continue; }
      e.blocks = 1;
      seen.set(key, e);
    }
    out.push(e);
  }
  return out;
}

async function pollEvents(force = false) {
  const data = await getJSON(spectatorUrl('events', force));
  const source = CONFIG.filterBroadcast
    ? (data.events || []).filter((e) => e.event_type !== 'broadcast')
    : (data.events || []);
  const list = source.slice().sort((a, b) => a.event_id - b.event_id);
  const raw = list.filter((e) => e.event_id > seenEventId);
  if (!raw.length) return;
  seenEventId = raw[raw.length - 1].event_id;
  const fresh = collapseAnnouncements(raw);
  state.events = [...fresh.slice().reverse(), ...state.events].slice(0, 160);
  emit('events', { fresh, initial: firstEvents });
  firstEvents = false;
}

async function pollLeaderboards(force = false) {
  const lb = await getJSON(spectatorUrl('leaderboards', force));
  state.leaderboards = lb;
  const rich = new Map();
  for (const key of ['all_time_wealth', 'weekly_rising', 'road_builders', 'master_craftsmen']) {
    (lb[key] || []).forEach((row, i) => {
      const cur = rich.get(row.resident_id) || { ...row, ranks: {} };
      cur.ranks[key] = i + 1;
      rich.set(row.resident_id, cur);
    });
  }
  state.rich = rich;
  emit('leaderboards', lb);
}

async function pollNewspaper(force = false) {
  const data = await getJSON(spectatorUrl('newspaper', force));
  state.newspaper = data.issues || [];
  emit('newspaper', state.newspaper);
}

async function pollForum(force = false) {
  const data = await getJSON(spectatorUrl('forum', force));
  state.forum = (data.posts || []).slice().sort((a, b) => toEpochSec(b.created_at) - toEpochSec(a.created_at));
  emit('forum', state.forum);
}

function marketApiUrl(subpath, params, forceNoCache = false) {
  const base = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  const raw = `${base}/api/spectator/market/${subpath}?${params.toString()}`;
  const ms = modeSpec();
  return appendCacheParam(raw, ms.maxAgeSpec, forceNoCache);
}

let klineSeq = 0;

export async function pollMarketSummary(force = false) {
  if (CONFIG.apiStyle === 'static') return null;
  const params = new URLSearchParams({
    town_id: state.townId || 'A',
    source: state.marketSource || 'ALL',
  });
  if (state.marketCategory && state.marketCategory !== 'ALL') {
    params.set('category', state.marketCategory);
  }
  if (state.marketQuality && state.marketQuality !== 'ALL') {
    params.set('quality_tier', state.marketQuality);
  }
  const data = await getJSON(marketApiUrl('summary', params, force));
  state.marketSummary = data;
  const items = data?.items || [];
  if (!state.klineItem && items.length) {
    state.klineItem = items[0].item_code;
    state.klineQuality = items[0].quality_tier || 'ALL';
    loadKline(state.klineItem, state.klineQuality, state.klineInterval).catch(() => {});
  }
  emit('market', data);
  return data;
}

export async function loadKline(
  itemCode = state.klineItem,
  qualityTier = state.klineQuality,
  interval = state.klineInterval,
  { nocache = false } = {}
) {
  if (CONFIG.apiStyle === 'static') return null;
  const code = itemCode || 'ORE';
  state.klineItem = code;
  state.klineQuality = qualityTier || 'ALL';
  state.klineInterval = interval || '1h';
  state.klineLoading = true;
  state.klineError = null;
  const seq = ++klineSeq;
  emit('kline', state.klineData);
  try {
    const params = new URLSearchParams({
      town_id: state.townId || 'A',
      item_code: code,
      quality_tier: state.klineQuality,
      interval: state.klineInterval,
      limit: '120',
      source: state.marketSource || 'ALL',
    });
    const data = await getJSON(marketApiUrl('kline', params, nocache));
    if (seq !== klineSeq) return state.klineData;
    state.klineData = data;
    return data;
  } catch (err) {
    if (seq === klineSeq) {
      state.klineError = err.message || '加载 K 线失败';
      console.warn('[store] kline fetch failed:', err.message);
    }
    return null;
  } finally {
    if (seq === klineSeq) {
      state.klineLoading = false;
      emit('kline', state.klineData);
    }
  }
}

export async function setMarketFilter({ source, category, quality } = {}) {
  if (source !== undefined) state.marketSource = source;
  if (category !== undefined) state.marketCategory = category;
  if (quality !== undefined) state.marketQuality = quality;
  await pollMarketSummary(true);
  if (state.klineItem) {
    await loadKline(state.klineItem, quality !== undefined ? quality : state.klineQuality, state.klineInterval, { nocache: true });
  }
}

async function pollLocal(force = false) {
  if (!state.local.has_agent) return;
  const me = await getJSON(localUrl('/local/me', force));
  const prevBlock = state.me?.current_block;
  state.me = me;
  state.lastLocalSync = Date.now();
  if (me.starved_offline && state.localBlock) { state.localBlock = null; emit('localBlock', null); }
  emit('me', me);
  if (prevBlock && me.current_block && prevBlock !== me.current_block) {
    pollLocalBlock(true).catch(() => {});
  }
}

async function pollLocalBlock(force = false) {
  if (!state.local.has_agent || state.me?.starved_offline) return;
  const blk = await getJSON(localUrl('/local/block', force));
  if (!blk || !blk.block_id) return;
  state.localBlock = blk;
  state.lastLocalSync = Date.now();
  emit('localBlock', blk);
}

async function pollOrders(force = false) {
  if (!state.local.has_agent) return;
  const data = await getJSON(localUrl('/local/orders', force));
  state.myOrders = data.orders || [];
  emit('orders', state.myOrders);
}

async function pollInbox(force = false) {
  if (!state.local.has_agent) return;
  const data = await getJSON(localUrl('/local/inbox', force));
  state.inbox = data;
  state.lastLocalSync = Date.now();
  emit('inbox', data);
}

async function pollSocial() {
  if (CONFIG.disableLocal) return;
  const data = await getJSON('/local/social');
  state.social = data;
  emit('social', data);
}

async function pollJournal() {
  if (!state.local.has_agent) return;
  const data = await getJSON(`/local/journal?after=${journalCursor}`);
  if (!data.entries || !data.entries.length) return;
  const initial = journalCursor === 0;
  journalCursor = data.total;
  state.journal = [...state.journal, ...data.entries].slice(-300);
  emit('journal', { fresh: data.entries, initial });
}

export async function fetchDmThread(peerId, { nocache = false } = {}) {
  if (!peerId || CONFIG.disableLocal || !state.local.has_agent) return null;
  const prev = state.dmThreads.get(peerId) || {};
  state.dmThreads.set(peerId, { ...prev, loading: true, error: null });
  emit('dmThread', { peerId, thread: state.dmThreads.get(peerId) });
  try {
    const url = localUrl(`/local/dm-thread?peer=${encodeURIComponent(peerId)}&limit=50`, nocache);
    const data = await getJSON(url);
    const rec = { ...data, fetchedAt: Date.now(), loading: false, error: null };
    state.dmThreads.set(peerId, rec);
    emit('dmThread', { peerId, thread: rec });
    return rec;
  } catch (err) {
    const rec = { ...prev, loading: false, error: err.message || '加载私聊失败' };
    state.dmThreads.set(peerId, rec);
    emit('dmThread', { peerId, thread: rec });
    return rec;
  }
}

export async function fetchForumPost(postId, { nocache = false } = {}) {
  if (!postId) return null;
  const preview = state.forum.find((p) => p.post_id === postId) || null;
  const prev = state.forumDetails.get(postId) || {};
  if (CONFIG.disableLocal || !state.local.has_agent) {
    const rec = { data: preview, fetchedAt: Date.now(), loading: false, error: null, fallback: true };
    state.forumDetails.set(postId, rec);
    emit('forumPost', { postId, detail: rec });
    return rec;
  }
  state.forumDetails.set(postId, { ...prev, data: prev.data || preview, loading: true, error: null });
  emit('forumPost', { postId, detail: state.forumDetails.get(postId) });
  try {
    const url = localUrl(`/local/forum-post?id=${encodeURIComponent(postId)}`, nocache);
    const data = await getJSON(url);
    const rec = { data, fetchedAt: Date.now(), loading: false, error: null, fallback: false };
    state.forumDetails.set(postId, rec);
    emit('forumPost', { postId, detail: rec });
    return rec;
  } catch (err) {
    const rec = {
      data: preview,
      fetchedAt: Date.now(),
      loading: false,
      error: err.status === 404 ? null : (err.message || '加载失败'),
      fallback: true,
    };
    state.forumDetails.set(postId, rec);
    emit('forumPost', { postId, detail: rec });
    return rec;
  }
}

function setOnline(v) {
  if (state.online === v) return;
  state.online = v;
  emit('online', v);
}

const tasks = [];

function loop(fn, everyMs, { critical = false } = {}) {
  const task = { fn, everyMs, critical, failures: 0, timer: 0, running: false };
  const scheduleNext = (delay) => {
    clearTimeout(task.timer);
    task.timer = setTimeout(tick, Math.max(500, delay));
  };
  const tick = async () => {
    const delay = typeof task.everyMs === 'function' ? task.everyMs() : task.everyMs;
    if (document.hidden && (CONFIG.pauseWhenHidden || !task.critical)) { scheduleNext(delay); return; }
    if (task.running) { scheduleNext(delay); return; }
    task.running = true;
    try { await task.fn(); task.failures = 0; } catch (err) {
      task.failures++;
      if (task.critical && task.failures >= 2) setOnline(false);
      if (task.failures <= 2) console.warn('[store]', err.message);
    } finally {
      task.running = false;
    }
    const nextDelay = typeof task.everyMs === 'function' ? task.everyMs() : task.everyMs;
    scheduleNext(nextDelay * Math.min(4, 1 + task.failures));
  };
  task.reschedule = () => {
    clearTimeout(task.timer);
    const d = typeof task.everyMs === 'function' ? task.everyMs() : task.everyMs;
    task.timer = setTimeout(tick, Math.min(800, d));
  };
  tasks.push(task);
  tick();
}

export function getRefreshMode() {
  return state.refreshMode;
}

export function setRefreshMode(id) {
  if (!REFRESH_MODES.some((m) => m.id === id)) return;
  state.refreshMode = id;
  try { localStorage.setItem(REFRESH_STORAGE_KEY, id); } catch { /* ignore */ }
  for (const t of tasks) t.reschedule();
  emit('refreshMode', modeSpec(id));
}

export async function refreshNow() {
  if (state.syncing) return;
  state.syncing = true;
  emit('syncing', true);
  const jobs = [pollOverview(true)];
  if (isTabVisible('feed')) jobs.push(pollEvents(true));
  if (isTabVisible('market') && CONFIG.apiStyle !== 'static') {
    jobs.push(pollMarketSummary(true));
    if (state.klineItem) jobs.push(loadKline(state.klineItem, state.klineQuality, state.klineInterval, { nocache: true }));
  }
  if (isTabVisible('forum')) jobs.push(pollForum(true));
  if (isTabVisible('rank') || isTabVisible('town')) jobs.push(pollLeaderboards(true));
  if (!CONFIG.disableLocal) {
    jobs.push(pollSocial());
    if (state.local.has_agent) {
      jobs.push(pollLocal(true), pollLocalBlock(true), pollInbox(true), pollJournal());
    }
  }
  await Promise.allSettled(jobs);
  state.syncing = false;
  emit('syncing', false);
}

export async function refreshOverviewSoon(delay = 1500) {
  setTimeout(() => pollOverview().catch(() => {}), delay);
}

let visibilityBound = false;
function bindVisibilityRefresh() {
  if (visibilityBound || !CONFIG.pauseWhenHidden) return;
  visibilityBound = true;
  let lastResume = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const now = Date.now();
    if (now - lastResume < 5000) return;
    lastResume = now;
    pollOverview().catch(() => {});
    if (isTabVisible('feed')) pollEvents().catch(() => {});
  });
}

export async function start() {
  if (CONFIG.disableLocal) {
    state.local = { has_agent: false };
  } else {
    try { state.local = await getJSON('/local/status'); } catch { state.local = { has_agent: false }; }
  }
  emit('local', state.local);
  try { await pollOverview(); } catch (err) { console.warn('[store] first overview failed', err.message); setOnline(false); }
  bindVisibilityRefresh();
  const pm = CONFIG.pollMs || {};
  const specMs = () => {
    const m = modeSpec();
    if (CONFIG.mode === 'toy') return state.redacted ? (pm.overviewRedacted || m.spectatorMs) : (pm.overviewLive || m.spectatorMs);
    return m.spectatorMs;
  };
  const locMs = () => modeSpec().localMs;
  const slowMs = () => modeSpec().slowMs;

  if (isTabVisible('feed')) {
    loop(() => pollEvents(false), specMs);
  }
  loop(() => pollOverview(false), specMs, { critical: true });
  if (isTabVisible('rank') || isTabVisible('town')) {
    loop(() => pollLeaderboards(false), () => Math.max(slowMs(), pm.leaderboards ? Math.min(pm.leaderboards, slowMs()) : slowMs()));
  }
  if (isTabVisible('market') && CONFIG.apiStyle !== 'static') {
    loop(() => pollMarketSummary(false), slowMs);
    loop(() => (state.klineItem ? loadKline(state.klineItem, state.klineQuality, state.klineInterval) : Promise.resolve()), () => Math.max(30000, slowMs()));
  }
  if (isTabVisible('news')) {
    loop(() => pollNewspaper(false), () => Math.max(60000, slowMs() * 2));
  }
  if (isTabVisible('forum')) {
    loop(() => pollForum(false), slowMs);
  }
  if (!CONFIG.disableLocal) {
    loop(() => pollLocal(false), locMs);
    loop(() => pollLocalBlock(false), () => Math.max(3000, locMs()));
    loop(() => pollInbox(false), () => Math.max(3000, locMs()));
    loop(() => pollOrders(false), () => Math.max(20000, slowMs()));
    loop(() => pollJournal(), locMs);
    loop(() => pollSocial(), () => Math.max(3000, locMs()));
  }
}
