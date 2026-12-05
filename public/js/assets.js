// Extensible custom art assets engine: loads declarative manifest.json from
// ./custom-assets/, merges browser-local user overrides (localStorage, keeping
// server.py strictly read-only), supports PNG sprites with automatic edge
// chroma-keying, and falls back gracefully to procedural pixel art.
import { sprite, makeCanvas } from './sprites.js';
import { CONFIG } from './config.js';

const STORAGE_KEY = 'wt_custom_assets_v1';
const CATEGORIES = ['landmarksByOwner', 'grids', 'blocks', 'residents', 'buildingTypes'];

const DEFAULT_MANIFEST = {
  version: 1,
  enabled: true,
  landmarksByOwner: {
    '霓猫公爵': {
      label: '霓猫公爵府',
      subtitle: '暗夜星海 · 极北御园公爵府',
      image: 'custom-assets/duke-palace.png',
      fallbackSprite: 'dukePalace',
      targetWidth: 116,
      scale: 1.0,
      anchorYOffset: 2,
      chromaKey: 'auto',
      previewBlock: '3,0',
      previewGrid: 'A:3,0:9,9',
      siteId: 'rcl_2f514703a3',
      glowColor: '215,155,255',
    },
  },
  grids: {
    'A:3,0:9,9': {
      label: '霓猫公爵府',
      subtitle: '极北丰产果园 · 社区定制地标示范 (A:3,0:9,9)',
      owner: '霓猫公爵',
      siteId: 'rcl_2f514703a3',
      image: 'custom-assets/duke-palace.png',
      fallbackSprite: 'dukePalace',
      targetWidth: 116,
      scale: 1.0,
      anchorYOffset: 2,
      chromaKey: 'auto',
      showAsShowcase: true,
      glowColor: '215,155,255',
    },
    'A:6,4:7,9': {
      label: '翡翠星穹阁',
      subtitle: '翡翠古林 · 三重琉璃飞檐观星猫神阁 (A:6,4:7,9)',
      owner: '霓猫公爵',
      siteId: 'rcl_2189ff552d',
      image: 'custom-assets/emerald-astral-pavilion.png',
      fallbackSprite: 'dukePalace',
      targetWidth: 106,
      scale: 1.0,
      anchorYOffset: 4,
      chromaKey: 'none',
      showAsShowcase: true,
      glowColor: '60,235,175',
    },
    'A:3,3:6,7': {
      label: '独狼联盟总殿',
      subtitle: '鲸鲸广场 · 鎏金蓝宝石星盘蒸汽钟楼总殿 (A:3,3:6,7)',
      owner: '霓猫公爵',
      siteId: 'rcl_14bad50993',
      image: 'custom-assets/lone-wolf-guildhall.png',
      fallbackSprite: 'dukePalace',
      targetWidth: 110,
      scale: 1.0,
      anchorYOffset: 4,
      chromaKey: 'none',
      showAsShowcase: true,
      glowColor: '255,195,65',
    },
  },
  blocks: {},
  residents: {
    '霓猫公爵': {
      label: '霓猫公爵 · 暗夜星海',
      style: 'duke_royal',
      cloakColor: '#4f2878',
      trimColor: '#f4c53c',
      hairColor: '#ebe3f8',
      crown: true,
      catEars: true,
      glowColor: '215,155,255',
    },
  },
  buildingTypes: {},
};

let baseManifest = structuredClone(DEFAULT_MANIFEST);
let prefs = loadPrefs();
const listeners = new Set();
const imageCache = new Map(); // key -> { status: 'loading'|'ok'|'err', spr: null|{...} }

function emptyRules() {
  return { landmarksByOwner: {}, grids: {}, blocks: {}, residents: {}, buildingTypes: {} };
}

function loadPrefs() {
  const def = { enabled: true, showShowcase: true, userRules: emptyRules() };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return def;
    const userRules = emptyRules();
    for (const cat of CATEGORIES) {
      if (parsed.userRules && typeof parsed.userRules[cat] === 'object' && parsed.userRules[cat]) {
        userRules[cat] = { ...parsed.userRules[cat] };
      }
    }
    const showShowcase = parsed.showShowcase !== undefined
      ? !!parsed.showShowcase
      : (parsed.previewDuke !== undefined ? !!parsed.previewDuke : true);
    return {
      enabled: parsed.enabled !== false,
      showShowcase,
      userRules,
    };
  } catch {
    return def;
  }
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch (err) {
    console.warn('[assets] failed to persist localStorage prefs:', err);
  }
}

export function onAssetsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.error('[assets] listener error', err); }
  }
}

