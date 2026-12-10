// HD 2D Indie RPG Environment & Scenery Art Renderer for WhaleTown Expedition Theater.
// Multi-layer atmospheric Canvas2D backdrops & focal event props tailored to canonical lore:
// T1 鲸口浅滩 · T2 鲸胃迷宫 · T3 深渊心腔 (沉船残骸 / 发光消化囊 / 休整沙洲 / 元素野生栖息 / 深渊心腔王座)
// Zero external dependencies, zero per-frame allocations, crisp 60fps HiDPI rendering.

const TAU = Math.PI * 2;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Realistic double "lub-dub" cardiac waveform for the Abyssal Leviathan Heart (~52 BPM)
function heartPulse(t) {
  const period = 1.15;
  const p = (((t % period) + period) % period) / period;
  const lub = Math.exp(-Math.pow((p - 0.12) / 0.048, 2));
  const dub = 0.68 * Math.exp(-Math.pow((p - 0.275) / 0.042, 2));
  return Math.min(1, lub + dub);
}

// ---------------------------------------------------------------------------
// Precomputed deterministic ambient tables (zero per-frame allocations)
// ---------------------------------------------------------------------------
const MOTES = Array.from({ length: 48 }, (_, i) => ({
  u: hash01(i * 3 + 1),
  v: hash01(i * 3 + 2),
  r: 1.1 + hash01(i * 3 + 3) * 2.6,
  spd: 0.015 + hash01(i * 5 + 4) * 0.045,
  drift: 0.5 + hash01(i * 7 + 5) * 1.8,
  ph: hash01(i * 11 + 6) * TAU,
  hue: i % 3,
}));

const EMBERS = Array.from({ length: 44 }, (_, i) => ({
  u: hash01(i * 13 + 7),
  v: hash01(i * 13 + 8),
  r: 1.2 + hash01(i * 13 + 9) * 2.8,
  spd: 0.055 + hash01(i * 17 + 10) * 0.11,
  sway: 8 + hash01(i * 19 + 11) * 24,
  ph: hash01(i * 23 + 12) * TAU,
  hot: hash01(i * 29 + 13),
}));

const KELP_STALKS = Array.from({ length: 18 }, (_, i) => ({
  u: (i + 0.35 + (hash01(i * 7 + 2) - 0.5) * 0.55) / 18,
  h: 0.42 + hash01(i * 7 + 3) * 0.48,
  layer: i % 3, // 0 far, 1 mid, 2 foreground-edge
  ph: hash01(i * 7 + 4) * TAU,
  blades: 6 + Math.floor(hash01(i * 7 + 5) * 5),
  width: 0.75 + hash01(i * 7 + 6) * 0.55,
}));

const MINNOW_SHOALS = [
  { baseU: 0.22, baseV: 0.38, spd: 0.036, dir: 1, count: 9, scale: 1.0, ph: 0.4 },
  { baseU: 0.72, baseV: 0.28, spd: 0.028, dir: -1, count: 7, scale: 0.78, ph: 2.1 },
  { baseU: 0.50, baseV: 0.55, spd: 0.042, dir: 1, count: 6, scale: 0.65, ph: 4.3 },
];

const JELLYFISH = [
  { u: 0.16, v: 0.28, s: 0.92, ph: 0.3, tint: 0 },
  { u: 0.34, v: 0.20, s: 0.62, ph: 1.9, tint: 1 },
  { u: 0.56, v: 0.31, s: 0.78, ph: 3.4, tint: 2 },
  { u: 0.77, v: 0.22, s: 1.05, ph: 4.8, tint: 0 },
  { u: 0.88, v: 0.42, s: 0.58, ph: 2.7, tint: 1 },
  { u: 0.25, v: 0.48, s: 0.50, ph: 5.5, tint: 2 },
];

const BOSS_RUNES = Array.from({ length: 14 }, (_, i) => ({
  u: 0.08 + hash01(i * 11 + 31) * 0.84,
  v: 0.14 + hash01(i * 11 + 32) * 0.56,
  sz: 9 + hash01(i * 11 + 33) * 14,
  spd: 0.22 + hash01(i * 11 + 34) * 0.55,
  ph: hash01(i * 11 + 35) * TAU,
  kind: i % 3,
}));

const SAC_DROPLETS = Array.from({ length: 26 }, (_, i) => ({
  u: 0.05 + hash01(i * 17 + 41) * 0.9,
  v: hash01(i * 17 + 42),
  r: 2.5 + hash01(i * 17 + 43) * 7.5,
  spd: 0.02 + hash01(i * 17 + 44) * 0.035,
  ph: hash01(i * 17 + 45) * TAU,
  cyan: i % 2 === 0,
}));

// ---------------------------------------------------------------------------
// 1. Theme Resolver
// ---------------------------------------------------------------------------
export function resolveSceneTheme(tier, node) {
  const tierNum = Number(String(tier ?? '').replace(/[^0-9]/g, '')) || Number(tier) || 0;
  if (tierNum === 1) return 'shallows';
  if (!node || typeof node !== 'object') return 'abyss_canyon';

  const ntype = String(node.node_type || node.type || '').toUpperCase();
  const hasBossEnemy = Array.isArray(node.enemies) && node.enemies.some((e) => e && e.is_boss);
  if (ntype === 'BOSS' || hasBossEnemy) return 'boss_heart';

  if (ntype === 'EVENT') {
    const evKind = String(node.event?.kind || node.event_kind || node.event_id || '').toLowerCase();
    const evText = [
      evKind,
      node.event?.title,
      node.event?.name,
      node.label,
      node.short,
      node.title,
      node.ticker,
    ].filter(Boolean).join(' ').toLowerCase();

    if (evKind === 'sac' || evText.includes('sac') || evText.includes('消化囊')) {
      return 'event_sac';
    }
    if (evKind === 'wreck' || evText.includes('wreck') || evText.includes('沉船') || evText.includes('残骸')) {
      return 'event_wreck';
    }
    return 'event_wreck';
  }

  if (ntype === 'REST') return 'rest_sandbar';

  if (ntype === 'WILD') {
    const rawEl = String(node.wild?.element || node.wild_element || node.element || '').toUpperCase();
    const sp = String(node.wild?.species_code || node.wild_species_code || '').toUpperCase();
    const el = rawEl || (
      sp.startsWith('F') ? 'FIRE'
        : sp.startsWith('G') ? 'GRASS'
          : sp.startsWith('W') ? 'WATER'
            : sp.startsWith('C') ? 'CYBER'
              : sp.startsWith('A') ? 'ABYSS'
                : ''
    );
    if (el === 'FIRE') return 'wild_volcanic';
    if (el === 'GRASS') return 'wild_kelp';
    if (el === 'WATER') return 'wild_reef';
    if (el === 'ABYSS' || el === 'CYBER') return 'wild_mist';
    return 'wild_mist';
  }

  return 'abyss_canyon';
}

// ---------------------------------------------------------------------------
// Shared Painterly Helpers
// ---------------------------------------------------------------------------
function drawVignette(g, w, h, edgeColor = 'rgba(4, 8, 18, 0.52)', strength = 0.55) {
  const rad = Math.hypot(w, h) * 0.62;
  const vg = g.createRadialGradient(w * 0.5, h * 0.46, rad * 0.36, w * 0.5, h * 0.5, rad);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.72, 'rgba(0,0,0,0)');
  vg.addColorStop(1, edgeColor);
  g.save();
  g.globalAlpha = strength;
  g.fillStyle = vg;
  g.fillRect(0, 0, w, h);
  g.restore();
}

function drawLightShafts(g, w, h, t, {
  count = 5,
  topY = 0,
  bottomY = h,
  skew = 0.14,
  widthFrac = 0.085,
  colorTop = 'rgba(180, 250, 255, 0.16)',
  colorMid = 'rgba(100, 230, 255, 0.06)',
  speed = 0.55,
  additive = true,
} = {}) {
  g.save();
  if (additive) g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) {
    const base = (i + 0.4) / count;
    const sway = Math.sin(t * speed + i * 1.7) * w * 0.025;
    const x0 = base * w + sway;
    const bw = w * widthFrac * (0.75 + hash01(i * 9 + 1) * 0.65);
    const pulse = 0.7 + 0.3 * Math.sin(t * (speed * 1.4) + i * 2.3);
    const grad = g.createLinearGradient(x0, topY, x0 + w * skew, bottomY);
    grad.addColorStop(0, colorTop);
    grad.addColorStop(0.55, colorMid);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = pulse;
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x0 - bw * 0.45, topY);
    g.lineTo(x0 + bw * 0.45, topY);
    g.lineTo(x0 + w * skew + bw * 1.15, bottomY);
    g.lineTo(x0 + w * skew - bw * 0.35, bottomY);
    g.closePath();
    g.fill();
  }
  g.restore();
}

function drawSeabedCaustics(g, w, h, yTop, yBot, t, color = 'rgba(185, 252, 255, 0.22)') {
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.2, h * 0.003);
  const rows = 4;
  for (let r = 0; r < rows; r++) {
    const ry = yTop + ((r + 0.45) / rows) * (yBot - yTop);
    const amp = (yBot - yTop) * (0.045 + r * 0.014);
    const segs = 16;
    g.globalAlpha = 0.22 + (1 - r / rows) * 0.28;
    g.beginPath();
    for (let i = 0; i <= segs; i++) {
      const px = (i / segs) * w;
      const wave = Math.sin(i * 0.95 + t * 1.7 + r * 1.8) * amp
        + Math.cos(i * 1.7 - t * 1.15 + r) * amp * 0.45;
      if (i === 0) g.moveTo(px, ry + wave);
      else g.lineTo(px, ry + wave);
    }
    g.stroke();
  }
  g.restore();
}

function drawCoralFan(g, cx, cy, scale, angle, colBase, colTip, t, ph = 0) {
  const sway = Math.sin(t * 1.6 + ph) * 0.06;
  g.save();
  g.translate(cx, cy);
  g.rotate(angle + sway);
  g.lineCap = 'round';
  const branches = [
    { dx: -18, dy: -36, cx1: -6, cy1: -18, lw: 4.2 },
    { dx: -30, dy: -24, cx1: -16, cy1: -14, lw: 3.1 },
    { dx: -5, dy: -46, cx1: -3, cy1: -22, lw: 4.5 },
    { dx: 12, dy: -42, cx1: 6, cy1: -20, lw: 4.0 },
    { dx: 26, dy: -26, cx1: 14, cy1: -14, lw: 3.2 },
  ];
  for (const b of branches) {
    const gr = g.createLinearGradient(0, 0, b.dx * scale, b.dy * scale);
    gr.addColorStop(0, colBase);
    gr.addColorStop(1, colTip);
    g.strokeStyle = gr;
    g.lineWidth = b.lw * scale;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(b.cx1 * scale, b.cy1 * scale, b.dx * scale, b.dy * scale);
    g.stroke();

    // Glowing polyp tip
    g.fillStyle = colTip;
    g.beginPath();
    g.arc(b.dx * scale, b.dy * scale, b.lw * 0.65 * scale, 0, TAU);
    g.fill();
  }
  g.restore();
}

function drawWhaleRibArch(g, x0, y0, x1, y1, cx, cy, thick, fillCol, rimCol) {
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  const nx = cx - mx;
  const ny = cy - my;
  const len = Math.hypot(nx, ny) || 1;
  const ox = (nx / len) * thick;
  const oy = (ny / len) * thick;

  g.beginPath();
  g.moveTo(x0, y0);
  g.quadraticCurveTo(cx + ox * 0.6, cy + oy * 0.6, x1, y1);
  g.lineTo(x1 - ox * 0.35, y1 - oy * 0.35);
  g.quadraticCurveTo(cx - ox * 0.55, cy - oy * 0.55, x0 - ox * 0.75, y0 - oy * 0.25);
  g.closePath();
  g.fillStyle = fillCol;
  g.fill();

  if (rimCol) {
    g.strokeStyle = rimCol;
    g.lineWidth = Math.max(1.2, thick * 0.12);
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(cx + ox * 0.6, cy + oy * 0.6, x1, y1);
    g.stroke();
  }
}

function drawKelpFrond(g, baseX, baseY, height, blades, widthScale, colDark, colMid, colGlow, t, ph) {
  const segs = 14;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const sway = Math.sin(t * 1.45 + ph + f * 3.4) * height * 0.075 * f
      + Math.cos(t * 0.8 + ph * 1.3 + f * 1.8) * height * 0.025 * f;
    pts.push([baseX + sway, baseY - f * height]);
  }

  // Stem
  g.strokeStyle = colDark;
  g.lineWidth = Math.max(2, 4.4 * widthScale);
  g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) g.moveTo(pts[i][0], pts[i][1]);
    else g.lineTo(pts[i][0], pts[i][1]);
  }
  g.stroke();

  // Flowing scalloped blades alternating along stem
  for (let b = 1; b <= blades; b++) {
    const f = clamp(b / (blades + 0.6), 0.12, 0.96);
    const idx = Math.min(segs - 1, Math.floor(f * segs));
    const [sx, sy] = pts[idx];
    const side = b % 2 === 0 ? 1 : -1;
    const leafLen = height * (0.14 + (1 - f * 0.45) * 0.11) * widthScale;
    const leafW = leafLen * 0.34;
    const flutter = Math.sin(t * 2.1 + ph + b * 0.9) * 0.22;
    const ang = side * (0.62 + flutter) - Math.PI * 0.12;
    const tipX = sx + Math.cos(ang) * leafLen * side;
    const tipY = sy - Math.abs(Math.sin(ang)) * leafLen * 0.72 - leafLen * 0.18;
    const c1x = sx + (tipX - sx) * 0.45;
    const c1y = sy + (tipY - sy) * 0.45 - leafW;
    const c2x = sx + (tipX - sx) * 0.55;
    const c2y = sy + (tipY - sy) * 0.55 + leafW * 0.65;

    const lg = g.createLinearGradient(sx, sy, tipX, tipY);
    lg.addColorStop(0, colDark);
    lg.addColorStop(0.65, colMid);
    lg.addColorStop(1, colGlow);

    g.fillStyle = lg;
    g.beginPath();
    g.moveTo(sx, sy);
    g.quadraticCurveTo(c1x, c1y, tipX, tipY);
    g.quadraticCurveTo(c2x, c2y, sx, sy);
    g.fill();
  }
}

