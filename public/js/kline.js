// Zero-dependency pixel-styled OHLCV candlestick & sparkline renderer.
// Matches the parchment + wood-ink aesthetic of WhaleTown Pixel Observatory.

export function fmtMarketPrice(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  if (n >= 1000) return Math.round(n).toLocaleString('en-US');
  if (n >= 100) return n.toFixed(1).replace(/\.0$/, '');
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function fmtBucketTime(sec, interval) {
  const d = new Date(Number(sec || 0) * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  if (interval === '1d') return `${mm}-${dd}`;
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function sparklineSVG(points, changePct = 0) {
  const arr = (points || []).map(Number).filter((x) => !Number.isNaN(x));
  if (arr.length < 2) return '<span class="spark-empty">—</span>';
  const w = 58, h = 20, pad = 2;
  const min = Math.min(...arr), max = Math.max(...arr);
  const span = max - min || 1;
  const coords = arr.map((v, i) => {
    const x = pad + (i / (arr.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const col = changePct > 0 ? '#c8473a' : changePct < 0 ? '#3f8f3a' : '#8a6a3f';
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="${coords}"/></svg>`;
}

function computeMA(candles, period) {
  const out = new Array(candles.length).fill(null);
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += Number(candles[i].c);
    if (i >= period) sum -= Number(candles[i - period].c);
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function mountKlineChart(canvas, readoutEl, data) {
  if (!canvas) return;
  const candles = Array.isArray(data?.candles) ? data.candles : [];
  const interval = data?.interval || '1h';
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = Math.max(260, Math.round(canvas.clientWidth || 348));
  const cssH = Math.max(180, Math.round(canvas.clientHeight || 206));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);

  const padL = 8, padR = 46, padT = 10, padB = 20;
  const volH = 38;
  const gapY = 8;
  const chartW = cssW - padL - padR;
  const priceH = cssH - padT - padB - volH - gapY;
  const volTop = padT + priceH + gapY;

  const ma5 = computeMA(candles, 5);
  const ma10 = computeMA(candles, 10);

  let hi = -Infinity, lo = Infinity, maxVol = 0;
  for (const c of candles) {
    hi = Math.max(hi, Number(c.h));
    lo = Math.min(lo, Number(c.l));
    maxVol = Math.max(maxVol, Number(c.v || 0));
  }
  if (!candles.length || !Number.isFinite(hi)) { hi = 10; lo = 0; }
  if (hi === lo) { hi += Math.max(1, hi * 0.1); lo = Math.max(0, lo - Math.max(1, lo * 0.1)); }
  const range = hi - lo || 1;
  const hiPad = hi + range * 0.08;
  const loPad = Math.max(0, lo - range * 0.08);
  const span = hiPad - loPad || 1;

  const yOf = (p) => padT + (1 - (p - loPad) / span) * priceH;
  const n = candles.length;
  const slotW = n > 0 ? Math.min(18, Math.max(4, chartW / Math.max(n, 8))) : 12;
  const totalW = n * slotW;
  const startX = padL + Math.max(0, chartW - totalW);
  const xOf = (i) => startX + i * slotW + slotW * 0.5;

  function renderReadout(idx) {
    if (!readoutEl) return;
    if (!candles.length) {
      readoutEl.innerHTML = '<span class="muted">暂无符合条件的延迟成交记录</span>';
      return;
    }
    const i = idx != null && idx >= 0 && idx < candles.length ? idx : candles.length - 1;
    const c = candles[i];
    const open = Number(c.o || 0);
    const close = Number(c.c || 0);
    const high = Number(c.h || 0);
    const low = Number(c.l || 0);
    const vol = Math.round(Number(c.v || 0));
    const trades = Math.round(Number(c.trades || 0));
    const up = close >= open;
    const pct = open > 0 ? (((close - open) / open) * 100).toFixed(2) : '0.00';
    const cls = up ? 'up' : 'down';
    readoutEl.innerHTML = `<span class="kr-t">${fmtBucketTime(c.t, interval)}</span>`
      + `<span>开 <b>${fmtMarketPrice(open)}</b></span>`
      + `<span>高 <b>${fmtMarketPrice(high)}</b></span>`
      + `<span>低 <b>${fmtMarketPrice(low)}</b></span>`
      + `<span class="${cls}">收 <b>${fmtMarketPrice(close)}</b> (${up ? '+' : ''}${pct}%)</span>`
      + `<span>量 <b>${vol.toLocaleString('en-US')}</b> · ${trades}笔</span>`;
  }

  function draw(hoverIdx = -1) {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle border
    ctx.strokeStyle = '#c9a66b';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, cssW - 1, cssH - 1);

    // Horizontal dashed price gridlines
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const y = Math.round(padT + (priceH * s) / steps) + 0.5;
      const val = hiPad - (span * s) / steps;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#e5d3a8';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(cssW - padR, y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#8a6a3f';
      ctx.fillText(fmtMarketPrice(val), cssW - padR + 4, y);
    }

    // Volume divider
    ctx.strokeStyle = '#d9bf8a';
    ctx.beginPath();
    ctx.moveTo(padL, Math.round(volTop - gapY * 0.5) + 0.5);
    ctx.lineTo(cssW - padR, Math.round(volTop - gapY * 0.5) + 0.5);
    ctx.stroke();

    if (!n) {
      ctx.fillStyle = '#8a6a3f';
      ctx.textAlign = 'center';
      ctx.font = '12px "PingFang SC", system-ui, sans-serif';
      ctx.fillText('暂无延迟成交 K 线数据', (cssW - padR) / 2, padT + priceH / 2);
      ctx.restore();
      renderReadout(null);
      return;
    }

    const bodyW = Math.max(2, Math.floor(slotW * 0.66));
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const cx = Math.round(xOf(i));
      const up = Number(c.c) >= Number(c.o);
      const col = up ? '#c8473a' : '#3f8f3a';
      const yH = Math.round(yOf(Number(c.h)));
      const yL = Math.round(yOf(Number(c.l)));
      const yO = Math.round(yOf(Number(c.o)));
      const yC = Math.round(yOf(Number(c.c)));

      // Wick
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 0.5, yH);
      ctx.lineTo(cx + 0.5, yL);
      ctx.stroke();

      // Body
      const top = Math.min(yO, yC);
      const bh = Math.max(2, Math.abs(yC - yO));
      const bx = Math.round(cx - bodyW / 2);
      ctx.fillStyle = col;
      ctx.fillRect(bx, top, bodyW, bh);

      // Volume bar
      if (maxVol > 0) {
        const vh = Math.max(2, Math.round((Number(c.v || 0) / maxVol) * (volH - 2)));
        ctx.fillStyle = up ? 'rgba(200, 71, 58, 0.52)' : 'rgba(63, 143, 58, 0.52)';
        ctx.fillRect(bx, volTop + volH - vh, bodyW, vh);
      }
    }

    // MA lines
    const drawMA = (arr, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) {
        if (arr[i] == null) continue;
        const px = xOf(i), py = yOf(arr[i]);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };
    drawMA(ma5, '#d9822b');
    drawMA(ma10, '#2f6a9c');

    // Time labels along bottom
    ctx.fillStyle = '#8a6a3f';
    ctx.font = '9.5px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelIdxs = n <= 2 ? [0, n - 1] : [0, Math.floor(n / 2), n - 1];
    const used = new Set();
    let lastLx = -Infinity;
    for (const li of labelIdxs) {
      if (used.has(li) || li < 0 || li >= n) continue;
      used.add(li);
      const lx = Math.max(padL + 30, Math.min(cssW - padR - 30, xOf(li)));
      if (lx - lastLx < 74) continue;
      lastLx = lx;
      ctx.fillText(fmtBucketTime(candles[li].t, interval), lx, cssH - padB + 5);
    }

    // Crosshair on hover
    if (hoverIdx >= 0 && hoverIdx < n) {
      const c = candles[hoverIdx];
      const cx = Math.round(xOf(hoverIdx)) + 0.5;
      const cy = Math.round(yOf(Number(c.c))) + 0.5;
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = '#5a3113';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, volTop + volH);
      ctx.moveTo(padL, cy);
      ctx.lineTo(cssW - padR, cy);
      ctx.stroke();
      ctx.restore();

      // Highlight price tag on right axis
      ctx.fillStyle = '#5a3113';
      ctx.fillRect(cssW - padR + 1, cy - 7, padR - 3, 14);
      ctx.fillStyle = '#fff3da';
      ctx.font = '9.5px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmtMarketPrice(c.c), cssW - padR + 4, cy);
    }

    ctx.restore();
    renderReadout(hoverIdx >= 0 ? hoverIdx : n - 1);
  }

  function idxFromEvent(ev) {
    if (!n) return -1;
    const rect = canvas.getBoundingClientRect();
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const x = clientX - rect.left;
    const i = Math.floor((x - startX) / slotW);
    return Math.max(0, Math.min(n - 1, i));
  }

  canvas.onmousemove = (ev) => draw(idxFromEvent(ev));
  canvas.ontouchmove = (ev) => { draw(idxFromEvent(ev)); };
  canvas.onmouseleave = () => draw(-1);

  draw(-1);
}
