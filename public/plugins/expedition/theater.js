// HD 1280x720 Live Expedition Theater & Combat Choreography Engine (plugin edition)
// - Crisp HiDPI 1280x720 canvas mounted inside core `api.ui.openOverlay({ mount })`
// - Studio-painted transparent PNG sprites (./assets/<CODE>.png) with a live animation rig
//   (breathing squash & stretch, hover bob, lunge tilt, knockback recoil, white hit-flash)
//   and a lightweight placeholder silhouette while a PNG is still decoding
// - All 25 official species carry their canonical skill + attack style (hit-on-impact HP drain, ghost bars, hitstop)
// - TRUE PAUSE + beat-by-beat stepper + browser IndexedDB replay archive & JSON import/export
import { resolveSceneTheme, drawSceneBackdrop, drawEventProp } from './scenes.js';

const W = 1280;
const H = 720;
const MAP_H = 166;
const STAGE_Y = MAP_H + 8;
const STAGE_H = H - STAGE_Y;

export const DEMO_ID = 'demo_t3_abyssal_heart';
const DEFAULT_CREW = '远洋探险家';
const ASSET_BASE = new URL('./assets/', import.meta.url);
const DEMO_STATIC_URL = new URL(`${DEMO_ID}.json`, ASSET_BASE).href;
const ELEMENT_COLOR = {
  WATER: '#38bdf8',
  GRASS: '#4ade80',
  FIRE: '#fb923c',
  CYBER: '#67e8f9',
  ABYSS: '#c084fc',
};

const NODE_META = {
  COMBAT: { col: '#f59e0b', bg: '#3b2508', label: '遭遇' },
  WILD:   { col: '#34d399', bg: '#083326', label: '野生' },
  EVENT:  { col: '#c084fc', bg: '#2b1245', label: '奇遇' },
  REST:   { col: '#38bdf8', bg: '#0b2b45', label: '休整' },
  BOSS:   { col: '#f43f5e', bg: '#450a1e', label: 'BOSS' },
};

const FONT_UI = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * clamp(t, 0, 1); }
function easeOutCubic(t) { const u = 1 - clamp(t, 0, 1); return 1 - u * u * u; }
function easeInOutQuad(t) { const x = clamp(t, 0, 1); return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function shortName(name, fallback = '') {
  const s = String(name || '').split('·').pop().trim();
  return s || fallback;
}

function roundRectPath(g, x, y, w, h, r = 8) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

// ============================================================================
// 25-species canonical skill & attack-style registry (official expedition catalog)
// target: front | front2 | back | back2 | lowest | random3 | all | team
// basic:  default (non-ult) attack style
// ============================================================================
export const SPECIES_REGISTRY = {
  W01_WHALE:       { name: '鲸鲸', element: 'WATER', role: '护盾主坦', icon: '🐋', skill: '深海潮汐', passive: '鲸鸣共护', style: 'team_heal_shield', basic: 'melee_dash', target: 'team', shieldPct: 0.18, healPct: 0.12, spd: 38 },
  W02_JELLY:       { name: '咕噜', element: 'WATER', role: '群疗驱散', icon: '🪼', skill: '治愈水母伞', passive: '漂浮缓冲', style: 'team_heal_shield', basic: 'ranged_shot', target: 'team', healPct: 0.2, spd: 44, verb: '撑开治愈水母伞为残血队友回血驱散' },
  W03_CRAB:        { name: '阿钳', element: 'WATER', role: '反伤重甲', icon: '🦀', skill: '钳制硬壳', passive: '反甲尖壳', style: 'melee_chomp', basic: 'melee_dash', target: 'front', hit: 'hit_melee', spd: 34 },
  W04_LANTERN:     { name: '闪闪', element: 'WATER', role: '冻结群控', icon: '🦐', skill: '深海闪光弹', passive: '诱饵微光', style: 'aoe_freeze', basic: 'ranged_shot', target: 'all', status: { frozen: true }, spd: 54 },
  W05_ABYSS_WHALE: { name: '沧渊', element: 'WATER', role: '冻结核弹', icon: '🧊', skill: '极寒鲸落', passive: '寒流领域', style: 'aoe_freeze', basic: 'ranged_shot', target: 'all', status: { frozen: true }, spd: 46 },
  G01_CAT:         { name: '猫猫', element: 'GRASS', role: '高速毒控', icon: '🐱', skill: '谜之猫爪阵', passive: '不可名状的慰藉', style: 'melee_multi_slash', basic: 'melee_dash', target: 'front2', status: { poison: 2 }, spd: 76 },
  G02_OTTER:       { name: '卷卷', element: 'GRASS', role: '拉条破甲', icon: '🦦', skill: '海带五花绑', passive: '海藻零食', style: 'ranged_bind', basic: 'melee_dash', target: 'front', status: { slowed: true, armor_break: true }, spd: 52 },
  G03_FLYTRAP:     { name: '咔嚓', element: 'GRASS', role: '毒爆收割', icon: '🌿', skill: '一口吞掉', passive: '消化吸收', style: 'melee_chomp', basic: 'melee_dash', target: 'lowest', hit: 'hit_poison', spd: 48 },
  G04_TURTLE:      { name: '老苔', element: 'GRASS', role: '反毒铁卫', icon: '🐢', skill: '共生珊瑚堡', passive: '剧毒青苔', style: 'counter_poison', basic: 'melee_dash', target: 'front', selfHealPct: 0.25, status: { poison: 1 }, spd: 41, verb: '筑起共生珊瑚堡回血并反手泼毒' },
  G05_SYLVAN_WHALE:{ name: '森灵', element: 'GRASS', role: '毒奶免死核', icon: '🌳', skill: '森海复苏', passive: '不凋鲸花', style: 'team_heal_shield', basic: 'ranged_shot', target: 'all', healPct: 0.14, status: { poison: 1 }, spd: 45, verb: '播撒森海孢子：敌全体中毒、全队回血' },
  F01_QIAN:        { name: '千千', element: 'FIRE', role: '爆发主C', icon: '🔥', skill: '全网热搜·爆燃', passive: '必火燃点', style: 'ranged_fireball', basic: 'ranged_shot', target: 'front', status: { burn: 2 }, spd: 62 },
  F02_VENT_CRAB:   { name: '赤钳', element: 'FIRE', role: '破甲副C', icon: '🦞', skill: '沸腾钳击', passive: '热泉增压', style: 'melee_dash', basic: 'melee_dash', target: 'front', hit: 'hit_fire', status: { burn: 1, armor_break: true }, spd: 50 },
  F03_EEL:         { name: '赤电', element: 'FIRE', role: '切后刺客', icon: '🐍', skill: '深喉突袭', passive: '酸蚀穿透', style: 'melee_backline_dive', basic: 'melee_dash', target: 'back', hit: 'hit_fire', spd: 70 },
  F04_BOILER:      { name: '铁炉', element: 'FIRE', role: '燃血狂战', icon: '🐙', skill: '超压蒸汽炮', passive: '沸腾核心', style: 'self_burn_blast', basic: 'melee_dash', target: 'front2', selfPct: 0.1, status: { burn: 1 }, spd: 44 },
  F05_MAGMA_WHALE: { name: '炎穹', element: 'FIRE', role: '灼烧引爆核', icon: '🌋', skill: '红莲鲸吞', passive: '不熄余烬', style: 'aoe_inferno', basic: 'ranged_shot', target: 'all', status: { burn: 1 }, spd: 47 },
  C01_BUOY:        { name: '滴答', element: 'CYBER', role: '充能拉条', icon: '📡', skill: '信标广播', passive: '开机同步', style: 'team_broadcast', basic: 'ranged_shot', target: 'team', shieldPct: 0.12, spd: 66 },
  C02_VOLT:        { name: '伏特', element: 'CYBER', role: '感电连锁', icon: '⚡', skill: '过载弧光', passive: '高频追弧', style: 'chain_lightning', basic: 'ranged_shot', target: 'random3', status: { shock: true }, spd: 64 },
  C03_RADAR:       { name: '雷达', element: 'CYBER', role: '穿甲破防', icon: '🎯', skill: '深海穿甲炮', passive: '重甲锁定', style: 'ranged_beam', basic: 'ranged_shot', target: 'front', status: { armor_break: true }, spd: 40 },
  C04_RAY:         { name: '零一', element: 'CYBER', role: '抽能沉默', icon: '🛰️', skill: '信号劫持', passive: '频段共鸣', style: 'drain_silence', basic: 'ranged_shot', target: 'back2', status: { silenced: true }, spd: 60 },
  C05_SINGULARITY: { name: '奇点', element: 'CYBER', role: '行动轴主宰', icon: '👑', skill: '协议重写', passive: '协议反制', style: 'aoe_matrix', basic: 'ranged_beam', target: 'all', status: { shock: true }, spd: 58 },
  A01_LEECH:       { name: '吸吸', element: 'ABYSS', role: '吸血禁疗', icon: '🩸', skill: '虹吸咬合', passive: '贪婪汲取', style: 'melee_chomp', basic: 'melee_dash', target: 'front', hit: 'hit_void', drain: 0.5, status: { cursed: true }, spd: 52 },
  A02_MURMUR:      { name: '喃喃', element: 'ABYSS', role: '群体诅咒', icon: '👁️', skill: '低语回响', passive: '理智侵蚀', style: 'aoe_void_curse', basic: 'ranged_shot', target: 'all', status: { cursed: true }, spd: 50 },
  A03_MAW:         { name: '空洞', element: 'ABYSS', role: '偷盾真伤坦', icon: '🕳️', skill: '胃袋吞没', passive: '厚壁消化', style: 'melee_chomp', basic: 'melee_dash', target: 'front', hit: 'hit_void', spd: 36 },
  A04_REAPER:      { name: '冥渊', element: 'ABYSS', role: '残血斩杀C', icon: '💀', skill: '深渊处决', passive: '收割盛宴', style: 'melee_multi_slash', basic: 'melee_dash', target: 'lowest', hit: 'hit_void', spd: 62 },
  A05_ELDER:       { name: '旧日', element: 'ABYSS', role: '虚空真伤核', icon: '🌑', skill: '旧日鲸歌', passive: '虚空潮涌', style: 'aoe_void_curse', basic: 'ranged_shot', target: 'all', status: { cursed: true }, spd: 48 },
};

const ELEMENT_FALLBACK = {
  WATER: { icon: '💧', skill: '潮汐冲击', style: 'aoe_freeze', basic: 'ranged_shot', target: 'all' },
  GRASS: { icon: '🌱', skill: '藤蔓缠击', style: 'ranged_bind', basic: 'melee_dash', target: 'front' },
  FIRE:  { icon: '🔥', skill: '烈焰爆发', style: 'ranged_fireball', basic: 'melee_dash', target: 'front' },
  CYBER: { icon: '⚡', skill: '过载脉冲', style: 'ranged_beam', basic: 'ranged_shot', target: 'front' },
  ABYSS: { icon: '🌑', skill: '深渊侵蚀', style: 'aoe_void_curse', basic: 'melee_dash', target: 'all' },
};

const STYLE_VERB = {
  melee_dash: '高速突进撞击',
  melee_multi_slash: '闪现连斩',
  melee_chomp: '张口猛咬',
  melee_backline_dive: '无视前锋潜行直切后排',
  self_burn_blast: '自耗生命喷射超压蒸汽',
  counter_poison: '反手泼洒剧毒青苔',
  team_broadcast: '升空广播充能并套上脉冲护盾',
  team_heal_shield: '为全队撑起潮汐护盾并回复生命',
  aoe_freeze: '释放极寒闪光冻结敌阵',
  aoe_matrix: '展开全屏协议重写矩阵',
  aoe_void_curse: '吟唱旧日低语诅咒全场',
  aoe_inferno: '喷吐红莲熔浆并引爆灼烧',
  chain_lightning: '放出三连跳跃电弧',
  drain_silence: '劫持信号抽能沉默',
  ranged_beam: '锁定发射穿甲炮',
  ranged_fireball: '甩出爆燃火球',
  ranged_bind: '甩出海带五花绑',
  ranged_shot: '远程点射',
};

const STYLE_HIT = {
  melee_dash: 'hit_melee', melee_multi_slash: 'hit_melee', melee_chomp: 'hit_melee', melee_backline_dive: 'hit_melee',
  self_burn_blast: 'hit_fire', counter_poison: 'hit_poison', team_broadcast: 'hit_cyber', team_heal_shield: 'hit_poison',
  aoe_freeze: 'hit_ice', aoe_matrix: 'hit_cyber', aoe_void_curse: 'hit_void', aoe_inferno: 'hit_fire',
  chain_lightning: 'hit_cyber', drain_silence: 'hit_cyber', ranged_beam: 'hit_cyber', ranged_fireball: 'hit_fire',
  ranged_bind: 'hit_poison', ranged_shot: 'hit_melee',
};
const ELEMENT_BASIC_HIT = { WATER: 'hit_ice', GRASS: 'hit_poison', FIRE: 'hit_fire', CYBER: 'hit_cyber', ABYSS: 'hit_void' };
const MELEE_STYLES = new Set(['melee_dash', 'melee_multi_slash', 'melee_chomp', 'melee_backline_dive']);
const AOE_STYLES = new Set(['aoe_freeze', 'aoe_matrix', 'aoe_void_curse', 'aoe_inferno']);
const SUPPORT_STYLES = new Set(['team_heal_shield', 'team_broadcast']);
// Lightweight vector placeholder drawn only for the brief moment while a PNG sprite is decoding.

function inferElementFromCode(code) {
  const c = String(code || '').toUpperCase()[0];
  return { W: 'WATER', G: 'GRASS', F: 'FIRE', C: 'CYBER', A: 'ABYSS' }[c] || 'ABYSS';
}

export function speciesInfo(code, element) {
  const k = String(code || '').trim().toUpperCase();
  const reg = SPECIES_REGISTRY[k];
  if (reg) return { code: k, ...reg };
  const el = String(element || inferElementFromCode(k)).toUpperCase();
  const fb = ELEMENT_FALLBACK[el] || ELEMENT_FALLBACK.ABYSS;
  return { code: k, name: k || '未知物种', element: el, role: '', passive: '', spd: 45, ...fb };
}

// ============================================================================
// Studio-painted transparent PNG sprite bank (lazy, cached, never shows broken boxes)
// ============================================================================
export const SPRITE_CODES = [
  'W01_WHALE', 'W02_JELLY', 'W03_CRAB', 'W04_LANTERN', 'W05_ABYSS_WHALE',
  'G01_CAT', 'G02_OTTER', 'G03_FLYTRAP', 'G04_TURTLE', 'G05_SYLVAN_WHALE',
  'F01_QIAN', 'F02_VENT_CRAB', 'F03_EEL', 'F04_BOILER', 'F05_MAGMA_WHALE',
  'C01_BUOY', 'C02_VOLT', 'C03_RADAR', 'C04_RAY', 'C05_SINGULARITY',
  'A01_LEECH', 'A02_MURMUR', 'A03_MAW', 'A04_REAPER', 'A05_ELDER',
  'sub_explorer', 'skiff_explorer',
];
// Native facing of the painted PNGs. Everything not listed faces LEFT.
const RIGHT_FACING = new Set([
  'sub_explorer', 'skiff_explorer',
  'G04_TURTLE', 'G01_CAT', 'C01_BUOY', 'C04_RAY', 'W01_WHALE', 'W02_JELLY', 'G02_OTTER', 'F01_QIAN',
]);
function drawPlaceholderUnit(g, code, t, { element, role = 'unit' } = {}) {
  const info = speciesInfo(code, element);
  const col = ELEMENT_COLOR[info.element] || '#94a3b8';
  const r = role === 'boss' ? 68 : role === 'wild_epic' ? 52 : 40;
  const bob = Math.sin(t * 2.5) * 4;
  g.save();
  g.translate(0, bob);
  g.fillStyle = 'rgba(12, 20, 42, 0.82)';
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = col;
  g.lineWidth = 3;
  g.stroke();
  g.font = `800 ${role === 'boss' ? 22 : 15}px ${FONT_UI}`;
  g.textAlign = 'center';
  g.fillStyle = '#f8fafc';
  g.fillText(info.icon || info.name.slice(0, 2), 0, 6);
  g.restore();
}

function drawPlaceholderVehicle(g, kind, t, opts = {}) {
  const bob = Math.sin(t * 2.2) * 3;
  g.save();
  g.translate(0, bob);
  g.fillStyle = kind === 'skiff' ? '#d97706' : '#0ea5e9';
  g.strokeStyle = '#e0f2fe';
  g.lineWidth = 2.5;
  roundRectPath(g, -64, -22, 128, 44, 20);
  g.fill();
  g.stroke();
  if (opts.stealth) hexDome(g, 0, 0, 82, 42, t, '56, 242, 255', 1.0);
  g.restore();
}

let RENDER_DPR = 1;

class SpriteBank {
  constructor(base) {
    this.base = base;
    this.items = new Map(); // key -> { img, status: 'loading'|'ready'|'error', crop }
  }

  _canLoad() { return typeof Image !== 'undefined' && typeof document !== 'undefined'; }

  load(key) {
    if (!key || !this._canLoad()) return null;
    let it = this.items.get(key);
    if (it && it.status !== 'error') return it;
    if (it && it.status === 'error' && Date.now() - it.failedAt < 30000) return it;
    const img = new Image();
    img.decoding = 'async';
    it = { img, status: 'loading', crop: null, failedAt: 0 };
    this.items.set(key, it);
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) { it.status = 'error'; it.failedAt = Date.now(); return; }
      it.crop = SpriteBank.alphaCrop(img);
      it.status = 'ready';
    };
    img.onerror = () => { it.status = 'error'; it.failedAt = Date.now(); };
    img.src = new URL(`${key}.png`, this.base).href;
    return it;
  }

  preloadAll() { for (const k of SPRITE_CODES) this.load(k); }

  /** Ready sprite entry or null (caller falls back to procedural art). */
  get(key) {
    const it = this.load(key);
    return it && it.status === 'ready' ? it : null;
  }

  // Trim transparent padding once so every cut-out sits on the same baseline.
  static alphaCrop(img) {
    const full = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
    try {
      const scale = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight));
      const cw = Math.max(1, Math.round(img.naturalWidth * scale));
      const ch = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0, cw, ch);
      const d = cx.getImageData(0, 0, cw, ch).data;
      let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          if (d[(y * cw + x) * 4 + 3] > 12) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < x0 || y1 < y0) return full;
      const inv = 1 / scale;
      const sx = Math.max(0, Math.floor((x0 - 1) * inv));
      const sy = Math.max(0, Math.floor((y0 - 1) * inv));
      const ex = Math.min(img.naturalWidth, Math.ceil((x1 + 2) * inv));
      const ey = Math.min(img.naturalHeight, Math.ceil((y1 + 2) * inv));
      return { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
    } catch {
      return full;
    }
  }
}

