// Self-contained pure-frontend Canvas 2D long-image PNG renderer, text formatter,
// and multi-format chat log parser for the `whaletown-plus` standard plugin.
// Imports nothing outside this plugin folder and touches zero browser globals at import time.

export const SHARE_THEMES = {
  parchment: {
    id: 'parchment',
    label: '暖阳羊皮纸',
    bg: '#f5e6c4',
    bgAlt: '#eedaa9',
    frameOuter: '#4a2914',
    frameInner: '#b9894b',
    headerBg: '#5a3113',
    headerInk: '#fff7e0',
    headerSub: '#f3d49b',
    accent: '#c98523',
    ink: '#342012',
    muted: '#7a5a3a',
    dividerBg: '#e4cca0',
    dividerInk: '#6a4826',
    inBg: '#fffaf0',
    inBorder: '#c9a66b',
    outBg: '#ffebae',
    outBorder: '#b87d32',
    annBg: '#fff0c7',
    annBorder: '#c84832',
    hostAccent: '#b97a41',
    badgeBg: '#f6d88b',
    badgeInk: '#5a3113',
    annBadgeBg: '#c84832',
    annBadgeInk: '#fff8ea',
    footerBg: '#ebd5a7',
    footerInk: '#6e4f2f',
    motif: '✦',
  },
  starlight: {
    id: 'starlight',
    label: '星夜灯塔',
    bg: '#141d2e',
    bgAlt: '#1b2840',
    frameOuter: '#0b101b',
    frameInner: '#4c6591',
    headerBg: '#1e2e4a',
    headerInk: '#fff5d6',
    headerSub: '#9fb8df',
    accent: '#f0c05a',
    ink: '#edf3ff',
    muted: '#93a8cc',
    dividerBg: '#233452',
    dividerInk: '#b7cae8',
    inBg: '#20304c',
    inBorder: '#3e5985',
    outBg: '#2d4770',
    outBorder: '#6389c2',
    annBg: '#3a2d24',
    annBorder: '#e28a3c',
    hostAccent: '#f0c05a',
    badgeBg: '#354d75',
    badgeInk: '#ffe69c',
    annBadgeBg: '#d9693b',
    annBadgeInk: '#fff8ee',
    footerBg: '#19253b',
    footerInk: '#8ea4c9',
    motif: '★',
  },
  sakura: {
    id: 'sakura',
    label: '樱粉手账',
    bg: '#fff3f6',
    bgAlt: '#fde4ec',
    frameOuter: '#6e3449',
    frameInner: '#df9db3',
    headerBg: '#b85476',
    headerInk: '#fffafc',
    headerSub: '#ffd9e6',
    accent: '#d66088',
    ink: '#472230',
    muted: '#8f5b6e',
    dividerBg: '#f9d8e3',
    dividerInk: '#8a445d',
    inBg: '#ffffff',
    inBorder: '#e5b3c4',
    outBg: '#ffe2ec',
    outBorder: '#d27b9a',
    annBg: '#fff1db',
    annBorder: '#d9783e',
    hostAccent: '#c45b82',
    badgeBg: '#ffd2e2',
    badgeInk: '#7d2f4b',
    annBadgeBg: '#d45448',
    annBadgeInk: '#fff8f5',
    footerBg: '#fae0e9',
    footerInk: '#874c62',
    motif: '♥',
  },
};

export const SHARE_THEME_LIST = [
  SHARE_THEMES.parchment,
  SHARE_THEMES.starlight,
  SHARE_THEMES.sakura,
];

const AVATAR_PALETTE = [
  '#c85a48', '#d4862e', '#4c9460', '#3d7fa8', '#7a5ea8',
  '#b85476', '#2e8b8b', '#9c6b36', '#5674b8', '#b04d6c',
];

const FONT_STACK = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Segoe UI Emoji","Apple Color Emoji",system-ui,sans-serif';

