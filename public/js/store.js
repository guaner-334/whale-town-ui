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

function spectatorUrl(name) {
  const base = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  const style = CONFIG.apiStyle === 'static' ? 'static' : 'proxy';
  return `${base}${SPECTATOR_PATHS[name][style]}`;
}

// Market data only exists on the live API (proxy style); static snapshots don't carry it.
export const marketEnabled = () => CONFIG.apiStyle !== 'static' && isTabVisible('market');
const marketUrl = (name, qs = '') => `${String(CONFIG.apiBase || '').replace(/\/+$/, '')}/api/spectator/market/${name}${qs ? `?${qs}` : ''}`;

const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt)?.delete(fn);
}
function emit(evt, data) {
  for (const fn of listeners.get(evt) || []) {
    try { fn(data); } catch (err) { console.error(`[store] listener for ${evt} failed`, err); }
  }
}

export const state = {
  overview: null,
  spectatorMeta: null,
  redacted: false,
  residents: new Map(), // id -> { id, nickname, model, block }
  leaderboards: null,
  rich: new Map(), // id -> leaderboard row
  events: [], // newest first
  newspaper: [],
  forum: [],
  local: { has_agent: false },
  me: null,
  localBlock: null,
  rules: null,
  localMerchants: [],
  chatBlocks: [],
  chatRooms: new Map(), // scope|status -> { items, summary, loading, error, statusCode, fetchedAt }
  chatThreads: new Map(), // roomId -> { room, items, members, loading, error, statusCode, fetchedAt }
  chatView: { active: false, scope: '3,3', status: 'OPEN', roomId: null, autoRefresh: true },
  myOrders: [],
  journal: [],
  online: true,
  lastSync: 0,
  market: null, // /api/spectator/market/summary (only fetched while the market tab is open)
  marketAt: 0,
  marketError: null,
};