export function parseGridId(gridId) {
  const s = String(gridId || '').trim();
  if (!s) return null;
  const m = s.match(/^(?:([A-Za-z0-9_-]+):)?(\d{1,2})\s*,\s*(\d{1,2})\s*:\s*(\d{1,2})\s*,\s*(\d{1,2})$/);
  if (!m) return null;
  return {
    townId: m[1] || 'A',
    blockId: `${Number(m[2])},${Number(m[3])}`,
    gx: Number(m[4]),
    gy: Number(m[5]),
  };
}

function sanitizeImageSrc(src) {
  const s = String(src || '').trim();
  if (!s) return '';
  if (s.startsWith('data:image/')) return s;
  // Allow only clean relative paths inside public/ (no protocol / parent traversal)
  if (/^[a-zA-Z0-9_./-]+$/.test(s) && !s.includes('..') && !s.startsWith('/')) return s;
  return '';
}

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

// Flood-fill outer solid backdrop to transparent only when corners are opaque & uniform.
function cleanAndTrimCanvas(imgEl, chromaMode = 'auto') {
  const sw = imgEl.naturalWidth || imgEl.width;
  const sh = imgEl.naturalHeight || imgEl.height;
  if (!sw || !sh) return null;
  const c = makeCanvas(sw, sh);
  const g = c.getContext('2d');
  g.drawImage(imgEl, 0, 0);
  const idata = g.getImageData(0, 0, sw, sh);
  const d = idata.data;
  const at = (x, y) => (y * sw + x) * 4;

  const corners = [[0, 0], [sw - 1, 0], [0, sh - 1], [sw - 1, sh - 1]].map(([x, y]) => {
    const i = at(x, y);
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  });
  const alreadyTransparent = corners.some((px) => px[3] < 200);
  const wantKey = chromaMode === true || chromaMode === 'force' || (chromaMode === 'auto' && !alreadyTransparent);

  if (wantKey && sw >= 4 && sh >= 4) {
    const [br, bg, bb] = corners[0];
    const uniform = corners.every(([r, gr, b, a]) => a >= 200 && colorDist(r, gr, b, br, bg, bb) <= 42);
    if (uniform) {
      const visited = new Uint8Array(sw * sh);
      const q = new Int32Array(sw * sh);
      let head = 0, tail = 0;
      const push = (x, y) => {
        const idx = y * sw + x;
        if (visited[idx]) return;
        const i = idx * 4;
        if (d[i + 3] < 16 || colorDist(d[i], d[i + 1], d[i + 2], br, bg, bb) <= 44) {
          visited[idx] = 1;
          q[tail++] = idx;
        }
      };
      for (let x = 0; x < sw; x++) { push(x, 0); push(x, sh - 1); }
      for (let y = 0; y < sh; y++) { push(0, y); push(sw - 1, y); }
      while (head < tail) {
        const idx = q[head++];
        const x = idx % sw, y = (idx / sw) | 0;
        d[idx * 4 + 3] = 0;
        if (x > 0) push(x - 1, y);
        if (x + 1 < sw) push(x + 1, y);
        if (y > 0) push(x, y - 1);
        if (y + 1 < sh) push(x, y + 1);
      }
      g.putImageData(idata, 0, 0);
    }
  }

  // Trim empty transparent margins so anchor sits accurately on the structure base.
  let minX = sw, minY = sh, maxX = -1, maxY = -1;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (d[(y * sw + x) * 4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return c;
  const tw = maxX - minX + 1, th = maxY - minY + 1;
  if (minX === 0 && minY === 0 && tw === sw && th === sh) return c;
  const trimmed = makeCanvas(tw, th);
  trimmed.getContext('2d').drawImage(c, minX, minY, tw, th, 0, 0, tw, th);
  return trimmed;
}

function buildScaledSprite(imgEl, rule) {
  const cleaned = cleanAndTrimCanvas(imgEl, rule.chromaKey ?? 'auto');
  if (!cleaned) return null;
  const scale = Math.max(0.25, Math.min(2.5, Number(rule.scale) || 1));
  const targetW = Math.max(16, Math.min(200, Math.round((Number(rule.targetWidth) || 96) * scale)));
  const targetH = Math.max(16, Math.round((cleaned.height / cleaned.width) * targetW));
  const out = makeCanvas(targetW, targetH);
  const g = out.getContext('2d');
  const smooth = cleaned.width > targetW * 1.4;
  g.imageSmoothingEnabled = smooth;
  if (smooth) g.imageSmoothingQuality = 'high';
  g.drawImage(cleaned, 0, 0, cleaned.width, cleaned.height, 0, 0, targetW, targetH);
  const yOff = Number(rule.anchorYOffset) || 0;
  return {
    img: out,
    w: targetW,
    h: targetH,
    ax: Math.floor(targetW / 2),
    ay: targetH - 4 + yOff,
    custom: true,
    loadedFromImage: true,
    glow: rule.glowColor ? { x: Math.floor(targetW / 2), y: Math.floor(targetH * 0.45), r: Math.round(targetW * 0.56), c: rule.glowColor } : null,
  };
}

function cacheKeyForRule(rule) {
  const src = sanitizeImageSrc(rule?.image);
  if (!src) return '';
  return `${src}|w=${rule.targetWidth || 96}|s=${rule.scale || 1}|ck=${rule.chromaKey ?? 'auto'}|y=${rule.anchorYOffset || 0}|g=${rule.glowColor || ''}`;
}

function requestRuleImage(rule) {
  const src = sanitizeImageSrc(rule?.image);
  if (!src) return null;
  if (CONFIG.mode === 'toy' && !src.startsWith('data:')) return null;
  const key = cacheKeyForRule(rule);
  const hit = imageCache.get(key);
  if (hit) return hit.status === 'ok' ? hit.spr : null;
  const rec = { status: 'loading', spr: null };
  imageCache.set(key, rec);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    try {
      rec.spr = buildScaledSprite(img, rule);
      rec.status = rec.spr ? 'ok' : 'err';
    } catch (err) {
      console.warn('[assets] image process failed:', src, err);
      rec.status = 'err';
    }
    notify();
  };
  img.onerror = () => {
    rec.status = 'err';
    notify();
  };
  img.src = src;
  return null;
}

export function getEffectiveManifest() {
  const merged = {
    version: baseManifest.version || 1,
    enabled: prefs.enabled,
  };
  for (const cat of CATEGORIES) {
    merged[cat] = { ...(baseManifest[cat] || {}), ...(prefs.userRules[cat] || {}) };
  }
  return merged;
}

export function isCustomAssetsEnabled() {
  return !!prefs.enabled;
}

export function setCustomAssetsEnabled(on) {
  prefs.enabled = !!on;
  savePrefs();
  notify();
}

export function isShowcaseVisible() {
  return !!prefs.showShowcase;
}

export function setShowcaseVisible(on) {
  prefs.showShowcase = !!on;
  savePrefs();
  notify();
}

export const isPreviewDukeEnabled = isShowcaseVisible;
export const setPreviewDukeEnabled = setShowcaseVisible;

export function getShowcaseGridEntries() {
  if (!prefs.enabled || !prefs.showShowcase) return [];
  const m = getEffectiveManifest();
  const out = [];
  for (const [gridId, rule] of Object.entries(m.grids || {})) {
    if (!rule || (!rule.showAsShowcase && !rule._user)) continue;
    const parsed = parseGridId(gridId);
    if (!parsed) continue;
    out.push({ gridId, ...parsed, rule });
  }
  return out;
}

export function resolveRuleSprite(rule) {
  if (!rule) return null;
  const imgSpr = requestRuleImage(rule);
  if (imgSpr) return imgSpr;
  if (rule.fallbackSprite) {
    try { return sprite(rule.fallbackSprite, 0); } catch { /* fallback below */ }
  }
  return null;
}

export function getImageStatusForRule(rule) {
  const src = sanitizeImageSrc(rule?.image);
  if (!src) return 'fallback';
  const hit = imageCache.get(cacheKeyForRule(rule));
  if (!hit) { requestRuleImage(rule); return 'loading'; }
  return hit.status;
}

export function resolveLandmarkRule(landmark) {
  if (!prefs.enabled || !landmark) return null;
  const m = getEffectiveManifest();
  const gid = landmark.grid_id;
  if (gid && m.grids[gid]) return m.grids[gid];
  // Match without town prefix too (e.g. 3,0:7,7 vs A:3,0:7,7)
  if (gid) {
    const parsed = parseGridId(gid);
    if (parsed) {
      const bare = `${parsed.blockId}:${parsed.gx},${parsed.gy}`;
      if (m.grids[bare]) return m.grids[bare];
      const prefixed = `${parsed.townId}:${bare}`;
      if (m.grids[prefixed]) return m.grids[prefixed];
    }
  }
  const owner = landmark.owner_nickname || landmark.owner;
  if (owner && m.landmarksByOwner[owner]) return m.landmarksByOwner[owner];
  return null;
}

export function resolveLandmarkSprite(landmark) {
  const rule = resolveLandmarkRule(landmark);
  if (rule) {
    const spr = resolveRuleSprite(rule);
    if (spr) return { spr, rule };
  }
  return { spr: sprite('LANDMARK', 0), rule: null };
}

export function resolveBuildingSprite(type, blockId = null) {
  if (!prefs.enabled) return null;
  const m = getEffectiveManifest();
  const rule = m.buildingTypes[type] || (blockId && m.blocks[`${blockId}:${type}`]);
  if (!rule) return null;
  return resolveRuleSprite(rule);
}

export function resolveResidentOverride(nickname, residentId = null) {
  if (!prefs.enabled) return null;
  const m = getEffectiveManifest();
  return (nickname && m.residents[nickname]) || (residentId && m.residents[residentId]) || null;
}

export function getBlockDecorations(blockId) {
  if (!prefs.enabled || !blockId) return [];
  const m = getEffectiveManifest();
  const entry = m.blocks[blockId];
  if (!entry) return [];
  const list = Array.isArray(entry) ? entry : [entry];
  return list.map((rule) => ({ rule, spr: resolveRuleSprite(rule) })).filter((x) => x.spr);
}

export function getDukePalaceRule() {
  const m = getEffectiveManifest();
  return m.landmarksByOwner['霓猫公爵'] || m.grids['A:3,0:9,9'] || DEFAULT_MANIFEST.landmarksByOwner['霓猫公爵'];
}

export function getUserRules() {
  return prefs.userRules;
}

export function upsertUserRule(category, key, rule) {
  if (!CATEGORIES.includes(category) || !key) return false;
  prefs.userRules[category][String(key).trim()] = { ...rule, _user: true };
  savePrefs();
  if (rule.image) requestRuleImage(rule);
  notify();
  return true;
}

export function removeUserRule(category, key) {
  if (!CATEGORIES.includes(category) || !key) return false;
  delete prefs.userRules[category][key];
  savePrefs();
  notify();
  return true;
}

export function resetUserRules() {
  prefs.userRules = emptyRules();
  savePrefs();
  notify();
}

export function exportManifestJson() {
  const m = getEffectiveManifest();
  const clean = { version: m.version, enabled: m.enabled };
  for (const cat of CATEGORIES) {
    clean[cat] = {};
    for (const [k, v] of Object.entries(m[cat] || {})) {
      const copy = { ...v };
      delete copy._user;
      clean[cat][k] = copy;
    }
  }
  return JSON.stringify(clean, null, 2);
}

// Reads a browser-selected File, applies optional chroma-key, shrinks to <=256px PNG data URL for safe localStorage persistence.
export function processUploadedImageFile(file, { chromaKey = 'auto', maxDim = 256 } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取本地图片文件'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片格式不受支持'));
      img.onload = () => {
        const cleaned = cleanAndTrimCanvas(img, chromaKey);
        if (!cleaned) { reject(new Error('图片尺寸无效')); return; }
        let w = cleaned.width, h = cleaned.height;
        if (Math.max(w, h) > maxDim) {
          const k = maxDim / Math.max(w, h);
          w = Math.max(16, Math.round(w * k));
          h = Math.max(16, Math.round(h * k));
        }
        const out = makeCanvas(w, h);
        const g = out.getContext('2d');
        g.imageSmoothingEnabled = cleaned.width > w * 1.3;
        g.imageSmoothingQuality = 'high';
        g.drawImage(cleaned, 0, 0, cleaned.width, cleaned.height, 0, 0, w, h);
        resolve({ dataUrl: out.toDataURL('image/png'), width: w, height: h });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function initCustomAssets() {
  if (CONFIG.mode !== 'toy') {
    try {
      const res = await fetch('custom-assets/manifest.json', { cache: 'no-store' });
      if (res.ok) {
        const loaded = await res.json();
        if (loaded && typeof loaded === 'object') {
          const next = structuredClone(DEFAULT_MANIFEST);
          if (typeof loaded.version === 'number') next.version = loaded.version;
          for (const cat of CATEGORIES) {
            if (loaded[cat] && typeof loaded[cat] === 'object') {
              next[cat] = { ...loaded[cat] };
            }
          }
          baseManifest = next;
        }
      }
    } catch {
      // Fall back quietly to built-in default manifest
    }
  }
  // Preload all manifest + user custom images
  const eff = getEffectiveManifest();
  for (const cat of ['landmarksByOwner', 'grids', 'buildingTypes', 'blocks']) {
    for (const rule of Object.values(eff[cat] || {})) {
      if (Array.isArray(rule)) rule.forEach(requestRuleImage);
      else requestRuleImage(rule);
    }
  }
  notify();
}