const SPRITES = new SpriteBank(ASSET_BASE);

// Reusable offscreen canvas for white impact flashes (keeps transparent alpha edges sharp).
let _tintCanvas = null;
function tintedSprite(entry, dw, dh) {
  if (typeof document === 'undefined') return null;
  if (!_tintCanvas) _tintCanvas = document.createElement('canvas');
  const pw = Math.max(1, Math.ceil(dw * RENDER_DPR));
  const ph = Math.max(1, Math.ceil(dh * RENDER_DPR));
  if (_tintCanvas.width < pw) _tintCanvas.width = pw;
  if (_tintCanvas.height < ph) _tintCanvas.height = ph;
  const tc = _tintCanvas.getContext('2d');
  tc.setTransform(1, 0, 0, 1, 0, 0);
  tc.globalCompositeOperation = 'source-over';
  tc.clearRect(0, 0, pw, ph);
  const { sx, sy, sw, sh } = entry.crop;
  tc.drawImage(entry.img, sx, sy, sw, sh, 0, 0, pw, ph);
  tc.globalCompositeOperation = 'source-in';
  tc.fillStyle = '#ffffff';
  tc.fillRect(0, 0, pw, ph);
  tc.globalCompositeOperation = 'source-over';
  return { canvas: _tintCanvas, pw, ph };
}

function fitSprite(entry, boxW, boxH) {
  const { sw, sh } = entry.crop;
  const s = Math.min(boxW / sw, boxH / sh);
  return { dw: sw * s, dh: sh * s };
}

// Live animation rig for a PNG sprite. Local space: forward = +x, (0, footY) = ground contact.
function computeSpriteRig(t, state, stateT, phase = 0) {
  const s = String(state || 'idle');
  const p = clamp(Number.isFinite(stateT) ? stateT : 0.5, 0, 1);
  const breath = Math.sin(t * 2.6 + phase);
  let tx = 0;
  let ty = Math.sin(t * 1.7 + phase * 1.3) * 4.5; // gentle hover bob
  let rot = Math.sin(t * 1.1 + phase) * 0.012;
  let sx = 1 + breath * 0.022;                    // organic breathing squash & stretch
  let sy = 1 - breath * 0.028;
  let flash = 0;
  let alpha = 1;
  if (s === 'windup') {
    tx = -8; rot = -0.1; sx *= 1.06; sy *= 0.92;
  } else if (s === 'attack') {
    tx = 10; rot = 0.13; sx *= 1.1; sy *= 0.94; ty *= 0.4;
  } else if (s.startsWith('hit_')) {
    const k = 1 - p;
    if (s === 'hit_shield') {
      tx = -7 * k; rot = -0.06 * k; flash = p < 0.3 ? 0.45 * (1 - p / 0.3) : 0;
    } else {
      const wob = Math.cos(p * Math.PI * 3) * k;
      tx = -22 * k * k;
      rot = -0.24 * wob;
      sx *= 1 - 0.08 * k;
      sy *= 1 + 0.07 * k;
      flash = p < 0.32 ? 1 - p / 0.32 : 0;
      if (s === 'hit_ice') tx += Math.sin(t * 70) * 3 * k;
      if (s === 'hit_cyber') tx += Math.sin(t * 90) * 2.5 * k;
    }
  } else if (s === 'ko') {
    rot = -0.42; ty = 14; sy *= 0.9; alpha = 0.5;
  }
  return { tx, ty, rot, sx, sy, flash, alpha };
}

function drawSpriteRig(g, entry, { t = 0, state = 'idle', stateT = 0.5, phase = 0, nativeLeft = false, boxW = 180, boxH = 150, footY = 62, alpha = 1 } = {}) {
  const { dw, dh } = fitSprite(entry, boxW, boxH);
  const rig = computeSpriteRig(t, state, stateT, phase);
  const { sx: cx0, sy: cy0, sw, sh } = entry.crop;
  g.save();
  g.globalAlpha *= alpha * rig.alpha;
  g.translate(rig.tx, footY + rig.ty);
  // Tilt / recoil about the body centre, squash & stretch about the feet.
  g.translate(0, -dh * 0.45);
  g.rotate(rig.rot);
  g.translate(0, dh * 0.45);
  g.scale(rig.sx, rig.sy);
  if (nativeLeft) g.scale(-1, 1);
  g.drawImage(entry.img, cx0, cy0, sw, sh, -dw / 2, -dh, dw, dh);
  if (rig.flash > 0.02) {
    const tint = tintedSprite(entry, dw, dh);
    if (tint) {
      g.globalAlpha *= clamp(rig.flash, 0, 1) * 0.9;
      g.drawImage(tint.canvas, 0, 0, tint.pw, tint.ph, -dw / 2, -dh, dw, dh);
    }
  }
  g.restore();
  return { dw, dh, rig };
}

function hexDome(g, cx, cy, rx, ry, t, col = '88, 246, 255', strength = 1) {
  g.save();
  const grad = g.createRadialGradient(cx, cy, Math.min(rx, ry) * 0.2, cx, cy, Math.max(rx, ry));
  grad.addColorStop(0, `rgba(${col}, ${0.04 * strength})`);
  grad.addColorStop(0.75, `rgba(${col}, ${0.12 * strength})`);
  grad.addColorStop(1, `rgba(${col}, ${0.32 * strength})`);
  g.beginPath();
  g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  g.fillStyle = grad;
  g.fill();
  g.clip();
  // Hexagonal optical lattice
  const hs = 16;
  g.strokeStyle = `rgba(${col}, ${0.22 * strength})`;
  g.lineWidth = 1.1;
  const hw = hs * Math.sqrt(3);
  for (let row = -Math.ceil(ry / (hs * 1.5)) - 1; row <= Math.ceil(ry / (hs * 1.5)) + 1; row++) {
    for (let colI = -Math.ceil(rx / hw) - 1; colI <= Math.ceil(rx / hw) + 1; colI++) {
      const hx = cx + colI * hw + (row & 1 ? hw / 2 : 0);
      const hy = cy + row * hs * 1.5;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + (k * Math.PI) / 3;
        const px = hx + Math.cos(a) * hs;
        const py = hy + Math.sin(a) * hs;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
      g.stroke();
    }
  }
  // Scanning shimmer band
  const band = cy - ry + ((t * 90) % (ry * 2 + 40)) - 20;
  g.fillStyle = `rgba(255, 255, 255, ${0.1 * strength})`;
  g.fillRect(cx - rx, band, rx * 2, 9);
  g.restore();
  g.save();
  g.beginPath();
  g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  g.strokeStyle = `rgba(${col}, ${0.75 * strength})`;
  g.lineWidth = 2.2;
  g.stroke();
  g.restore();
}