let graphemeSeg = null;
function splitGraphemes(str) {
  const s = String(str ?? '');
  if (!s) return [];
  try {
    if (!graphemeSeg && typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      graphemeSeg = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
    }
    if (graphemeSeg) {
      const out = [];
      for (const seg of graphemeSeg.segment(s)) out.push(seg.segment);
      return out;
    }
  } catch { /* fallback below */ }
  return Array.from(s);
}

function toMs(ts) {
  if (ts == null || ts === '') return 0;
  if (typeof ts === 'number') return ts > 1e12 ? ts : ts * 1000;
  const n = Number(ts);
  if (Number.isFinite(n) && n > 0) return n > 1e12 ? n : n * 1000;
  const parsed = Date.parse(String(ts));
  return Number.isFinite(parsed) ? parsed : 0;
}

function pad2(n) { return String(n).padStart(2, '0'); }

export function formatDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatClockHM(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateTimeLabel(ts, includeDate = true) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return includeDate ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}` : hm;
}

function hashColor(seed) {
  let h = 2166136261;
  const s = String(seed || 'whale');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return AVATAR_PALETTE[(h >>> 0) % AVATAR_PALETTE.length];
}

function firstChar(name) {
  const gs = splitGraphemes(String(name || '鲸').trim());
  return gs[0] || '鲸';
}

export function wrapCanvasText(ctx, rawText, maxWidth) {
  const paragraphs = String(rawText ?? '').replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    if (!para) { lines.push(''); continue; }
    const chars = splitGraphemes(para);
    let line = '';
    for (const ch of chars) {
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = ch === ' ' ? '' : ch;
      } else {
        line = next;
      }
    }
    if (line || !paragraphs.length) lines.push(line);
  }
  return lines.length ? lines : [''];
}

export function parseChatInput(rawText, { selfName = '' } = {}) {
  const txt = String(rawText || '').trim();
  if (!txt) return { mode: 'dm', title: '', messages: [] };

  // 1. JSON payload (supports `wt.py dm-thread --format json`, `wt.py chat-read --format json`, or plain array)
  if (txt.startsWith('{') || txt.startsWith('[')) {
    try {
      const parsed = JSON.parse(txt);
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
      if (arr.length) {
        const isRoom = Boolean(parsed?.room || arr.some((x) => x && ('message_id' in x || 'sender_nickname' in x)));
        const title = parsed?.room?.title
          || (parsed?.summary?.peer_nickname ? `与 ${parsed.summary.peer_nickname} 的私聊摘录` : '');
        const messages = arr.map((m, idx) => {
          const sender = m.sender_nickname || m.from_nickname || m.nickname || m.sender || '居民';
          const isOut = Boolean(
            m.direction === 'out'
            || m.isOut
            || (selfName && sender === selfName)
          );
          return {
            key: `imp_${m.dm_id || m.message_id || m.id || idx}`,
            sender,
            senderId: m.sender_id || m.from_resident_id || sender,
            isOut,
            isHost: Boolean(m.is_host),
            isAnnouncement: Boolean(m.is_announcement),
            content: String(m.content || m.message || ''),
            ts: m.created_at || m.ts || 0,
            blockId: m.block_id || '',
            seqId: m.message_id || m.dm_id || m.id || idx + 1,
          };
        }).filter((m) => m.content.trim());
        return { mode: isRoom ? 'room' : 'dm', title, messages };
      }
    } catch { /* fall through to line parser */ }
  }

  // 2. Plain text lines: `[2026-12-15 12:30] 昵称：内容` or `昵称: 内容`
  const lines = txt.replace(/\r\n/g, '\n').split('\n');
  const messages = [];
  const LINE_RE = /^(?:\[([^\]]+)\]\s*)?([^:：\n]{1,32})[:：]\s*(.*)$/;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('——') || (line.startsWith('【') && line.endsWith('】'))) continue;
    const m = line.match(LINE_RE);
    if (m) {
      const tsStr = (m[1] || '').trim();
      const rawSender = m[2].trim();
      const isAnn = rawSender.includes('公告');
      const sender = rawSender.replace(/\([^)]*\)/g, '').trim() || rawSender;
      const parsedTs = tsStr && /\d{4}-\d{2}-\d{2}/.test(tsStr) ? Date.parse(tsStr.replace(' ', 'T')) : 0;
      messages.push({
        key: `imp_${messages.length + 1}`,
        sender,
        senderId: sender,
        isOut: Boolean(selfName && sender === selfName) || sender === '我',
        isHost: rawSender.includes('房主'),
        isAnnouncement: isAnn,
        content: m[3].trim(),
        ts: Number.isFinite(parsedTs) ? parsedTs : 0,
        blockId: '',
        seqId: messages.length + 1,
      });
    } else if (messages.length) {
      messages[messages.length - 1].content += `\n${line}`;
    } else {
      messages.push({
        key: 'imp_1',
        sender: selfName || '居民',
        senderId: 'self',
        isOut: true,
        isHost: false,
        isAnnouncement: false,
        content: line,
        ts: 0,
        blockId: '',
        seqId: 1,
      });
    }
  }
  const speakers = new Set(messages.map((x) => x.sender));
  return {
    mode: speakers.size > 2 ? 'room' : 'dm',
    title: speakers.size === 2 ? `${[...speakers].join(' × ')} · 聊天摘录` : '鲸鲸小镇聊天摘录',
    messages,
  };
}

export function formatMessagesText(messages, opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) return '';
  const title = String(opts.title || '鲸鲸小镇聊天摘录').trim();
  const mode = opts.mode === 'room' ? 'room' : 'dm';
  const showTime = opts.showTime !== false;
  const showMeta = opts.showMeta !== false;
  const dates = new Set(list.map((m) => formatDateKey(m.ts)).filter(Boolean));
  const multiDay = dates.size > 1;
  const dateRange = dates.size
    ? (dates.size === 1 ? [...dates][0] : `${[...dates][0]} ~ ${[...dates][dates.size - 1]}`)
    : '';
  const headerParts = [`共 ${list.length} 条`];
  if (dateRange) headerParts.push(dateRange);
  if (opts.subtitle) headerParts.push(String(opts.subtitle).trim());

  const out = [`【${title}】`, `(${headerParts.join(' · ')})`, ''];
  for (const m of list) {
    const tags = [];
    if (m.isAnnouncement) tags.push('📢公告');
    else if (m.isHost) tags.push('房主');
    if (showMeta && mode === 'dm' && m.blockId) tags.push(`@${m.blockId}`);
    if (showMeta && mode === 'room' && m.seqId) tags.push(`#${m.seqId}`);
    const tLabel = showTime ? formatDateTimeLabel(m.ts, multiDay) : '';
    const prefix = [
      tLabel ? `[${tLabel}]` : '',
      `${m.sender || '居民'}${tags.length ? `(${tags.join(' ')})` : ''}`,
    ].filter(Boolean).join(' ');
    const content = String(m.content || '').trim();
    out.push(content.includes('\n') ? `${prefix}：\n${content}` : `${prefix}：${content}`);
  }
  out.push('', '—— 摘自 WhaleTown 鲸鲸小镇像素观景台 (whaletown-plus)');
  return out.join('\n');
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawAvatar(ctx, x, y, size, msg, theme) {
  const col = hashColor(msg.senderId || msg.sender);
  ctx.save();
  roundRect(ctx, x, y, size, size, 10);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.frameOuter;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(x + 4, y + 4, size - 8, 5);
  ctx.fillStyle = '#fffdf7';
  ctx.font = `800 ${Math.round(size * 0.52)}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(firstChar(msg.sender), x + size / 2, y + size / 2 + 1);
  ctx.restore();
}

export function renderChatLongImage(canvas, messages, opts = {}) {
  const theme = SHARE_THEMES[opts.theme] || SHARE_THEMES.parchment;
  const mode = opts.mode === 'room' ? 'room' : 'dm';
  const showTime = opts.showTime !== false;
  const showMeta = opts.showMeta !== false;
  const scale = Number(opts.scale) || 2;
  const W = Number(opts.width) || 720;
  const MAX_LOGICAL_H = 13600;

  const list = Array.isArray(messages) ? messages : [];
  const title = String(opts.title || (mode === 'room' ? '活动客厅聊天摘录' : '私聊对话摘录')).trim();
  const dates = [...new Set(list.map((m) => formatDateKey(m.ts)).filter(Boolean))];
  const dateRange = dates.length
    ? (dates.length === 1 ? dates[0] : `${dates[0]} ~ ${dates[dates.length - 1]}`)
    : formatDateKey(Date.now());
  const subParts = [`${list.length} 条精选消息`];
  if (dateRange) subParts.push(dateRange);
  if (opts.subtitle) subParts.push(String(opts.subtitle).trim());
  const subtitle = subParts.join('  ·  ');

  const padX = 28;
  const innerX = padX + 14;
  const innerW = W - innerX * 2;
  const avatarSize = 40;
  const avatarGap = 12;
  const dmMaxBubbleW = Math.round(innerW * 0.72);
  const roomMaxBubbleW = innerW - avatarSize - avatarGap;
  const bubblePadX = 16;
  const bubblePadY = 12;
  const lineH = 24;
  const bodyFont = `400 15.5px ${FONT_STACK}`;
  const nameFont = `700 13.5px ${FONT_STACK}`;
  const metaFont = `400 11.5px ${FONT_STACK}`;
  const titleFont = `800 22px ${FONT_STACK}`;
  const subFont = `500 12.5px ${FONT_STACK}`;

  const ctx = canvas.getContext('2d');
  ctx.font = titleFont;
  const titleLines = wrapCanvasText(ctx, title, innerW - 44);
  const headerH = 22 + titleLines.length * 30 + 26 + 18;

  const items = [];
  let y = padX + headerH + 18;
  let prevDate = '';
  let truncatedCount = 0;

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const dKey = formatDateKey(m.ts);
    const needDate = Boolean(dKey && dKey !== prevDate);
    const dateH = needDate ? 34 : 0;

    ctx.font = bodyFont;
    const maxTextW = (mode === 'dm' ? dmMaxBubbleW : roomMaxBubbleW) - bubblePadX * 2;
    const lines = wrapCanvasText(ctx, m.content || '', maxTextW);

    let maxLineW = 0;
    for (const ln of lines) {
      const w = ctx.measureText(ln).width;
      if (w > maxLineW) maxLineW = w;
    }

    const metaParts = [];
    if (showMeta && mode === 'dm' && m.blockId) metaParts.push(`@${m.blockId}`);
    if (showMeta && mode === 'room' && m.seqId) metaParts.push(`#${m.seqId}`);
    if (showTime && m.ts) metaParts.push(formatClockHM(m.ts));
    const metaText = metaParts.join(' · ');

    const roleTag = m.isAnnouncement ? '📢 房主公告' : (m.isHost ? '房主' : (mode === 'room' && m.isOut ? '我' : ''));
    ctx.font = nameFont;
    const nameW = ctx.measureText(String(m.sender || '居民')).width;
    ctx.font = metaFont;
    const metaW = metaText ? ctx.measureText(metaText).width + 10 : 0;
    const roleW = roleTag ? ctx.measureText(roleTag).width + 18 : 0;
    const headerRowW = nameW + roleW + metaW + 8;

    const bubbleW = mode === 'room'
      ? roomMaxBubbleW
      : Math.min(dmMaxBubbleW, Math.max(150, Math.ceil(Math.max(maxLineW, headerRowW)) + bubblePadX * 2));
    const bubbleH = bubblePadY * 2 + 22 + lines.length * lineH;
    const rowH = Math.max(avatarSize, bubbleH) + 14;

    if (y + dateH + rowH + 76 > MAX_LOGICAL_H) {
      truncatedCount = list.length - i;
      break;
    }

    if (needDate) {
      items.push({ kind: 'date', y, label: dKey });
      y += dateH;
      prevDate = dKey;
    }
    items.push({ kind: 'msg', y, msg: m, lines, bubbleW, bubbleH, metaText, roleTag });
    y += rowH;
  }

  if (truncatedCount > 0) {
    items.push({ kind: 'note', y, label: `… 因长图高度上限，其余 ${truncatedCount} 条未展开（可分批导出）` });
    y += 32;
  }

  const footerH = 44;
  const totalH = Math.max(240, y + 10 + footerH + padX);

  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(totalH * scale);

  ctx.save();
  ctx.scale(scale, scale);

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, totalH);
  ctx.fillStyle = theme.bgAlt;
  for (let gx = 0; gx < W; gx += 24) ctx.fillRect(gx, 0, 12, totalH);

  roundRect(ctx, 14, 14, W - 28, totalH - 28, 12);
  ctx.fillStyle = theme.bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme.frameOuter;
  ctx.stroke();

  roundRect(ctx, 20, 20, W - 40, totalH - 40, 8);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.frameInner;
  ctx.stroke();

  const hx = padX;
  const hy = padX;
  const hw = W - padX * 2;
  roundRect(ctx, hx, hy, hw, headerH, 10);
  ctx.fillStyle = theme.headerBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.frameOuter;
  ctx.stroke();

  ctx.fillStyle = theme.accent;
  ctx.font = `700 14px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${theme.motif}  WHALETOWN`, hx + 18, hy + 12);
  ctx.textAlign = 'right';
  ctx.fillText(mode === 'room' ? '活动客厅摘录' : '私聊纪念卡片', hx + hw - 18, hy + 12);

  ctx.fillStyle = theme.headerInk;
  ctx.font = titleFont;
  ctx.textAlign = 'left';
  titleLines.forEach((ln, idx) => ctx.fillText(ln, hx + 18, hy + 34 + idx * 30));

  ctx.fillStyle = theme.headerSub;
  ctx.font = subFont;
  ctx.fillText(subtitle, hx + 18, hy + 38 + titleLines.length * 30);

  for (const it of items) {
    if (it.kind === 'date' || it.kind === 'note') {
      ctx.font = metaFont;
      const tw = ctx.measureText(it.label).width;
      const pw = Math.min(innerW, tw + 28);
      roundRect(ctx, (W - pw) / 2, it.y + 4, pw, 22, 11);
      ctx.fillStyle = theme.dividerBg;
      ctx.fill();
      ctx.fillStyle = theme.dividerInk;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.label, W / 2, it.y + 15);
      continue;
    }

    const m = it.msg;
    const alignRight = mode === 'dm' && Boolean(m.isOut);
    const avX = alignRight ? (innerX + innerW - avatarSize) : innerX;
    const bubX = alignRight ? (avX - avatarGap - it.bubbleW) : (innerX + avatarSize + avatarGap);

    drawAvatar(ctx, avX, it.y + 2, avatarSize, m, theme);

    roundRect(ctx, bubX + 2, it.y + 3, it.bubbleW, it.bubbleH, 10);
    ctx.fillStyle = 'rgba(20, 12, 6, 0.12)';
    ctx.fill();

    roundRect(ctx, bubX, it.y, it.bubbleW, it.bubbleH, 10);
    if (m.isAnnouncement) {
      ctx.fillStyle = theme.annBg;
      ctx.strokeStyle = theme.annBorder;
    } else if (m.isOut) {
      ctx.fillStyle = theme.outBg;
      ctx.strokeStyle = theme.outBorder;
    } else {
      ctx.fillStyle = theme.inBg;
      ctx.strokeStyle = theme.inBorder;
    }
    ctx.fill();
    ctx.lineWidth = m.isAnnouncement ? 2.2 : 1.5;
    ctx.stroke();

    if (mode === 'room' && (m.isAnnouncement || m.isHost)) {
      ctx.fillStyle = m.isAnnouncement ? theme.annBorder : theme.hostAccent;
      ctx.fillRect(bubX + 1, it.y + 6, 4, it.bubbleH - 12);
    }

    const contentX = bubX + bubblePadX + (mode === 'room' && (m.isAnnouncement || m.isHost) ? 3 : 0);
    const headY = it.y + bubblePadY;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = nameFont;
    ctx.fillStyle = theme.ink;
    const senderText = String(m.sender || '居民');
    ctx.fillText(senderText, contentX, headY);
    let cursorX = contentX + ctx.measureText(senderText).width + 7;

    if (it.roleTag) {
      ctx.font = `700 10.5px ${FONT_STACK}`;
      const rw = ctx.measureText(it.roleTag).width + 10;
      roundRect(ctx, cursorX, headY + 1, rw, 16, 4);
      ctx.fillStyle = m.isAnnouncement ? theme.annBadgeBg : theme.badgeBg;
      ctx.fill();
      ctx.fillStyle = m.isAnnouncement ? theme.annBadgeInk : theme.badgeInk;
      ctx.fillText(it.roleTag, cursorX + 5, headY + 3);
      cursorX += rw + 6;
    }

    if (it.metaText) {
      ctx.font = metaFont;
      ctx.fillStyle = theme.muted;
      ctx.textAlign = 'right';
      ctx.fillText(it.metaText, bubX + it.bubbleW - bubblePadX, headY + 2);
      ctx.textAlign = 'left';
    }

    ctx.font = bodyFont;
    ctx.fillStyle = theme.ink;
    let ty = headY + 24;
    for (const ln of it.lines) {
      if (ln) ctx.fillText(ln, contentX, ty);
      ty += lineH;
    }
  }

  const fy = totalH - padX - footerH;
  roundRect(ctx, padX, fy, W - padX * 2, footerH, 8);
  ctx.fillStyle = theme.footerBg;
  ctx.fill();
  ctx.fillStyle = theme.footerInk;
  ctx.font = metaFont;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${theme.motif} WhaleTown 鲸鲸小镇像素观景台 · whaletown-plus`, padX + 14, fy + footerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText(`导出于 ${formatDateTimeLabel(Date.now(), true)}`, W - padX - 14, fy + footerH / 2);

  ctx.restore();
  return {
    width: canvas.width,
    height: canvas.height,
    logicalWidth: W,
    logicalHeight: totalH,
    renderedCount: list.length - truncatedCount,
    truncatedCount,
    theme: theme.id,
  };
}

export function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('生成 PNG Blob 失败'))), 'image/png');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const bin = atob(dataUrl.split(',')[1] || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      resolve(new Blob([bytes], { type: 'image/png' }));
    } catch (err) {
      reject(err);
    }
  });
}

export async function downloadCanvasPng(canvas, filename = 'whaletown-chat.png') {
  const safeName = String(filename || 'whaletown-chat.png').replace(/[\\/:*?"<>|\r\n]+/g, '_');
  const blob = await canvasToBlob(canvas);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName.endsWith('.png') ? safeName : `${safeName}.png`;
  document.body.appendChild?.(a);
  a.click();
  a.remove?.();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
  return { ok: true, bytes: blob.size, filename: a.download };
}

export async function copyCanvasPng(canvas) {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return { ok: false, reason: '当前浏览器不支持直接复制图片，请点击「下载高清 PNG」' };
  }
  try {
    const blob = await canvasToBlob(canvas);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return { ok: true, bytes: blob.size };
  } catch (err) {
    return { ok: false, reason: `剪贴板写入受限（${err?.message || '权限拒绝'}），请改用「下载高清 PNG」` };
  }
}

export async function copyTextSafe(text) {
  const str = String(text ?? '');
  if (!str) return { ok: false, reason: '内容为空' };
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(str); return { ok: true }; } catch { /* fallback */ }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand?.('copy');
      ta.remove();
      if (ok) return { ok: true };
    } catch { /* ignore */ }
  }
  return { ok: false, reason: '复制失败，请手动复制' };
}