function drawJellyfish(g, cx, cy, scale, t, ph, tintIdx) {
  const pulse = Math.sin(t * 1.9 + ph);
  const rx = (22 - pulse * 3.2) * scale;
  const ry = (15 + pulse * 2.6) * scale;
  const bobY = cy + Math.sin(t * 0.85 + ph) * 10 * scale;
  const bobX = cx + Math.cos(t * 0.55 + ph * 1.4) * 6 * scale;

  const coreCol = tintIdx === 0 ? '#7df2ff' : tintIdx === 1 ? '#d49cff' : '#9eb8ff';
  const rimCol = tintIdx === 0 ? 'rgba(110, 240, 255, 0.65)' : tintIdx === 1 ? 'rgba(212, 148, 255, 0.62)' : 'rgba(164, 196, 255, 0.6)';

  g.save();
  // Soft radial bio-glow
  const gl = g.createRadialGradient(bobX, bobY, 2, bobX, bobY, rx * 2.1);
  gl.addColorStop(0, rimCol);
  gl.addColorStop(0.5, 'rgba(130, 120, 240, 0.10)');
  gl.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gl;
  g.beginPath();
  g.arc(bobX, bobY, rx * 2.1, 0, TAU);
  g.fill();

  // Trailing ribbon tentacles
  g.strokeStyle = rimCol;
  g.lineWidth = Math.max(1, 1.5 * scale);
  for (let i = -2; i <= 2; i++) {
    const tx = bobX + i * rx * 0.28;
    const len = (36 + (2 - Math.abs(i)) * 12) * scale;
    g.beginPath();
    g.moveTo(tx, bobY + ry * 0.15);
    g.bezierCurveTo(
      tx + Math.sin(t * 2.2 + ph + i) * 9 * scale,
      bobY + len * 0.38,
      tx - Math.sin(t * 2.2 + ph + i * 0.7) * 11 * scale,
      bobY + len * 0.72,
      tx + Math.cos(t * 1.8 + ph + i) * 7 * scale,
      bobY + len,
    );
    g.stroke();
  }

  // Translucent dome bell
  const bg = g.createRadialGradient(bobX, bobY - ry * 0.35, 2, bobX, bobY, rx * 1.1);
  bg.addColorStop(0, '#ffffff');
  bg.addColorStop(0.35, coreCol);
  bg.addColorStop(1, 'rgba(72, 62, 165, 0.18)');
  g.fillStyle = bg;
  g.beginPath();
  g.moveTo(bobX - rx, bobY + ry * 0.12);
  g.bezierCurveTo(bobX - rx * 1.05, bobY - ry * 1.2, bobX + rx * 1.05, bobY - ry * 1.2, bobX + rx, bobY + ry * 0.12);
  g.quadraticCurveTo(bobX, bobY + ry * 0.36, bobX - rx, bobY + ry * 0.12);
  g.closePath();
  g.fill();

  g.strokeStyle = rimCol;
  g.lineWidth = Math.max(1, 1.3 * scale);
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// SCENE 1: 'shallows' — T1 鲸口浅滩 (Sunlit Turquoise Coastal Shallows)
// ---------------------------------------------------------------------------
function drawShallows(g, w, h, t) {
  const waterLine = h * 0.33;
  const floorY = h * 0.79;
  const s = Math.min(w / 1280, h / 520);

  // 1. Bright sunlit coastal sky (0 .. waterLine)
  const sky = g.createLinearGradient(0, 0, 0, waterLine);
  sky.addColorStop(0, '#62c4f0');
  sky.addColorStop(0.55, '#a8e8fb');
  sky.addColorStop(1, '#fff2cf');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, waterLine + 4);

  // Sun disk & warm solar corona
  const sunX = w * 0.74;
  const sunY = h * 0.13;
  const corona = g.createRadialGradient(sunX, sunY, 4, sunX, sunY, h * 0.34);
  corona.addColorStop(0, 'rgba(255, 252, 224, 0.96)');
  corona.addColorStop(0.2, 'rgba(255, 236, 170, 0.52)');
  corona.addColorStop(0.55, 'rgba(255, 226, 156, 0.14)');
  corona.addColorStop(1, 'rgba(255, 226, 156, 0)');
  g.fillStyle = corona;
  g.fillRect(0, 0, w, waterLine + h * 0.12);

  // Soft sunlit cumulus clouds drifting slowly
  g.fillStyle = 'rgba(255, 253, 246, 0.78)';
  for (let i = 0; i < 4; i++) {
    const cx = (((i * 0.28 + 0.08 + t * (0.004 + i * 0.0012)) % 1.2) - 0.1) * w;
    const cy = h * (0.09 + (i % 2) * 0.07);
    const cr = (26 + (i % 3) * 11) * s;
    g.beginPath();
    g.arc(cx, cy, cr, 0, TAU);
    g.arc(cx + cr * 0.9, cy - cr * 0.22, cr * 0.82, 0, TAU);
    g.arc(cx + cr * 1.7, cy + cr * 0.05, cr * 0.68, 0, TAU);
    g.arc(cx - cr * 0.75, cy + cr * 0.12, cr * 0.65, 0, TAU);
    g.fill();
  }

  // Tiny distant coastal seabirds
  g.strokeStyle = 'rgba(42, 92, 128, 0.45)';
  g.lineWidth = Math.max(1.2, 1.8 * s);
  for (let i = 0; i < 4; i++) {
    const bx = (((0.18 + i * 0.19 + t * 0.015) % 1.1) - 0.05) * w;
    const by = h * (0.11 + (i % 3) * 0.045) + Math.sin(t * 3 + i) * 3 * s;
    const flap = Math.sin(t * 5.2 + i * 1.7) * 4 * s;
    g.beginPath();
    g.moveTo(bx - 8 * s, by - flap);
    g.quadraticCurveTo(bx - 3 * s, by - 4 * s, bx, by);
    g.quadraticCurveTo(bx + 3 * s, by - 4 * s, bx + 8 * s, by - flap);
    g.stroke();
  }

  // 2. Massive coral whale-jaw reef arches rising from the horizon!
  const drawJawArch = (xLeft, xRight, peakY, thick, col, coralCol, alpha) => {
    g.save();
    g.globalAlpha = alpha;
    drawWhaleRibArch(g, xLeft, waterLine + 14 * s, xRight, waterLine + 14 * s, (xLeft + xRight) * 0.5, peakY, thick, col, 'rgba(255, 248, 224, 0.55)');
    // Encrusted coral ridge tufts along arch shoulder
    g.fillStyle = coralCol;
    const midX = (xLeft + xRight) * 0.5;
    for (let k = -2; k <= 2; k++) {
      const f = k * 0.22;
      const ax = midX + f * (xRight - xLeft);
      const ay = peakY + (waterLine - peakY) * (f * f * 2.2) + 8 * s;
      g.beginPath();
      g.arc(ax, ay, (7 + (Math.abs(k) % 2) * 4) * s, 0, TAU);
      g.fill();
    }
    g.restore();
  };
  // Distant hazy outer whale-jaw arch
  drawJawArch(w * 0.08, w * 0.44, h * 0.10, 26 * s, '#9ec9d6', '#f2a8b8', 0.55);
  drawJawArch(w * 0.54, w * 0.96, h * 0.08, 30 * s, '#8cbcc9', '#f5b49b', 0.52);
  // Closer iconic coral-encrusted whale-jaw arch
  drawJawArch(w * 0.24, w * 0.78, h * 0.13, 22 * s, '#c9d7d4', '#ff8aa3', 0.62);

  // 3. Underwater crystal-turquoise body (waterLine .. h)
  const sea = g.createLinearGradient(0, waterLine, 0, h);
  sea.addColorStop(0, '#2ad1cf');
  sea.addColorStop(0.22, '#18a3be');
  sea.addColorStop(0.66, '#0f7396');
  sea.addColorStop(1, '#0b4e70');
  g.fillStyle = sea;
  g.fillRect(0, waterLine, w, h - waterLine);

  // 4. Sparkling ocean surface wave band (multi-layer turquoise + sunlit foam)
  const waveBandH = h * 0.068;
  for (let layer = 0; layer < 3; layer++) {
    const wy = waterLine + layer * waveBandH * 0.34;
    const amp = (3.5 + layer * 1.4) * s;
    const freq = 0.012 + layer * 0.004;
    const spd = (1.6 + layer * 0.7) * (layer % 2 === 0 ? 1 : -0.8);
    g.beginPath();
    g.moveTo(0, h);
    for (let px = 0; px <= w + 20; px += 18) {
      const yOff = Math.sin(px * freq + t * spd + layer * 2.1) * amp
        + Math.cos(px * freq * 1.8 - t * spd * 0.7) * amp * 0.4;
      g.lineTo(px, wy + yOff);
    }
    g.lineTo(w, h);
    g.closePath();
    if (layer === 0) {
      g.fillStyle = 'rgba(72, 228, 224, 0.72)';
      g.fill();
      // Sunlit white-gold surface shimmer line
      g.strokeStyle = 'rgba(255, 253, 232, 0.85)';
      g.lineWidth = Math.max(1.5, 2.8 * s);
      g.beginPath();
      for (let px = 0; px <= w + 20; px += 18) {
        const yOff = Math.sin(px * freq + t * spd + layer * 2.1) * amp
          + Math.cos(px * freq * 1.8 - t * spd * 0.7) * amp * 0.4;
        if (px === 0) g.moveTo(px, wy + yOff);
        else g.lineTo(px, wy + yOff);
      }
      g.stroke();
    } else if (layer === 1) {
      g.fillStyle = 'rgba(28, 186, 206, 0.58)';
      g.fill();
    } else {
      g.fillStyle = 'rgba(18, 146, 178, 0.38)';
      g.fill();
    }
  }

  // Sparkling solar specular glints along the surface waves
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 24; i++) {
    const gx = (0.04 + hash01(i * 5 + 1) * 0.92) * w;
    const gy = waterLine + (0.01 + hash01(i * 5 + 2) * 0.045) * h;
    const tw = Math.max(0, Math.sin(t * 3.6 + i * 2.1));
    if (tw < 0.25) continue;
    const len = (8 + hash01(i * 5 + 3) * 18) * s * tw;
    g.fillStyle = `rgba(255, 252, 224, ${(tw * 0.75).toFixed(2)})`;
    g.fillRect(gx - len * 0.5, gy, len, Math.max(1.2, 2.2 * s));
  }
  g.restore();

  // 5. Piercing golden-aqua sunbeams refracting through shallow water
  drawLightShafts(g, w, h, t, {
    count: 6,
    topY: waterLine + 4 * s,
    bottomY: h * 0.94,
    skew: -0.11,
    widthFrac: 0.075,
    colorTop: 'rgba(255, 252, 210, 0.24)',
    colorMid: 'rgba(130, 248, 242, 0.09)',
    speed: 0.75,
  });

  // Distant submerged coral-reef mounds
  g.fillStyle = 'rgba(14, 102, 134, 0.52)';
  g.beginPath();
  g.moveTo(0, floorY);
  for (let i = 0; i <= 12; i++) {
    const px = (i / 12) * w;
    const py = floorY - (18 + Math.sin(i * 1.2 + 0.5) * 16 + (i % 3 === 1 ? 18 : 0)) * s;
    g.lineTo(px, py);
  }
  g.lineTo(w, floorY + 20);
  g.lineTo(0, floorY + 20);
  g.closePath();
  g.fill();

  // 6. Sunlit shallow sandy seabed
  const sand = g.createLinearGradient(0, floorY - 12 * s, 0, h);
  sand.addColorStop(0, '#f0dca2');
  sand.addColorStop(0.28, '#d9ba76');
  sand.addColorStop(0.75, '#b69052');
  sand.addColorStop(1, '#8c693a');
  g.fillStyle = sand;
  g.beginPath();
  g.moveTo(0, floorY + 8 * s);
  g.bezierCurveTo(w * 0.25, floorY - 12 * s, w * 0.55, floorY + 14 * s, w, floorY - 6 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Sunlit rim highlight along sand crest
  g.strokeStyle = 'rgba(255, 248, 214, 0.65)';
  g.lineWidth = Math.max(1.5, 2.4 * s);
  g.beginPath();
  g.moveTo(0, floorY + 8 * s);
  g.bezierCurveTo(w * 0.25, floorY - 12 * s, w * 0.55, floorY + 14 * s, w, floorY - 6 * s);
  g.stroke();

  // Dancing golden-aqua caustics on sandy seabed
  drawSeabedCaustics(g, w, h, floorY, h * 0.96, t, 'rgba(255, 250, 206, 0.34)');

  // Shallow coral clusters & swaying bright seagrass on seabed flanks
  drawCoralFan(g, w * 0.08, floorY + 16 * s, 0.95 * s, -0.1, '#d9577c', '#ffa8be', t, 0.5);
  drawCoralFan(g, w * 0.16, floorY + 22 * s, 0.72 * s, 0.14, '#e6883e', '#ffd480', t, 1.8);
  drawCoralFan(g, w * 0.86, floorY + 12 * s, 1.05 * s, 0.08, '#1fa69a', '#7cf7e4', t, 2.6);
  drawCoralFan(g, w * 0.93, floorY + 18 * s, 0.82 * s, -0.12, '#db5a8a', '#ffb0cc', t, 3.9);

  // Floating sunlit sea foam flecks & ascending bright bubbles
  for (let i = 0; i < 26; i++) {
    const m = MOTES[i];
    const mx = ((m.u + t * m.spd * 0.45) % 1) * w;
    if (i < 12) {
      // Sunlit sea foam bobbing near surface band
      const my = waterLine + (0.012 + m.v * 0.055) * h + Math.sin(t * 2.8 + m.ph) * 2.5 * s;
      g.fillStyle = 'rgba(255, 255, 245, 0.65)';
      g.beginPath();
      g.ellipse(mx, my, (3.5 + m.r * 1.8) * s, (1.4 + m.r * 0.4) * s, 0, 0, TAU);
      g.fill();
    } else {
      // Bright crystal bubbles rising from seabed
      const frac = (((m.v - t * m.spd * 1.4) % 1) + 1) % 1;
      const my = waterLine + 12 * s + frac * (h - waterLine - 18 * s);
      const r = (1.5 + m.r * 1.1) * s;
      g.strokeStyle = 'rgba(224, 253, 255, 0.55)';
      g.lineWidth = Math.max(1, 1.1 * s);
      g.beginPath();
      g.arc(mx + Math.sin(t * 2 + m.ph) * 4 * s, my, r, 0, TAU);
      g.stroke();
      g.fillStyle = 'rgba(255, 255, 255, 0.72)';
      g.beginPath();
      g.arc(mx + Math.sin(t * 2 + m.ph) * 4 * s - r * 0.3, my - r * 0.3, r * 0.3, 0, TAU);
      g.fill();
    }
  }
}

