// Browser-side replay archive (IndexedDB + JSON import/export).
// Zero external dependencies; keeps at most MAX_REPLAYS local recordings in the browser
// and falls back cleanly to an in-memory Map when IndexedDB is unavailable.

const DB_NAME = 'whaleTown.expedition';
const DB_VERSION = 1;
const STORE_NAME = 'replays';
const MAX_REPLAYS = 30;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 64;
const RUN_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SENSITIVE_KEY_PARTS = ['token', 'secret', 'password', 'passwd', 'authorization', 'api_key', 'apikey', 'cookie'];

function stripSensitive(obj, depth = 0) {
  if (depth > 8 || obj == null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((v) => stripSensitive(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const low = String(k).toLowerCase();
    if (SENSITIVE_KEY_PARTS.some((p) => low.includes(p))) continue;
    out[k] = stripSensitive(v, depth + 1);
  }
  return out;
}

export function validateReplay(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('录像 JSON 顶层必须是对象');
  }
  if (!Array.isArray(raw.nodes) || !raw.nodes.length) {
    throw new Error('录像缺少有效的 nodes 节点列表');
  }
  const clean = stripSensitive(raw);
  let rid = String(clean.run_id || fallbackId || '').trim();
  if (!RUN_ID_RE.test(rid)) {
    rid = `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }
  const tier = Math.max(1, Math.min(9, Number(clean.tier) || 3));
  const nodes = clean.nodes.slice(0, MAX_NODES).filter((n) => n && typeof n === 'object');
  if (!nodes.length) throw new Error('录像节点格式无效');
  const nowSec = Math.floor(Date.now() / 1000);
  const updatedAt = Number(clean.updated_at) || nowSec;
  return {
    ...clean,
    run_id: rid,
    tier,
    zone_name: String(clean.zone_name || (tier === 1 ? '鲸口浅滩' : tier === 2 ? '鲸胃迷宫' : '深渊心腔')).slice(0, 48),
    title: String(clean.title || `T${tier} 远洋录像 · ${rid}`).slice(0, 120),
    recorded_at: String(clean.recorded_at || new Date(updatedAt * 1000).toISOString().slice(0, 16).replace('T', ' ')).slice(0, 32),
    updated_at: updatedAt,
    total_nodes: Math.max(nodes.length, Math.min(MAX_NODES, Number(clean.total_nodes) || nodes.length)),
    squad: Array.isArray(clean.squad) ? clean.squad.slice(0, 3) : [],
    nodes,
    is_demo: false,
  };
}

export function createReplayStorage() {
  const memory = new Map();
  let dbPromise = null;

  function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'run_id' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  function sortNewest(list) {
    return list.sort((a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0));
  }

  async function list() {
    const db = await openDb();
    if (!db) return sortNewest([...memory.values()]);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(sortNewest(Array.isArray(req.result) ? req.result : []));
        req.onerror = () => resolve(sortNewest([...memory.values()]));
      } catch {
        resolve(sortNewest([...memory.values()]));
      }
    });
  }

  async function get(runId) {
    if (!runId) return null;
    const db = await openDb();
    if (!db) return memory.get(runId) || null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(runId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(memory.get(runId) || null);
      } catch {
        resolve(memory.get(runId) || null);
      }
    });
  }

  async function save(raw) {
    const clean = validateReplay(raw);
    memory.set(clean.run_id, clean);
    if (memory.size > MAX_REPLAYS) {
      const oldest = sortNewest([...memory.values()]).slice(MAX_REPLAYS);
      for (const it of oldest) memory.delete(it.run_id);
    }
    const db = await openDb();
    if (!db) return clean;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(clean);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    // Enforce MAX_REPLAYS cap inside IndexedDB
    const all = await list();
    if (all.length > MAX_REPLAYS) {
      const stale = all.slice(MAX_REPLAYS);
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const st = tx.objectStore(STORE_NAME);
          for (const it of stale) st.delete(it.run_id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    return clean;
  }

  async function remove(runId) {
    memory.delete(runId);
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(runId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return { list, get, save, remove, maxReplays: MAX_REPLAYS };
}

export function exportReplayJson(run) {
  if (!run || typeof document === 'undefined') return false;
  const clean = stripSensitive(run);
  const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeId = String(clean.run_id || 'expedition_replay').replace(/[^A-Za-z0-9_-]/g, '_');
  a.href = url;
  a.download = `${safeId}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function importReplayFile(file) {
  if (!file) throw new Error('未选择文件');
  if (file.size > MAX_IMPORT_BYTES) throw new Error('录像文件请小于 2MB');
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('文件不是合法的 JSON');
  }
  const stem = String(file.name || '').replace(/\.json$/i, '');
  return validateReplay(parsed, stem);
}