// Status VFX drawn over a painted sprite (procedural rigs draw their own shield/poison/burn/shock).
function drawStatusFx(g, t, { cx = 0, cy = 0, r = 70, shield = 0, hitShield = false, poison = 0, burn = 0, shock = false, frozen = false, cursed = false, silenced = false, buffed = false, procedural = false } = {}) {
  if (!procedural) {
    if (shield > 0 || hitShield) hexDome(g, cx, cy, r * 1.08, r * 1.12, t, '88, 246, 255', hitShield ? 1.6 : 1);
    if (poison > 0) {
      const n = Math.min(7, 2 + poison * 2);
      for (let i = 0; i < n; i++) {
        const u = (t * 0.6 + i / n) % 1;
        const bx = cx + Math.sin(i * 2.4 + t * 1.3) * r * 0.55;
        const by = cy + r * 0.5 - u * r * 1.5;
        g.globalAlpha = (1 - u) * 0.85;
        g.fillStyle = i % 2 ? '#a855f7' : '#4ade80';
        g.beginPath(); g.arc(bx, by, 3 + (i % 3) * 1.6, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.5)';
        g.lineWidth = 1;
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    if (burn > 0) {
      const n = Math.min(9, 3 + burn * 2);
      for (let i = 0; i < n; i++) {
        const u = (t * 0.9 + i / n) % 1;
        const ex = cx + Math.sin(i * 3.1 + t * 2.2) * r * 0.6;
        const ey = cy + r * 0.45 - u * r * 1.7;
        g.globalAlpha = (1 - u) * 0.9;
        g.fillStyle = u < 0.4 ? '#fde047' : '#fb923c';
        g.beginPath(); g.arc(ex, ey, 2.4 + (1 - u) * 2.6, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
    }
    if (shock) {
      const seed = Math.floor(t * 14);
      g.strokeStyle = 'rgba(125, 249, 255, 0.9)';
      g.lineWidth = 2;
      for (let a = 0; a < 3; a++) {
        const ang = ((seed * 7 + a * 13) % 360) * (Math.PI / 180);
        let px = cx + Math.cos(ang) * r * 0.25;
        let py = cy + Math.sin(ang) * r * 0.25;
        g.beginPath();
        g.moveTo(px, py);
        for (let s = 1; s <= 4; s++) {
          const rr = r * (0.25 + s * 0.2);
          const jitter = Math.sin(seed * 3.7 + s * 5.1 + a) * 0.35;
          px = cx + Math.cos(ang + jitter) * rr;
          py = cy + Math.sin(ang + jitter) * rr;
          g.lineTo(px, py);
        }
        g.stroke();
      }
    }
    if (buffed) {
      for (let i = 0; i < 5; i++) {
        const u = (t * 0.5 + i / 5) % 1;
        g.globalAlpha = Math.sin(u * Math.PI) * 0.9;
        g.fillStyle = '#ffe066';
        const sx = cx + Math.cos(i * 1.3 + t) * r * 0.8;
        const sy = cy - r * 0.2 - u * r * 0.9;
        g.beginPath();
        g.moveTo(sx, sy - 5); g.lineTo(sx + 1.6, sy - 1.6); g.lineTo(sx + 5, sy); g.lineTo(sx + 1.6, sy + 1.6);
        g.lineTo(sx, sy + 5); g.lineTo(sx - 1.6, sy + 1.6); g.lineTo(sx - 5, sy); g.lineTo(sx - 1.6, sy - 1.6);
        g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
    }
  }
  if (frozen) {
    g.save();
    g.globalAlpha = 0.55;
    g.fillStyle = 'rgba(186, 230, 253, 0.35)';
    g.beginPath(); g.ellipse(cx, cy + r * 0.15, r * 0.85, r * 0.8, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#e0f2fe';
    g.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const x0 = cx + Math.cos(a) * r * 0.55;
      const y0 = cy + r * 0.15 + Math.sin(a) * r * 0.5;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + Math.cos(a) * 14, y0 + Math.sin(a) * 14); g.stroke();
    }
    g.restore();
  }
  if (cursed) {
    g.save();
    for (let i = 0; i < 3; i++) {
      const a = t * 1.6 + (i * Math.PI * 2) / 3;
      const ox = cx + Math.cos(a) * r * 0.75;
      const oy = cy - r * 0.55 + Math.sin(a) * r * 0.18;
      g.globalAlpha = 0.8;
      g.fillStyle = '#7e22ce';
      g.beginPath(); g.ellipse(ox, oy, 7, 4.5, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f0abfc';
      g.beginPath(); g.arc(ox, oy, 2, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }
  if (silenced) {
    g.save();
    g.globalAlpha = 0.85;
    g.strokeStyle = '#c4b5fd';
    g.lineWidth = 3;
    const sx = cx + r * 0.55, sy = cy - r * 0.75;
    g.beginPath(); g.arc(sx, sy, 9, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(sx - 6, sy - 6); g.lineTo(sx + 6, sy + 6); g.stroke();
    g.restore();
  }
}

// ============================================================================
// Battle beat synthesis — rich, lore-accurate timeline for ANY owner's battle
// ============================================================================
function hashStr(s) {
  let h = 2166136261;
  const str = String(s);
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function rand() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resolveEndHp(units, maxes, ...sources) {
  for (const src of sources) {
    if (!src) continue;
    if (Array.isArray(src) && src.length) {
      return maxes.map((m, i) => clamp(Math.round(Number(src[i]?.hp ?? src[i] ?? m)), 0, m));
    }
    if (typeof src === 'object') {
      let hit = false;
      const out = maxes.map((m, i) => {
        const u = units[i] || {};
        const v = src[u.subuser_id] ?? src[u.id] ?? src[u.species_code];
        if (v == null) return null;
        hit = true;
        return clamp(Math.round(Number(typeof v === 'object' ? (v.hp ?? v.current_hp ?? m) : v)), 0, m);
      });
      if (hit) return out.map((v, i) => (v == null ? maxes[i] : v));
    }
  }
  return null;
}

function statusFromStyle(style) {
  if (style === 'melee_multi_slash') return { poison: 2 };
  if (style === 'counter_poison') return { poison: 1 };
  if (style === 'self_burn_blast' || style === 'aoe_inferno' || style === 'ranged_fireball') return { burn: 1 };
  if (style === 'aoe_matrix' || style === 'chain_lightning') return { shock: true };
  if (style === 'aoe_freeze') return { frozen: true };
  if (style === 'aoe_void_curse') return { cursed: true };
  if (style === 'drain_silence') return { silenced: true };
  return null;
}

function enrichBeats(beats, squad, enemies) {
  return beats.map((b) => {
    const actorUnit = b.side === 'ally' ? squad[b.actor] : enemies[b.actor];
    const info = speciesInfo(actorUnit?.species_code, actorUnit?.element);
    const style = b.style || (b.ult ? info.style : info.basic);
    return {
      ...b,
      style,
      hit_type: b.hit_type || info.hit || STYLE_HIT[style] || 'hit_melee',
      skill: b.skill || `${info.icon || ''} ${info.skill}`.trim(),
      status: b.status || statusFromStyle(style),
    };
  });
}

function pickTargets(rule, cur, end, rand) {
  const alive = cur.map((hp, i) => ({ hp, i })).filter((x) => x.hp > 0);
  if (!alive.length) return [];
  const pending = alive.filter((x) => x.hp > end[x.i]);
  const pool = pending.length ? pending : alive;
  const byIdx = [...pool].sort((a, b) => a.i - b.i);
  switch (rule) {
    case 'all': return byIdx.map((x) => x.i);
    case 'front2': return byIdx.slice(0, 2).map((x) => x.i);
    case 'back': return [byIdx[byIdx.length - 1].i];
    case 'back2': return byIdx.slice(-2).map((x) => x.i);
    case 'lowest': return [[...pool].sort((a, b) => a.hp - b.hp)[0].i];
    case 'random3': {
      const out = [];
      for (let k = 0; k < 3; k++) out.push(pool[Math.floor(rand() * pool.length)].i);
      return out;
    }
    case 'team': return [];
    default: return [byIdx[0].i];
  }
}

export function synthesizeBattleBeats(node, squad, opts = {}) {
  const enemies = node.enemies || [];
  if (Array.isArray(node.battle_beats) && node.battle_beats.length) return enrichBeats(node.battle_beats, squad, enemies);
  const raw = node.battle_raw || node.battle || {};
  const aMax = squad.map((s) => Math.max(1, Number(s.max_hp || 700)));
  const eMax = enemies.map((e) => Math.max(1, Number(e.max_hp || 700)));
  const resStr = String(node.battle_result || raw.result || raw.outcome || '').toUpperCase();
  const win = resStr ? /WIN|VICTORY|SUCCESS|CLEAR/.test(resStr) : node.node_type !== 'BOSS';
  const san = node.san_after ?? node.san_before ?? 100;
  const rand = mulberry32(hashStr(`${opts.seed || ''}:${node.num}:${squad.map((s) => s.species_code).join(',')}:${enemies.map((e) => e.species_code).join(',')}`));
  const beats = [];

  if (Array.isArray(node.pre_buffs) && node.pre_buffs.length) {
    beats.push({
      t: 0, style: 'buff_feast', side: 'ally', actor: 0, targets: [0, 1, 2],
      skill: node.pre_buffs.map((b) => b.label).join(' · '),
      text: node.pre_buffs.map((b) => b.label).join(' · '),
      ally_hp: [...aMax], enemy_hp: [...eMax], san,
    });
  }
  if (!squad.length || !enemies.length) return beats;

  // Final HP: prefer real recorded numbers, otherwise a plausible lore-consistent outcome.
  const endA = resolveEndHp(squad, aMax, node.ally_hp_after, raw.ally_hp_after, raw.ally_hp, node.hp_map, raw.hp_map)
    || aMax.map((m) => (win ? Math.round(m * (0.32 + rand() * 0.45)) : 0));
  const endE = resolveEndHp(enemies, eMax, node.enemy_hp_after, raw.enemy_hp_after, raw.enemy_hp)
    || eMax.map((m, i) => (win ? 0 : Math.round(m * (i === 0 ? 0.1 + rand() * 0.25 : rand() * 0.4))));

  const curA = [...aMax];
  const curE = [...eMax];
  const unitSpd = (u) => Number(u.spd || speciesInfo(u.species_code, u.element).spd || 45);
  const topA = Math.max(...squad.map(unitSpd));
  const topE = Math.max(...enemies.map(unitSpd));
  const isBoss = node.node_type === 'BOSS';
  let L = isBoss ? 9 : enemies.length >= 3 ? 7 : 5;
  let first = topA >= topE ? 'ally' : 'enemy';
  const sides = [];
  for (let i = 0; i < L; i++) sides.push(i % 2 === 0 ? first : (first === 'ally' ? 'enemy' : 'ally'));
  const winner = win ? 'ally' : 'enemy';
  if (sides[sides.length - 1] !== winner) sides.push(winner);
  L = sides.length;

  const order = {
    ally: squad.map((u, i) => ({ i, spd: unitSpd(u) })).sort((a, b) => b.spd - a.spd).map((x) => x.i),
    enemy: enemies.map((u, i) => ({ i, spd: unitSpd(u) })).sort((a, b) => b.spd - a.spd).map((x) => x.i),
  };
  const rr = { ally: 0, enemy: 0 };
  const actCount = { ally: squad.map(() => 0), enemy: enemies.map(() => 0) };
  let turn = 1;

  for (let bi = 0; bi < L; bi++) {
    const side = sides[bi];
    const own = side === 'ally' ? squad : enemies;
    const ownCur = side === 'ally' ? curA : curE;
    const ownMax = side === 'ally' ? aMax : eMax;
    const ownEnd = side === 'ally' ? endA : endE;
    const opp = side === 'ally' ? enemies : squad;
    const oppCur = side === 'ally' ? curE : curA;
    const oppEnd = side === 'ally' ? endE : endA;
    const remainingSameSide = sides.slice(bi).filter((s) => s === side).length;
    const isLastOfSide = remainingSameSide === 1;
    const oppHasMoreTurns = sides.slice(bi + 1).some((s) => s !== side);

    // Next living actor in speed order (a side's finishing blow prefers a screen-wide AoE caster)
    let actor = -1;
    if (isLastOfSide) {
      const aoeCaster = order[side].find((cand) => ownCur[cand] > 0 && speciesInfo(own[cand].species_code, own[cand].element).target === 'all');
      if (aoeCaster != null) actor = aoeCaster;
    }
    for (let k = 0; actor < 0 && k < own.length; k++) {
      const cand = order[side][(rr[side] + k) % order[side].length];
      if (ownCur[cand] > 0) { actor = cand; rr[side] = (rr[side] + k + 1) % order[side].length; break; }
    }
    if (actor < 0) continue;
    const unit = own[actor];
    const info = speciesInfo(unit.species_code, unit.element);
    const n = actCount[side][actor]++;
    const isSupport = SUPPORT_STYLES.has(info.style);
    let ult = isLastOfSide || n === 1 || (n === 0 && bi >= 2) || (isSupport && n === 0 && bi > 0);
    // Heals / shields only make sense while the other side still has turns to land.
    if (ult && isSupport && !oppHasMoreTurns && info.style === 'team_heal_shield' && info.target === 'team') ult = false;
    let style = ult ? info.style : info.basic;
    let rule = ult ? info.target : 'front';
    if (!ult && style === 'melee_dash' && info.target === 'back') rule = 'back';
    if (style === 'team_broadcast' && isLastOfSide) rule = 'front'; // finishing overload pulse
    let targets = pickTargets(rule, oppCur, oppEnd, rand);
    if (isLastOfSide) {
      // The finishing blow of a side must land every remaining HP change of the other side.
      oppCur.forEach((hp, i) => { if (hp > oppEnd[i] && !targets.includes(i)) targets.push(i); });
    }

    const dmgs = [];
    const uniq = [...new Set(targets)];
    const isAoe = AOE_STYLES.has(style) || uniq.length >= 3;
    for (const ti of uniq) {
      const remaining = Math.max(0, oppCur[ti] - oppEnd[ti]);
      let share;
      if (isLastOfSide) share = 1;
      else {
        const base = isAoe ? 0.42 : ult ? 0.68 : 0.36;
        share = clamp(base + (rand() - 0.5) * 0.16, 0.15, 0.82);
      }
      const dmg = Math.max(0, Math.round(remaining * share));
      oppCur[ti] = Math.max(Math.min(oppCur[ti], oppEnd[ti]), oppCur[ti] - dmg);
      dmgs.push(dmg);
    }
    // Expand dmg list to match repeated chain hits (chain lightning hits the same target again)
    const dmgList = targets.map((ti) => {
      const k = uniq.indexOf(ti);
      const hits = targets.filter((x) => x === ti).length;
      return Math.round((dmgs[k] || 0) / hits);
    });

    const beat = {
      t: turn, style, side, actor, targets, ult,
      skill: ult ? `${info.icon || ''} 大招·${info.skill}`.trim() : `${info.icon || ''} ${STYLE_VERB[style] || '普通攻击'}`.trim(),
      hit_type: ult ? (info.hit || STYLE_HIT[style] || 'hit_melee') : (MELEE_STYLES.has(style) ? 'hit_melee' : ELEMENT_BASIC_HIT[info.element] || 'hit_melee'),
      dmgs: dmgList,
      status: ult ? (info.status || statusFromStyle(style)) : null,
    };

    // Support / self effects
    const healTargets = [];
    const heals = [];
    if (ult && style === 'team_heal_shield') {
      const pct = info.healPct || 0.12;
      const order2 = ownCur.map((hp, i) => ({ hp, i })).filter((x) => x.hp > 0).sort((a, b) => a.hp / ownMax[a.i] - b.hp / ownMax[b.i]);
      const list = info.code === 'W02_JELLY' ? order2.slice(0, 2) : order2;
      for (const { i } of list) {
        const before = ownCur[i];
        const healCap = oppHasMoreTurns ? ownMax[i] : Math.min(ownMax[i], Math.max(ownEnd[i], before));
        ownCur[i] = Math.min(healCap, before + Math.round(ownMax[i] * pct));
        if (ownCur[i] > before) { healTargets.push(i); heals.push(ownCur[i] - before); }
      }
      if (info.shieldPct) beat.shield = Math.round(ownMax[actor] * info.shieldPct);
      beat.team_shield = Boolean(info.shieldPct);
    }
    if (ult && style === 'team_broadcast') beat.shield = Math.round(ownMax[actor] * (info.shieldPct || 0.12));
    if (ult && style === 'counter_poison' && info.selfHealPct && oppHasMoreTurns) {
      const before = ownCur[actor];
      ownCur[actor] = Math.min(ownMax[actor], before + Math.round(ownMax[actor] * info.selfHealPct));
      if (ownCur[actor] > before) { healTargets.push(actor); heals.push(ownCur[actor] - before); }
    }
    if (ult && info.drain && dmgList.length && oppHasMoreTurns) {
      const before = ownCur[actor];
      ownCur[actor] = Math.min(ownMax[actor], before + Math.round(dmgList[0] * info.drain));
      if (ownCur[actor] > before) { healTargets.push(actor); heals.push(ownCur[actor] - before); }
    }
    if (style === 'self_burn_blast' && ult) {
      const selfDmg = Math.max(1, Math.round(ownCur[actor] * (info.selfPct || 0.1)));
      const floor = Math.max(1, ownEnd[actor] > 0 ? Math.min(ownEnd[actor], ownCur[actor]) : 1);
      const applied = Math.min(selfDmg, Math.max(0, ownCur[actor] - floor));
      ownCur[actor] -= applied;
      beat.self_dmg = applied;
    }
    if (healTargets.length) { beat.heal_targets = healTargets; beat.heals = heals; }

    const actorName = shortName(unit.name, info.name);
    const tNames = [...new Set(targets)].map((ti) => shortName(opp[ti]?.name, speciesInfo(opp[ti]?.species_code).name));
    const ko = [...new Set(targets)].filter((ti) => oppCur[ti] <= 0).map((ti) => shortName(opp[ti]?.name, speciesInfo(opp[ti]?.species_code).name));
    const verb = (ult && info.verb) || STYLE_VERB[style] || '发动攻击';
    const total = dmgList.reduce((a, b) => a + b, 0);
    let text = ult
      ? `${actorName} ${verb}，发动【${info.skill}】${tNames.length ? `命中 ${tNames.join('、')}` : ''}${total ? `（合计 -${total}）` : ''}！`
      : `${actorName} ${verb}${tNames.length ? ` → ${tNames.join('、')}` : ''}${total ? `（-${total}）` : ''}`;
    if (heals.length) text += ` 回复 +${heals.reduce((a, b) => a + b, 0)}`;
    if (ko.length) text += ` · ${ko.join('、')} 被击倒！`;
    if (bi === L - 1) text += win ? ' 我方清场获胜！' : ' 敌方攻势太猛，全队安全撤离！';
    beat.text = text;
    const tags = [];
    if (beat.status?.poison) tags.push(`☠️中毒 +${beat.status.poison}`);
    if (beat.status?.burn) tags.push(`🔥灼烧 +${beat.status.burn}`);
    if (beat.status?.shock) tags.push('⚡感电');
    if (beat.status?.frozen) tags.push('❄️冰冻');
    if (beat.status?.cursed) tags.push('🌑诅咒');
    if (beat.status?.silenced) tags.push('🔇沉默');
    if (beat.status?.armor_break) tags.push('🛡️破甲');
    if (beat.shield) tags.push(`🛡️护盾 +${beat.shield}`);
    if (ko.length) tags.push(`💥${ko.join('、')} 击破!`);
    if (tags.length) beat.status_tag = tags.join(' · ');

    beat.ally_hp = [...curA];
    beat.enemy_hp = [...curE];
    beat.san = san;
    beats.push(beat);
    turn += 1 + Math.floor(rand() * 2);
  }
  return beats;
}

export class ExpeditionTheater {
  constructor(rootEl, {
    escapeHtml: escFn,
    getResidentName,
    setSubtitle,
    toast,
    storage,
    exportReplayJson,
    importReplayFile,
    onRequestLivePoll,
  } = {}) {
    this.root = rootEl;
    this.esc = typeof escFn === 'function' ? escFn : escapeHtml;
    this.getResidentName = getResidentName;
    this.setSubtitle = typeof setSubtitle === 'function' ? setSubtitle : null;
    this.toast = typeof toast === 'function' ? toast : null;
    this.storage = storage || null;
    this.exportReplayJson = typeof exportReplayJson === 'function' ? exportReplayJson : null;
    this.importReplayFile = typeof importReplayFile === 'function' ? importReplayFile : null;
    this.onRequestLivePoll = typeof onRequestLivePoll === 'function' ? onRequestLivePoll : null;

    this.residentName = '';
    this.hasDemo = true;
    this.open = false;
    this.isLive = false;
    this.mode = 'auto';
    this.run = null;
    this.replays = [];
    this.selectedReplayId = '';

    this.nodeIdx = 0;
    this.playing = true; // TRUE PAUSE: when false, ALL timeline progression halts completely!
    this.speed = 1.0;
    this.simTime = 0;
    this.sceneTime = 0;
    this.beatIdx = 0;
    this.beatTime = 0;
    this.beatImpactDone = false;
    this.beatSelfBurnDone = false;
    this.hitstop = 0;

    this.visAllyHp = [];
    this.ghostAllyHp = [];
    this.visEnemyHp = [];
    this.ghostEnemyHp = [];
    this.allyShield = [0, 0, 0];
    this.allyStatus = [{}, {}, {}];
    this.enemyStatus = [{}, {}, {}];
    this.hitStateAlly = [null, null, null];
    this.hitStateEnemy = [null, null, null];

    this.boatX = 76;
    this.boatTargetX = 76;

    this.particles = [];
    this.slashes = [];
    this.floats = [];
    this.shockwaves = [];
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeAmp = 0;
    this.skillBanner = null;

    this._raf = 0;
    this._lastTs = 0;
    this._lastLiveSig = '';
    this._activeBeats = null;
    this._selectHtml = '';
    this._destroyed = false;

    this._buildDOM();
  }

  _buildDOM() {
    this.root.innerHTML = `
      <div class="exp-shell">
        <div class="exp-topbar">
          <div class="exp-brand">
            <span class="exp-live-pill" id="exp-live-pill">📼 实盘动画录像</span>
            <select id="exp-select" class="exp-select" title="切换直播或浏览器存档录像"></select>
            <button type="button" class="exp-btn" id="exp-import" title="从本机导入录像 JSON">📥 导入</button>
            <button type="button" class="exp-btn" id="exp-export" title="将当前录像导出为 JSON">📤 导出</button>
            <button type="button" class="exp-btn" id="exp-delete" title="删除当前浏览器存档录像" disabled>🗑 删除</button>
            <input type="file" id="exp-file-input" accept="application/json,.json" hidden>
          </div>
          <div class="exp-hud-right">
            <div class="exp-san-wrap" title="理智值 SAN（绕怪 -10，归零强制撤离）">
              <span>🧠 SAN</span>
              <div class="exp-san-track"><i id="exp-san-fill"></i></div>
              <b id="exp-san-num">100</b>
            </div>
            <div class="exp-loot-tray" id="exp-loot-tray"></div>
          </div>
        </div>

        <div class="exp-stage-wrap">
          <canvas id="exp-canvas" class="exp-hd-canvas"></canvas>
          <div class="exp-pause-badge" id="exp-pause-badge" hidden>⏸ 已暂停 · 可随时细看画面或点下方单步切招</div>
          <div class="exp-ticker" id="exp-ticker">⛵ 正在载入远洋高清海图…</div>
          <div class="exp-standby" id="exp-standby" hidden>
            <div class="exp-standby-card">
              <b class="exp-standby-title">🌊 远洋船坞 · 待命中</b>
              <p id="exp-standby-text">还没有远征录像。</p>
              <p class="exp-standby-hint">打开剧场期间会自动轮询本机只读远征进度，结束后将录像保存在当前浏览器 IndexedDB；也可随时导入/导出录像 JSON。</p>
              <div class="exp-standby-actions">
                <button type="button" class="exp-btn accent exp-standby-btn" id="exp-play-demo">▶ 观看示例录像：T3 深渊心腔 · 奇点 Boss 战</button>
                <button type="button" class="exp-btn exp-standby-btn" id="exp-standby-import">📥 导入录像 JSON</button>
              </div>
            </div>
          </div>
        </div>

        <div class="exp-beat-bar" id="exp-beat-bar" hidden></div>

        <div class="exp-controls">
          <div class="exp-ctrl-group">
            <button type="button" class="exp-btn" id="exp-first" title="回到第 1 关">⏮ 第1关</button>
            <button type="button" class="exp-btn" id="exp-prev" title="上一关 (←)">◀ 上一关</button>
            <button type="button" class="exp-btn accent" id="exp-play" title="暂停/继续 (Space)">⏸ 暂停</button>
            <button type="button" class="exp-btn" id="exp-next" title="下一关 (→)">下一关 ▶</button>
            <button type="button" class="exp-btn boss" id="exp-boss" title="直达关底 Boss 战">👑 关底 Boss</button>
          </div>
          <div class="exp-ctrl-group">
            <button type="button" class="exp-btn" id="exp-beat-prev" hidden title="战斗上一招">↺ 上一招</button>
            <button type="button" class="exp-btn" id="exp-beat-next" hidden title="战斗下一招">下一招 ↻</button>
            <button type="button" class="exp-btn" id="exp-speed" title="切换倍速">1.0×</button>
            <span class="exp-node-badge" id="exp-node-badge">1 / 12</span>
          </div>
        </div>
      </div>
    `;

    this.canvas = this.root.querySelector('#exp-canvas');
    this.ctx = this.canvas.getContext('2d');
    this._setupHiDPI();

    this.elPill = this.root.querySelector('#exp-live-pill');
    this.elSelect = this.root.querySelector('#exp-select');
    this.elImport = this.root.querySelector('#exp-import');
    this.elExport = this.root.querySelector('#exp-export');
    this.elDelete = this.root.querySelector('#exp-delete');
    this.elFileInput = this.root.querySelector('#exp-file-input');
    this.elSanFill = this.root.querySelector('#exp-san-fill');
    this.elSanNum = this.root.querySelector('#exp-san-num');
    this.elLoot = this.root.querySelector('#exp-loot-tray');
    this.elTicker = this.root.querySelector('#exp-ticker');
    this.elPauseBadge = this.root.querySelector('#exp-pause-badge');
    this.elBeatBar = this.root.querySelector('#exp-beat-bar');
    this.elPlay = this.root.querySelector('#exp-play');
    this.elBeatPrev = this.root.querySelector('#exp-beat-prev');
    this.elBeatNext = this.root.querySelector('#exp-beat-next');
    this.elSpeed = this.root.querySelector('#exp-speed');
    this.elBadge = this.root.querySelector('#exp-node-badge');
    this.elStandby = this.root.querySelector('#exp-standby');
    this.elStandbyText = this.root.querySelector('#exp-standby-text');

    this.root.querySelector('#exp-play-demo').addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.mode = 'replay';
      this.playing = true;
      this._syncPlayBtn();
      this.loadReplay(DEMO_ID);
    });
    const triggerImport = (ev) => {
      ev.stopPropagation();
      this.elFileInput.value = '';
      this.elFileInput.click();
    };
    this.elImport.addEventListener('click', triggerImport);
    this.root.querySelector('#exp-standby-import').addEventListener('click', triggerImport);

    this.elFileInput.addEventListener('change', async () => {
      const file = this.elFileInput.files?.[0];
      if (!file || !this.importReplayFile) return;
      try {
        const clean = await this.importReplayFile(file);
        if (this.storage) await this.storage.save(clean);
        await this.refreshReplays();
        this.mode = 'replay';
        this.playing = true;
        this._syncPlayBtn();
        await this.loadReplay(clean.run_id, clean);
        this.toast?.(`已导入录像：${clean.title}`);
      } catch (err) {
        this.toast?.(`导入录像失败：${err?.message || '格式无效'}`);
      }
    });

    this.elExport.addEventListener('click', () => {
      if (!this.run) {
        this.toast?.('当前没有可导出的录像');
        return;
      }
      if (this.exportReplayJson?.(this.run)) {
        this.toast?.(`已导出 ${this.run.run_id || 'expedition'}.json`);
      }
    });

    this.elDelete.addEventListener('click', async () => {
      const id = this.selectedReplayId;
      if (!id || id === DEMO_ID || this.mode !== 'replay' || !this.storage) return;
      await this.storage.remove(id);
      this.toast?.('已从浏览器缓存删除该录像');
      this.run = null;
      this.selectedReplayId = '';
      await this.refreshReplays();
      if (this.replays.length) {
        await this.loadReplay(this.replays[0].run_id);
      } else {
        this._setStandby(true);
      }
    });

    this.root.querySelector('#exp-first').addEventListener('click', () => this.jumpNode(0, false));
    this.root.querySelector('#exp-prev').addEventListener('click', () => this.jumpNode(this.nodeIdx - 1, false));
    this.root.querySelector('#exp-next').addEventListener('click', () => this.jumpNode(this.nodeIdx + 1, false));
    this.root.querySelector('#exp-boss').addEventListener('click', () => {
      if (!this.run?.nodes?.length) return;
      this.playing = true;
      this._syncPlayBtn();
      this.jumpNode(this.run.nodes.length - 1, true);
    });
    this.elPlay.addEventListener('click', () => this.togglePause());
    this.elBeatPrev.addEventListener('click', () => this.stepBeat(-1));
    this.elBeatNext.addEventListener('click', () => this.stepBeat(1));
    this.elSpeed.addEventListener('click', () => {
      this.speed = this.speed === 1.0 ? 1.6 : this.speed === 1.6 ? 0.65 : 1.0;
      this.elSpeed.textContent = `${this.speed.toFixed(1)}×`;
    });
    this.elSelect.addEventListener('change', () => {
      const val = this.elSelect.value;
      if (val === '__LIVE__') {
        this.mode = 'auto';
        this.onRequestLivePoll?.(true);
      } else if (val) {
        this.mode = 'replay';
        this.loadReplay(val);
      }
    });

    this.canvas.addEventListener('click', (ev) => {
      if (!this.run?.nodes?.length) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const mx = ((ev.clientX - rect.left) / rect.width) * W;
      const my = ((ev.clientY - rect.top) / rect.height) * H;
      if (my <= MAP_H + 8) {
        const nodes = this.run.nodes;
        const total = Math.max(nodes.length, this.run.total_nodes || 12);
        for (let i = 0; i < nodes.length; i++) {
          const nx = this._nodeX(i, total);
          if (Math.hypot(mx - nx, my - 78) <= 34) {
            this.jumpNode(i, false);
            return;
          }
        }
      } else {
        this.togglePause();
      }
    });
  }

  // Wired directly to `api.ui.openOverlay({ onKey })` — Esc is owned by core overlay.js.
  handleKey(ev) {
    if (!this.open || this._destroyed) return;
    if (ev.key === ' ') {
      ev.preventDefault();
      this.togglePause();
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      if (this._activeBeats && !this.playing) this.stepBeat(1);
      else this.jumpNode(this.nodeIdx + 1, false);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      if (this._activeBeats && !this.playing) this.stepBeat(-1);
      else this.jumpNode(this.nodeIdx - 1, false);
    }
  }

  _setupHiDPI() {
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    this.dpr = dpr;
    RENDER_DPR = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
  }

  togglePause() {
    this.playing = !this.playing;
    if (this.playing && this.run?.nodes?.length) {
      const atLastNode = this.nodeIdx >= this.run.nodes.length - 1;
      const atLastBeat = !this._activeBeats || this.beatIdx >= this._activeBeats.length - 1;
      if (atLastNode && atLastBeat && this.sceneTime > 2.2) {
        this.jumpNode(0, true);
        return;
      }
    }
    this._syncPlayBtn();
  }

  _syncPlayBtn() {
    this.elPlay.textContent = this.playing ? '⏸ 暂停' : '▶ 继续播放';
    this.elPlay.classList.toggle('is-paused', !this.playing);
    this.elPauseBadge.hidden = this.playing;
  }

  _syncActionButtons() {
    const canDelete = Boolean(this.storage && this.mode === 'replay' && this.selectedReplayId && this.selectedReplayId !== DEMO_ID);
    this.elDelete.disabled = !canDelete;
    this.elExport.disabled = !this.run;
  }

  start() {
    if (this._destroyed) return;
    this.open = true;
    this._setupHiDPI();
    this.playing = true;
    this._syncPlayBtn();
    SPRITES.preloadAll();
    this.refreshReplays().catch(() => {});
    this._lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (ts) => {
      if (!this.open || this._destroyed) return;
      const rawDt = Math.min(0.06, Math.max(0, (ts - this._lastTs) / 1000));
      this._lastTs = ts;
      this.update(rawDt);
      this.render();
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  destroy() {
    this._destroyed = true;
    this.open = false;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  _crewName() {
    const n = String(this.residentName || this.getResidentName?.() || '').trim();
    return n || DEFAULT_CREW;
  }

  _shipName(tier) {
    return Number(tier || this.run?.tier || 3) === 1 ? '远洋帆船' : '远洋深潜艇';
  }

  _setStandby(on, reason = '') {
    if (!this.elStandby) return;
    this.elStandby.hidden = !on;
    if (on) {
      const crew = this._crewName();
      this.elStandbyText.textContent = reason || `${crew} 的${this._shipName(3)}正停靠在港口，还没有浏览器存档录像。`;
      this.elPill.textContent = '⚓ 港口待命';
      this.elPill.classList.remove('is-live');
      this.setSubtitle?.(`${crew} · 港口待命中`);
      this.elTicker.textContent = `⚓ ${crew} 的${this._shipName(3)}待命中 · 可看示例录像或导入 JSON`;
    }
    this._syncActionButtons();
  }

  async refreshReplays() {
    if (this._destroyed) return;
    this.replays = this.storage ? await this.storage.list() : [];
    this._renderSelectOptions(this.isLive);
    this._syncActionButtons();
  }

  async applyStatusSnapshot(liveRun, _subusers, initial = false) {
    if (this._destroyed) return;
    const live = Boolean(liveRun && Array.isArray(liveRun.nodes) && liveRun.nodes.length);
    this.isLive = live;
    await this.refreshReplays();

    if (live && this.mode !== 'replay') {
      const crew = this._crewName();
      const tier = liveRun.tier || 3;
      const hydrated = {
        ...liveRun,
        title: `LIVE · ${crew} · T${tier} ${liveRun.zone_name || '远洋深渊'}`,
      };
      const last = hydrated.nodes[hydrated.nodes.length - 1];
      const sig = `${hydrated.run_id}:${hydrated.nodes.length}:${last?.action}:${last?.node_type}:${hydrated.san}`;
      this.run = hydrated;
      this._setStandby(false);
      this.elPill.textContent = '🔴 LIVE 实时刷塔中';
      this.elPill.classList.add('is-live');
      this.setSubtitle?.(hydrated.title);
      if (this.elSelect.value !== '__LIVE__') this.elSelect.value = '__LIVE__';
      this._syncActionButtons();
      if (sig !== this._lastLiveSig || initial) {
        this._lastLiveSig = sig;
        this.jumpNode(hydrated.nodes.length - 1, this.playing);
      }
      return;
    }

    if (this.run && !this.run.is_demo) {
      this.elPill.textContent = live ? '🔴 LIVE 后台刷塔中' : '📼 浏览器高清录像';
      this.elPill.classList.toggle('is-live', live);
    }

    if (initial && !this.run) {
      if (this.replays.length) {
        this.mode = 'replay';
        await this.loadReplay(this.replays[0].run_id, this.replays[0]);
      } else if (!live) {
        this._setStandby(true);
      }
    }
  }

  _renderSelectOptions(live) {
    const curVal = this.elSelect.value;
    const opts = [];
    if (live) opts.push(`<option value="__LIVE__">🔴 正在直播：${this.esc(this._crewName())} 的当前远征</option>`);
    for (const r of this.replays) {
      if (!r || !r.run_id || r.run_id === DEMO_ID) continue;
      opts.push(`<option value="${this.esc(r.run_id)}">📼 ${this.esc(r.title || r.run_id)}</option>`);
    }
    if (this.hasDemo) opts.push(`<option value="${DEMO_ID}">🎬 示例录像 · T3 深渊心腔 Boss 战</option>`);
    if (!opts.length) opts.push('<option value="" disabled>⚓ 暂无录像</option>');
    const html = opts.join('');
    if (this._selectHtml !== html) {
      this._selectHtml = html;
      this.elSelect.innerHTML = html;
      const has = (v) => v && [...this.elSelect.options].some((o) => o.value === v);
      if (has(curVal)) this.elSelect.value = curVal;
      else if (has(this.selectedReplayId)) this.elSelect.value = this.selectedReplayId;
    }
  }

  async _fetchReplay(runId) {
    if (runId === DEMO_ID) {
      try {
        const res = await fetch(DEMO_STATIC_URL, { cache: 'no-store' });
        if (res.ok) return await res.json();
      } catch { /* ignore */ }
      return null;
    }
    if (this.storage) {
      const hit = await this.storage.get(runId);
      if (hit) return hit;
    }
    return null;
  }

  async loadReplay(runId, preloaded = null) {
    const data = preloaded || await this._fetchReplay(runId);
    if (this._destroyed) return;
    if (!data || !Array.isArray(data.nodes) || !data.nodes.length) {
      if (runId === DEMO_ID) this._setStandby(true, '示例录像暂时无法载入，请稍后再试。');
      return;
    }
    const copy = { ...data, is_demo: runId === DEMO_ID };
    this.run = copy;
    this.selectedReplayId = runId;
    this._setStandby(false);
    this.elPill.textContent = copy.is_demo ? '🎬 示例录像' : '📼 浏览器高清录像';
    this.elPill.classList.remove('is-live');
    this.setSubtitle?.(copy.title || runId);
    if (this.elSelect.value !== runId) this.elSelect.value = runId;
    this._syncActionButtons();
    this.jumpNode(0, true);
  }

  _nodeX(idx, total) {
    const pad = 64;
    const span = W - pad * 2;
    return pad + (total <= 1 ? span / 2 : (idx / (total - 1)) * span);
  }

  jumpNode(idx, keepPlay = true) {
    if (!this.run?.nodes?.length) return;
    const nodes = this.run.nodes;
    this.nodeIdx = clamp(idx, 0, nodes.length - 1);
    if (!keepPlay) {
      this.playing = false;
      this._syncPlayBtn();
    }
    const total = Math.max(nodes.length, this.run.total_nodes || 12);
    this.boatTargetX = this._nodeX(this.nodeIdx, total);
    this.sceneTime = 0;
    this.particles = [];
    this.slashes = [];
    this.floats = [];
    this.shockwaves = [];
    this.skillBanner = null;
    this.hitStateAlly = [null, null, null];
    this.hitStateEnemy = [null, null, null];
    this.allyShield = [0, 0, 0];
    this.allyStatus = [{}, {}, {}];
    this.enemyStatus = [{}, {}, {}];
    this._triggeredNodeFx = false;

    const n = nodes[this.nodeIdx];
    this.elBadge.textContent = `${n.num} / ${total}`;
    this.elTicker.textContent = n.ticker || `第 ${n.num} 关`;
    this.setSubtitle?.(`${this.run.title || this.run.zone_name || '远洋直播'} · 第 ${n.num}/${total} 节点`);
    this._updateHud(n, n.san_before ?? n.san_after ?? 100);

    const hasFight = n.action === 'fight' || (n.node_type === 'BOSS' && n.action !== 'pending' && (n.enemies || []).length > 0);
    if (hasFight) {
      const squad = this.run.squad || [];
      const enemies = n.enemies || [];
      this._activeBeats = synthesizeBattleBeats(n, squad, { seed: this.run.run_id || '' });
      this.visAllyHp = squad.map((s) => Number(s.max_hp || 700));
      this.ghostAllyHp = [...this.visAllyHp];
      this.visEnemyHp = enemies.map((e) => Number(e.max_hp || 700));
      this.ghostEnemyHp = [...this.visEnemyHp];
      this._renderBeatBar();
      this.elBeatBar.hidden = false;
      this.elBeatPrev.hidden = false;
      this.elBeatNext.hidden = false;
      this._startBeat(0, false);
    } else {
      this._activeBeats = null;
      this.visAllyHp = [];
      this.ghostAllyHp = [];
      this.visEnemyHp = [];
      this.ghostEnemyHp = [];
      this.elBeatBar.hidden = true;
      this.elBeatPrev.hidden = true;
      this.elBeatNext.hidden = true;
    }
  }

  _renderBeatBar() {
    if (!this._activeBeats) return;
    this.elBeatBar.innerHTML = this._activeBeats.map((b, i) => `
      <button type="button" class="exp-beat-pill ${i === this.beatIdx ? 'on' : ''}" data-bi="${i}" title="${this.esc(b.skill || '')}">
        ${b.t === 0 ? '🍷战前' : `T${b.t}`} · ${this.esc(String(b.skill || '').split('（')[0].slice(0, 9))}
      </button>
    `).join('');
    this.elBeatBar.querySelectorAll('.exp-beat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bi = Number(btn.dataset.bi);
        this._jumpToBeat(bi);
      });
    });
  }

  stepBeat(delta) {
    if (!this._activeBeats) return;
    const next = clamp(this.beatIdx + delta, 0, this._activeBeats.length - 1);
    this._jumpToBeat(next);
  }

  _jumpToBeat(bi) {
    if (!this._activeBeats) return;
    const node = this.run.nodes[this.nodeIdx];
    const squad = this.run.squad || [];
    const enemies = node.enemies || [];
    // Reconstruct exact pre-beat state from previous beat!
    if (bi === 0) {
      this.visAllyHp = squad.map((s) => Number(s.max_hp || 700));
      this.visEnemyHp = enemies.map((e) => Number(e.max_hp || 700));
      this.allyShield = [0, 0, 0];
      this.allyStatus = [{}, {}, {}];
      this.enemyStatus = [{}, {}, {}];
    } else {
      const prev = this._activeBeats[bi - 1];
      this.visAllyHp = [...prev.ally_hp];
      this.visEnemyHp = [...prev.enemy_hp];
    }
    this.ghostAllyHp = [...this.visAllyHp];
    this.ghostEnemyHp = [...this.visEnemyHp];
    this._startBeat(bi, false);
  }

  _startBeat(bi, autoPlayAdvance = true) {
    if (!this._activeBeats || bi >= this._activeBeats.length) return;
    const node = this.run.nodes[this.nodeIdx];
    this.beatIdx = bi;
    this.beatTime = 0;
    this.beatImpactDone = false;
    this.beatSelfBurnDone = false;
    this.hitStateAlly = [null, null, null];
    this.hitStateEnemy = [null, null, null];

    const b = this._activeBeats[bi];
    this.elTicker.textContent = b.text || node.ticker || '';
    this.skillBanner = {
      text: b.skill || '技能发动',
      col: b.side === 'ally' ? (b.ult ? '#ffe066' : '#58f6ff') : (b.ult ? '#ff4d8d' : '#ff944d'),
      ult: Boolean(b.ult),
      life: 1.4,
      maxLife: 1.4,
    };

    // Highlight active pill
    this.elBeatBar.querySelectorAll('.exp-beat-pill').forEach((el, i) => {
      el.classList.toggle('on', i === bi);
      if (i === bi) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });

    // Update pre-hit SAN only on buff beat; damage beats wait until impact!
    if (b.style === 'buff_feast') {
      this._updateHud(node, b.san ?? 100);
    }
  }

  _updateHud(node, sanVal) {
    const s = clamp(Number(sanVal ?? 100), 0, 100);
    this.elSanFill.style.width = `${s}%`;
    this.elSanFill.style.background = s >= 70 ? '#34d399' : s >= 40 ? '#f59e0b' : '#f43f5e';
    this.elSanNum.textContent = String(s);

    const crystals = node?.loot?.crystals || [];
    const buffs = node?.loot?.buffs || [];
    const pills = [];
    if (crystals.length) pills.push(`<span class="exp-loot-chip gem">💎 水结晶×${crystals.length}</span>`);
    if (buffs.length) pills.push(`<span class="exp-loot-chip buff">⚡ ${this.esc(buffs.join(' '))}</span>`);
    if (!pills.length) pills.push(`<span class="exp-loot-chip">🚤 满血探索中</span>`);
    this.elLoot.innerHTML = pills.join('');
  }

  // Exact impact trigger — ONLY fires when melee connects / beam lands / wave sweeps!
  _executeBeatImpact(b) {
    const node = this.run.nodes[this.nodeIdx];
    const isBoss = node.node_type === 'BOSS';
    this.beatImpactDone = true;

    // 1) NOW update target HP bars (ghost bar stays behind at old value and glides down!)
    if (Array.isArray(b.ally_hp)) this.visAllyHp = [...b.ally_hp];
    if (Array.isArray(b.enemy_hp)) this.visEnemyHp = [...b.enemy_hp];
    this._updateHud(node, b.san ?? node.san_after ?? 100);
    // Healing raises the bar instantly: keep the ghost from lagging below the new value.
    for (let i = 0; i < this.ghostAllyHp.length; i++) this.ghostAllyHp[i] = Math.max(this.ghostAllyHp[i], this.visAllyHp[i] ?? 0);
    for (let i = 0; i < this.ghostEnemyHp.length; i++) this.ghostEnemyHp[i] = Math.max(this.ghostEnemyHp[i], this.visEnemyHp[i] ?? 0);

    // 2) Apply buffs / shields / heals
    if (b.style === 'buff_feast') {
      for (let i = 0; i < 3; i++) {
        const [ax, ay] = this._allyPos(i);
        this.allyStatus[i].buffed = true;
        this._spawnBurst(ax, ay, '#ffd84d', 18, 120);
      }
      this._spawnFloat(340, 340, `✨ ${b.skill || '战前增益'}`, '#ffe88c', true);
      return;
    }

    const ownPos = (i) => (b.side === 'ally' ? this._allyPos(i) : this._enemyPos(i, isBoss));
    if (b.style === 'team_broadcast') {
      const [ax, ay] = ownPos(b.actor);
      const sh = b.shield || 0;
      if (b.side === 'ally' && sh) this.allyShield[b.actor] = sh;
      this.shockwaves.push({ x: ax, y: ay, r: 16, maxR: 380, col: '#4ef2ff', life: 0.6, maxLife: 0.6 });
      if (sh) this._spawnFloat(ax, ay - 92, `🛡️ 脉冲护盾 +${sh}`, '#58f6ff', true);
    }
    if (b.style === 'team_heal_shield') {
      const [ax, ay] = ownPos(b.actor);
      this.shockwaves.push({ x: ax, y: ay, r: 16, maxR: 300, col: '#6ee7b7', life: 0.7, maxLife: 0.7 });
      if (b.side === 'ally' && b.shield) {
        for (let i = 0; i < 3; i++) if ((this.visAllyHp[i] ?? 0) > 0) this.allyShield[i] = b.shield;
        this._spawnFloat(ax, ay - 92, `🛡️ 全队护盾 +${b.shield}`, '#7dd3fc', true);
      }
    }
    if (Array.isArray(b.heal_targets)) {
      b.heal_targets.forEach((hi, k) => {
        const [hx, hy] = ownPos(hi);
        this._spawnBurst(hx, hy, '#86efac', 14, 90);
        this._spawnFloat(hx + 22, hy - 60, `+${b.heals?.[k] ?? ''}`, '#86efac', false);
      });
    }

    const targets = b.targets || [];
    if (!targets.length) {
      this.hitstop = 0;
      this.shakeAmp = Math.max(this.shakeAmp, 3);
      if (b.status_tag) this._spawnFloat(W / 2, STAGE_Y + 138, b.status_tag, '#e0f2fe', false);
      return;
    }

    // 3) Hitstop (65ms, heavier on ults / screen-wide AoE) + directional screen kick!
    const heavy = b.ult || AOE_STYLES.has(b.style);
    this.hitstop = heavy ? 0.09 : 0.065;
    this.shakeAmp = heavy ? 14 : 8;

    const dmgs = b.dmgs || [];
    const hitPose = b.hit_type || STYLE_HIT[b.style] || 'hit_melee';
    const status = b.status || statusFromStyle(b.style) || {};
    const hitCount = new Map();

    targets.forEach((tIdx, i) => {
      const isEnemyHit = b.side === 'ally';
      const [tx0, ty] = isEnemyHit ? this._enemyPos(tIdx, isBoss) : this._allyPos(tIdx);
      const n = hitCount.get(tIdx) || 0;
      hitCount.set(tIdx, n + 1);
      const tx = tx0 + n * 16;
      const dmg = dmgs[i] ?? dmgs[0] ?? 0;

      // Target-specific hit reaction pose (shield absorbs on allies)
      const shielded = !isEnemyHit && this.allyShield[tIdx] > 0;
      const effectiveHit = shielded ? 'hit_shield' : hitPose;
      const hs = { state: effectiveHit, t: -n * 0.08, dur: 0.55 };
      if (isEnemyHit) this.hitStateEnemy[tIdx] = hs;
      else this.hitStateAlly[tIdx] = hs;
      if (shielded && dmg > 0) this.allyShield[tIdx] = Math.max(0, this.allyShield[tIdx] - dmg);

      // Persistent status icons from the canonical skill
      const stObj = isEnemyHit ? this.enemyStatus[tIdx] : this.allyStatus[tIdx];
      if (stObj) {
        if (status.poison) stObj.poison = (stObj.poison || 0) + status.poison;
        if (status.burn) stObj.burn = (stObj.burn || 0) + status.burn;
        if (status.shock) stObj.shock = true;
        if (status.frozen) stObj.frozen = true;
        if (status.cursed) stObj.cursed = true;
        if (status.silenced) stObj.silenced = true;
        if (status.armor_break) stObj.armor_break = true;
      }

      // Species & attack-style specific IMPACT VFX!
      const st = b.style;
      if (st === 'melee_multi_slash' || st === 'melee_dash' || st === 'melee_backline_dive') {
        const col = hitPose === 'hit_fire' ? '#fb923c' : hitPose === 'hit_void' ? '#c084fc' : hitPose === 'hit_poison' ? '#4ade80' : '#fde047';
        this.slashes.push({ x: tx, y: ty, kind: 'claw', col, life: 0.42, maxLife: 0.42 });
        this._spawnBurst(tx, ty, col, 22, 180);
        if (st === 'melee_multi_slash') this._spawnBurst(tx, ty, '#a855f7', 12, 130);
      } else if (st === 'melee_chomp') {
        this.slashes.push({ x: tx, y: ty, kind: 'chomp', col: hitPose === 'hit_void' ? '#a855f7' : '#f43f5e', life: 0.48, maxLife: 0.48 });
        this._spawnBurst(tx, ty, hitPose === 'hit_void' ? '#c084fc' : '#84cc16', 24, 170);
      } else if (st === 'self_burn_blast' || st === 'aoe_inferno' || st === 'ranged_fireball') {
        this.shockwaves.push({ x: tx, y: ty, r: 10, maxR: 120, col: '#fb923c', life: 0.45, maxLife: 0.45 });
        this._spawnBurst(tx, ty, '#ff6b2b', 28, 210);
        this._spawnBurst(tx, ty, '#fde047', 14, 150);
      } else if (st === 'counter_poison' || st === 'ranged_bind' || st === 'team_heal_shield') {
        this.shockwaves.push({ x: tx, y: ty, r: 8, maxR: 95, col: '#a855f7', life: 0.45, maxLife: 0.45 });
        this._spawnBurst(tx, ty, '#4ade80', 22, 140);
      } else if (st === 'aoe_freeze') {
        this.shockwaves.push({ x: tx, y: ty, r: 10, maxR: 115, col: '#bae6fd', life: 0.5, maxLife: 0.5 });
        this._spawnBurst(tx, ty, '#e0f2fe', 22, 160);
        this._spawnBurst(tx, ty, '#38bdf8', 12, 120);
      } else if (st === 'aoe_void_curse') {
        this.shockwaves.push({ x: tx, y: ty, r: 120, maxR: 10, col: '#a855f7', life: 0.5, maxLife: 0.5 });
        this._spawnBurst(tx, ty, '#7e22ce', 24, 150);
      } else if (st === 'chain_lightning' || st === 'drain_silence') {
        this.shockwaves.push({ x: tx, y: ty, r: 10, maxR: 90, col: '#7dd3fc', life: 0.35, maxLife: 0.35 });
        this._spawnBurst(tx, ty, '#e0f2fe', 16, 170);
      } else {
        const col = b.side === 'ally' ? '#38f2ff' : '#ff3377';
        this.shockwaves.push({ x: tx, y: ty, r: 12, maxR: 130, col, life: 0.42, maxLife: 0.42 });
        this._spawnBurst(tx, ty, col, 24, 190);
      }

      if (dmg > 0) {
        const color = isEnemyHit ? (b.ult ? '#ffe066' : '#fef08a') : '#ff6b81';
        this._spawnFloat(tx, ty - 68 - n * 22, `${b.ult ? '⚡' : ''}-${dmg}`, color, Boolean(b.ult || dmg >= 220));
      }
    });

    if (b.status_tag) {
      this._spawnFloat(W / 2, STAGE_Y + 138, b.status_tag, '#e0f2fe', false);
    }
  }

  _spawnBurst(x, y, color, count = 18, maxSpd = 150) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 35 + Math.random() * maxSpd;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 24,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        size: 3 + Math.random() * 5,
        color,
      });
    }
  }

  _spawnFloat(x, y, text, color = '#ffe88c', big = false) {
    this.floats.push({ x, y, text, color, big, life: 1.5, maxLife: 1.5 });
  }

  _allyPos(i) {
    const pts = [[365, 438], [225, 348], [215, 526]];
    return pts[i] || [260, 440];
  }

  _enemyPos(i, isBoss) {
    if (isBoss) {
      const pts = [[945, 405], [820, 530], [1075, 535]];
      return pts[i] || [940, 430];
    }
    const pts = [[915, 438], [1055, 348], [1065, 526]];
    return pts[i] || [960, 440];
  }

  // Draw any of the 25 species on either side. Painted PNG first (mirrored to face the foe),
  // procedural rig as a seamless fallback while the PNG is loading / missing.
  // side: 'ally' faces RIGHT, 'enemy' faces LEFT. role: 'unit' | 'boss' | 'wild' | 'wild_epic'
  _drawUnit(g, code, side, t, pose = {}, role = 'unit') {
    const k = String(code || '').trim().toUpperCase();
    const entry = SPRITES.get(k);
    const faceLeft = side === 'enemy';
    const state = pose.state || 'idle';
    const box = role === 'boss' ? { w: 320, h: 240, foot: 100 }
      : role === 'wild_epic' ? { w: 250, h: 205, foot: 72 }
        : role === 'wild' ? { w: 215, h: 172, foot: 68 }
          : { w: 172, h: 134, foot: 60 };
    if (entry) {
      g.save();
      if (faceLeft) g.scale(-1, 1); // local forward = +x for the whole rig
      const nativeLeft = !RIGHT_FACING.has(k);
      const { dh } = drawSpriteRig(g, entry, {
        t, state, stateT: pose.stateT, phase: (hashStr(k) % 628) / 100,
        nativeLeft, boxW: box.w, boxH: box.h, footY: box.foot,
      });
      drawStatusFx(g, t, {
        cx: 0, cy: box.foot - dh * 0.5, r: Math.min(box.w, dh) * 0.5,
        shield: pose.shield || 0, hitShield: state === 'hit_shield',
        poison: pose.poison || 0, burn: pose.burn || 0, shock: Boolean(pose.shock) || state === 'hit_cyber',
        frozen: Boolean(pose.frozen) || state === 'hit_ice', cursed: Boolean(pose.cursed), silenced: Boolean(pose.silenced),
        buffed: Boolean(pose.buffed),
      });
      g.restore();
      return;
    }
    // Lightweight placeholder while PNG is decoding (208KB procedural fallback removed)
    drawPlaceholderUnit(g, k, t, { element: pose.element, role });
  }

  // Expedition vehicle: painted sub/skiff PNG with bob + searchlight cone + stealth hex dome,
  // falling back to the procedural vehicle while the PNG is unavailable.
  _drawVehicle(g, kind, t, opts = {}) {
    const isSkiff = kind === 'skiff';
    const entry = SPRITES.get(isSkiff ? 'skiff_explorer' : 'sub_explorer');
    if (!entry) {
      drawPlaceholderVehicle(g, kind, t, opts);
      return;
    }
    const { dw, dh } = fitSprite(entry, isSkiff ? 220 : 240, isSkiff ? 170 : 128);
    const bob = Math.sin(t * 2.2) * 3;
    const tilt = Math.sin(t * 1.6) * 0.035 + (opts.moving ? 0.05 : 0);
    g.save();
    g.translate(0, bob);
    g.rotate(tilt);
    if (opts.searchlight && !isSkiff) {
      const nx = dw * 0.44;
      const ny = dh * 0.08;
      const sweep = Math.sin(t * 0.9) * 0.12;
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.translate(nx, ny);
      g.rotate(sweep);
      const grad = g.createLinearGradient(0, 0, 320, 0);
      grad.addColorStop(0, 'rgba(255, 248, 196, 0.42)');
      grad.addColorStop(0.5, 'rgba(186, 230, 253, 0.16)');
      grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, -6);
      g.lineTo(320, -92);
      g.lineTo(320, 92);
      g.lineTo(0, 6);
      g.closePath();
      g.fill();
      g.fillStyle = 'rgba(255, 255, 230, 0.9)';
      g.beginPath(); g.arc(0, 0, 5, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    const stealthAlpha = opts.stealth ? 0.5 + Math.sin(t * 6) * 0.08 : 1;
    const { sx, sy, sw, sh } = entry.crop;
    g.save();
    g.globalAlpha *= stealthAlpha;
    g.drawImage(entry.img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    g.restore();
    if (opts.stealth) hexDome(g, 0, 0, dw * 0.62, dh * 0.82, t, '56, 242, 255', 1.1);
    g.restore();
  }

  update(rawDt) {
    // Boat always glides smoothly to clicked target node even when paused!
    this.boatX = lerp(this.boatX, this.boatTargetX, Math.min(1, rawDt * 9));

    // TRUE PAUSE: when paused, freeze simulation timeline completely so user can inspect any frame!
    if (!this.playing) return;

    // Hitstop freeze frames on heavy impact!
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - rawDt);
      this.shakeX = (Math.random() - 0.5) * this.shakeAmp;
      this.shakeY = (Math.random() - 0.5) * this.shakeAmp;
      return;
    }

    const dt = rawDt * this.speed;
    this.simTime += dt;
    this.sceneTime += dt;

    if (this.shakeAmp > 0) {
      this.shakeAmp = Math.max(0, this.shakeAmp - rawDt * 42);
      this.shakeX = (Math.random() - 0.5) * this.shakeAmp;
      this.shakeY = (Math.random() - 0.5) * this.shakeAmp;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    // Smooth fighting-game white damage ghost bar glide!
    for (let i = 0; i < this.ghostAllyHp.length; i++) {
      this.ghostAllyHp[i] = lerp(this.ghostAllyHp[i], this.visAllyHp[i] ?? 0, Math.min(1, rawDt * 4.5));
    }
    for (let i = 0; i < this.ghostEnemyHp.length; i++) {
      this.ghostEnemyHp[i] = lerp(this.ghostEnemyHp[i], this.visEnemyHp[i] ?? 0, Math.min(1, rawDt * 4.5));
    }

    // Update hit reaction timers
    for (let i = 0; i < 3; i++) {
      if (this.hitStateAlly[i]) {
        this.hitStateAlly[i].t += dt;
        if (this.hitStateAlly[i].t >= this.hitStateAlly[i].dur) this.hitStateAlly[i] = null;
      }
      if (this.hitStateEnemy[i]) {
        this.hitStateEnemy[i].t += dt;
        if (this.hitStateEnemy[i].t >= this.hitStateEnemy[i].dur) this.hitStateEnemy[i] = null;
      }
    }

    // Update VFX pools
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 120 * dt; p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      sw.r = lerp(sw.maxR, 14, clamp(sw.life / sw.maxLife, 0, 1));
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.y -= 38 * dt; f.life -= dt;
      if (f.life <= 0) this.floats.splice(i, 1);
    }
    if (this.skillBanner) {
      this.skillBanner.life -= dt;
      if (this.skillBanner.life <= 0) this.skillBanner = null;
    }

    const node = this.run?.nodes?.[this.nodeIdx];
    if (!node) return;

    // Non-combat scene midpoint FX & SAN update (ONLY when dodge/event triggers!)
    if (!this._triggeredNodeFx && this.sceneTime >= 1.1) {
      this._triggeredNodeFx = true;
      this._updateHud(node, node.san_after ?? node.san_before ?? 100);
      if (node.action === 'bypass') {
        this._spawnFloat(640, 505, '💨 光学隐身绕怪成功 · SAN -10 · 全员满血！', '#58f6ff', true);
        this._spawnBurst(640, 540, '#58f6ff', 22, 140);
      } else if (node.action === 'event_crystal') {
        this._spawnFloat(840, 360, '💎 捞获【水之同调结晶 ×1】！！', '#6ef0ff', true);
        this._spawnBurst(840, 420, '#6ef0ff', 32, 180);
      } else if (node.action === 'event_win') {
        this._spawnFloat(840, 365, node.event?.reward_badge || '⚡ 攻防 +12%！', '#ffe066', true);
        this._spawnBurst(840, 425, '#ffe066', 26, 170);
      } else if (node.action === 'capture_win') {
        this._spawnFloat(850, 360, '🎉 鲸笛一发入魂收服成功！', '#ffe066', true);
        this._spawnBurst(850, 430, '#ffe066', 32, 190);
      } else if (node.action === 'skip' && node.wild) {
        this._spawnFloat(410, 420, node.wild.rarity === 'EPIC' ? '🔥 史诗巨鲸！记坐标下次带笛来抓！' : '👋 留笛跳过，继续下潜', '#e2f4ff', false);
      }
    }

    // Strict Multi-Phase Combat Choreography Timeline!
    if (this._activeBeats && this._activeBeats.length) {
      const b = this._activeBeats[this.beatIdx];
      this.beatTime += dt;

      // Self-burn visual telegraph on Iron Furnace windup (before blast!)
      if (b.style === 'self_burn_blast' && !this.beatSelfBurnDone && this.beatTime >= 0.25) {
        this.beatSelfBurnDone = true;
        const [ex, ey] = this._enemyPos(b.actor, node.node_type === 'BOSS');
        if (b.self_dmg && this.visEnemyHp[b.actor] != null) {
          this.visEnemyHp[b.actor] = Math.max(1, this.visEnemyHp[b.actor] - b.self_dmg);
        }
        this._spawnBurst(ex, ey, '#ff9d2e', 18, 120);
        this._spawnFloat(ex, ey - 70, `🔥 沸腾燃血 -${b.self_dmg || 65}`, '#fb923c', false);
      }

      const impactTime = b.style === 'buff_feast' ? 0.35 : SUPPORT_STYLES.has(b.style) && !(b.targets || []).length ? 0.55 : b.style === 'melee_backline_dive' ? 0.72 : 0.68;
      if (!this.beatImpactDone && this.beatTime >= impactTime) {
        this._executeBeatImpact(b);
      }

      const beatDuration = b.style === 'buff_feast' ? 1.7 : 2.15;
      if (this.beatTime >= beatDuration) {
        if (this.beatIdx < this._activeBeats.length - 1) {
          this._startBeat(this.beatIdx + 1, true);
        } else if (this.nodeIdx < this.run.nodes.length - 1) {
          this.jumpNode(this.nodeIdx + 1, true);
        } else {
          // End of replay — pause cleanly at the dramatic climax so user can inspect!
          this.playing = false;
          this._syncPlayBtn();
        }
      }
    } else if (!this.isLive && this.sceneTime >= 2.85) {
      if (this.nodeIdx < this.run.nodes.length - 1) {
        this.jumpNode(this.nodeIdx + 1, true);
      } else {
        this.playing = false;
        this._syncPlayBtn();
      }
    }
  }

  render() {
    const g = this.ctx;
    const t = this.simTime;
    g.save();
    g.clearRect(0, 0, W, H);
    g.translate(Math.round(this.shakeX), Math.round(this.shakeY));

    this._drawTopTowerMap(g, t);
    this._drawWoodDivider(g);
    this._drawMainStage(g, t);
    this._drawGlobalVfx(g);

    g.restore();
  }

  // 🗺️ ULTRA-CRISP HD TOP TOWER MAP (1280x166 — razor-sharp 13-15px labels!)
  _drawTopTowerMap(g, t) {
    const tier = this.run?.tier || 3;
    const sky = g.createLinearGradient(0, 0, 0, MAP_H);
    if (tier === 1) {
      sky.addColorStop(0, '#0d3b66');
      sky.addColorStop(1, '#1a6b8f');
    } else {
      sky.addColorStop(0, '#0a1229');
      sky.addColorStop(0.55, '#132245');
      sky.addColorStop(1, '#1b2e59');
    }
    g.fillStyle = sky;
    g.fillRect(0, 0, W, MAP_H);

    // Subtle ocean wave bands
    g.strokeStyle = 'rgba(125, 211, 252, 0.14)';
    g.lineWidth = 2;
    for (let row = 0; row < 3; row++) {
      const wy = 46 + row * 40;
      g.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const y = wy + Math.sin(x * 0.025 + t * 1.8 + row) * 3;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }

    const nodes = this.run?.nodes || [];
    const total = Math.max(nodes.length, this.run?.total_nodes || 12);
    const mainY = 74;
    const forkY = 136;

    // Guide dotted line
    g.strokeStyle = 'rgba(148, 197, 255, 0.28)';
    g.lineWidth = 3;
    g.setLineDash([7, 7]);
    g.beginPath();
    g.moveTo(this._nodeX(0, total), mainY);
    g.lineTo(this._nodeX(total - 1, total), mainY);
    g.stroke();
    g.setLineDash([]);

    // Active progress line + readable ghost unchosen forks
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const x1 = this._nodeX(i, total);
      if (i < nodes.length - 1) {
        const x2 = this._nodeX(i + 1, total);
        g.strokeStyle = i < this.nodeIdx ? '#38f2ff' : 'rgba(148, 197, 255, 0.42)';
        g.lineWidth = i < this.nodeIdx ? 4.5 : 2.5;
        g.beginPath();
        g.moveTo(x1, mainY);
        g.lineTo(x2, mainY);
        g.stroke();
      }
      const unchosen = (n.branches || []).find((b) => !b.chosen);
      if (unchosen && i < total - 1) {
        const gx = this._nodeX(i + 1, total);
        g.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        g.lineWidth = 2;
        g.setLineDash([5, 5]);
        g.beginPath();
        g.moveTo(x1, mainY + 14);
        g.quadraticCurveTo((x1 + gx) / 2, forkY, gx, forkY);
        g.stroke();
        g.setLineDash([]);

        const um = NODE_META[unchosen.node_type] || NODE_META.COMBAT;
        roundRectPath(g, gx - 34, forkY - 11, 68, 22, 6);
        g.fillStyle = 'rgba(15, 23, 42, 0.88)';
        g.fill();
        g.strokeStyle = 'rgba(148, 163, 184, 0.55)';
        g.lineWidth = 1.5;
        g.stroke();
        g.font = `700 11.5px ${FONT_UI}`;
        g.textAlign = 'center';
        g.fillStyle = '#cbd5e1';
        g.fillText(`未选:${um.label}`, gx, forkY + 4);
      }
    }

    // Crisp High-DPI Node Medallions & Readable Labels!
    for (let i = 0; i < total; i++) {
      const n = nodes[i];
      const cx = this._nodeX(i, total);
      const isCur = i === this.nodeIdx;
      const isPast = i < this.nodeIdx;
      const nt = n ? n.node_type : (i === total - 1 ? 'BOSS' : 'COMBAT');
      const m = NODE_META[nt] || NODE_META.COMBAT;
      const r = nt === 'BOSS' ? 23 : 19;

      if (isCur) {
        const pr = r + 5 + Math.sin(t * 5) * 2.5;
        g.beginPath();
        g.arc(cx, mainY, pr, 0, Math.PI * 2);
        g.strokeStyle = '#ffe066';
        g.lineWidth = 3;
        g.stroke();
      }

      g.beginPath();
      g.arc(cx, mainY, r, 0, Math.PI * 2);
      g.fillStyle = isCur ? m.col : isPast ? '#1e3a66' : m.bg;
      g.fill();
      g.strokeStyle = isCur ? '#ffffff' : m.col;
      g.lineWidth = isCur ? 3 : 2;
      g.stroke();

      // Clear inside badge icon/number
      g.font = `800 ${nt === 'BOSS' ? 14 : 13}px ${FONT_UI}`;
      g.textAlign = 'center';
      g.fillStyle = isCur ? '#111827' : '#f8fafc';
      const innerText = n?.action === 'bypass' ? '绕' : nt === 'BOSS' ? '王' : `${i + 1}`;
      g.fillText(innerText, cx, mainY + 5);

      // High-contrast crisp label pill directly below node!
      const lbl = n ? `N${i + 1} ${n.short || m.label}` : `N${i + 1}`;
      g.font = `700 12.5px ${FONT_UI}`;
      const lw = Math.max(54, g.measureText(lbl).width + 12);
      roundRectPath(g, cx - lw / 2, mainY + r + 5, lw, 20, 5);
      g.fillStyle = isCur ? 'rgba(255, 224, 102, 0.96)' : 'rgba(10, 18, 38, 0.88)';
      g.fill();
      g.fillStyle = isCur ? '#1e1307' : '#e2e8f0';
      g.fillText(lbl, cx, mainY + r + 19);
    }

    // Lore-accurate mini vehicle cruising above current node!
    const vKind = tier === 1 ? 'skiff' : 'submarine';
    g.save();
    g.translate(this.boatX, mainY - 38 + Math.sin(t * 4) * 3);
    g.scale(0.42, 0.42);
    this._drawVehicle(g, vKind, t, { searchlight: false });
    g.restore();
  }

  _drawWoodDivider(g) {
    g.fillStyle = '#2d1e14';
    g.fillRect(0, MAP_H, W, 8);
    g.fillStyle = '#b97a41';
    g.fillRect(0, MAP_H + 2, W, 4);
    g.fillStyle = '#f4c53c';
    for (let x = 24; x < W; x += 64) g.fillRect(x, MAP_H + 3, 6, 2);
  }

  _drawMainStage(g, t) {
    const node = this.run?.nodes?.[this.nodeIdx];
    const tier = this.run?.tier || 3;
    const theme = resolveSceneTheme(tier, node || { node_type: 'COMBAT' });

    g.save();
    g.beginPath();
    g.rect(0, STAGE_Y, W, STAGE_H);
    g.clip();

    drawSceneBackdrop(g, 0, STAGE_Y, W, STAGE_H, theme, t);

    // Subtle scene location tag top-left of stage!
    if (node) {
      const locTitle = `${this.run?.zone_name || '远洋深渊'} · ${node.label || `第${node.num}层`}`;
      g.font = `800 14px ${FONT_UI}`;
      const tw = g.measureText(locTitle).width + 24;
      roundRectPath(g, 18, STAGE_Y + 14, tw, 30, 8);
      g.fillStyle = 'rgba(10, 16, 34, 0.78)';
      g.fill();
      g.strokeStyle = 'rgba(148, 197, 255, 0.45)';
      g.lineWidth = 1.5;
      g.stroke();
      g.textAlign = 'left';
      g.fillStyle = '#f8fafc';
      g.fillText(locTitle, 30, STAGE_Y + 34);

      if (node.action === 'bypass') this._drawBypassScene(g, node, tier, t);
      else if (node.node_type === 'WILD') this._drawWildScene(g, node, tier, t);
      else if (node.node_type === 'EVENT') this._drawEventScene(g, node, tier, t);
      else if (node.node_type === 'REST') this._drawRestScene(g, node, tier, t);
      else this._drawBattleScene(g, node, t);
    }

    g.restore();
  }

  // 💨 Submarine Stealth Bypass Scene (T2/T3 Submarine dives below monster sonar cones!)
  _drawBypassScene(g, node, tier, t) {
    const p = easeInOutQuad(this.sceneTime / 2.35);
    const enemies = node.enemies || [];
    const vKind = tier === 1 ? 'skiff' : 'submarine';

    // 3 patrolling HD monsters overhead with sweeping red sonar cones
    enemies.slice(0, 3).forEach((e, i) => {
      const ex = 490 + i * 245;
      const ey = 320 + Math.sin(t * 2.5 + i * 1.4) * 14;

      // Red patrol alert cone
      g.fillStyle = 'rgba(244, 63, 94, 0.16)';
      g.beginPath();
      g.moveTo(ex - 35, ey + 15);
      g.lineTo(ex - 165, ey + 92);
      g.lineTo(ex - 130, ey - 18);
      g.closePath();
      g.fill();

      g.save();
      g.translate(ex, ey);
      g.scale(0.95, 0.95);
      this._drawUnit(g, e.species_code, 'enemy', t + i, { state: 'idle' });
      g.restore();
      this._drawLabelBadge(g, ex, ey - 104, `${e.name} ★${e.star || 1} Lv.${e.level || '?'}`, '#fecaca', '#450a1e');
    });

    // Our deep-sea vessel cloaks in a cyan stealth dome & glides along the abyss floor!
    const bx = lerp(130, 1120, p);
    const by = 545 + Math.sin(p * Math.PI) * 32;

    g.strokeStyle = 'rgba(56, 242, 255, 0.5)';
    g.lineWidth = 3;
    g.setLineDash([10, 8]);
    g.beginPath();
    g.moveTo(110, 545);
    g.lineTo(bx, by);
    g.stroke();
    g.setLineDash([]);

    g.save();
    g.translate(bx, by);
    g.scale(1.18, 1.18);
    this._drawVehicle(g, vKind, t, { stealth: true, searchlight: false, moving: true });
    g.restore();

    this._drawLabelBadge(g, bx, by + 76, `💨 ${this._crewName()} 的${this._shipName(tier)} · ${tier === 1 ? '贴浪静默绕行' : '光学隐身绕行'} (-10 SAN)`, '#a5f3fc', '#082f49');
  }

  // 🐾 Lore-Matched Wild Habitat Scene!
  _drawWildScene(g, node, tier, t) {
    const w = node.wild || { species_code: 'W03_CRAB', name: '野生生物', rarity: 'RARE', whale_rate: 65, golden_rate: 90 };
    const vKind = tier === 1 ? 'skiff' : 'submarine';
    const p = easeOutCubic(this.sceneTime / 1.25);
    const bx = lerp(140, 355, p);
    const by = 465 + Math.sin(t * 3) * 8;

    g.save();
    g.translate(bx, by);
    g.scale(1.22, 1.22);
    this._drawVehicle(g, vKind, t, { searchlight: tier >= 2 });
    g.restore();

    const isEpic = ['EPIC', 'MYTHIC'].includes(String(w.rarity).toUpperCase());
    const wx = 865 + Math.cos(t * 2) * 16;
    const wy = 445 + Math.sin(t * 2.8) * 14;

    if (isEpic) {
      g.strokeStyle = 'rgba(255, 212, 71, 0.6)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(wx, wy, 108 + Math.sin(t * 4) * 6, 0, Math.PI * 2);
      g.stroke();
    }

    g.save();
    g.translate(wx, wy);
    this._drawUnit(g, w.species_code, 'enemy', t, { state: 'idle' }, isEpic ? 'wild_epic' : 'wild');
    g.restore();

    this._drawLabelBadge(g, wx, wy - (isEpic ? 142 : 120), `${isEpic ? '★ 史诗 ' : '野生 '}${w.name}`, isEpic ? '#fef08a' : '#86efac', isEpic ? '#451a03' : '#052e16');
    this._drawLabelBadge(g, wx - 76, wy + 106, `🔔 鲸铃 ${w.whale_rate}%`, '#bae6fd', '#082f49');
    this._drawLabelBadge(g, wx + 76, wy + 106, `🎺 精制笛 ${w.golden_rate}%`, '#fef08a', '#422006');

    if (node.action === 'capture_win' || node.action === 'capture_miss') {
      const lp = clamp((this.sceneTime - 0.3) / 0.75, 0, 1);
      const lx = lerp(bx + 60, wx, lp);
      const ly = lerp(by - 20, wy, lp) - Math.sin(lp * Math.PI) * 120;
      drawEventProp(g, 'lure_gold', lx, ly, t);
    }
  }

  // ✨ Whale-Stomach Shipwreck / Glowing Digestion Sac Event Scene!
  _drawEventScene(g, node, tier, t) {
    const vKind = tier === 1 ? 'skiff' : 'submarine';
    const p = easeOutCubic(this.sceneTime / 1.15);
    const bx = lerp(140, 365, p);
    const by = 475 + Math.sin(t * 3.2) * 7;

    g.save();
    g.translate(bx, by);
    g.scale(1.22, 1.22);
    this._drawVehicle(g, vKind, t, { searchlight: true });
    g.restore();

    const kind = node.event?.kind === 'sac' ? 'sac' : 'wreck';
    const px = 855, py = 460;
    const propPhase = this.sceneTime >= 1.1 ? (kind === 'sac' ? 'collected' : 'win') : 'idle';
    drawEventProp(g, kind, px, py, t, propPhase);
    this._drawLabelBadge(g, px, py - 125, `✨ ${node.event?.title || '鲸腹奇遇'} (成功概率 ${node.event?.prob || 60}%)`, '#f3e8ff', '#2e1065');

    if (this.sceneTime < 1.1) {
      const bounce = Math.abs(Math.sin(t * 11)) * 34;
      roundRectPath(g, 588, 365 - bounce, 56, 56, 10);
      g.fillStyle = '#fffbeb';
      g.fill();
      g.strokeStyle = '#3b2a1e';
      g.lineWidth = 3;
      g.stroke();
      g.font = `700 32px ${FONT_UI}`;
      g.textAlign = 'center';
      g.fillStyle = '#1e1b4b';
      g.fillText('🎲', 616, 405 - bounce);
    } else if (node.action === 'event_crystal') {
      const fp = easeInOutQuad((this.sceneTime - 1.1) / 1.0);
      const cx = lerp(px, bx + 20, fp);
      const cy = lerp(py - 25, by - 45, fp) - Math.sin(fp * Math.PI) * 105;
      drawEventProp(g, 'crystal', cx, cy, t);
    }
  }

  _drawRestScene(g, node, tier, t) {
    const vKind = tier === 1 ? 'skiff' : 'submarine';
    drawEventProp(g, 'rest', 840, 485, t);
    g.save();
    g.translate(360, 465 + Math.sin(t * 2.5) * 6);
    g.scale(1.2, 1.2);
    this._drawVehicle(g, vKind, t, { searchlight: false });
    g.restore();
    this._drawLabelBadge(g, 840, 355, '🏝️ 漂流休整沙洲 · 恢复生命与理智', '#bae6fd', '#082f49');
  }

  // ⚔️ FULL HD 3v3 CANONICAL RPG BATTLE ARENA (Strict Hit-On-Impact + Melee/Ranged/Support!)
  _drawBattleScene(g, node, t) {
    const squad = this.run?.squad || [];
    const enemies = node.enemies || [];
    const isBoss = node.node_type === 'BOSS';
    const b = this._activeBeats?.[this.beatIdx] || null;

    // 1) Colossal Boss HP Bar Banner (uses strictly impact-gated visEnemyHp & ghostEnemyHp!)
    if (isBoss && enemies[0]) {
      const b0 = enemies[0];
      const cur = Math.round(this.visEnemyHp[0] ?? b0.max_hp);
      const ghost = Math.round(this.ghostEnemyHp[0] ?? cur);
      const pct = clamp(cur / Math.max(1, b0.max_hp), 0, 1);
      const gPct = clamp(ghost / Math.max(1, b0.max_hp), 0, 1);

      const bx = 340, by = STAGE_Y + 14, bw = 600, bh = 50;
      roundRectPath(g, bx, by, bw, bh, 10);
      g.fillStyle = 'rgba(15, 8, 28, 0.88)';
      g.fill();
      g.strokeStyle = pct <= 0.15 ? '#ffe066' : '#f43f5e';
      g.lineWidth = 2.5;
      g.stroke();

      g.font = `800 15px ${FONT_UI}`;
      g.textAlign = 'left';
      g.fillStyle = '#ffe4e6';
      g.fillText(`👑 ${b0.name}  ★${b0.star || 2} Lv.${b0.level || 19} · ${b0.role || '神话终极Boss'}`, bx + 16, by + 22);

      g.textAlign = 'right';
      g.fillStyle = pct <= 0.15 ? '#ffe066' : '#ffffff';
      g.fillText(`${cur} / ${b0.max_hp} HP (${Math.round(pct * 100)}%)`, bx + bw - 16, by + 22);

      // Fighting-game ghost HP track + smooth fill
      roundRectPath(g, bx + 16, by + 30, bw - 32, 12, 5);
      g.fillStyle = '#361124';
      g.fill();
      if (gPct > pct) {
        roundRectPath(g, bx + 16, by + 30, Math.round((bw - 32) * gPct), 12, 5);
        g.fillStyle = '#fff5f5';
        g.fill();
      }
      if (pct > 0) {
        roundRectPath(g, bx + 16, by + 30, Math.max(6, Math.round((bw - 32) * pct)), 12, 5);
        const grad = g.createLinearGradient(bx + 16, 0, bx + bw - 16, 0);
        grad.addColorStop(0, '#e11d48');
        grad.addColorStop(1, pct <= 0.15 ? '#fbbf24' : '#fb7185');
        g.fillStyle = grad;
        g.fill();
      }
    }

    // 2) Compute active melee-dash attacker position (physically runs across the arena!)
    const isMelee = b && MELEE_STYLES.has(b.style);
    const isDive = b && b.style === 'melee_backline_dive';
    const getDynamicOffset = (side, idx) => {
      if (!b || b.side !== side || b.actor !== idx) return { dx: 0, dy: 0, pose: 'idle', afterimages: [] };
      const bt = this.beatTime;
      if (bt < 0.28) return { dx: side === 'ally' ? -18 : 18, dy: 0, pose: 'windup', afterimages: [] };
      if (!isMelee) {
        const recoil = bt >= 0.28 && bt < 0.72 ? (side === 'ally' ? -16 : 16) : 0;
        const lift = SUPPORT_STYLES.has(b.style) && bt < 1.0 ? -Math.sin(clamp((bt - 0.28) / 0.72, 0, 1) * Math.PI) * 26 : 0;
        return { dx: recoil, dy: lift, pose: bt < 0.78 ? 'attack' : 'idle', afterimages: [] };
      }
      // Melee choreography: dash into the target's face -> impact -> leap back home.
      // Backline dive arcs UNDER the front line to strike the rear target.
      const [sx, sy] = side === 'ally' ? this._allyPos(idx) : this._enemyPos(idx, isBoss);
      const t0 = (b.targets || [0])[0];
      const [tx, ty] = side === 'ally' ? this._enemyPos(t0, isBoss) : this._allyPos(t0);
      const stopX = side === 'ally' ? tx - 115 : tx + 115;
      const stopY = ty;
      const arc = isDive ? -46 : 34; // negative = dips below
      const hitT = isDive ? 0.72 : 0.68;
      const afterimages = [];
      if (bt < hitT) {
        const k = easeOutCubic((bt - 0.28) / (hitT - 0.32));
        const curDx = (stopX - sx) * k;
        const curDy = (stopY - sy) * k - Math.sin(k * Math.PI) * arc;
        for (let a = 1; a <= 3; a++) {
          const ka = Math.max(0, k - a * 0.11);
          afterimages.push({ dx: (stopX - sx) * ka, dy: (stopY - sy) * ka - Math.sin(ka * Math.PI) * arc, alpha: 0.32 - a * 0.08 });
        }
        return { dx: curDx, dy: curDy, pose: 'attack', afterimages };
      } else if (bt < 1.0) {
        return { dx: stopX - sx, dy: stopY - sy, pose: 'attack', afterimages: [] };
      } else if (bt < 1.48) {
        const rk = easeInOutQuad((bt - 1.0) / 0.48);
        return { dx: (stopX - sx) * (1 - rk), dy: (stopY - sy) * (1 - rk) - Math.sin(rk * Math.PI) * 44, pose: 'idle', afterimages: [] };
      }
      return { dx: 0, dy: 0, pose: 'idle', afterimages: [] };
    };

    // 3) Draw Allies (Left side — always facing RIGHT)
    squad.slice(0, 3).forEach((s, i) => {
      const [bx, by] = this._allyPos(i);
      const hp = Math.round(this.visAllyHp[i] ?? s.max_hp);
      const ghost = Math.round(this.ghostAllyHp[i] ?? hp);
      const dyn = getDynamicOffset('ally', i);
      const hit = this.hitStateAlly[i];
      const poseState = hp <= 0 ? 'ko' : (hit ? hit.state : dyn.pose);

      for (const ai of dyn.afterimages) {
        g.save();
        g.globalAlpha = ai.alpha;
        g.translate(bx + ai.dx, by + ai.dy);
        this._drawUnit(g, s.species_code, 'ally', t, { state: 'attack', element: s.element });
        g.restore();
      }

      g.fillStyle = 'rgba(0, 0, 0, 0.38)';
      g.beginPath();
      g.ellipse(bx + dyn.dx, by + 58, 52, 12, 0, 0, Math.PI * 2);
      g.fill();

      g.save();
      g.translate(bx + dyn.dx, by + dyn.dy);
      this._drawUnit(g, s.species_code, 'ally', t + i * 0.7, {
        state: poseState,
        stateT: hit ? clamp(hit.t / hit.dur, 0, 1) : 0.5,
        shield: this.allyShield[i] || 0,
        element: s.element,
        ...(this.allyStatus[i] || {}),
      });
      g.restore();

      this._drawUnitPlate(g, bx, by + 76, `${s.name} Lv.${s.level || '?'}`, hp, ghost, s.max_hp || 700, '#34d399', this.allyShield[i], this.allyStatus[i]);
    });

    // 4) Draw Enemies (Right side — always facing LEFT; Boss drawn at majestic scale!)
    enemies.slice(0, 3).forEach((e, i) => {
      const [ex, ey] = this._enemyPos(i, isBoss);
      const hp = Math.round(this.visEnemyHp[i] ?? e.max_hp);
      const ghost = Math.round(this.ghostEnemyHp[i] ?? hp);
      const dyn = getDynamicOffset('enemy', i);
      const hit = this.hitStateEnemy[i];
      const poseState = hp <= 0 ? 'ko' : (hit ? hit.state : dyn.pose);
      const isMainBoss = isBoss && i === 0;
      const role = isMainBoss ? 'boss' : 'unit';

      for (const ai of dyn.afterimages) {
        g.save();
        g.globalAlpha = ai.alpha;
        g.translate(ex + ai.dx, ey + ai.dy);
        this._drawUnit(g, e.species_code, 'enemy', t, { state: 'attack', element: e.element, hpRatio: hp / Math.max(1, e.max_hp) }, role);
        g.restore();
      }

      g.fillStyle = 'rgba(0, 0, 0, 0.42)';
      g.beginPath();
      g.ellipse(ex + dyn.dx, ey + (isMainBoss ? 92 : 58), isMainBoss ? 105 : 54, isMainBoss ? 18 : 12, 0, 0, Math.PI * 2);
      g.fill();

      g.save();
      g.translate(ex + dyn.dx, ey + dyn.dy);
      this._drawUnit(g, e.species_code, 'enemy', t + i * 0.9, {
        state: poseState,
        stateT: hit ? clamp(hit.t / hit.dur, 0, 1) : 0.5,
        hpRatio: clamp(hp / Math.max(1, e.max_hp || 700), 0, 1),
        element: e.element,
        ...(this.enemyStatus[i] || {}),
      }, role);
      g.restore();

      if (!isMainBoss) {
        this._drawUnitPlate(g, ex, ey + 74, `${e.name} Lv.${e.level || '?'}`, hp, ghost, e.max_hp || 700, '#fb7185', 0, this.enemyStatus[i]);
      }
    });

    // 5) Travel-phase VFX: beams, bolts, projectiles, steam torrents, AoE sweeps, spores, heals!
    if (b && this.beatTime >= 0.28 && this.beatTime <= 0.78) {
      const k = clamp((this.beatTime - 0.28) / 0.40, 0, 1);
      const fromAlly = b.side === 'ally';
      const dir = fromAlly ? 1 : -1;
      const [x0, y0] = fromAlly ? this._allyPos(b.actor) : this._enemyPos(b.actor, isBoss);
      const targets = b.targets || [];
      const tPos = (ti) => (fromAlly ? this._enemyPos(ti, isBoss) : this._allyPos(ti));
      const ownPos = (ti) => (fromAlly ? this._allyPos(ti) : this._enemyPos(ti, isBoss));
      const [x1, y1] = tPos(targets[0] ?? 0);

      if (b.style === 'aoe_matrix' || b.style === 'aoe_inferno') {
        // Full-screen sweep from the caster's side
        const sweepX = fromAlly ? lerp(0, W, k) : lerp(W, 0, k);
        const inferno = b.style === 'aoe_inferno';
        g.fillStyle = inferno ? 'rgba(255, 98, 36, 0.16)' : 'rgba(255, 45, 115, 0.14)';
        if (fromAlly) g.fillRect(0, STAGE_Y, sweepX, STAGE_H);
        else g.fillRect(sweepX, STAGE_Y, W - sweepX, STAGE_H);
        g.strokeStyle = inferno ? '#fdba74' : '#38f2ff';
        g.lineWidth = 4;
        g.beginPath(); g.moveTo(sweepX, STAGE_Y); g.lineTo(sweepX, H); g.stroke();
        g.strokeStyle = inferno ? 'rgba(253, 186, 116, 0.25)' : 'rgba(56, 242, 255, 0.22)';
        g.lineWidth = 1.5;
        for (let gy = STAGE_Y + 30; gy < H; gy += 36) {
          const wob = inferno ? Math.sin(gy * 0.05 + t * 8) * 10 : 0;
          g.beginPath();
          if (fromAlly) { g.moveTo(0, gy); g.lineTo(sweepX + wob, gy); } else { g.moveTo(sweepX + wob, gy); g.lineTo(W, gy); }
          g.stroke();
        }
      } else if (b.style === 'aoe_freeze') {
        // Expanding polar flash ring with ice shards
        const r = lerp(40, 860, k);
        g.save();
        g.beginPath(); g.rect(0, STAGE_Y, W, STAGE_H); g.clip();
        g.strokeStyle = 'rgba(224, 242, 254, 0.85)';
        g.lineWidth = 7 * (1 - k) + 2;
        g.beginPath(); g.arc(x0, y0, r, 0, Math.PI * 2); g.stroke();
        g.fillStyle = `rgba(186, 230, 253, ${0.18 * (1 - k * 0.5)})`;
        g.beginPath(); g.arc(x0, y0, r, 0, Math.PI * 2); g.fill();
        for (let s = 0; s < 14; s++) {
          const a = (s / 14) * Math.PI * 2;
          const px = x0 + Math.cos(a) * r * 0.92;
          const py = y0 + Math.sin(a) * r * 0.92;
          g.fillStyle = '#e0f2fe';
          g.beginPath(); g.moveTo(px, py - 9); g.lineTo(px + 4, py); g.lineTo(px, py + 9); g.lineTo(px - 4, py); g.closePath(); g.fill();
        }
        g.restore();
      } else if (b.style === 'aoe_void_curse') {
        g.fillStyle = `rgba(30, 0, 50, ${0.28 * Math.sin(k * Math.PI)})`;
        g.fillRect(0, STAGE_Y, W, STAGE_H);
        for (const ti of new Set(targets)) {
          const [tx, ty] = tPos(ti);
          for (let ring = 0; ring < 3; ring++) {
            const rr = lerp(140, 18, (k + ring * 0.22) % 1);
            g.strokeStyle = `rgba(192, 132, 252, ${0.75 - ring * 0.2})`;
            g.lineWidth = 3;
            g.beginPath(); g.ellipse(tx, ty, rr, rr * 0.55, t * 2 + ring, 0, Math.PI * 2); g.stroke();
          }
        }
      } else if (b.style === 'self_burn_blast') {
        // Superheated steam & flame torrent cone
        const curX = lerp(x0 + 40 * dir, x1, k);
        const curY = lerp(y0, y1, k);
        const grad = g.createLinearGradient(x0, y0, curX, curY);
        grad.addColorStop(0, 'rgba(255, 248, 196, 0.95)');
        grad.addColorStop(0.45, 'rgba(255, 115, 36, 0.85)');
        grad.addColorStop(1, 'rgba(239, 68, 68, 0.15)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(x0 + 30 * dir, y0 - 12);
        g.lineTo(curX, curY - 46 * k);
        g.lineTo(curX, curY + 46 * k);
        g.lineTo(x0 + 30 * dir, y0 + 12);
        g.closePath();
        g.fill();
      } else if (b.style === 'chain_lightning') {
        // Bolt hops actor -> t0 -> t1 -> t2 progressively
        const pts = [[x0, y0], ...targets.map((ti, n) => { const [px, py] = tPos(ti); return [px + n * 16, py]; })];
        const segs = pts.length - 1;
        const prog = k * segs;
        for (let sIdx = 0; sIdx < segs; sIdx++) {
          const local = clamp(prog - sIdx, 0, 1);
          if (local <= 0) break;
          const [ax, ay] = pts[sIdx];
          const [bx2, by2] = pts[sIdx + 1];
          this._drawBolt(g, ax, ay, lerp(ax, bx2, local), lerp(ay, by2, local), Math.floor(t * 30) + sIdx * 7, '#7dd3fc');
        }
      } else if (b.style === 'drain_silence') {
        for (const ti of new Set(targets)) {
          const [tx, ty] = tPos(ti);
          g.strokeStyle = 'rgba(165, 243, 252, 0.55)';
          g.lineWidth = 3;
          g.setLineDash([10, 8]);
          g.lineDashOffset = -t * 120;
          g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + tx) / 2, Math.min(y0, ty) - 90, tx, ty); g.stroke();
          g.setLineDash([]);
          // Energy orbs flowing back to the caster
          for (let o = 0; o < 4; o++) {
            const u = 1 - ((k + o * 0.25) % 1);
            const ox = (1 - u) * (1 - u) * tx + 2 * (1 - u) * u * ((x0 + tx) / 2) + u * u * x0;
            const oy = (1 - u) * (1 - u) * ty + 2 * (1 - u) * u * (Math.min(y0, ty) - 90) + u * u * y0;
            g.fillStyle = '#e0f2fe';
            g.beginPath(); g.arc(ox, oy, 5, 0, Math.PI * 2); g.fill();
          }
        }
      } else if (b.style === 'ranged_beam' || b.style === 'team_broadcast') {
        if (targets.length) {
          const curX = lerp(x0, x1, k);
          const curY = lerp(y0, y1, k);
          const col = fromAlly ? '#38f2ff' : '#ff3377';
          g.strokeStyle = col;
          g.lineWidth = 12;
          g.lineCap = 'round';
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(curX, curY); g.stroke();
          g.strokeStyle = '#ffffff';
          g.lineWidth = 4;
          g.stroke();
        }
        if (b.style === 'team_broadcast') {
          for (let ring = 0; ring < 3; ring++) {
            const rr = ((k + ring / 3) % 1) * 160;
            g.strokeStyle = `rgba(78, 242, 255, ${0.7 * (1 - rr / 160)})`;
            g.lineWidth = 3;
            g.beginPath(); g.arc(x0, y0 - 40, rr, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
          }
        }
      } else if (b.style === 'ranged_fireball' || b.style === 'ranged_shot') {
        const fire = b.style === 'ranged_fireball';
        const px = lerp(x0 + 30 * dir, x1, k);
        const py = lerp(y0 - 10, y1, k) - Math.sin(k * Math.PI) * (fire ? 70 : 30);
        const rad = fire ? 16 : 8;
        for (let s = 1; s <= 5; s++) {
          const kk = Math.max(0, k - s * 0.05);
          g.globalAlpha = 0.5 - s * 0.08;
          g.fillStyle = fire ? '#fb923c' : '#e0f2fe';
          g.beginPath();
          g.arc(lerp(x0 + 30 * dir, x1, kk), lerp(y0 - 10, y1, kk) - Math.sin(kk * Math.PI) * (fire ? 70 : 30), rad * (1 - s * 0.12), 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
        const grad = g.createRadialGradient(px, py, 1, px, py, rad);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.4, fire ? '#fde047' : '#bae6fd');
        grad.addColorStop(1, fire ? '#ef4444' : '#38bdf8');
        g.fillStyle = grad;
        g.beginPath(); g.arc(px, py, rad, 0, Math.PI * 2); g.fill();
      } else if (b.style === 'ranged_bind') {
        // Kelp lash whipping out to the target
        const curX = lerp(x0, x1, k);
        const curY = lerp(y0, y1, k);
        g.strokeStyle = '#16a34a';
        g.lineWidth = 7;
        g.lineCap = 'round';
        g.beginPath();
        for (let s = 0; s <= 24; s++) {
          const u = s / 24;
          const px = lerp(x0, curX, u);
          const py = lerp(y0, curY, u) + Math.sin(u * 14 + t * 10) * 12 * (1 - u * 0.5);
          if (s === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.stroke();
        g.strokeStyle = '#86efac';
        g.lineWidth = 2.5;
        g.stroke();
      } else if (b.style === 'counter_poison') {
        // Arcing emerald-violet toxic moss spore cloud
        for (let s = 0; s < 7; s++) {
          const sk = clamp(k - s * 0.04, 0, 1);
          const sx = lerp(x0, x1, sk) + Math.sin(s * 2.1) * 18;
          const sy = lerp(y0, y1, sk) - Math.sin(sk * Math.PI) * (70 + s * 6);
          g.fillStyle = s % 2 === 0 ? '#4ade80' : '#a855f7';
          g.beginPath(); g.arc(sx, sy, 8, 0, Math.PI * 2); g.fill();
        }
      } else if (b.style === 'team_heal_shield') {
        // Rising tide rings on every living teammate + spores toward foes (Sylvan Whale)
        for (let i = 0; i < 3; i++) {
          const hpArr = fromAlly ? this.visAllyHp : this.visEnemyHp;
          if ((hpArr[i] ?? 0) <= 0) continue;
          const [ox, oy] = ownPos(i);
          const rr = lerp(10, 80, k);
          g.strokeStyle = `rgba(110, 231, 183, ${0.85 * (1 - k)})`;
          g.lineWidth = 4;
          g.beginPath(); g.ellipse(ox, oy + 50, rr, rr * 0.3, 0, 0, Math.PI * 2); g.stroke();
          for (let s = 0; s < 4; s++) {
            const u = (k + s * 0.25) % 1;
            g.fillStyle = `rgba(167, 243, 208, ${1 - u})`;
            g.beginPath(); g.arc(ox + Math.sin(s * 2 + t * 3) * 30, oy + 40 - u * 110, 4, 0, Math.PI * 2); g.fill();
          }
        }
        for (const ti of new Set(targets)) {
          const [tx, ty] = tPos(ti);
          g.fillStyle = 'rgba(168, 85, 247, 0.7)';
          g.beginPath(); g.arc(lerp(x0, tx, k), lerp(y0, ty, k) - Math.sin(k * Math.PI) * 60, 7, 0, Math.PI * 2); g.fill();
        }
      } else if (isDive && this.beatTime < 0.72) {
        // Acid speed streaks under the front line
        g.strokeStyle = 'rgba(251, 146, 60, 0.55)';
        g.lineWidth = 3;
        for (let s = 0; s < 4; s++) {
          const yy = lerp(y0, y1, k) + 30 + s * 9;
          g.beginPath(); g.moveTo(lerp(x0, x1, Math.max(0, k - 0.3)), yy); g.lineTo(lerp(x0, x1, k), yy); g.stroke();
        }
      }
    }

    // 6) Crisp Skill Callout Banner (top-center below Boss bar)
    if (this.skillBanner) {
      const sb = this.skillBanner;
      const alpha = clamp(sb.life / 0.35, 0, 1);
      g.save();
      g.globalAlpha = alpha;
      g.font = `900 ${sb.ult ? 18 : 15}px ${FONT_UI}`;
      const bw = g.measureText(sb.text).width + 38;
      const bx = (W - bw) / 2;
      const by = STAGE_Y + (isBoss ? 72 : 18);
      roundRectPath(g, bx, by, bw, 34, 8);
      g.fillStyle = 'rgba(12, 15, 32, 0.9)';
      g.fill();
      g.strokeStyle = sb.col;
      g.lineWidth = 2.2;
      g.stroke();
      g.textAlign = 'center';
      g.fillStyle = sb.col;
      g.fillText(sb.text, W / 2, by + 23);
      g.restore();
    }
  }

  _drawUnitPlate(g, cx, y, name, hp, ghost, maxHp, barCol, shield = 0, st = {}) {
    const pw = 148, ph = 34;
    const x = Math.round(cx - pw / 2);
    roundRectPath(g, x, y, pw, ph, 7);
    g.fillStyle = 'rgba(10, 15, 30, 0.88)';
    g.fill();
    g.strokeStyle = hp <= 0 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(203, 213, 225, 0.45)';
    g.lineWidth = 1.5;
    g.stroke();

    g.font = `800 12.5px ${FONT_UI}`;
    g.textAlign = 'left';
    g.fillStyle = hp <= 0 ? '#94a3b8' : '#f8fafc';
    g.fillText(name, x + 8, y + 15);

    g.textAlign = 'right';
    g.fillStyle = hp <= 0 ? '#f87171' : '#e2e8f0';
    g.fillText(hp <= 0 ? 'KO' : `${hp}`, x + pw - 8, y + 15);

    const pct = clamp(hp / Math.max(1, maxHp), 0, 1);
    const gPct = clamp(ghost / Math.max(1, maxHp), 0, 1);
    const bx = x + 8, by = y + 21, bw = pw - 16, bh = 8;
    roundRectPath(g, bx, by, bw, bh, 4);
    g.fillStyle = '#1e293b';
    g.fill();
    if (gPct > pct) {
      roundRectPath(g, bx, by, Math.round(bw * gPct), bh, 4);
      g.fillStyle = '#ffffff';
      g.fill();
    }
    if (pct > 0) {
      roundRectPath(g, bx, by, Math.max(4, Math.round(bw * pct)), bh, 4);
      g.fillStyle = barCol;
      g.fill();
    }

    // Compact status badges right below HP plate
    const badges = [];
    if (shield > 0 && hp > 0) badges.push(`🛡️${shield}`);
    if (st?.poison > 0 && hp > 0) badges.push(`☠️×${st.poison}`);
    if (st?.burn > 0 && hp > 0) badges.push(`🔥×${st.burn}`);
    if (st?.shock && hp > 0) badges.push(`⚡感电`);
    if (st?.frozen && hp > 0) badges.push('❄️冰冻');
    if (st?.cursed && hp > 0) badges.push('🌑诅咒');
    if (st?.silenced && hp > 0) badges.push('🔇沉默');
    if (st?.armor_break && hp > 0) badges.push('💔破甲');
    if (badges.length) {
      g.font = `700 11.5px ${FONT_UI}`;
      g.textAlign = 'center';
      g.fillStyle = '#fef08a';
      g.fillText(badges.join(' '), cx, y + ph + 14);
    }
  }

  _drawBolt(g, x0, y0, x1, y1, seed, col = '#7dd3fc') {
    const segs = 7;
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const nx = -(y1 - y0) / len;
    const ny = (x1 - x0) / len;
    const pts = [[x0, y0]];
    for (let i = 1; i < segs; i++) {
      const u = i / segs;
      const off = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
      const j = ((off - Math.floor(off)) - 0.5) * 34;
      pts.push([lerp(x0, x1, u) + nx * j, lerp(y0, y1, u) + ny * j]);
    }
    pts.push([x1, y1]);
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [lw, c] of [[9, 'rgba(56, 189, 248, 0.35)'], [4, col], [1.6, '#ffffff']]) {
      g.strokeStyle = c;
      g.lineWidth = lw;
      g.beginPath();
      pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.stroke();
    }
    g.restore();
  }

  _drawLabelBadge(g, cx, y, label, fg = '#f8fafc', bg = 'rgba(10,16,34,0.88)') {
    g.font = `800 13.5px ${FONT_UI}`;
    const tw = g.measureText(label).width + 20;
    roundRectPath(g, cx - tw / 2, y - 14, tw, 26, 7);
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = fg;
    g.lineWidth = 1.6;
    g.stroke();
    g.textAlign = 'center';
    g.fillStyle = fg;
    g.fillText(label, cx, y + 4);
  }

  _drawGlobalVfx(g) {
    // Shockwave rings
    for (const sw of this.shockwaves) {
      g.save();
      g.globalAlpha = clamp(sw.life / sw.maxLife, 0, 1);
      g.strokeStyle = sw.col;
      g.lineWidth = 4;
      g.beginPath();
      g.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }

    // Claw slashes & Flytrap jaw chomp silhouettes!
    for (const sl of this.slashes) {
      const k = 1 - clamp(sl.life / sl.maxLife, 0, 1);
      g.save();
      g.globalAlpha = clamp(sl.life / sl.maxLife, 0, 1);
      g.translate(sl.x, sl.y);
      if (sl.kind === 'claw') {
        g.strokeStyle = sl.col;
        g.lineWidth = 6 * (1 - k * 0.5);
        g.lineCap = 'round';
        for (let c = -1; c <= 1; c++) {
          g.beginPath();
          g.moveTo(-58 + c * 18, -48 + c * 10);
          g.quadraticCurveTo(0 + c * 12, -8, 62 + c * 14, 52 + c * 10);
          g.stroke();
        }
      } else if (sl.kind === 'chomp') {
        // Snapping upper & lower tooth arcs!
        const gap = lerp(54, 4, Math.min(1, k * 2.4));
        g.fillStyle = '#ffffff';
        g.strokeStyle = sl.col;
        g.lineWidth = 4;
        for (let s = -1; s <= 1; s += 2) {
          g.beginPath();
          for (let i = -3; i <= 3; i++) {
            const tx = i * 18;
            const ty = s * gap;
            g.moveTo(tx - 8, ty);
            g.lineTo(tx, ty - s * 22);
            g.lineTo(tx + 8, ty);
          }
          g.fill();
          g.stroke();
        }
      }
      g.restore();
    }

    // Particles
    for (const p of this.particles) {
      g.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;

    // Crisp HiDPI Floating Damage & Status Numbers
    for (const f of this.floats) {
      g.save();
      g.globalAlpha = clamp(f.life / 0.45, 0, 1);
      g.font = `900 ${f.big ? 28 : 19}px ${FONT_UI}`;
      g.textAlign = 'center';
      g.lineWidth = 5;
      g.strokeStyle = '#0f0a1a';
      g.strokeText(f.text, f.x, f.y);
      g.fillStyle = f.color;
      g.fillText(f.text, f.x, f.y);
      g.restore();
    }
  }
}