// ---------------------------------------------------------------------------
// SCENE 2: 'abyss_canyon' — T2/T3 险流遭遇战 (Giant Whale-Rib Abyssal Chasm)
// ---------------------------------------------------------------------------
function drawAbyssCanyon(g, w, h, t) {
  const floorY = h * 0.78;
  const s = Math.min(w / 1280, h / 520);

  // 1. Deep sapphire-indigo chasm backdrop
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#040a18');
  bg.addColorStop(0.35, '#091a38');
  bg.addColorStop(0.75, '#0f2b54');
  bg.addColorStop(1, '#08182e');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Distant chasm depth glow down center valley
  const chasmGlow = g.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.45, w * 0.55);
  chasmGlow.addColorStop(0, 'rgba(38, 128, 196, 0.24)');
  chasmGlow.addColorStop(0.55, 'rgba(18, 66, 122, 0.10)');
  chasmGlow.addColorStop(1, 'rgba(4, 10, 24, 0)');
  g.fillStyle = chasmGlow;
  g.fillRect(0, 0, w, h);

  // Subtle cold abyssal light shafts
  drawLightShafts(g, w, h, t, {
    count: 4,
    topY: 0,
    bottomY: floorY + 20 * s,
    skew: 0.16,
    widthFrac: 0.09,
    colorTop: 'rgba(92, 208, 255, 0.11)',
    colorMid: 'rgba(46, 130, 214, 0.04)',
    speed: 0.35,
  });

  // 2. Parallax Layer 1 (Far): Towering misty ancient whale rib silhouettes
  const swayFar = Math.sin(t * 0.35) * 4 * s;
  for (let i = 0; i < 6; i++) {
    const rx = w * (0.08 + i * 0.17) + swayFar;
    const lean = (i < 3 ? 1 : -1) * w * 0.09;
    drawWhaleRibArch(
      g,
      rx, floorY + 28 * s,
      rx + lean * 1.4, -20 * s,
      rx + lean * 1.65, h * 0.34,
      19 * s,
      'rgba(10, 26, 54, 0.65)',
      'rgba(66, 178, 232, 0.16)',
    );
  }

  // 3. Parallax Layer 2 (Mid): Monumental curved ribs arching across cavern
  const swayMid = Math.sin(t * 0.45 + 1.2) * 6 * s;
  drawWhaleRibArch(g, w * 0.13 + swayMid, floorY + 34 * s, w * 0.34 + swayMid, -16 * s, w * 0.08 + swayMid, h * 0.28, 30 * s, '#0c2042', 'rgba(84, 212, 248, 0.28)');
  drawWhaleRibArch(g, w * 0.87 - swayMid, floorY + 34 * s, w * 0.66 - swayMid, -16 * s, w * 0.92 - swayMid, h * 0.28, 30 * s, '#0c2042', 'rgba(84, 212, 248, 0.28)');
  drawWhaleRibArch(g, w * 0.38 + swayMid * 0.5, floorY + 24 * s, w * 0.54 + swayMid * 0.5, -14 * s, w * 0.31 + swayMid * 0.5, h * 0.24, 22 * s, '#102952', 'rgba(98, 226, 255, 0.24)');
  drawWhaleRibArch(g, w * 0.65 - swayMid * 0.5, floorY + 24 * s, w * 0.49 - swayMid * 0.5, -14 * s, w * 0.72 - swayMid * 0.5, h * 0.24, 22 * s, '#102952', 'rgba(98, 226, 255, 0.24)');

  // 4. Fast-flowing translucent current ribbons sweeping across the chasm!
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let r = 0; r < 5; r++) {
    const baseY = h * (0.20 + r * 0.125);
    const speed = 135 + r * 38;
    const thick = (7 + (r % 3) * 5) * s;
    const span = w * 1.4;
    const offset = ((t * speed + r * 290) % span) - w * 0.2;
    const segLen = w * (0.38 + (r % 2) * 0.16);
    const grad = g.createLinearGradient(offset - segLen * 0.5, baseY, offset + segLen * 0.5, baseY);
    grad.addColorStop(0, 'rgba(64, 224, 255, 0)');
    grad.addColorStop(0.35, `rgba(74, 228, 255, ${(0.11 + (r % 2) * 0.06).toFixed(2)})`);
    grad.addColorStop(0.65, `rgba(170, 248, 255, ${(0.16 + (r % 2) * 0.06).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(64, 224, 255, 0)');

    g.strokeStyle = grad;
    g.lineWidth = thick;
    g.lineCap = 'round';
    g.beginPath();
    for (let k = 0; k <= 16; k++) {
      const f = k / 16;
      const px = offset - segLen * 0.5 + f * segLen;
      const py = baseY + Math.sin(px * 0.008 - t * 2.8 + r * 1.7) * 16 * s;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.stroke();

    // Crisp luminous filament core inside each current ribbon
    g.strokeStyle = grad;
    g.lineWidth = Math.max(1.2, thick * 0.22);
    g.stroke();
  }
  g.restore();

  // 5. Rocky abyssal seafloor with glowing coral polyps
  // Back rocky ledge
  g.fillStyle = '#091830';
  g.beginPath();
  g.moveTo(0, floorY + 14 * s);
  for (let i = 0; i <= 14; i++) {
    const px = (i / 14) * w;
    const py = floorY - (8 + Math.sin(i * 1.5) * 12 + (i % 4 === 2 ? 14 : 0)) * s;
    g.lineTo(px, py);
  }
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Main walkable abyssal ridge
  const flGrad = g.createLinearGradient(0, floorY, 0, h);
  flGrad.addColorStop(0, '#16355c');
  flGrad.addColorStop(0.35, '#0e2442');
  flGrad.addColorStop(1, '#061124');
  g.fillStyle = flGrad;
  g.beginPath();
  g.moveTo(0, floorY + 4 * s);
  g.bezierCurveTo(w * 0.28, floorY + 16 * s, w * 0.68, floorY - 10 * s, w, floorY + 8 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Rim cyan edge highlight on rocky ridge
  g.strokeStyle = 'rgba(92, 214, 255, 0.34)';
  g.lineWidth = Math.max(1.4, 2.2 * s);
  g.beginPath();
  g.moveTo(0, floorY + 4 * s);
  g.bezierCurveTo(w * 0.28, floorY + 16 * s, w * 0.68, floorY - 10 * s, w, floorY + 8 * s);
  g.stroke();

  // Glowing abyssal coral polyps
  drawCoralFan(g, w * 0.11, floorY + 12 * s, 0.85 * s, -0.12, '#13547a', '#48f5e0', t, 0.6);
  drawCoralFan(g, w * 0.31, floorY + 16 * s, 0.62 * s, 0.09, '#5e2366', '#ff70b8', t, 2.1);
  drawCoralFan(g, w * 0.72, floorY + 8 * s, 0.72 * s, -0.08, '#174c80', '#63d8ff', t, 3.4);
  drawCoralFan(g, w * 0.89, floorY + 14 * s, 0.96 * s, 0.14, '#135a78', '#52ffda', t, 4.7);

  // 6. Parallax Layer 3 (Foreground framing whale-rib buttresses at edges)
  drawWhaleRibArch(g, -20 * s, h + 10 * s, w * 0.11, -10 * s, -15 * s, h * 0.42, 42 * s, '#050c1a', 'rgba(72, 198, 245, 0.25)');
  drawWhaleRibArch(g, w + 20 * s, h + 10 * s, w * 0.89, -10 * s, w + 15 * s, h * 0.42, 42 * s, '#050c1a', 'rgba(72, 198, 245, 0.25)');

  // 7. Drifting bioluminescent plankton motes swept along the current
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 38; i++) {
    const m = MOTES[i];
    const mx = ((m.u + t * (0.045 + m.spd * 1.4)) % 1) * w;
    const my = m.v * (h * 0.9) + Math.sin(t * m.drift + m.ph) * 9 * s;
    const tw = 0.45 + 0.55 * Math.sin(t * 2.8 + m.ph);
    const col = m.hue === 0 ? '#5cf2ff' : m.hue === 1 ? '#93c5fd' : '#7efce0';
    const r = m.r * s;
    g.globalAlpha = tw * 0.75;
    g.fillStyle = col;
    g.beginPath();
    g.arc(mx, my, r, 0, TAU);
    g.fill();
    g.globalAlpha = tw * 0.22;
    g.beginPath();
    g.arc(mx, my, r * 3.1, 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(2, 6, 16, 0.62)', 0.58);
}

// ---------------------------------------------------------------------------
// SCENE 3: 'wild_volcanic' — 熔核火山海床 (Hydrothermal Magma Vents)
// ---------------------------------------------------------------------------
function drawWildVolcanic(g, w, h, t) {
  const floorY = h * 0.77;
  const s = Math.min(w / 1280, h / 520);

  // 1. Dark volcanic ocean depths + warm backlit caldera glow
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d060b');
  bg.addColorStop(0.42, '#210b12');
  bg.addColorStop(0.78, '#421414');
  bg.addColorStop(1, '#1a090d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  const calderaPulse = 0.88 + 0.12 * Math.sin(t * 1.9);
  const caldera = g.createRadialGradient(w * 0.54, floorY + 25 * s, 20 * s, w * 0.54, floorY, w * 0.58);
  caldera.addColorStop(0, `rgba(255, 134, 34, ${(0.42 * calderaPulse).toFixed(2)})`);
  caldera.addColorStop(0.38, `rgba(214, 48, 24, ${(0.24 * calderaPulse).toFixed(2)})`);
  caldera.addColorStop(0.75, 'rgba(94, 16, 22, 0.08)');
  caldera.addColorStop(1, 'rgba(13, 6, 11, 0)');
  g.fillStyle = caldera;
  g.fillRect(0, 0, w, h);

  // 2. Jagged distant underwater volcanic caldera silhouette
  g.fillStyle = '#18090e';
  g.beginPath();
  g.moveTo(0, floorY);
  g.lineTo(w * 0.09, h * 0.44);
  g.lineTo(w * 0.19, h * 0.55);
  g.lineTo(w * 0.32, h * 0.39);
  g.lineTo(w * 0.44, h * 0.58);
  g.lineTo(w * 0.62, h * 0.52);
  g.lineTo(w * 0.76, h * 0.36);
  g.lineTo(w * 0.88, h * 0.49);
  g.lineTo(w, h * 0.41);
  g.lineTo(w, floorY + 30);
  g.lineTo(0, floorY + 30);
  g.closePath();
  g.fill();

  // Warm rim glow along caldera peaks
  g.strokeStyle = 'rgba(255, 116, 42, 0.25)';
  g.lineWidth = Math.max(1.2, 2 * s);
  g.stroke();

  // 3. Smoking hydrothermal magma vent chimneys ("Black Smokers")
  const vents = [
    { u: 0.14, hFrac: 0.25, wFrac: 0.055, ph: 0.3 },
    { u: 0.36, hFrac: 0.18, wFrac: 0.042, ph: 1.7 },
    { u: 0.67, hFrac: 0.28, wFrac: 0.062, ph: 2.9 },
    { u: 0.87, hFrac: 0.22, wFrac: 0.050, ph: 4.1 },
  ];

  for (const v of vents) {
    const vx = v.u * w;
    const vh = v.hFrac * h;
    const vw = v.wFrac * w;
    const topY = floorY - vh + 12 * s;

    // Billowing warm-backlit mineral smoke plumes rising from chimney mouth
    for (let p = 0; p < 6; p++) {
      const cycle = (((t * 0.34 + p / 6 + v.ph * 0.13) % 1) + 1) % 1;
      const py = topY - cycle * h * 0.42;
      const px = vx + Math.sin(cycle * 5 + t * 1.4 + v.ph) * 18 * s * cycle;
      const pr = (12 + cycle * 38) * s;
      const alpha = Math.sin(cycle * Math.PI) * 0.34;
      const sg = g.createRadialGradient(px, py + pr * 0.2, pr * 0.1, px, py, pr);
      sg.addColorStop(0, `rgba(255, 118, 48, ${(alpha * 0.85 * (1 - cycle)).toFixed(3)})`);
      sg.addColorStop(0.55, `rgba(54, 24, 34, ${(alpha * 0.95).toFixed(3)})`);
      sg.addColorStop(1, 'rgba(20, 8, 14, 0)');
      g.fillStyle = sg;
      g.beginPath();
      g.arc(px, py, pr, 0, TAU);
      g.fill();
    }

    // Chimney body (craggy tapered basalt tower)
    const cg = g.createLinearGradient(vx - vw * 0.5, topY, vx + vw * 0.5, floorY);
    cg.addColorStop(0, '#361b20');
    cg.addColorStop(0.5, '#211016');
    cg.addColorStop(1, '#12080c');
    g.fillStyle = cg;
    g.beginPath();
    g.moveTo(vx - vw * 0.28, topY);
    g.lineTo(vx + vw * 0.28, topY);
    g.lineTo(vx + vw * 0.55, floorY + 18 * s);
    g.lineTo(vx - vw * 0.58, floorY + 18 * s);
    g.closePath();
    g.fill();

    // Molten magma throat glowing inside vent rim
    const glow = 0.72 + 0.28 * Math.sin(t * 3.8 + v.ph);
    g.save();
    g.globalCompositeOperation = 'lighter';
    const mg = g.createRadialGradient(vx, topY, 2, vx, topY, vw * 0.75);
    mg.addColorStop(0, `rgba(255, 242, 140, ${(0.9 * glow).toFixed(2)})`);
    mg.addColorStop(0.35, `rgba(255, 110, 22, ${(0.65 * glow).toFixed(2)})`);
    mg.addColorStop(1, 'rgba(255, 40, 0, 0)');
    g.fillStyle = mg;
    g.beginPath();
    g.arc(vx, topY, vw * 0.75, 0, TAU);
    g.fill();
    g.restore();

    // Vertical glowing magma vein on chimney flank
    g.strokeStyle = `rgba(255, 128, 34, ${(0.55 * glow).toFixed(2)})`;
    g.lineWidth = Math.max(1.2, 2.2 * s);
    g.beginPath();
    g.moveTo(vx - vw * 0.05, topY + 4 * s);
    g.lineTo(vx + vw * 0.08, topY + vh * 0.45);
    g.lineTo(vx - vw * 0.1, topY + vh * 0.85);
    g.stroke();
  }

  // 4. Rising translucent heat-shimmer shafts
  drawLightShafts(g, w, h, t, {
    count: 4,
    topY: h * 0.12,
    bottomY: floorY + 10 * s,
    skew: 0.05,
    widthFrac: 0.08,
    colorTop: 'rgba(255, 82, 34, 0.03)',
    colorMid: 'rgba(255, 140, 42, 0.10)',
    speed: 1.2,
  });

  // 5. Dark basalt seafloor with pulsing molten orange-gold lava cracks!
  const floorGrad = g.createLinearGradient(0, floorY - 8 * s, 0, h);
  floorGrad.addColorStop(0, '#29151c');
  floorGrad.addColorStop(0.45, '#190c12');
  floorGrad.addColorStop(1, '#0d060a');
  g.fillStyle = floorGrad;
  g.beginPath();
  g.moveTo(0, floorY + 8 * s);
  g.lineTo(w * 0.16, floorY - 5 * s);
  g.lineTo(w * 0.35, floorY + 9 * s);
  g.lineTo(w * 0.56, floorY - 7 * s);
  g.lineTo(w * 0.78, floorY + 6 * s);
  g.lineTo(w, floorY - 4 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Warm rim edge across basalt horizon
  g.strokeStyle = 'rgba(255, 130, 48, 0.42)';
  g.lineWidth = Math.max(1.4, 2.2 * s);
  g.beginPath();
  g.moveTo(0, floorY + 8 * s);
  g.lineTo(w * 0.16, floorY - 5 * s);
  g.lineTo(w * 0.35, floorY + 9 * s);
  g.lineTo(w * 0.56, floorY - 7 * s);
  g.lineTo(w * 0.78, floorY + 6 * s);
  g.lineTo(w, floorY - 4 * s);
  g.stroke();

  // Pulsing branching magma fissures across the basalt floor
  const cracks = [
    [[0.06, 0.85], [0.16, 0.88], [0.24, 0.83], [0.33, 0.91], [0.42, 0.97]],
    [[0.24, 0.83], [0.29, 0.79], [0.36, 0.82]],
    [[0.44, 0.84], [0.54, 0.89], [0.64, 0.84], [0.73, 0.93], [0.81, 0.98]],
    [[0.54, 0.89], [0.60, 0.95], [0.51, 0.99]],
    [[0.71, 0.82], [0.83, 0.86], [0.95, 0.82]],
  ];
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let c = 0; c < cracks.length; c++) {
    const pts = cracks[c];
    const pulse = 0.65 + 0.35 * Math.sin(t * 2.5 + c * 1.4);
    const trace = () => {
      g.beginPath();
      pts.forEach(([pu, pv], idx) => {
        if (idx === 0) g.moveTo(pu * w, pv * h);
        else g.lineTo(pu * w, pv * h);
      });
    };
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = `rgba(255, 68, 12, ${(0.38 * pulse).toFixed(2)})`;
    g.lineWidth = 11 * s;
    trace();
    g.stroke();

    g.strokeStyle = `rgba(255, 148, 28, ${(0.82 * pulse).toFixed(2)})`;
    g.lineWidth = 4.2 * s;
    trace();
    g.stroke();

    g.strokeStyle = `rgba(255, 244, 168, ${(0.95 * pulse).toFixed(2)})`;
    g.lineWidth = 1.6 * s;
    trace();
    g.stroke();
  }
  g.restore();

  // 6. Rising crimson-gold heat embers
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < EMBERS.length; i++) {
    const e = EMBERS[i];
    const frac = (((e.v - t * e.spd) % 1) + 1) % 1;
    const ex = e.u * w + Math.sin(t * 2.2 + e.ph + frac * 6) * e.sway * s;
    const ey = frac * h * 0.95;
    const fade = Math.min(1, frac * 3.5) * Math.min(1, (1 - frac) * 4);
    const flicker = 0.55 + 0.45 * Math.sin(t * 8 + e.ph);
    const r = e.r * s * (0.65 + (1 - frac) * 0.5);
    g.globalAlpha = fade * flicker;
    g.fillStyle = e.hot > 0.55 ? '#ffdf6b' : '#ff5a1f';
    g.beginPath();
    g.arc(ex, ey, r, 0, TAU);
    g.fill();
    g.globalAlpha = fade * flicker * 0.28;
    g.fillStyle = '#ff3b00';
    g.beginPath();
    g.arc(ex, ey, r * 3.2, 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(12, 3, 6, 0.65)', 0.62);
}

// ---------------------------------------------------------------------------
// SCENE 4: 'wild_kelp' — 荧光海带幽谷 (Bioluminescent Deep-Sea Kelp Cavern)
// ---------------------------------------------------------------------------
function drawWildKelp(g, w, h, t) {
  const floorY = h * 0.79;
  const s = Math.min(w / 1280, h / 520);

  // 1. Enchanted emerald-teal deep cavern backdrop
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#031214');
  bg.addColorStop(0.38, '#082c2c');
  bg.addColorStop(0.75, '#0e473f');
  bg.addColorStop(1, '#06211e');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Soft bioluminescent jade haze in mid-cavern
  const haze = g.createRadialGradient(w * 0.48, h * 0.46, 20, w * 0.48, h * 0.46, w * 0.52);
  haze.addColorStop(0, 'rgba(54, 214, 158, 0.22)');
  haze.addColorStop(0.55, 'rgba(20, 118, 98, 0.09)');
  haze.addColorStop(1, 'rgba(3, 18, 20, 0)');
  g.fillStyle = haze;
  g.fillRect(0, 0, w, h);

  // Soft emerald-cyan light shafts filtering through canopy
  drawLightShafts(g, w, h, t, {
    count: 5,
    topY: 0,
    bottomY: floorY + 25 * s,
    skew: 0.08,
    widthFrac: 0.08,
    colorTop: 'rgba(124, 255, 210, 0.16)',
    colorMid: 'rgba(56, 214, 162, 0.06)',
    speed: 0.42,
  });

  // 2. Far kelp layer (misty silhouettes)
  for (const k of KELP_STALKS) {
    if (k.layer !== 0) continue;
    drawKelpFrond(g, k.u * w, floorY + 24 * s, k.h * h, k.blades, k.width * s * 0.85, '#062824', '#0b443b', '#1b7a62', t, k.ph);
  }

  // Cavern stone overhang silhouettes framing upper corners
  g.fillStyle = '#051a19';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(w * 0.34, 0);
  g.quadraticCurveTo(w * 0.16, h * 0.16, 0, h * 0.24);
  g.closePath();
  g.fill();

  g.beginPath();
  g.moveTo(w, 0);
  g.lineTo(w * 0.66, 0);
  g.quadraticCurveTo(w * 0.84, h * 0.15, w, h * 0.26);
  g.closePath();
  g.fill();

  // 3. Midground lush emerald-jade giant kelp fronds
  for (const k of KELP_STALKS) {
    if (k.layer !== 1) continue;
    drawKelpFrond(g, k.u * w, floorY + 28 * s, k.h * h * 1.05, k.blades, k.width * s, '#0b3d30', '#187c5b', '#4de8a3', t, k.ph);
  }

  // 4. Lush mossy seabed ledges
  // Upper moss shelf
  g.fillStyle = '#0b332b';
  g.beginPath();
  g.moveTo(0, floorY + 12 * s);
  g.bezierCurveTo(w * 0.22, floorY - 18 * s, w * 0.45, floorY + 10 * s, w * 0.68, floorY - 12 * s);
  g.bezierCurveTo(w * 0.82, floorY - 22 * s, w * 0.92, floorY - 4 * s, w, floorY - 10 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Foreground velvety mossy ledge
  const moss = g.createLinearGradient(0, floorY - 6 * s, 0, h);
  moss.addColorStop(0, '#2a8f63');
  moss.addColorStop(0.24, '#175943');
  moss.addColorStop(0.7, '#0d362c');
  moss.addColorStop(1, '#061c18');
  g.fillStyle = moss;
  g.beginPath();
  g.moveTo(0, floorY + 4 * s);
  g.bezierCurveTo(w * 0.28, floorY + 18 * s, w * 0.66, floorY - 8 * s, w, floorY + 10 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Glowing moss cushion pillows & jade sea-mushrooms
  for (let i = 0; i < 9; i++) {
    const px = (0.06 + i * 0.11) * w;
    const py = floorY + (6 + Math.sin(i * 1.9) * 8) * s;
    const glow = 0.6 + 0.4 * Math.sin(t * 2.2 + i * 1.3);
    g.fillStyle = `rgba(98, 255, 186, ${(0.18 * glow).toFixed(2)})`;
    g.beginPath();
    g.ellipse(px, py - 4 * s, 26 * s, 10 * s, 0, 0, TAU);
    g.fill();
    g.fillStyle = '#3bd68d';
    g.beginPath();
    g.ellipse(px, py, 18 * s, 6 * s, 0, Math.PI, TAU);
    g.fill();
  }

  // 5. Foreground framing kelp fronds near far left & right margins
  for (const k of KELP_STALKS) {
    if (k.layer !== 2) continue;
    if (k.u > 0.20 && k.u < 0.80) continue; // keep center playable arena clean!
    drawKelpFrond(g, k.u * w, h + 12 * s, k.h * h * 1.15, k.blades, k.width * s * 1.2, '#06261e', '#115e46', '#56f5aa', t, k.ph);
  }

  // 6. Floating glowing cyan-green spore lanterns!
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 28; i++) {
    const m = MOTES[i];
    const frac = (((m.v - t * (0.018 + m.spd * 0.65)) % 1) + 1) % 1;
    const lx = m.u * w + Math.sin(t * 1.3 + m.ph) * 16 * s;
    const ly = frac * h * 0.92;
    const pulse = 0.65 + 0.35 * Math.sin(t * 2.6 + m.ph);
    const isLantern = i % 3 === 0;
    const r = (isLantern ? 4.4 : 2.1) * s;
    const col = m.hue === 0 ? '#6effdb' : m.hue === 1 ? '#b2ff78' : '#4eeeff';

    const gl = g.createRadialGradient(lx, ly, 0.5, lx, ly, r * (isLantern ? 5.2 : 3.2));
    gl.addColorStop(0, '#ffffff');
    gl.addColorStop(0.28, col);
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = pulse * (isLantern ? 0.85 : 0.6);
    g.fillStyle = gl;
    g.beginPath();
    g.arc(lx, ly, r * (isLantern ? 5.2 : 3.2), 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(2, 12, 12, 0.56)', 0.52);
}

// ---------------------------------------------------------------------------
// SCENE 5: 'wild_reef' — 沉船珊瑚礁 (Sunken Nautical Iron-Hull Coral Reef)
// ---------------------------------------------------------------------------
function drawWildReef(g, w, h, t) {
  const floorY = h * 0.78;
  const s = Math.min(w / 1280, h / 520);

  // 1. Bright clear cerulean-azure reef water
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#176791');
  bg.addColorStop(0.35, '#124e78');
  bg.addColorStop(0.75, '#0d3659');
  bg.addColorStop(1, '#09243d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Sunlit underwater caustic shafts
  drawLightShafts(g, w, h, t, {
    count: 5,
    topY: 0,
    bottomY: floorY + 25 * s,
    skew: -0.09,
    widthFrac: 0.085,
    colorTop: 'rgba(182, 248, 255, 0.22)',
    colorMid: 'rgba(92, 212, 240, 0.08)',
    speed: 0.6,
  });

  // 2. Weathered submerged nautical iron-hull shipwreck silhouette in mid-background!
  g.save();
  // Tilted sunken stern/hull on the right-center background
  g.translate(w * 0.64, floorY + 8 * s);
  g.rotate(-0.14);
  // Broken mast & yardarm
  g.strokeStyle = 'rgba(28, 48, 68, 0.78)';
  g.lineWidth = 7 * s;
  g.beginPath();
  g.moveTo(-40 * s, -28 * s);
  g.lineTo(-46 * s, -220 * s);
  g.moveTo(-105 * s, -150 * s);
  g.lineTo(24 * s, -138 * s);
  g.stroke();

  // Exposed curved ship timber ribs
  g.strokeStyle = '#334d63';
  g.lineWidth = 6 * s;
  for (let i = 0; i < 6; i++) {
    const rx = -135 * s + i * 32 * s;
    g.beginPath();
    g.moveTo(rx, 10 * s);
    g.quadraticCurveTo(rx - 14 * s, -52 * s, rx + 10 * s, -98 * s);
    g.stroke();
  }

  // Iron-clad riveted hull body
  const hullG = g.createLinearGradient(0, -85 * s, 0, 26 * s);
  hullG.addColorStop(0, '#465d73');
  hullG.addColorStop(0.55, '#2b3e52');
  hullG.addColorStop(1, '#182738');
  g.fillStyle = hullG;
  g.beginPath();
  g.moveTo(-195 * s, -48 * s);
  g.lineTo(170 * s, -68 * s);
  g.quadraticCurveTo(205 * s, -22 * s, 165 * s, 26 * s);
  g.lineTo(-175 * s, 24 * s);
  g.quadraticCurveTo(-215 * s, -8 * s, -195 * s, -48 * s);
  g.closePath();
  g.fill();

  // Oxidized brass rim & circular portholes
  g.strokeStyle = 'rgba(130, 198, 214, 0.35)';
  g.lineWidth = 2.5 * s;
  g.stroke();
  for (let p = 0; p < 5; p++) {
    const px = -125 * s + p * 60 * s;
    const py = -26 * s - p * 3 * s;
    g.fillStyle = '#0e1e2e';
    g.beginPath();
    g.arc(px, py, 10 * s, 0, TAU);
    g.fill();
    g.strokeStyle = '#759eb0';
    g.lineWidth = 2.2 * s;
    g.stroke();
  }
  g.restore();

  // Left sunken wooden beam & dangling anchor chain silhouette
  g.save();
  g.strokeStyle = 'rgba(26, 54, 78, 0.72)';
  g.lineWidth = 10 * s;
  g.beginPath();
  g.moveTo(w * 0.06, floorY + 12 * s);
  g.lineTo(w * 0.22, floorY - 96 * s);
  g.stroke();
  g.lineWidth = 3 * s;
  g.setLineDash([7 * s, 5 * s]);
  g.beginPath();
  g.moveTo(w * 0.19, floorY - 82 * s);
  g.quadraticCurveTo(w * 0.16, floorY - 30 * s, w * 0.25, floorY + 10 * s);
  g.stroke();
  g.setLineDash([]);
  g.restore();

  // 3. Schools of tiny glowing silhouette minnows swimming in arcs!
  for (const shoal of MINNOW_SHOALS) {
    const centerU = (((shoal.baseU + t * shoal.spd * shoal.dir) % 1.24) + 1.24) % 1.24 - 0.12;
    const cx = centerU * w;
    const cy = shoal.baseV * h + Math.sin(t * 1.4 + shoal.ph) * 14 * s;
    for (let i = 0; i < shoal.count; i++) {
      const fx = cx + (hash01(i * 11 + shoal.ph) - 0.5) * 86 * s * shoal.scale;
      const fy = cy + (hash01(i * 13 + shoal.ph) - 0.5) * 34 * s * shoal.scale + Math.sin(t * 4.5 + i) * 2.5 * s;
      const fl = 9.5 * s * shoal.scale;
      const fh = 3.4 * s * shoal.scale;
      const d = shoal.dir;
      g.fillStyle = i % 3 === 0 ? 'rgba(154, 245, 255, 0.65)' : 'rgba(104, 212, 242, 0.48)';
      g.beginPath();
      g.ellipse(fx, fy, fl * 0.5, fh * 0.5, 0, 0, TAU);
      g.fill();
      // Forked tail
      g.beginPath();
      g.moveTo(fx - d * fl * 0.42, fy);
      g.lineTo(fx - d * fl * 0.85, fy - fh * 0.72);
      g.lineTo(fx - d * fl * 0.85, fy + fh * 0.72);
      g.closePath();
      g.fill();
    }
  }

  // 4. Bright sandy reef floor with rippling light caustics
  const sand = g.createLinearGradient(0, floorY - 10 * s, 0, h);
  sand.addColorStop(0, '#c8d4ba');
  sand.addColorStop(0.28, '#95b2a8');
  sand.addColorStop(0.7, '#58828c');
  sand.addColorStop(1, '#315669');
  g.fillStyle = sand;
  g.beginPath();
  g.moveTo(0, floorY + 6 * s);
  g.bezierCurveTo(w * 0.3, floorY - 12 * s, w * 0.64, floorY + 14 * s, w, floorY - 4 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  drawSeabedCaustics(g, w, h, floorY, h * 0.96, t, 'rgba(205, 252, 255, 0.36)');

  // 5. Vibrant pink, amber, & turquoise coral fans encrusting the reef & wreck!
  drawCoralFan(g, w * 0.09, floorY + 14 * s, 1.15 * s, -0.14, '#c9386b', '#ff8cb4', t, 0.4);
  drawCoralFan(g, w * 0.18, floorY + 18 * s, 0.88 * s, 0.10, '#d97b29', '#ffd466', t, 1.5);
  drawCoralFan(g, w * 0.47, floorY + 12 * s, 0.75 * s, -0.05, '#c43e8b', '#ff96d0', t, 2.4);
  drawCoralFan(g, w * 0.61, floorY + 2 * s, 0.92 * s, 0.12, '#e08230', '#ffe078', t, 3.2);
  drawCoralFan(g, w * 0.77, floorY + 10 * s, 1.05 * s, -0.10, '#169696', '#6efae8', t, 4.1);
  drawCoralFan(g, w * 0.91, floorY + 16 * s, 1.18 * s, 0.08, '#cc3a6e', '#ff8eb8', t, 5.0);

  // Smooth brain-coral & reef boulders
  const rocks = [
    { u: 0.05, r: 26, c: '#366075' },
    { u: 0.24, r: 18, c: '#487687' },
    { u: 0.84, r: 24, c: '#3a687d' },
    { u: 0.95, r: 30, c: '#294d61' },
  ];
  for (const rk of rocks) {
    g.fillStyle = rk.c;
    g.beginPath();
    g.ellipse(rk.u * w, floorY + 18 * s, rk.r * 1.45 * s, rk.r * 0.75 * s, 0, Math.PI, TAU);
    g.fill();
  }

  // Ascending sparkling reef bubbles
  for (let i = 0; i < 20; i++) {
    const m = MOTES[i];
    const frac = (((m.v - t * (0.04 + m.spd)) % 1) + 1) % 1;
    const bx = m.u * w + Math.sin(t * 2.2 + m.ph) * 6 * s;
    const by = frac * h * 0.92;
    const r = (1.5 + m.r) * s;
    g.strokeStyle = 'rgba(210, 250, 255, 0.52)';
    g.lineWidth = Math.max(1, 1.1 * s);
    g.beginPath();
    g.arc(bx, by, r, 0, TAU);
    g.stroke();
  }
}

// ---------------------------------------------------------------------------
// SCENE 6: 'wild_mist' — 幽影迷雾海沟 (Twilight-Violet Foggy Abyssal Trench)
// ---------------------------------------------------------------------------
function drawWildMist(g, w, h, t) {
  const floorY = h * 0.79;
  const s = Math.min(w / 1280, h / 520);

  // 1. Eerie twilight-violet abyssal trench gradient
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#080517');
  bg.addColorStop(0.38, '#161036');
  bg.addColorStop(0.76, '#261d52');
  bg.addColorStop(1, '#100b26');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Pale ghostly silver-violet trench glow in deep center
  const tGlow = g.createRadialGradient(w * 0.5, h * 0.42, 16, w * 0.5, h * 0.45, w * 0.52);
  tGlow.addColorStop(0, 'rgba(154, 146, 238, 0.22)');
  tGlow.addColorStop(0.55, 'rgba(72, 62, 152, 0.09)');
  tGlow.addColorStop(1, 'rgba(8, 5, 23, 0)');
  g.fillStyle = tGlow;
  g.fillRect(0, 0, w, h);

  // 2. Sheer jagged abyssal trench walls framing left & right
  g.fillStyle = '#0d0921';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(w * 0.22, 0);
  g.lineTo(w * 0.16, h * 0.24);
  g.lineTo(w * 0.21, h * 0.48);
  g.lineTo(w * 0.13, h * 0.70);
  g.lineTo(w * 0.18, floorY + 20 * s);
  g.lineTo(0, floorY + 20 * s);
  g.closePath();
  g.fill();

  g.beginPath();
  g.moveTo(w, 0);
  g.lineTo(w * 0.78, 0);
  g.lineTo(w * 0.85, h * 0.26);
  g.lineTo(w * 0.79, h * 0.50);
  g.lineTo(w * 0.87, h * 0.72);
  g.lineTo(w * 0.82, floorY + 20 * s);
  g.lineTo(w, floorY + 20 * s);
  g.closePath();
  g.fill();

  // 3. Ghostly bioluminescent jellyfish silhouettes far in the background!
  for (const jf of JELLYFISH) {
    drawJellyfish(g, jf.u * w, jf.v * h, jf.s * s, t, jf.ph, jf.tint);
  }

  // 4. Slowly drifting layered silver-indigo fog ribbons (back layer)
  const drawFogRibbon = (baseY, thickness, speed, dir, alpha, tint) => {
    g.save();
    const grad = g.createLinearGradient(0, baseY - thickness, 0, baseY + thickness);
    grad.addColorStop(0, 'rgba(180, 188, 240, 0)');
    grad.addColorStop(0.5, tint.replace('ALPHA', alpha.toFixed(3)));
    grad.addColorStop(1, 'rgba(180, 188, 240, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, baseY + thickness);
    for (let px = 0; px <= w + 32; px += 28) {
      const wave = Math.sin(px * 0.0055 + t * speed * dir) * thickness * 0.45
        + Math.cos(px * 0.011 - t * speed * 0.6 * dir) * thickness * 0.2;
      g.lineTo(px, baseY - thickness * 0.4 + wave);
    }
    g.lineTo(w, baseY + thickness);
    g.closePath();
    g.fill();
    g.restore();
  };

  drawFogRibbon(h * 0.26, 48 * s, 0.45, 1, 0.14, 'rgba(176, 186, 242, ALPHA)');
  drawFogRibbon(h * 0.48, 62 * s, 0.35, -1, 0.18, 'rgba(154, 146, 232, ALPHA)');

  // 5. Craggy obsidian-violet trench seafloor
  const fl = g.createLinearGradient(0, floorY - 10 * s, 0, h);
  fl.addColorStop(0, '#271e4d');
  fl.addColorStop(0.42, '#161133');
  fl.addColorStop(1, '#09071a');
  g.fillStyle = fl;
  g.beginPath();
  g.moveTo(0, floorY + 10 * s);
  g.lineTo(w * 0.18, floorY - 6 * s);
  g.lineTo(w * 0.38, floorY + 10 * s);
  g.lineTo(w * 0.62, floorY - 8 * s);
  g.lineTo(w * 0.84, floorY + 8 * s);
  g.lineTo(w, floorY - 4 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  g.strokeStyle = 'rgba(178, 188, 255, 0.30)';
  g.lineWidth = Math.max(1.2, 2 * s);
  g.beginPath();
  g.moveTo(0, floorY + 10 * s);
  g.lineTo(w * 0.18, floorY - 6 * s);
  g.lineTo(w * 0.38, floorY + 10 * s);
  g.lineTo(w * 0.62, floorY - 8 * s);
  g.lineTo(w * 0.84, floorY + 8 * s);
  g.lineTo(w, floorY - 4 * s);
  g.stroke();

  // Foreground low drifting silver-indigo fog ribbons hugging the trench floor
  drawFogRibbon(h * 0.72, 58 * s, 0.55, 1, 0.22, 'rgba(194, 202, 248, ALPHA)');
  drawFogRibbon(h * 0.86, 44 * s, 0.72, -1, 0.19, 'rgba(148, 168, 240, ALPHA)');

  // Faint drifting ghostly violet & cyan motes
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 28; i++) {
    const m = MOTES[i];
    const mx = ((m.u + t * 0.012 * (i % 2 === 0 ? 1 : -1) + 1) % 1) * w;
    const my = m.v * h * 0.92 + Math.sin(t * m.drift + m.ph) * 8 * s;
    const tw = 0.35 + 0.65 * Math.sin(t * 2.1 + m.ph);
    g.globalAlpha = tw * 0.62;
    g.fillStyle = m.hue === 0 ? '#a6c8ff' : m.hue === 1 ? '#d4a6ff' : '#7ef0ff';
    g.beginPath();
    g.arc(mx, my, m.r * 1.15 * s, 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(5, 3, 15, 0.64)', 0.6);
}

// ---------------------------------------------------------------------------
// SCENE 7: 'event_wreck' — 鲸胃沉船奇遇 (Organic Whale-Stomach Mucosal Folds)
// ---------------------------------------------------------------------------
function drawEventWreck(g, w, h, t) {
  const floorY = h * 0.78;
  const s = Math.min(w / 1280, h / 520);
  const breathe = Math.sin(t * 0.95) * 5 * s;

  // 1. Deep organic plum & crimson whale-stomach cavern backdrop
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#160715');
  bg.addColorStop(0.38, '#2d0f25');
  bg.addColorStop(0.75, '#471832');
  bg.addColorStop(1, '#1d0a19');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Subtle warm crimson interior glow
  const inner = g.createRadialGradient(w * 0.56, h * 0.45, 20, w * 0.56, h * 0.45, w * 0.55);
  inner.addColorStop(0, 'rgba(168, 54, 96, 0.25)');
  inner.addColorStop(0.6, 'rgba(92, 24, 58, 0.12)');
  inner.addColorStop(1, 'rgba(20, 7, 18, 0)');
  g.fillStyle = inner;
  g.fillRect(0, 0, w, h);

  // 2. Sweeping organic mucosal stomach folds (rugae) arching along cavern walls!
  const drawMucosalFold = (xStart, yStart, cpX, cpY, xEnd, yEnd, thick, colDark, colRim) => {
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = colDark;
    g.lineWidth = thick;
    g.beginPath();
    g.moveTo(xStart, yStart);
    g.quadraticCurveTo(cpX, cpY, xEnd, yEnd);
    g.stroke();

    // Glossy crimson-violet moisture rim
    g.strokeStyle = colRim;
    g.lineWidth = Math.max(1.8, thick * 0.16);
    g.beginPath();
    g.moveTo(xStart, yStart - thick * 0.26);
    g.quadraticCurveTo(cpX, cpY - thick * 0.26, xEnd, yEnd - thick * 0.26);
    g.stroke();
    g.restore();
  };

  // Back arching stomach wall folds
  for (let i = 0; i < 6; i++) {
    const f = i / 5;
    const x0 = w * (-0.05 + f * 0.32);
    const x1 = w * (0.28 + f * 0.78);
    const yPeak = h * (0.08 + Math.abs(f - 0.5) * 0.18) + breathe * (i % 2 === 0 ? 1 : -0.7);
    drawMucosalFold(x0, floorY + 22 * s, (x0 + x1) * 0.5, yPeak, x1, floorY + 22 * s, 26 * s, 'rgba(56, 17, 42, 0.72)', 'rgba(182, 72, 114, 0.22)');
  }

  // Prominent sculpted side mucosal cavern ridges
  drawMucosalFold(-20 * s, h * 0.08, w * 0.18 + breathe, h * 0.42, w * 0.08, floorY + 25 * s, 54 * s, '#2b0d22', 'rgba(196, 86, 128, 0.34)');
  drawMucosalFold(w + 20 * s, h * 0.06, w * 0.80 - breathe, h * 0.38, w * 0.90, floorY + 25 * s, 58 * s, '#2b0d22', 'rgba(196, 86, 128, 0.34)');
  drawMucosalFold(w * 0.04, -18 * s, w * 0.5, h * 0.17 + breathe, w * 0.96, -18 * s, 44 * s, '#230a1c', 'rgba(176, 68, 110, 0.28)');

  // 3. Dramatic misty spotlight shafts highlighting the sunken merchant wreck site!
  g.save();
  g.globalCompositeOperation = 'lighter';
  const shafts = [
    { xTop: w * 0.56, xBot: w * 0.65, wTop: w * 0.07, wBot: w * 0.22, col: 'rgba(136, 238, 255, 0.16)' },
    { xTop: w * 0.66, xBot: w * 0.74, wTop: w * 0.05, wBot: w * 0.14, col: 'rgba(218, 168, 255, 0.13)' },
    { xTop: w * 0.32, xBot: w * 0.24, wTop: w * 0.05, wBot: w * 0.13, col: 'rgba(218, 168, 255, 0.08)' },
  ];
  for (let i = 0; i < shafts.length; i++) {
    const sh = shafts[i];
    const sw = Math.sin(t * 0.65 + i * 2) * 10 * s;
    const gr = g.createLinearGradient(sh.xTop, 0, sh.xBot, floorY + 40 * s);
    gr.addColorStop(0, sh.col);
    gr.addColorStop(0.65, sh.col.replace(/0\.\d+\)/, '0.05)'));
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(sh.xTop - sh.wTop * 0.5 + sw, 0);
    g.lineTo(sh.xTop + sh.wTop * 0.5 + sw, 0);
    g.lineTo(sh.xBot + sh.wBot * 0.5 + sw, floorY + 35 * s);
    g.lineTo(sh.xBot - sh.wBot * 0.5 + sw, floorY + 35 * s);
    g.closePath();
    g.fill();
  }
  g.restore();

  // 4. Rocky & organic stomach-ridge floor
  const fl = g.createLinearGradient(0, floorY - 12 * s, 0, h);
  fl.addColorStop(0, '#471d36');
  fl.addColorStop(0.35, '#2b1024');
  fl.addColorStop(1, '#140612');
  g.fillStyle = fl;
  g.beginPath();
  g.moveTo(0, floorY + 6 * s);
  g.bezierCurveTo(w * 0.24, floorY + 18 * s, w * 0.55, floorY - 16 * s, w * 0.78, floorY - 4 * s);
  g.quadraticCurveTo(w * 0.90, floorY + 2 * s, w, floorY - 10 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Glossy wet-ridge highlight & misty reflection puddle near wreck site
  g.strokeStyle = 'rgba(218, 126, 168, 0.36)';
  g.lineWidth = Math.max(1.5, 2.4 * s);
  g.beginPath();
  g.moveTo(0, floorY + 6 * s);
  g.bezierCurveTo(w * 0.24, floorY + 18 * s, w * 0.55, floorY - 16 * s, w * 0.78, floorY - 4 * s);
  g.quadraticCurveTo(w * 0.90, floorY + 2 * s, w, floorY - 10 * s);
  g.stroke();

  // Scattered half-buried shipwreck splinters & barnacled crate silhouettes on floor
  g.fillStyle = '#24121f';
  g.strokeStyle = 'rgba(130, 96, 118, 0.4)';
  g.lineWidth = 1.4 * s;
  g.save();
  g.translate(w * 0.17, floorY + 22 * s);
  g.rotate(-0.18);
  g.fillRect(-18 * s, -12 * s, 36 * s, 24 * s);
  g.strokeRect(-18 * s, -12 * s, 36 * s, 24 * s);
  g.restore();

  // Spotlight glow pool on floor around right-center wreck site
  const pool = g.createRadialGradient(w * 0.67, floorY + 14 * s, 6, w * 0.67, floorY + 14 * s, 125 * s);
  pool.addColorStop(0, 'rgba(94, 242, 212, 0.24)');
  pool.addColorStop(0.55, 'rgba(176, 116, 232, 0.08)');
  pool.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = pool;
  g.beginPath();
  g.ellipse(w * 0.67, floorY + 14 * s, 125 * s, 32 * s, 0, 0, TAU);
  g.fill();

  // Floating misty gastric motes & subtle cyan sparks
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 28; i++) {
    const m = MOTES[i];
    const mx = m.u * w + Math.sin(t * 0.9 + m.ph) * 14 * s;
    const my = (((m.v - t * 0.015) % 1) + 1) % 1 * h * 0.92;
    const tw = 0.4 + 0.6 * Math.sin(t * 2.5 + m.ph);
    g.globalAlpha = tw * 0.58;
    g.fillStyle = m.hue === 0 ? '#78f5dc' : m.hue === 1 ? '#f0a6d4' : '#c8a6ff';
    g.beginPath();
    g.arc(mx, my, m.r * s, 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(12, 3, 12, 0.66)', 0.6);
}

// ---------------------------------------------------------------------------
// SCENE 8: 'event_sac' — 鲸腹发光消化囊 (Bioluminescent Whale-Belly Chamber)
// ---------------------------------------------------------------------------
function drawEventSac(g, w, h, t) {
  const floorY = h * 0.80;
  const s = Math.min(w / 1280, h / 520);

  // 1. Translucent indigo-violet-teal bioluminescent chamber backdrop
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#070720');
  bg.addColorStop(0.4, '#14154a');
  bg.addColorStop(0.78, '#1e2c6b');
  bg.addColorStop(1, '#0d143b');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Breathing bioluminescent heartlight behind chamber
  const bioPulse = 0.82 + 0.18 * Math.sin(t * 1.7);
  const aura = g.createRadialGradient(w * 0.56, h * 0.46, 15, w * 0.56, h * 0.46, w * 0.55);
  aura.addColorStop(0, `rgba(92, 238, 255, ${(0.26 * bioPulse).toFixed(2)})`);
  aura.addColorStop(0.45, `rgba(128, 92, 242, ${(0.18 * bioPulse).toFixed(2)})`);
  aura.addColorStop(1, 'rgba(7, 7, 32, 0)');
  g.fillStyle = aura;
  g.fillRect(0, 0, w, h);

  // 2. Softly pulsing ribbed translucent organic membranes arching overhead!
  for (let i = 0; i < 6; i++) {
    const f = i / 5;
    const wave = Math.sin(t * 1.8 - i * 0.75);
    const pulseAlpha = 0.20 + 0.14 * (wave * 0.5 + 0.5);
    const yApex = h * (0.06 + f * 0.14) + wave * 4 * s;
    const xL = w * (-0.08 + f * 0.12);
    const xR = w * (1.08 - f * 0.12);

    // Translucent membrane veil
    const mg = g.createLinearGradient(0, yApex, 0, floorY);
    mg.addColorStop(0, `rgba(120, 108, 240, ${(pulseAlpha * 0.9).toFixed(3)})`);
    mg.addColorStop(0.5, `rgba(68, 214, 238, ${(pulseAlpha * 0.45).toFixed(3)})`);
    mg.addColorStop(1, 'rgba(20, 24, 72, 0)');
    g.strokeStyle = mg;
    g.lineWidth = (18 - i * 1.6) * s;
    g.beginPath();
    g.moveTo(xL, floorY + 24 * s);
    g.quadraticCurveTo(w * 0.5, yApex - h * 0.14, xR, floorY + 24 * s);
    g.stroke();

    // Glowing inner rib nerve line
    g.strokeStyle = i % 2 === 0
      ? `rgba(104, 246, 255, ${(pulseAlpha * 1.45).toFixed(3)})`
      : `rgba(186, 146, 255, ${(pulseAlpha * 1.35).toFixed(3)})`;
    g.lineWidth = Math.max(1.2, 2.2 * s);
    g.stroke();
  }

  // 3. Hanging glowing cilia tendrils swaying gracefully from ceiling arches!
  g.save();
  g.lineCap = 'round';
  for (let i = 0; i < 15; i++) {
    const cx = (0.04 + i * 0.066 + (hash01(i * 5 + 3) - 0.5) * 0.025) * w;
    const len = (48 + hash01(i * 5 + 4) * 95) * s;
    const sway = Math.sin(t * 1.55 + i * 0.85) * 14 * s;
    const isCyan = i % 2 === 0;
    const cg = g.createLinearGradient(cx, 0, cx + sway, len);
    cg.addColorStop(0, 'rgba(64, 58, 168, 0.25)');
    cg.addColorStop(0.7, isCyan ? 'rgba(90, 238, 255, 0.55)' : 'rgba(188, 142, 255, 0.55)');
    cg.addColorStop(1, '#ffffff');
    g.strokeStyle = cg;
    g.lineWidth = Math.max(1.2, 2.0 * s);
    g.beginPath();
    g.moveTo(cx, -4);
    g.quadraticCurveTo(cx + sway * 0.45, len * 0.55, cx + sway, len);
    g.stroke();

    // Glowing pearl droplet at cilia tip
    const gl = g.createRadialGradient(cx + sway, len, 0.5, cx + sway, len, 10 * s);
    gl.addColorStop(0, '#ffffff');
    gl.addColorStop(0.35, isCyan ? 'rgba(92, 248, 255, 0.85)' : 'rgba(202, 152, 255, 0.85)');
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl;
    g.beginPath();
    g.arc(cx + sway, len, 10 * s, 0, TAU);
    g.fill();
  }
  g.restore();

  // 4. Smooth glowing membrane floor with luminous pools
  const fl = g.createLinearGradient(0, floorY - 12 * s, 0, h);
  fl.addColorStop(0, '#2a3280');
  fl.addColorStop(0.35, '#191d57');
  fl.addColorStop(1, '#0b0c2e');
  g.fillStyle = fl;
  g.beginPath();
  g.moveTo(0, floorY + 6 * s);
  g.bezierCurveTo(w * 0.28, floorY - 10 * s, w * 0.65, floorY + 14 * s, w, floorY - 6 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  g.strokeStyle = 'rgba(116, 242, 255, 0.45)';
  g.lineWidth = Math.max(1.5, 2.5 * s);
  g.beginPath();
  g.moveTo(0, floorY + 6 * s);
  g.bezierCurveTo(w * 0.28, floorY - 10 * s, w * 0.65, floorY + 14 * s, w, floorY - 6 * s);
  g.stroke();

  // Bioluminescent teal fluid pool reflection on floor
  const pool = g.createRadialGradient(w * 0.66, floorY + 20 * s, 6, w * 0.66, floorY + 20 * s, 140 * s);
  pool.addColorStop(0, `rgba(98, 246, 255, ${(0.34 * bioPulse).toFixed(2)})`);
  pool.addColorStop(0.55, 'rgba(130, 108, 255, 0.14)');
  pool.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = pool;
  g.beginPath();
  g.ellipse(w * 0.66, floorY + 20 * s, 140 * s, 30 * s, 0, 0, TAU);
  g.fill();

  // 5. Floating translucent luminous droplets!
  g.save();
  for (const d of SAC_DROPLETS) {
    const frac = (((d.v - t * d.spd) % 1) + 1) % 1;
    const dx = d.u * w + Math.sin(t * 1.4 + d.ph) * 14 * s;
    const dy = frac * h * 0.90;
    const wobX = 1 + Math.sin(t * 2.8 + d.ph) * 0.12;
    const wobY = 1 / wobX;
    const r = d.r * s;

    // Outer glow halo
    g.globalCompositeOperation = 'lighter';
    const hg = g.createRadialGradient(dx, dy, 0.5, dx, dy, r * 3.1);
    hg.addColorStop(0, d.cyan ? 'rgba(118, 248, 255, 0.45)' : 'rgba(196, 146, 255, 0.42)');
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hg;
    g.beginPath();
    g.arc(dx, dy, r * 3.1, 0, TAU);
    g.fill();

    // Translucent liquid globule + specular crescent
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = d.cyan ? 'rgba(112, 244, 255, 0.34)' : 'rgba(182, 140, 255, 0.34)';
    g.beginPath();
    g.ellipse(dx, dy, r * wobX, r * wobY, 0, 0, TAU);
    g.fill();
    g.strokeStyle = d.cyan ? 'rgba(198, 254, 255, 0.72)' : 'rgba(232, 206, 255, 0.68)';
    g.lineWidth = Math.max(0.8, 1.1 * s);
    g.stroke();

    g.fillStyle = 'rgba(255, 255, 255, 0.85)';
    g.beginPath();
    g.arc(dx - r * 0.3, dy - r * 0.3, Math.max(1, r * 0.25), 0, TAU);
    g.fill();
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(6, 5, 26, 0.56)', 0.5);
}

// ---------------------------------------------------------------------------
// SCENE 9: 'rest_sandbar' — 漂流休整沙洲 (Sheltered Crystal-Sandbar Pocket)
// ---------------------------------------------------------------------------
function drawRestSandbar(g, w, h, t) {
  const poolY = h * 0.74;
  const s = Math.min(w / 1280, h / 520);

  // 1. Calm sheltered cavern pocket backdrop
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#071724');
  bg.addColorStop(0.42, '#0f2f40');
  bg.addColorStop(0.75, '#194a59');
  bg.addColorStop(1, '#0e303c');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Soft warm amber lantern sanctuary glow centered on right-center sandbar!
  const warmPulse = 0.92 + 0.08 * Math.sin(t * 3.4);
  const lantern = g.createRadialGradient(w * 0.64, h * 0.62, 12 * s, w * 0.64, h * 0.60, w * 0.44);
  lantern.addColorStop(0, `rgba(255, 204, 108, ${(0.34 * warmPulse).toFixed(2)})`);
  lantern.addColorStop(0.4, `rgba(255, 148, 62, ${(0.14 * warmPulse).toFixed(2)})`);
  lantern.addColorStop(0.75, 'rgba(68, 212, 178, 0.06)');
  lantern.addColorStop(1, 'rgba(10, 26, 38, 0)');
  g.fillStyle = lantern;
  g.fillRect(0, 0, w, h);

  // 2. Cozy arched crystal-cavern ceiling cradling the sanctuary
  g.fillStyle = '#091d2b';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(w, 0);
  g.lineTo(w, h * 0.44);
  g.bezierCurveTo(w * 0.86, h * 0.18, w * 0.68, h * 0.10, w * 0.50, h * 0.11);
  g.bezierCurveTo(w * 0.32, h * 0.12, w * 0.14, h * 0.20, 0, h * 0.46);
  g.closePath();
  g.fill();

  // Glowing crystal clusters embedded in the cavern ceiling!
  const drawCeilingCrystal = (cx, cy, len, ang, col, glowCol) => {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    const gl = g.createRadialGradient(0, len * 0.55, 2, 0, len * 0.55, len * 1.15);
    gl.addColorStop(0, glowCol);
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl;
    g.beginPath();
    g.arc(0, len * 0.55, len * 1.15, 0, TAU);
    g.fill();

    g.fillStyle = col;
    g.beginPath();
    g.moveTo(-len * 0.22, 0);
    g.lineTo(len * 0.22, 0);
    g.lineTo(len * 0.14, len * 0.72);
    g.lineTo(0, len);
    g.lineTo(-len * 0.14, len * 0.72);
    g.closePath();
    g.fill();

    g.fillStyle = 'rgba(255, 255, 255, 0.65)';
    g.beginPath();
    g.moveTo(-len * 0.05, len * 0.08);
    g.lineTo(len * 0.10, len * 0.08);
    g.lineTo(0, len * 0.88);
    g.closePath();
    g.fill();
    g.restore();
  };

  drawCeilingCrystal(w * 0.14, h * 0.18, 44 * s, 0.32, '#5ceee6', 'rgba(92, 238, 230, 0.28)');
  drawCeilingCrystal(w * 0.18, h * 0.15, 30 * s, 0.12, '#9cfcf0', 'rgba(130, 252, 235, 0.24)');
  drawCeilingCrystal(w * 0.46, h * 0.10, 34 * s, -0.08, '#7af5d8', 'rgba(110, 245, 200, 0.22)');
  drawCeilingCrystal(w * 0.81, h * 0.14, 48 * s, -0.28, '#ffd984', 'rgba(255, 214, 120, 0.28)');
  drawCeilingCrystal(w * 0.86, h * 0.19, 34 * s, -0.45, '#68f2e8', 'rgba(104, 242, 232, 0.25)');

  // Soft healing shafts descending into the tidal grotto
  drawLightShafts(g, w, h, t, {
    count: 3,
    topY: h * 0.08,
    bottomY: h * 0.92,
    skew: -0.05,
    widthFrac: 0.10,
    colorTop: 'rgba(136, 255, 218, 0.14)',
    colorMid: 'rgba(96, 236, 212, 0.06)',
    speed: 0.38,
  });

  // 3. Calm turquoise tidal pools across lower cavern
  const poolG = g.createLinearGradient(0, poolY, 0, h);
  poolG.addColorStop(0, '#27b8ba');
  poolG.addColorStop(0.4, '#178394');
  poolG.addColorStop(1, '#0d4a5c');
  g.fillStyle = poolG;
  g.fillRect(0, poolY, w, h - poolY);

  // Subtle tranquil concentric ripples & warm lantern water reflections
  g.strokeStyle = 'rgba(182, 255, 248, 0.30)';
  g.lineWidth = Math.max(1.2, 1.6 * s);
  for (let i = 0; i < 6; i++) {
    const rx = (0.12 + i * 0.16) * w;
    const ry = poolY + (18 + (i % 3) * 18) * s;
    const rad = (24 + ((t * 14 + i * 22) % 48)) * s;
    g.globalAlpha = Math.max(0, 0.45 - rad / (76 * s));
    g.beginPath();
    g.ellipse(rx, ry, rad, rad * 0.22, 0, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;

  // 4. Sheltered crystal-sandbar island mounds
  // Left sandbar bank
  const sandL = g.createLinearGradient(0, poolY - 6 * s, 0, h);
  sandL.addColorStop(0, '#ead8ab');
  sandL.addColorStop(0.45, '#c7ab79');
  sandL.addColorStop(1, '#8c724c');
  g.fillStyle = sandL;
  g.beginPath();
  g.ellipse(w * 0.16, h * 0.90, w * 0.24, h * 0.16, 0, 0, TAU);
  g.fill();

  // Main right-center sanctuary crystal-sandbar island
  const sandR = g.createRadialGradient(w * 0.65, h * 0.80, 12 * s, w * 0.65, h * 0.86, w * 0.36);
  sandR.addColorStop(0, '#fff0c4');
  sandR.addColorStop(0.45, '#e5cc99');
  sandR.addColorStop(0.85, '#b89b6a');
  sandR.addColorStop(1, '#7a6547');
  g.fillStyle = sandR;
  g.beginPath();
  g.ellipse(w * 0.66, h * 0.88, w * 0.34, h * 0.16, 0, 0, TAU);
  g.fill();

  // Soft shoreline turquoise foam ring around sandbar
  g.strokeStyle = 'rgba(176, 255, 245, 0.55)';
  g.lineWidth = Math.max(1.5, 2.4 * s);
  g.beginPath();
  g.ellipse(w * 0.66, h * 0.88, w * 0.345, h * 0.165, 0, Math.PI * 1.05, Math.PI * 1.95);
  g.stroke();

  // 5. Gentle emerald healing mist rising from turquoise tidal pools!
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    const my = poolY + (6 - i * 16) * s;
    const mg = g.createLinearGradient(0, my - 38 * s, 0, my + 24 * s);
    mg.addColorStop(0, 'rgba(98, 252, 184, 0)');
    mg.addColorStop(0.5, `rgba(92, 246, 178, ${(0.12 - i * 0.015).toFixed(3)})`);
    mg.addColorStop(1, 'rgba(98, 252, 184, 0)');
    g.fillStyle = mg;
    g.beginPath();
    g.moveTo(0, my + 24 * s);
    for (let px = 0; px <= w + 24; px += 28) {
      const wv = Math.sin(px * 0.007 + t * (0.65 + i * 0.15) + i * 1.5) * 14 * s;
      g.lineTo(px, my - 18 * s + wv);
    }
    g.lineTo(w, my + 24 * s);
    g.closePath();
    g.fill();
  }

  // Rising warm-gold & emerald healing sparkles
  for (let i = 0; i < 24; i++) {
    const m = MOTES[i];
    const frac = (((m.v - t * (0.028 + m.spd * 0.6)) % 1) + 1) % 1;
    const sx = m.u * w + Math.sin(t * 1.4 + m.ph) * 12 * s;
    const sy = h * 0.20 + frac * h * 0.70;
    const tw = 0.4 + 0.6 * Math.sin(t * 3.1 + m.ph);
    const isHeal = i % 2 === 0;
    g.globalAlpha = tw * 0.78;
    g.fillStyle = isHeal ? '#7effbe' : '#ffe38a';
    const r = (1.8 + m.r * 0.85) * s;
    g.beginPath();
    g.arc(sx, sy, r, 0, TAU);
    g.fill();
    if (i % 5 === 0) {
      // Tiny healing cross glint
      g.fillRect(sx - r * 2.2, sy - r * 0.35, r * 4.4, r * 0.7);
      g.fillRect(sx - r * 0.35, sy - r * 2.2, r * 0.7, r * 4.4);
    }
  }
  g.restore();

  drawVignette(g, w, h, 'rgba(5, 16, 24, 0.50)', 0.48);
}

// ---------------------------------------------------------------------------
// SCENE 10: 'boss_heart' — 深渊心腔终极王座 (THE FINAL BOSS SHOWSTOPPER!)
// ---------------------------------------------------------------------------
function drawBossHeart(g, w, h, t) {
  const floorY = h * 0.79;
  const s = Math.min(w / 1280, h / 520);
  const pulse = heartPulse(t); // realistic double lub-dub 0..1!
  const hx = w * 0.53;
  const hy = h * 0.40;

  // 1. Deep obsidian-crimson cathedral cavity
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#07030d');
  bg.addColorStop(0.35, '#18061a');
  bg.addColorStop(0.75, '#2b091e');
  bg.addColorStop(1, '#100414');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Heartbeat-synchronized crimson cathedral core aura!
  const auraR = w * (0.46 + pulse * 0.08);
  const aura = g.createRadialGradient(hx, hy, 12 * s, hx, hy, auraR);
  aura.addColorStop(0, `rgba(255, 36, 94, ${(0.34 + pulse * 0.24).toFixed(2)})`);
  aura.addColorStop(0.32, `rgba(176, 18, 66, ${(0.20 + pulse * 0.12).toFixed(2)})`);
  aura.addColorStop(0.68, `rgba(48, 18, 92, ${(0.10 + pulse * 0.05).toFixed(2)})`);
  aura.addColorStop(1, 'rgba(7, 3, 13, 0)');
  g.fillStyle = aura;
  g.fillRect(0, 0, w, h);

  // 2. Branching arterial energy veins coursing with crimson & cyan light!
  const arteries = [
    { pts: [[0.53, 0.36], [0.38, 0.22], [0.22, 0.14], [0.02, 0.06]], cyan: false },
    { pts: [[0.53, 0.42], [0.34, 0.40], [0.16, 0.50], [0.0, 0.64]], cyan: true },
    { pts: [[0.53, 0.36], [0.68, 0.22], [0.84, 0.15], [1.0, 0.08]], cyan: false },
    { pts: [[0.53, 0.44], [0.72, 0.46], [0.88, 0.56], [1.0, 0.68]], cyan: true },
    { pts: [[0.50, 0.28], [0.46, 0.12], [0.40, 0.0]], cyan: false },
    { pts: [[0.56, 0.28], [0.60, 0.12], [0.66, 0.0]], cyan: true },
    { pts: [[0.50, 0.54], [0.43, 0.68], [0.36, 0.80]], cyan: false },
    { pts: [[0.56, 0.54], [0.64, 0.68], [0.72, 0.80]], cyan: true },
  ];

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let i = 0; i < arteries.length; i++) {
    const a = arteries[i];
    const trace = () => {
      g.beginPath();
      const [x0, y0] = a.pts[0];
      g.moveTo(x0 * w, y0 * h);
      for (let k = 1; k < a.pts.length - 1; k++) {
        const [cx, cy] = a.pts[k];
        const [nx, ny] = a.pts[k + 1];
        g.quadraticCurveTo(cx * w, cy * h, ((cx + nx) * 0.5) * w, ((cy + ny) * 0.5) * h);
      }
      const [xl, yl] = a.pts[a.pts.length - 1];
      g.lineTo(xl * w, yl * h);
    };

    // Dark vascular conduit body
    g.strokeStyle = a.cyan ? '#181436' : '#2e0c1e';
    g.lineWidth = 10 * s;
    trace();
    g.stroke();

    // Pulsing arterial energy glow
    g.globalCompositeOperation = 'lighter';
    const baseA = 0.26 + pulse * 0.46;
    g.strokeStyle = a.cyan
      ? `rgba(54, 241, 255, ${(baseA * 0.55).toFixed(2)})`
      : `rgba(255, 36, 94, ${(baseA * 0.72).toFixed(2)})`;
    g.lineWidth = (5.5 + pulse * 3) * s;
    trace();
    g.stroke();

    // Bright traveling arterial energy wave!
    g.strokeStyle = a.cyan
      ? `rgba(180, 252, 255, ${(0.5 + pulse * 0.45).toFixed(2)})`
      : `rgba(255, 168, 196, ${(0.5 + pulse * 0.45).toFixed(2)})`;
    g.lineWidth = 1.8 * s;
    g.setLineDash([18 * s, 32 * s]);
    g.lineDashOffset = -(t * 78 + i * 24) * s;
    trace();
    g.stroke();
    g.setLineDash([]);
    g.globalCompositeOperation = 'source-over';
  }
  g.restore();

  // 3. Expanding cardiac shockwave rings radiating out on every heartbeat!
  const beatPeriod = 1.15;
  const beatPhase = (((t % beatPeriod) + beatPeriod) % beatPeriod) / beatPeriod;
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let ring = 0; ring < 2; ring++) {
    const rp = (beatPhase + ring * 0.16) % 1;
    const rad = (52 + rp * 210) * s;
    const alpha = Math.pow(1 - rp, 1.8) * (ring === 0 ? 0.42 : 0.26);
    g.strokeStyle = ring === 0
      ? `rgba(255, 52, 112, ${alpha.toFixed(3)})`
      : `rgba(74, 242, 255, ${alpha.toFixed(3)})`;
    g.lineWidth = (3.2 - rp * 2.0) * s;
    g.beginPath();
    g.arc(hx, hy, rad, 0, TAU);
    g.stroke();
  }
  g.restore();

  // 4. GIANT BEATING ORGANIC-CYBERNETIC LEVIATHAN HEART!
  g.save();
  g.translate(hx, hy);
  const hScale = (1 + pulse * 0.072) * s;
  g.scale(hScale, hScale);

  // Outer rotating cybernetic containment rings around heart
  g.save();
  g.rotate(t * 0.28);
  g.strokeStyle = `rgba(72, 242, 255, ${(0.32 + pulse * 0.25).toFixed(2)})`;
  g.lineWidth = 2.4;
  g.setLineDash([28, 14, 8, 14]);
  g.beginPath();
  g.arc(0, 0, 116, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  g.restore();

  g.save();
  g.rotate(-t * 0.42);
  g.strokeStyle = `rgba(255, 68, 118, ${(0.34 + pulse * 0.3).toFixed(2)})`;
  g.lineWidth = 2;
  g.setLineDash([16, 18]);
  g.beginPath();
  g.arc(0, 0, 98, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  g.restore();

  // Superior aortic trunks rising from heart crown
  g.fillStyle = '#3b0b22';
  g.strokeStyle = '#ff3d74';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-26, -64);
  g.quadraticCurveTo(-36, -104, -18, -126);
  g.lineTo(2, -122);
  g.quadraticCurveTo(-8, -94, -2, -62);
  g.closePath();
  g.fill();
  g.stroke();

  g.beginPath();
  g.moveTo(10, -64);
  g.quadraticCurveTo(18, -102, 36, -118);
  g.lineTo(50, -108);
  g.quadraticCurveTo(34, -88, 30, -56);
  g.closePath();
  g.fill();
  g.stroke();

  // Sculpted organic Leviathan heart chamber body
  const heartGrad = g.createRadialGradient(-12, -18, 10, 0, 0, 108);
  heartGrad.addColorStop(0, pulse > 0.45 ? '#ff5286' : '#c92458');
  heartGrad.addColorStop(0.45, '#6e1033');
  heartGrad.addColorStop(0.82, '#2d081d');
  heartGrad.addColorStop(1, '#150412');
  g.fillStyle = heartGrad;
  g.beginPath();
  g.moveTo(0, 96);
  g.bezierCurveTo(-68, 72, -98, 12, -82, -40);
  g.bezierCurveTo(-68, -82, -20, -86, 0, -54);
  g.bezierCurveTo(22, -88, 72, -80, 84, -36);
  g.bezierCurveTo(98, 16, 66, 74, 0, 96);
  g.closePath();
  g.fill();

  // Crimson-magenta backlit rim
  g.strokeStyle = `rgba(255, 86, 136, ${(0.55 + pulse * 0.4).toFixed(2)})`;
  g.lineWidth = 3;
  g.stroke();

  // Glowing coronary veins etched across heart surface
  g.strokeStyle = `rgba(255, 118, 158, ${(0.45 + pulse * 0.45).toFixed(2)})`;
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(-48, -44);
  g.quadraticCurveTo(-24, -4, -18, 62);
  g.moveTo(46, -42);
  g.quadraticCurveTo(22, -2, 16, 58);
  g.moveTo(-58, 12);
  g.quadraticCurveTo(0, 28, 56, 8);
  g.stroke();

  // Armored obsidian-cybernetic rib plates clamping the heart!
  g.fillStyle = '#1b1330';
  g.strokeStyle = '#5eeeff';
  g.lineWidth = 2;
  // Left cyber clamp
  g.beginPath();
  g.moveTo(-88, -22);
  g.lineTo(-42, -32);
  g.lineTo(-34, 24);
  g.lineTo(-76, 36);
  g.closePath();
  g.fill();
  g.stroke();
  // Right cyber clamp
  g.beginPath();
  g.moveTo(88, -22);
  g.lineTo(42, -32);
  g.lineTo(34, 24);
  g.lineTo(76, 36);
  g.closePath();
  g.fill();
  g.stroke();

  // Central Singularity Cyber-Reactor Core Eye inside the heart!
  const coreG = g.createRadialGradient(0, -2, 2, 0, -2, 42);
  coreG.addColorStop(0, '#ffffff');
  coreG.addColorStop(0.24, '#6cf6ff');
  coreG.addColorStop(0.55, `rgba(255, 42, 104, ${(0.72 + pulse * 0.25).toFixed(2)})`);
  coreG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = coreG;
  g.beginPath();
  g.arc(0, -2, 42, 0, TAU);
  g.fill();

  // Rotating brass-gold & cyan reactor aperture iris
  g.strokeStyle = '#ffd55a';
  g.lineWidth = 2.6;
  g.beginPath();
  g.arc(0, -2, 24, 0, TAU);
  g.stroke();
  g.strokeStyle = '#6cf6ff';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(0, -2, 16, t * 2.2, t * 2.2 + Math.PI * 1.35);
  g.stroke();
  g.restore();

  // 5. Massive sweeping cathedral ribcage pillars framing the heart chamber!
  const rimCrimson = `rgba(255, 62, 114, ${(0.36 + pulse * 0.34).toFixed(2)})`;
  const rimCyan = 'rgba(72, 238, 255, 0.28)';
  // Mid cathedral ribs
  drawWhaleRibArch(g, w * 0.14, floorY + 26 * s, w * 0.32, -16 * s, w * 0.08, h * 0.28, 34 * s, '#14081f', rimCrimson);
  drawWhaleRibArch(g, w * 0.86, floorY + 26 * s, w * 0.68, -16 * s, w * 0.92, h * 0.28, 34 * s, '#14081f', rimCrimson);
  // Massive foreground framing ribcage arches
  drawWhaleRibArch(g, -22 * s, h + 18 * s, w * 0.16, -24 * s, -12 * s, h * 0.36, 52 * s, '#0b0514', rimCyan);
  drawWhaleRibArch(g, w + 22 * s, h + 18 * s, w * 0.84, -24 * s, w + 12 * s, h * 0.36, 52 * s, '#0b0514', rimCyan);

  // 6. Drifting holographic singularity runes!
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < BOSS_RUNES.length; i++) {
    const rn = BOSS_RUNES[i];
    const rx = rn.u * w + Math.cos(t * 0.5 + rn.ph) * 10 * s;
    const ry = rn.v * h + Math.sin(t * 0.85 + rn.ph) * 12 * s;
    const sz = rn.sz * s;
    const tw = 0.35 + 0.45 * Math.sin(t * 2.4 + rn.ph) + pulse * 0.2;
    g.save();
    g.translate(rx, ry);
    g.rotate(t * rn.spd * (i % 2 === 0 ? 1 : -1) + rn.ph);
    g.strokeStyle = i % 3 === 0
      ? `rgba(255, 212, 86, ${(tw * 0.65).toFixed(2)})`
      : i % 3 === 1
        ? `rgba(74, 242, 255, ${(tw * 0.72).toFixed(2)})`
        : `rgba(255, 76, 134, ${(tw * 0.65).toFixed(2)})`;
    g.lineWidth = Math.max(1, 1.4 * s);
    if (rn.kind === 0) {
      // Diamond + inner dot rune
      g.beginPath();
      g.moveTo(0, -sz);
      g.lineTo(sz * 0.75, 0);
      g.lineTo(0, sz);
      g.lineTo(-sz * 0.75, 0);
      g.closePath();
      g.stroke();
    } else if (rn.kind === 1) {
      // Broken singularity circle + ticks
      g.beginPath();
      g.arc(0, 0, sz * 0.8, 0.3, Math.PI * 1.65);
      g.stroke();
      g.beginPath();
      g.moveTo(-sz, 0);
      g.lineTo(-sz * 0.5, 0);
      g.moveTo(sz * 0.5, 0);
      g.lineTo(sz, 0);
      g.stroke();
    } else {
      // Hexagram / triangulated glyph
      g.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = (k * TAU) / 3 - Math.PI / 2;
        if (k === 0) g.moveTo(Math.cos(a) * sz, Math.sin(a) * sz);
        else g.lineTo(Math.cos(a) * sz, Math.sin(a) * sz);
      }
      g.closePath();
      g.stroke();
    }
    g.restore();
  }
  g.restore();

  // 7. Ancient stone-and-coral battle dais floor!
  const daisGrad = g.createLinearGradient(0, floorY - 10 * s, 0, h);
  daisGrad.addColorStop(0, '#2a183d');
  daisGrad.addColorStop(0.28, '#1a0f29');
  daisGrad.addColorStop(1, '#0b0614');
  g.fillStyle = daisGrad;
  g.beginPath();
  g.moveTo(0, floorY + 14 * s);
  g.lineTo(w * 0.12, floorY - 4 * s);
  g.lineTo(w * 0.88, floorY - 4 * s);
  g.lineTo(w, floorY + 14 * s);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.closePath();
  g.fill();

  // Tiered beveled stone dais top lip + pulsing crimson-cyan light reflection
  g.strokeStyle = `rgba(255, 92, 146, ${(0.42 + pulse * 0.32).toFixed(2)})`;
  g.lineWidth = Math.max(1.8, 2.8 * s);
  g.beginPath();
  g.moveTo(w * 0.12, floorY - 4 * s);
  g.lineTo(w * 0.88, floorY - 4 * s);
  g.stroke();

  // Carved glowing perspective stone slab lines & inlaid cyan conduit veins
  g.save();
  g.strokeStyle = 'rgba(72, 238, 255, 0.24)';
  g.lineWidth = Math.max(1.2, 1.8 * s);
  for (let i = -4; i <= 4; i++) {
    const xTop = w * (0.5 + i * 0.088);
    const xBot = w * (0.5 + i * 0.135);
    g.beginPath();
    g.moveTo(xTop, floorY - 2 * s);
    g.lineTo(xBot, h);
    g.stroke();
  }
  // Pulsing horizontal altar conduit line across dais
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = `rgba(74, 242, 255, ${(0.22 + pulse * 0.34).toFixed(2)})`;
  g.lineWidth = 2.4 * s;
  g.beginPath();
  g.moveTo(w * 0.16, floorY + 18 * s);
  g.lineTo(w * 0.84, floorY + 18 * s);
  g.stroke();
  g.restore();

  // Abyssal crimson-violet coral clusters clinging to dais flanks
  drawCoralFan(g, w * 0.08, floorY + 24 * s, 0.92 * s, -0.15, '#541236', '#ff4d84', t, 0.9);
  drawCoralFan(g, w * 0.92, floorY + 24 * s, 0.95 * s, 0.15, '#1d3266', '#4ef2ff', t, 2.5);

  drawVignette(g, w, h, 'rgba(4, 1, 10, 0.68)', 0.65);
}

// ---------------------------------------------------------------------------
// 2. Main Backdrop Dispatcher
// ---------------------------------------------------------------------------
const SCENE_DRAWERS = {
  shallows: drawShallows,
  abyss_canyon: drawAbyssCanyon,
  wild_volcanic: drawWildVolcanic,
  wild_kelp: drawWildKelp,
  wild_reef: drawWildReef,
  wild_mist: drawWildMist,
  event_wreck: drawEventWreck,
  event_sac: drawEventSac,
  rest_sandbar: drawRestSandbar,
  boss_heart: drawBossHeart,
};

export function drawSceneBackdrop(g, x, y, w, h, theme, t = 0) {
  if (!g || w <= 0 || h <= 0) return;
  const time = Number.isFinite(t) ? t : 0;
  const fn = SCENE_DRAWERS[theme] || drawAbyssCanyon;

  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.translate(x, y);
  fn(g, w, h, time);
  g.restore();
}

// ---------------------------------------------------------------------------
// 3. Focal Event Props (centered around cx, cy)
// ---------------------------------------------------------------------------

// PROP 1: 'wreck' (~160x130) — Fractured ancient merchant vessel signal tower
// wedged in organic whale-stomach folds + crackling emerald-cyan amplifier (gold on 'win')
function drawPropWreck(g, t, phase) {
  const isWin = phase === 'win' || phase === 'success';
  const ampMain = isWin ? '#ffd94a' : '#2effb5';
  const ampBright = isWin ? '#fff9cc' : '#b8fff2';
  const ampGlow = isWin ? 'rgba(255, 214, 72, ' : 'rgba(54, 248, 206, ';

  // Soft dramatic glow behind prop
  g.save();
  g.globalCompositeOperation = 'lighter';
  const haloR = isWin ? 86 + Math.sin(t * 7) * 6 : 68 + Math.sin(t * 3.5) * 4;
  const halo = g.createRadialGradient(4, -6, 6, 4, -6, haloR);
  halo.addColorStop(0, `${ampGlow}${isWin ? '0.42)' : '0.24)'}`);
  halo.addColorStop(0.55, `${ampGlow}${isWin ? '0.14)' : '0.07)'}`);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = halo;
  g.beginPath();
  g.arc(4, -6, haloR, 0, TAU);
  g.fill();
  g.restore();

  // Back organic whale-stomach mucosal folds gripping the wreck
  g.fillStyle = '#3b122d';
  g.beginPath();
  g.moveTo(-76, 42);
  g.quadraticCurveTo(-58, 12, -26, 22);
  g.quadraticCurveTo(4, 10, 38, 22);
  g.quadraticCurveTo(64, 14, 78, 44);
  g.quadraticCurveTo(40, 62, 0, 58);
  g.quadraticCurveTo(-44, 62, -76, 42);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(186, 76, 122, 0.45)';
  g.lineWidth = 2;
  g.stroke();

  // Tilted fractured ancient merchant vessel hull + signal mast
  g.save();
  g.rotate(-0.18);

  // Broken brass mast + cross-spar
  g.strokeStyle = '#9c7840';
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-10, -4);
  g.lineTo(-10, -56);
  g.stroke();
  // Highlight edge on brass mast
  g.strokeStyle = '#e8c474';
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(-11.5, -6);
  g.lineTo(-11.5, -54);
  g.stroke();
  // Cross-spar
  g.strokeStyle = '#7d5f32';
  g.lineWidth = 3.2;
  g.beginPath();
  g.moveTo(-36, -38);
  g.lineTo(14, -42);
  g.stroke();

  // Tattered royal-violet pennant waving gently in current!
  const w1 = Math.sin(t * 4.5) * 4;
  const w2 = Math.sin(t * 4.5 - 1.4) * 6;
  const pGrad = g.createLinearGradient(-10, -55, -52, -40);
  pGrad.addColorStop(0, '#7c3aed');
  pGrad.addColorStop(0.6, '#5b21b6');
  pGrad.addColorStop(1, '#a855f7');
  g.fillStyle = pGrad;
  g.beginPath();
  g.moveTo(-12, -54);
  g.quadraticCurveTo(-30, -56 + w1, -49, -49 + w2);
  g.lineTo(-39, -44 + w1 * 0.7);
  g.lineTo(-47, -39 + w2 * 0.8);
  g.quadraticCurveTo(-28, -42 + w1 * 0.6, -12, -41);
  g.closePath();
  g.fill();
  g.strokeStyle = '#d8b4fe';
  g.lineWidth = 1;
  g.stroke();

  // Weathered wooden & riveted steel hull body
  const hullGrad = g.createLinearGradient(-56, -8, 56, 36);
  hullGrad.addColorStop(0, '#6e4d37');
  hullGrad.addColorStop(0.42, '#4a352a');
  hullGrad.addColorStop(0.75, '#3b4a59');
  hullGrad.addColorStop(1, '#222b36');
  g.fillStyle = hullGrad;
  g.beginPath();
  g.moveTo(-62, 6);
  g.lineTo(54, -2);
  g.lineTo(62, 16);
  g.quadraticCurveTo(44, 38, 12, 38);
  g.lineTo(-42, 36);
  g.quadraticCurveTo(-64, 26, -62, 6);
  g.closePath();
  g.fill();
  g.strokeStyle = '#1b1420';
  g.lineWidth = 2.4;
  g.stroke();

  // Steel reinforcement band & wood plank seams
  g.fillStyle = '#4f6275';
  g.fillRect(-54, 12, 108, 7);
  g.strokeStyle = 'rgba(20, 26, 36, 0.7)';
  g.lineWidth = 1.3;
  g.beginPath();
  g.moveTo(-54, 12);
  g.lineTo(54, 12);
  g.moveTo(-54, 19);
  g.lineTo(54, 19);
  g.moveTo(-48, 28);
  g.lineTo(44, 28);
  g.stroke();

  // Glowing cracked brass portholes
  for (const px of [-34, -8, 40]) {
    g.fillStyle = '#142636';
    g.beginPath();
    g.arc(px, 24, 6.5, 0, TAU);
    g.fill();
    g.fillStyle = isWin ? 'rgba(255, 224, 102, 0.75)' : 'rgba(84, 240, 255, 0.65)';
    g.beginPath();
    g.arc(px, 24, 4.2, 0, TAU);
    g.fill();
    g.strokeStyle = '#c49849';
    g.lineWidth = 1.8;
    g.beginPath();
    g.arc(px, 24, 6.5, 0, TAU);
    g.stroke();
  }

  // Signal Amplifier Box mounted on upper conning deck!
  const ax = 16;
  const ay = -18;
  g.fillStyle = '#2d3b4d';
  g.strokeStyle = '#151c26';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect ? g.roundRect(ax - 18, ay - 15, 36, 30, 5) : g.rect(ax - 18, ay - 15, 36, 30);
  g.fill();
  g.stroke();

  // Brass coil antenna atop amplifier
  g.strokeStyle = '#d9ae52';
  g.lineWidth = 2.6;
  g.beginPath();
  g.moveTo(ax, ay - 15);
  g.lineTo(ax, ay - 30);
  g.stroke();
  g.fillStyle = ampMain;
  g.beginPath();
  g.arc(ax, ay - 31, 4.5 + Math.sin(t * 8) * 0.8, 0, TAU);
  g.fill();

  // Glowing emerald-cyan (or golden on win!) amplifier core window
  const corePulse = 0.78 + 0.22 * Math.sin(t * (isWin ? 10 : 5.5));
  const cg = g.createRadialGradient(ax, ay, 1, ax, ay, 16);
  cg.addColorStop(0, ampBright);
  cg.addColorStop(0.55, ampMain);
  cg.addColorStop(1, 'rgba(10, 40, 40, 0.9)');
  g.fillStyle = cg;
  g.fillRect(ax - 11, ay - 8, 22, 16);
  g.strokeStyle = ampBright;
  g.lineWidth = 1.4;
  g.strokeRect(ax - 11, ay - 8, 22, 16);

  // Crackling animated electric sparks (or radiant golden burst on win!)
  g.save();
  g.globalCompositeOperation = 'lighter';
  const sparkCount = isWin ? 7 : 4;
  for (let i = 0; i < sparkCount; i++) {
    const phaseStep = Math.floor(t * (isWin ? 14 : 9) + i * 3.7);
    const ang = hash01(phaseStep * 7 + i) * TAU;
    const dist = (isWin ? 26 : 16) + hash01(phaseStep * 11 + i) * (isWin ? 22 : 14);
    const x1 = ax + Math.cos(ang) * 7;
    const y1 = ay - 14 + Math.sin(ang) * 7;
    const xm = ax + Math.cos(ang + 0.25) * dist * 0.55;
    const ym = ay - 14 + Math.sin(ang + 0.25) * dist * 0.55;
    const x2 = ax + Math.cos(ang - 0.12) * dist;
    const y2 = ay - 14 + Math.sin(ang - 0.12) * dist;

    g.strokeStyle = i % 2 === 0 ? ampBright : ampMain;
    g.lineWidth = isWin ? 2.2 : 1.6;
    g.globalAlpha = 0.55 + 0.45 * corePulse;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(xm, ym);
    g.lineTo(x2, y2);
    g.stroke();
  }

  // Signal wave arcs / golden victory burst ring
  const waveP = (((t * (isWin ? 1.5 : 0.95)) % 1) + 1) % 1;
  g.strokeStyle = `${ampGlow}${((1 - waveP) * (isWin ? 0.85 : 0.55)).toFixed(3)})`;
  g.lineWidth = isWin ? 2.6 : 1.8;
  g.beginPath();
  g.arc(ax, ay - 26, 8 + waveP * (isWin ? 46 : 28), isWin ? 0 : -Math.PI * 0.85, isWin ? TAU : -Math.PI * 0.15);
  g.stroke();
  g.restore();

  g.restore(); // end hull tilt

  // Foreground organic stomach tissue lip wrapping hull bottom
  const fgM = g.createLinearGradient(0, 26, 0, 58);
  fgM.addColorStop(0, '#5e1c42');
  fgM.addColorStop(1, '#260a1e');
  g.fillStyle = fgM;
  g.beginPath();
  g.moveTo(-72, 46);
  g.quadraticCurveTo(-36, 26, -8, 40);
  g.quadraticCurveTo(28, 24, 70, 46);
  g.quadraticCurveTo(32, 64, 0, 58);
  g.quadraticCurveTo(-36, 64, -72, 46);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(218, 102, 152, 0.52)';
  g.lineWidth = 1.8;
  g.stroke();
}

// PROP 2: 'sac' (~160x130) — Translucent pulsing bioluminescent digestive orb sac
// with rotating faceted cyan Water Crystal inside (or opened glowing sac on 'collected')
function drawPropSac(g, t, phase) {
  const collected = phase === 'collected' || phase === 'open' || phase === 'opened';
  const breath = 1 + Math.sin(t * 2.6) * 0.04;
  const bob = Math.sin(t * 1.9) * 3.5;

  // 1. Delicate organic filaments suspending the sac from above
  g.save();
  g.lineCap = 'round';
  const filXs = [-34, -18, -3, 14, 30];
  for (let i = 0; i < filXs.length; i++) {
    const fx = filXs[i];
    const sway = Math.sin(t * 1.8 + i * 1.1) * 4;
    g.strokeStyle = i % 2 === 0 ? 'rgba(132, 126, 248, 0.65)' : 'rgba(92, 232, 255, 0.52)';
    g.lineWidth = i === 2 ? 3.2 : 2.0;
    g.beginPath();
    g.moveTo(fx * 1.15, -66);
    g.quadraticCurveTo(fx + sway, -46, fx * 0.72, -28 + bob);
    g.stroke();
  }
  g.restore();

  g.save();
  g.translate(0, 6 + bob);

  // Outer bioluminescent halo
  g.save();
  g.globalCompositeOperation = 'lighter';
  const hRad = collected ? 74 + Math.sin(t * 4) * 5 : 68 + Math.sin(t * 2.6) * 5;
  const hGrad = g.createRadialGradient(0, 0, 8, 0, 0, hRad);
  hGrad.addColorStop(0, collected ? 'rgba(116, 248, 255, 0.34)' : 'rgba(92, 238, 255, 0.42)');
  hGrad.addColorStop(0.5, 'rgba(120, 96, 245, 0.18)');
  hGrad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = hGrad;
  g.beginPath();
  g.arc(0, 0, hRad, 0, TAU);
  g.fill();
  g.restore();

  const rx = 50 * breath;
  const ry = 44 / Math.sqrt(breath);

  if (!collected) {
    // Back translucent membrane wall
    const backG = g.createRadialGradient(0, -6, 6, 0, 0, rx * 1.15);
    backG.addColorStop(0, 'rgba(128, 242, 255, 0.34)');
    backG.addColorStop(0.55, 'rgba(90, 74, 206, 0.52)');
    backG.addColorStop(1, 'rgba(34, 24, 92, 0.82)');
    g.fillStyle = backG;
    g.beginPath();
    g.ellipse(0, 0, rx, ry, 0, 0, TAU);
    g.fill();

    // Faceted rotating radiant cyan Water Crystal nestled gleaming inside!
    g.save();
    g.translate(0, Math.sin(t * 3.1) * 3.5);
    drawPropCrystal(g, t, 'inside', 1.25);
    g.restore();

    // Front glossy translucent membrane + glowing veins
    const frontG = g.createRadialGradient(-16, -16, 4, 0, 0, rx);
    frontG.addColorStop(0, 'rgba(218, 252, 255, 0.38)');
    frontG.addColorStop(0.45, 'rgba(116, 132, 255, 0.12)');
    frontG.addColorStop(0.85, 'rgba(84, 72, 214, 0.36)');
    frontG.addColorStop(1, 'rgba(126, 242, 255, 0.58)');
    g.fillStyle = frontG;
    g.beginPath();
    g.ellipse(0, 0, rx, ry, 0, 0, TAU);
    g.fill();

    // Delicate glowing membrane ribs
    g.strokeStyle = 'rgba(148, 244, 255, 0.42)';
    g.lineWidth = 1.5;
    for (const curve of [-0.55, 0, 0.55]) {
      g.beginPath();
      g.moveTo(0, -ry * 0.92);
      g.quadraticCurveTo(rx * curve * 1.35, 0, 0, ry * 0.92);
      g.stroke();
    }

    // Crisp rim outline + glossy specular crescent
    g.strokeStyle = 'rgba(154, 232, 255, 0.78)';
    g.lineWidth = 2.2;
    g.beginPath();
    g.ellipse(0, 0, rx, ry, 0, 0, TAU);
    g.stroke();

    g.fillStyle = 'rgba(255, 255, 255, 0.52)';
    g.beginPath();
    g.ellipse(-rx * 0.44, -ry * 0.38, rx * 0.24, ry * 0.12, -0.58, 0, TAU);
    g.fill();
  } else {
    // OPENED EMPTY GLOWING SAC (phase === 'collected')!
    const flutter = Math.sin(t * 3.8) * 5;
    // Empty luminous inner bowl
    const emptyG = g.createRadialGradient(0, 4, 4, 0, 4, rx);
    emptyG.addColorStop(0, 'rgba(142, 250, 255, 0.45)');
    emptyG.addColorStop(0.6, 'rgba(82, 68, 198, 0.34)');
    emptyG.addColorStop(1, 'rgba(30, 22, 86, 0.72)');
    g.fillStyle = emptyG;
    g.beginPath();
    g.ellipse(0, 12, rx * 0.88, ry * 0.62, 0, 0, Math.PI);
    g.quadraticCurveTo(-rx * 0.5, 4, 0, 14);
    g.quadraticCurveTo(rx * 0.5, 4, rx * 0.88, 12);
    g.closePath();
    g.fill();

    // Left & right parted translucent sac petals fluttering outward
    for (const side of [-1, 1]) {
      g.fillStyle = 'rgba(104, 96, 226, 0.52)';
      g.strokeStyle = 'rgba(152, 244, 255, 0.78)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(0, -ry * 0.65);
      g.bezierCurveTo(side * (rx * 0.95 + flutter), -ry * 0.7, side * (rx * 1.25 + flutter), -4, side * rx * 0.88, 18);
      g.quadraticCurveTo(side * rx * 0.42, 2, 0, -ry * 0.65);
      g.closePath();
      g.fill();
      g.stroke();
    }

    // Rising liberated luminescent droplets escaping upward from opened sac
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 8; i++) {
      const f = ((t * 0.75 + i * 0.13) % 1);
      const px = Math.sin(i * 2.4 + t * 2) * 24 * (0.4 + f);
      const py = 6 - f * 58;
      g.globalAlpha = (1 - f) * 0.88;
      g.fillStyle = i % 2 === 0 ? '#7ef8ff' : '#d8b4fe';
      g.beginPath();
      g.arc(px, py, (3.6 - f * 2.2), 0, TAU);
      g.fill();
    }
    g.restore();
  }

  g.restore();
}

// PROP 3: 'rest' (~160x130) — Cozy crystal-sand camp with crackling amber campfire,
// stacked lantern crates, and gently rising healing sparkles
function drawPropRest(g, t, _phase) {
  const flicker = 0.88 + 0.12 * Math.sin(t * 11) + 0.06 * Math.cos(t * 17);

  // Warm radial campfire light pool across sandbar
  g.save();
  g.globalCompositeOperation = 'lighter';
  const fireGlow = g.createRadialGradient(8, 12, 6, 8, 14, 88 * flicker);
  fireGlow.addColorStop(0, 'rgba(255, 198, 92, 0.42)');
  fireGlow.addColorStop(0.45, 'rgba(255, 122, 42, 0.18)');
  fireGlow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fireGlow;
  g.beginPath();
  g.arc(8, 14, 88 * flicker, 0, TAU);
  g.fill();
  g.restore();

  // 1. Crystal-sandbar island base + turquoise foam rim
  g.strokeStyle = 'rgba(130, 250, 240, 0.55)';
  g.lineWidth = 3;
  g.beginPath();
  g.ellipse(0, 38, 76, 22, 0, 0, TAU);
  g.stroke();

  const sandG = g.createRadialGradient(4, 24, 8, 0, 36, 76);
  sandG.addColorStop(0, '#fff2c9');
  sandG.addColorStop(0.55, '#e3c78f');
  sandG.addColorStop(1, '#a88754');
  g.fillStyle = sandG;
  g.beginPath();
  g.ellipse(0, 36, 72, 20, 0, 0, TAU);
  g.fill();
  g.strokeStyle = '#634d2c';
  g.lineWidth = 1.6;
  g.stroke();

  // Tiny gleaming aqua crystals sprouting on right edge of sandbar
  const drawMiniCrystal = (cx, cy, h, ang) => {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    g.fillStyle = '#5cf2eb';
    g.strokeStyle = '#125c6b';
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(-h * 0.28, 0);
    g.lineTo(-h * 0.18, -h * 0.72);
    g.lineTo(0, -h);
    g.lineTo(h * 0.20, -h * 0.7);
    g.lineTo(h * 0.28, 0);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  };
  drawMiniCrystal(48, 32, 18, 0.16);
  drawMiniCrystal(56, 35, 13, 0.42);
  drawMiniCrystal(-55, 34, 14, -0.26);

  // 2. Stacked wooden lantern crates & hanging brass camp lantern (left side)
  const drawCrate = (x, y, cw, ch) => {
    g.fillStyle = '#8a562d';
    g.fillRect(x, y, cw, ch);
    g.fillStyle = '#a86c3b';
    g.fillRect(x + 2, y + 2, cw - 4, ch * 0.42);
    g.strokeStyle = '#3b2414';
    g.lineWidth = 1.6;
    g.strokeRect(x, y, cw, ch);
    g.beginPath();
    g.moveTo(x, y + ch * 0.5);
    g.lineTo(x + cw, y + ch * 0.5);
    g.moveTo(x + 2, y + 2);
    g.lineTo(x + cw - 2, y + ch - 2);
    g.stroke();
  };
  drawCrate(-52, 10, 26, 22);
  drawCrate(-30, 14, 22, 18);
  drawCrate(-46, -8, 20, 18);

  // Driftwood lantern pole + swaying warm glass lantern
  g.strokeStyle = '#5c381c';
  g.lineWidth = 3.5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-22, 24);
  g.lineTo(-24, -26);
  g.lineTo(-6, -26);
  g.stroke();

  const lSway = Math.sin(t * 2.2) * 0.12;
  g.save();
  g.translate(-8, -24);
  g.rotate(lSway);
  g.fillStyle = '#ffd966';
  g.fillRect(-5, 4, 10, 12);
  g.fillStyle = '#fff9d6';
  g.fillRect(-2.5, 6, 5, 8);
  g.strokeStyle = '#3d2817';
  g.lineWidth = 1.6;
  g.strokeRect(-5, 4, 10, 12);
  // Lantern cap
  g.fillStyle = '#b57e2d';
  g.beginPath();
  g.moveTo(-7, 4);
  g.lineTo(0, -1);
  g.lineTo(7, 4);
  g.closePath();
  g.fill();
  g.restore();

  // 3. Warm crackling amber campfire (center-right)
  const fx = 14;
  const fy = 26;
  // Crossed driftwood logs
  g.strokeStyle = '#4f2c16';
  g.lineWidth = 5.5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(fx - 18, fy + 4);
  g.lineTo(fx + 16, fy - 4);
  g.moveTo(fx - 15, fy - 4);
  g.lineTo(fx + 18, fy + 5);
  g.stroke();

  // Ring of smooth camp pebbles
  for (let i = 0; i < 6; i++) {
    const px = fx - 18 + i * 7.2;
    const py = fy + 6 + (i % 2) * 2;
    g.fillStyle = i % 2 === 0 ? '#6e7b85' : '#525f6b';
    g.beginPath();
    g.ellipse(px, py, 4.5, 3, 0, 0, TAU);
    g.fill();
  }

  // Animated multi-layered crackling campfire flames!
  const sway1 = Math.sin(t * 9.2) * 3.5;
  const sway2 = Math.cos(t * 12.4) * 2.5;
  // Outer deep-orange flame
  g.fillStyle = '#ff571a';
  g.beginPath();
  g.moveTo(fx - 13, fy + 2);
  g.quadraticCurveTo(fx - 14, fy - 14, fx + sway1, fy - 32 * flicker);
  g.quadraticCurveTo(fx + 15, fy - 14, fx + 13, fy + 2);
  g.closePath();
  g.fill();
  // Mid amber flame
  g.fillStyle = '#ffaa24';
  g.beginPath();
  g.moveTo(fx - 9, fy + 2);
  g.quadraticCurveTo(fx - 9, fy - 10, fx + sway2, fy - 24 * flicker);
  g.quadraticCurveTo(fx + 10, fy - 10, fx + 9, fy + 2);
  g.closePath();
  g.fill();
  // Inner radiant gold-white core
  g.fillStyle = '#fff5b8';
  g.beginPath();
  g.moveTo(fx - 4.5, fy + 2);
  g.quadraticCurveTo(fx - 4, fy - 6, fx + sway2 * 0.5, fy - 13 * flicker);
  g.quadraticCurveTo(fx + 4, fy - 6, fx + 4.5, fy + 2);
  g.closePath();
  g.fill();

  // 4. Gently rising emerald healing sparkles & warm campfire embers!
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 12; i++) {
    const f = ((t * (0.42 + (i % 3) * 0.14) + i * 0.17) % 1);
    const isHeal = i % 2 === 0;
    const sx = (isHeal ? -6 + (i - 6) * 9 : fx + Math.sin(t * 4 + i * 2) * 12);
    const sy = 16 - f * 66;
    g.globalAlpha = Math.sin(f * Math.PI) * 0.9;
    if (isHeal) {
      // Emerald healing cross sparkle
      g.fillStyle = '#6effbd';
      const sz = 4.2 - f * 1.4;
      g.fillRect(sx - sz, sy - 0.9, sz * 2, 1.8);
      g.fillRect(sx - 0.9, sy - sz, 1.8, sz * 2);
    } else {
      // Warm amber ember
      g.fillStyle = '#ffd566';
      g.beginPath();
      g.arc(sx, sy, 2.2 - f * 1.1, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

// PROP 4: 'crystal' (~36x44) — Crisp faceted radiant cyan-white Water Resonance Crystal
function drawPropCrystal(g, t, _phase, scaleMul = 1) {
  g.save();
  g.scale(scaleMul, scaleMul);

  // Subtle 3D horizontal facet spin modulation
  const ridgeX = Math.sin(t * 2.4) * 5.2;
  const pulse = 0.8 + 0.2 * Math.sin(t * 4.2);

  // Radiant cyan outer aura
  g.save();
  g.globalCompositeOperation = 'lighter';
  const gl = g.createRadialGradient(0, 0, 2, 0, 0, 26);
  gl.addColorStop(0, `rgba(170, 252, 255, ${(0.55 * pulse).toFixed(2)})`);
  gl.addColorStop(0.55, `rgba(64, 226, 255, ${(0.24 * pulse).toFixed(2)})`);
  gl.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gl;
  g.beginPath();
  g.arc(0, 0, 26, 0, TAU);
  g.fill();
  g.restore();

  // Hexagonal bipyramid crystal silhouette (32x42)
  const topY = -21;
  const shY = -9;
  const lowY = 9;
  const botY = 21;
  const halfW = 14;

  // Left bright facet
  g.fillStyle = '#7cf5ff';
  g.beginPath();
  g.moveTo(0, topY);
  g.lineTo(ridgeX, shY);
  g.lineTo(ridgeX * 0.85, lowY);
  g.lineTo(0, botY);
  g.lineTo(-halfW, lowY);
  g.lineTo(-halfW, shY);
  g.closePath();
  g.fill();

  // Right deep-aqua facet
  g.fillStyle = '#189bc9';
  g.beginPath();
  g.moveTo(0, topY);
  g.lineTo(halfW, shY);
  g.lineTo(halfW, lowY);
  g.lineTo(0, botY);
  g.lineTo(ridgeX * 0.85, lowY);
  g.lineTo(ridgeX, shY);
  g.closePath();
  g.fill();

  // Upper crown bright white-cyan bevel
  g.fillStyle = '#d4fdff';
  g.beginPath();
  g.moveTo(0, topY);
  g.lineTo(ridgeX, shY);
  g.lineTo(-halfW, shY);
  g.closePath();
  g.fill();

  // Lower right shadow bevel
  g.fillStyle = '#0e6d99';
  g.beginPath();
  g.moveTo(ridgeX * 0.85, lowY);
  g.lineTo(halfW, lowY);
  g.lineTo(0, botY);
  g.closePath();
  g.fill();

  // Crisp inner facet lines + dark teal ink outline
  g.strokeStyle = 'rgba(255, 255, 255, 0.78)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(0, topY);
  g.lineTo(ridgeX, shY);
  g.lineTo(ridgeX * 0.85, lowY);
  g.lineTo(0, botY);
  g.moveTo(-halfW, shY);
  g.lineTo(ridgeX, shY);
  g.lineTo(halfW, shY);
  g.stroke();

  g.strokeStyle = '#0a334a';
  g.lineWidth = 1.8;
  g.beginPath();
  g.moveTo(0, topY);
  g.lineTo(halfW, shY);
  g.lineTo(halfW, lowY);
  g.lineTo(0, botY);
  g.lineTo(-halfW, lowY);
  g.lineTo(-halfW, shY);
  g.closePath();
  g.stroke();

  // Gleaming 4-point star highlight at upper facet shoulder!
  const starScale = 0.75 + 0.35 * Math.sin(t * 5.2);
  const sx = -5;
  const sy = -10;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(sx, sy - 7 * starScale);
  g.lineTo(sx + 1.6 * starScale, sy - 1.6 * starScale);
  g.lineTo(sx + 7 * starScale, sy);
  g.lineTo(sx + 1.6 * starScale, sy + 1.6 * starScale);
  g.lineTo(sx, sy + 7 * starScale);
  g.lineTo(sx - 1.6 * starScale, sy + 1.6 * starScale);
  g.lineTo(sx - 7 * starScale, sy);
  g.lineTo(sx - 1.6 * starScale, sy - 1.6 * starScale);
  g.closePath();
  g.fill();

  g.restore();
}

// PROP 5: 'lure_gold' (~36x36) — Ornate gleaming golden-and-cyan Whale Song Flute / Lure
function drawPropLureGold(g, t, _phase) {
  const pulse = 0.82 + 0.18 * Math.sin(t * 5);

  // Golden-cyan song resonance aura
  g.save();
  g.globalCompositeOperation = 'lighter';
  const gl = g.createRadialGradient(0, 0, 2, 0, 0, 22);
  gl.addColorStop(0, `rgba(255, 232, 118, ${(0.52 * pulse).toFixed(2)})`);
  gl.addColorStop(0.55, `rgba(74, 242, 255, ${(0.24 * pulse).toFixed(2)})`);
  gl.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gl;
  g.beginPath();
  g.arc(0, 0, 22, 0, TAU);
  g.fill();
  g.restore();

  g.save();
  g.rotate(-0.62 + Math.sin(t * 3.5) * 0.06);

  // Burnished gold flute body
  const fluteG = g.createLinearGradient(0, -6, 0, 6);
  fluteG.addColorStop(0, '#fff4b0');
  fluteG.addColorStop(0.45, '#f2b82e');
  fluteG.addColorStop(1, '#9c5d0c');
  g.fillStyle = fluteG;
  g.strokeStyle = '#3b2208';
  g.lineWidth = 1.6;

  g.beginPath();
  g.moveTo(-16, -2.6);
  g.lineTo(8, -3.8);
  g.quadraticCurveTo(13, -7.8, 17, -9.5);
  g.lineTo(17, 9.5);
  g.quadraticCurveTo(13, 7.8, 8, 3.8);
  g.lineTo(-16, 2.6);
  g.closePath();
  g.fill();
  g.stroke();

  // Ornate cyan-glowing bell mouth cavity
  g.fillStyle = '#4ef2ff';
  g.beginPath();
  g.ellipse(16, 0, 2.2, 6.8, 0, 0, TAU);
  g.fill();

  // Sound holes along barrel
  g.fillStyle = '#4a2909';
  for (const hx of [-9, -4, 1]) {
    g.beginPath();
    g.arc(hx, 0, 1.35, 0, TAU);
    g.fill();
  }

  // Ornate collar + gleaming inlaid cyan Whale-Song jewel
  g.fillStyle = '#ffe57a';
  g.fillRect(5.5, -5.2, 4.2, 10.4);
  g.strokeStyle = '#4a2909';
  g.lineWidth = 1.1;
  g.strokeRect(5.5, -5.2, 4.2, 10.4);

  g.fillStyle = '#6cf8ff';
  g.beginPath();
  g.arc(7.6, 0, 2.6, 0, TAU);
  g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(6.9, -0.8, 0.95, 0, TAU);
  g.fill();

  // Subtle harmonic sound arcs wafting from flute bell
  const wave = (((t * 1.6) % 1) + 1) % 1;
  g.strokeStyle = `rgba(118, 250, 255, ${((1 - wave) * 0.85).toFixed(3)})`;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(17, 0, 4 + wave * 9, -0.75, 0.75);
  g.stroke();

  g.restore();

  // Crisp golden gleam star at upper edge
  const sp = 0.7 + 0.3 * Math.sin(t * 6.5);
  g.fillStyle = '#fff9d2';
  g.beginPath();
  g.moveTo(9, -11 - 4.5 * sp);
  g.lineTo(10.2, -12.2);
  g.lineTo(9 + 4.5 * sp, -11);
  g.lineTo(10.2, -9.8);
  g.lineTo(9, -11 + 4.5 * sp);
  g.lineTo(7.8, -9.8);
  g.lineTo(9 - 4.5 * sp, -11);
  g.lineTo(7.8, -12.2);
  g.closePath();
  g.fill();
}

export function drawEventProp(g, kind, cx, cy, t = 0, phase = 'idle') {
  if (!g) return;
  const time = Number.isFinite(t) ? t : 0;
  const k = String(kind || 'wreck').toLowerCase().trim();
  const ph = String(phase || 'idle').toLowerCase().trim();

  g.save();
  g.translate(cx, cy);
  if (k === 'sac') {
    drawPropSac(g, time, ph);
  } else if (k === 'rest') {
    drawPropRest(g, time, ph);
  } else if (k === 'crystal') {
    drawPropCrystal(g, time, ph);
  } else if (k === 'lure_gold') {
    drawPropLureGold(g, time, ph);
  } else {
    drawPropWreck(g, time, ph);
  }
  g.restore();
}