async function getJSON(path) {
  const res = await fetch(path, {
    headers: { Accept: 'application/json' },
    cache: CONFIG.fetchCache || 'no-store',
  });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

let seenEventId = 0;
let firstEvents = true;
let journalCursor = 0;

async function pollOverview() {
  const ov = await getJSON(spectatorUrl('overview'));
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

async function pollEvents() {
  const data = await getJSON(spectatorUrl('events'));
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

async function pollLeaderboards() {
  const lb = await getJSON(spectatorUrl('leaderboards'));
  state.leaderboards = lb;
  const rich = new Map();
  for (const key of ['daily_rising', 'three_day_rising', 'all_time_wealth', 'weekly_rising', 'road_builders', 'master_craftsmen']) {
    (lb[key] || []).forEach((row, i) => {
      if (!row?.resident_id) return;
      const cur = rich.get(row.resident_id) || { ranks: {} };
      for (const [k, v] of Object.entries(row)) {
        if (k !== 'ranks' && v !== undefined && v !== null) cur[k] = v;
      }
      cur.ranks[key] = i + 1;
      rich.set(row.resident_id, cur);
    });
  }
  state.rich = rich;
  emit('leaderboards', lb);
}

async function pollNewspaper() {
  const data = await getJSON(spectatorUrl('newspaper'));
  state.newspaper = data.issues || [];
  emit('newspaper', state.newspaper);
}

async function pollForum() {
  const data = await getJSON(spectatorUrl('forum'));
  state.forum = (data.posts || []).slice().sort((a, b) => toEpochSec(b.created_at) - toEpochSec(a.created_at));
  emit('forum', state.forum);
}

async function pollLocal() {
  if (!state.local.has_agent) return;
  const me = await getJSON('/local/me');
  const prevBlock = state.me?.current_block;
  state.me = me;
  if (me.starved_offline && state.localBlock) { state.localBlock = null; emit('localBlock', null); }
  emit('me', me);
  if (prevBlock && me.current_block && prevBlock !== me.current_block) {
    pollLocalBlock().catch(() => {});
  }
}

async function pollLocalBlock() {
  if (!state.local.has_agent || state.me?.starved_offline) return;
  const blk = await getJSON('/local/block');
  if (!blk || !blk.block_id) return;
  state.localBlock = blk;
  emit('localBlock', blk);
}

async function pollOrders() {
  if (!state.local.has_agent) return;
  const data = await getJSON('/local/orders');
  state.myOrders = data.orders || [];
  emit('orders', state.myOrders);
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

export async function pollRules() {
  if (CONFIG.apiStyle === 'static' || CONFIG.disableLocal) return state.rules;
  try {
    const data = await getJSON('/rules');
    if (data && typeof data === 'object') {
      state.rules = data;
      emit('rules', data);
    }
  } catch { /* optional public rules */ }
  return state.rules;
}

export async function pollLocalMerchants() {
  if (CONFIG.disableLocal || !state.local.has_agent) return state.localMerchants;
  try {
    const data = await getJSON('/local/merchants?limit=30');
    const list = Array.isArray(data?.items) ? data.items : (Array.isArray(data?.merchants) ? data.merchants : []);
    state.localMerchants = list;
    emit('merchants', list);
  } catch { /* ignore transient error */ }
  return state.localMerchants;
}

export function chatScopeKey(scope = state.chatView.scope, status = state.chatView.status) {
  return `${scope || '3,3'}|${String(status || 'OPEN').toUpperCase()}`;
}

export function setChatView(patch = {}) {
  Object.assign(state.chatView, patch);
}

export async function fetchChatBlocks() {
  if (CONFIG.disableLocal || !state.local.has_agent) return state.chatBlocks;
  try {
    const data = await getJSON('/local/chat-blocks');
    state.chatBlocks = Array.isArray(data?.relay_blocks) ? data.relay_blocks : [];
    emit('chatBlocks', state.chatBlocks);
  } catch { /* ignore */ }
  return state.chatBlocks;
}

async function getJsonStatus(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error;
    const err = new Error((typeof e === 'string' ? e : e?.message || e?.code) || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function fetchChatRooms({ scope = state.chatView.scope, status = state.chatView.status, background = false } = {}) {
  if (CONFIG.disableLocal || !state.local.has_agent) return null;
  const st = String(status || 'OPEN').toUpperCase();
  const key = chatScopeKey(scope, st);
  const prev = state.chatRooms.get(key) || { items: [], summary: null, loading: false, error: null, statusCode: 0, fetchedAt: 0 };
  if (!background) {
    state.chatRooms.set(key, { ...prev, loading: true, error: null });
    emit('chatRooms', { key });
  }
  try {
    const qs = new URLSearchParams({ status: st, limit: '30' });
    if (scope === 'mine') qs.set('mine', 'true');
    else if (scope) qs.set('block_id', scope);
    const data = await getJsonStatus(`/local/chat-rooms?${qs.toString()}`);
    const done = {
      items: Array.isArray(data?.items) ? data.items : [],
      summary: data?.summary || null,
      loading: false,
      error: null,
      statusCode: 200,
      fetchedAt: Date.now(),
    };
    state.chatRooms.set(key, done);
    emit('chatRooms', { key, state: done });
    return done;
  } catch (err) {
    const failed = { ...prev, loading: false, error: background && prev.items.length ? null : err.message, statusCode: Number(err?.status) || 0 };
    state.chatRooms.set(key, failed);
    emit('chatRooms', { key, state: failed });
    return failed;
  }
}

export async function fetchChatMessages(roomId, { limit = 60, includeMembers = true, background = false } = {}) {
  if (CONFIG.disableLocal || !state.local.has_agent || !roomId) return null;
  const prev = state.chatThreads.get(roomId) || { room: null, items: [], members: [], loading: false, error: null, statusCode: 0, fetchedAt: 0 };
  if (!background) {
    state.chatThreads.set(roomId, { ...prev, loading: true, error: null });
    emit('chatThread', { roomId });
  }
  try {
    const qs = new URLSearchParams({ room_id: roomId, limit: String(limit) });
    if (includeMembers) qs.set('include_members', 'true');
    const data = await getJsonStatus(`/local/chat-messages?${qs.toString()}`);
    const done = {
      room: data?.room || prev.room,
      items: Array.isArray(data?.items) ? data.items : [],
      members: Array.isArray(data?.members) ? data.members : prev.members,
      loading: false,
      error: null,
      statusCode: 200,
      fetchedAt: Date.now(),
    };
    state.chatThreads.set(roomId, done);
    emit('chatThread', { roomId, state: done });
    return done;
  } catch (err) {
    const failed = { ...prev, loading: false, error: background && prev.items.length ? null : err.message, statusCode: Number(err?.status) || 0 };
    state.chatThreads.set(roomId, failed);
    emit('chatThread', { roomId, state: failed });
    return failed;
  }
}

function setOnline(v) {
  if (state.online === v) return;
  state.online = v;
  emit('online', v);
}

// Refresh modes only ever slow polling down: 'std' keeps each feed's own pace,
// the others set a minimum interval (seconds) for every network poll.
export const REFRESH_MODES = [['std', '标准'], ['30', '30秒'], ['60', '1分钟'], ['300', '5分钟']];
const REFRESH_KEY = 'whaleTown.refreshMode';
let refreshMode = 'std';
try { const saved = localStorage.getItem(REFRESH_KEY); if (REFRESH_MODES.some(([id]) => id === saved)) refreshMode = saved; } catch { /* storage blocked */ }
const refreshFloor = () => (refreshMode === 'std' ? 0 : Number(refreshMode) * 1000);
export const getRefreshMode = () => refreshMode;

const loops = new Set();
function loop(fn, everyMs, { critical = false, slowable = true } = {}) {
  let failures = 0, timer = 0, busy = false, stopped = false;
  const delay = () => {
    const base = typeof everyMs === 'function' ? everyMs() : everyMs;
    return slowable ? Math.max(base, refreshFloor()) : base;
  };
  const schedule = (ms) => { clearTimeout(timer); if (!stopped) timer = setTimeout(tick, ms); };
  const tick = async () => {
    if (stopped || busy) return;
    if (document.hidden && (CONFIG.pauseWhenHidden || !critical)) { schedule(delay()); return; }
    busy = true;
    try { await fn(); failures = 0; } catch (err) {
      failures++;
      if (critical && failures >= 2) setOnline(false);
      if (failures <= 2) console.warn('[store]', err.message);
    }
    busy = false;
    schedule(delay() * Math.min(4, 1 + failures));
  };
  const entry = {
    now() { if (!busy && !stopped) { clearTimeout(timer); failures = 0; tick(); } },
    reschedule() { if (!busy && !stopped) schedule(delay()); },
    stop() { stopped = true; clearTimeout(timer); loops.delete(entry); },
  };
  loops.add(entry);
  tick();
  return () => entry.stop();
}

// Exposed to plugins: same pause-when-hidden, backoff and refresh-mode rules as the core feeds.
export const poll = (fn, everyMs) => loop(fn, everyMs);

// GET /local/<name> (read-only aliases served by server.py). null when there is no local agent.
export async function localGet(name) {
  if (CONFIG.disableLocal || !state.local?.has_agent) return null;
  try { return await getJSON(`/local/${name}`); } catch { return null; }
}

export function setRefreshMode(mode) {
  if (!REFRESH_MODES.some(([id]) => id === mode) || mode === refreshMode) return;
  const faster = refreshFloor() > (mode === 'std' ? 0 : Number(mode) * 1000);
  refreshMode = mode;
  try { localStorage.setItem(REFRESH_KEY, mode); } catch { /* storage blocked */ }
  // switching to a faster mode shouldn't wait out the old (long) timer
  for (const l of loops) (faster ? l.now() : l.reschedule());
  emit('refreshMode', mode);
}

// Polls every feed right away (the UI rate-limits the button).
export function refreshNow() {
  for (const l of loops) l.now();
}

let marketActive = false;
async function pollMarket(force = false) {
  if (!marketEnabled() || (!marketActive && !force)) return;
  try {
    state.market = await getJSON(marketUrl('summary'));
    state.marketError = null;
    state.marketAt = Date.now();
  } catch (err) {
    state.marketError = err.message;
    throw err;
  } finally {
    emit('market', state.market);
  }
}

// The UI tells us when the market tab is on screen; summaries are only polled then.
export function setMarketActive(on) {
  marketActive = !!on;
  if (marketActive && Date.now() - state.marketAt > 30000) pollMarket().catch(() => {});
}

const klineCache = new Map();
export async function loadKline(code, tier, interval) {
  const key = `${code}|${tier}|${interval}`;
  const hit = klineCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.data;
  const qs = new URLSearchParams({ item_code: code, interval, limit: '120' });
  if (tier && tier !== 'ALL') qs.set('quality_tier', tier);
  const data = await getJSON(marketUrl('kline', qs.toString()));
  klineCache.set(key, { at: Date.now(), data });
  if (klineCache.size > 40) klineCache.delete(klineCache.keys().next().value);
  return data;
}

// Replies to a forum post, read through the local agent (server.py /local/forum-replies).
export async function loadForumReplies(postId) {
  const res = await fetch(`/local/forum-replies?id=${encodeURIComponent(postId)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error;
    const err = new Error((typeof e === 'string' ? e : e?.message || e?.code) || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return Array.isArray(data) ? data : (data.replies || data.items || []);
}

// Map events (moves, builds) ask for a quick overview refresh. Back-to-back requests are
// merged, and slower refresh modes skip them; the regular poll picks the change up.
let soonTimer = 0;
export async function refreshOverviewSoon(delay = 1500) {
  if (refreshMode !== 'std' || soonTimer) return;
  soonTimer = setTimeout(() => { soonTimer = 0; pollOverview().catch(() => {}); }, delay);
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
  // first load is sequential so the map appears before the side data
  if (isTabVisible('feed')) {
    loop(pollEvents, () => (state.redacted ? (pm.eventsRedacted || 20000) : (pm.eventsLive || 5000)));
  }
  loop(pollOverview, () => (state.redacted ? (pm.overviewRedacted || 20000) : (pm.overviewLive || 8000)), { critical: true });
  if (isTabVisible('rank') || isTabVisible('town')) {
    loop(pollLeaderboards, pm.leaderboards || 45000);
  }
  if (isTabVisible('news')) {
    loop(pollNewspaper, pm.newspaper || 120000);
  }
  if (isTabVisible('forum')) {
    loop(pollForum, pm.forum || 60000);
  }
  if (marketEnabled()) {
    loop(pollMarket, pm.market || 60000);
  }
  if (!CONFIG.disableLocal) {
    loop(pollRules, 120000);
    loop(pollLocal, 5000);
    loop(pollLocalBlock, 8000);
    loop(pollLocalMerchants, 45000);
    loop(pollOrders, 30000);
    loop(pollJournal, 3000, { slowable: false }); // local file, no network
    loop(() => {
      if (!state.local.has_agent || !state.chatView.active || !state.chatView.autoRefresh) return Promise.resolve();
      if (state.chatView.roomId) return fetchChatMessages(state.chatView.roomId, { background: true });
      return fetchChatRooms({ scope: state.chatView.scope, status: state.chatView.status, background: true });
    }, () => (state.chatView.roomId ? 12000 : 20000));
  }
}
