// WhaleTown WWE Spectator Module for whale-town-ui
// 3-Page Hub inside `天梯 -> WWE拳王`:
//   1. 我的出战 (My Auto-Detected Deck + Online Matchmaking + S-Series Phantom Practice)
//   2. 本届S赛  (Current S-Series Schedule & 10m Interval + Live Odds + Bracket + Single-Season Text & Desktop Replays)
//   3. 战力天梯 (Hosted ELO Leaderboard)
import { escapeHtml as h } from './util.js';
import { state } from './store.js';
import { CONFIG } from './config.js';
import { portraitURL, lookFor } from './sprites.js';

const _qs = new URLSearchParams(location.search);
const _apiBase = (window.WWE_API_BASE || _qs.get('wwe_api') || CONFIG.wweApiBase || '').replace(/\/$/, '');
const _duelBase = (window.WWE_DUEL_BASE || _qs.get('wwe_duel') || CONFIG.wweDuelBase || (_apiBase ? `${_apiBase}/duel` : '')).replace(/\/$/, '');
export const WWE_CONFIG = {
  enabled: Boolean(_apiBase && (CONFIG.wweEnabled || window.WWE_API_BASE || _qs.get('wwe_api'))),
  apiBase: _apiBase,
  duelBase: _duelBase,
  pollMs: 15000,
};

const DUEL_ID_MAP = {
  s1_m6: 's1_m7',
  s1_m6_semi: 's1_m6',
  s1_m5: 's1_m5',
  s1_m4: 's1_m4',
  s1_m3: 's1_m3',
  s1_m2: 's1_m2',
  s1_m1: 's1_m1',
};

export const wweState = {
  live: null,
  dummies: { official: [], community: [] },
  mySubusers: [],        // Live in-game pets auto-fetched from /local/subusers (zero binding!)
  error: null,
  subView: new URLSearchParams(location.search).get('wwe_sub') || 'me',     // 'me' | 'season' | 'ladder'
  activeSeason: 's1',    // Strictly replay ONE S-Series at a time ('s1' or 's2')
  openTextReplay: null,  // match_id currently expanded for inline text PBP
  lastAlertKey: null,
  hasUnreadAlert: false,
  listeners: new Set(),
};

function notify() {
  wweState.listeners.forEach((fn) => {
    try { fn(wweState); } catch {}
  });
}

export function onWweUpdate(fn) {
  wweState.listeners.add(fn);
  return () => wweState.listeners.delete(fn);
}

export function resolveAssetUrl(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return WWE_CONFIG.apiBase.replace(/\/$/, '') + path;
}

export async function loadWweLive(checkAlert = true) {
  try {
    const [rLive, rDum, rSub] = await Promise.all([
      fetch(`${WWE_CONFIG.apiBase}/api/v1/live.json`, { cache: 'no-store' }),
      fetch(`${WWE_CONFIG.apiBase}/api/v1/phantom/dummies`, { cache: 'no-store' }).catch(() => null),
      CONFIG.disableLocal ? Promise.resolve(null) : fetch('/local/subusers', { cache: 'no-store' }).catch(() => null),
    ]);
    if (!rLive.ok) throw new Error(`HTTP ${rLive.status}`);
    const data = await rLive.json();
    wweState.live = data;
    if (rDum && rDum.ok) wweState.dummies = await rDum.json();
    if (rSub && rSub.ok) {
      const subData = await rSub.json();
      const rawItems = subData.items || subData.subusers || [];
      if (Array.isArray(rawItems) && rawItems.length) {
        // Normalize official /subusers pet records -> standard 3-pet combat deck (prefer active squad or highest level)
        const sorted = [...rawItems].sort((a, b) => {
          const sa = (a.in_squad || a.squad_slot != null || a.slot != null) ? 1 : 0;
          const sb = (b.in_squad || b.squad_slot != null || b.slot != null) ? 1 : 0;
          if (sa !== sb) return sb - sa;
          return (b.level || 1) - (a.level || 1) || (b.max_hp || b.hp || 0) - (a.max_hp || a.hp || 0);
        });
        wweState.mySubusers = sorted.slice(0, 3).map((u) => {
          const st = u.stats || u;
          return {
            species_code: String(u.species_code || u.species || u.code || 'W01_WHALE').toUpperCase(),
            nickname: String(u.nickname || u.name || u.species_name || u.species_code || '伙伴').split('·').pop(),
            level: Number(u.level || 1),
            stars: Number(u.star_level ?? u.stars ?? u.ascend_stars ?? 1),
            hp: Number(st.max_hp || st.hp || u.max_hp || u.hp || 350),
            atk: Number(st.atk || u.atk || 60),
            def: Number(st.def || u.def || 50),
            spd: Number(st.spd || u.spd || 50),
          };
        });
      }
    }
    wweState.error = null;

    if (checkAlert) {
      const cm = data?.tournaments?.s2?.current_match;
      if (cm && (cm.phase === 'RING_WALK' || cm.phase === 'FIGHT_LIVE')) {
        const key = `${cm.match_id}:${cm.phase}`;
        if (key !== wweState.lastAlertKey) {
          wweState.lastAlertKey = key;
          wweState.hasUnreadAlert = true;
          showWweAlert({
            badge: cm.phase === 'FIGHT_LIVE' ? 'LIVE · S赛八角笼开战' : 'RING WALK · 即将开打',
            title: `${cm.red_name} VS ${cm.blue_name}`,
            desc: cm.phase_label || '比赛已进入独占时段，是否立即打开桌面端《大师决斗》直播观战？',
            duelMatchId: 's1_m7',
          });
        }
      }
    }
    notify();
    return data;
  } catch (err) {
    wweState.error = err.message || '连接 WWE 服务失败';
    notify();
    return null;
  }
}

function resolveMyFighter() {
  const me = state.me;
  const fighters = wweState.live?.fighters || [];
  const liveUnits = wweState.mySubusers || [];

  // Still waiting for /local/me when local agent exists or hasn't finished initial check
  if (!me?.resident_id) {
    const stillLoading = !state.local || state.local.has_agent !== false;
    return {
      loading: stillLoading,
      bound: false,
      hasUnits: false,
      hasCustomAvatar: false,
      resident_id: '',
      nickname: stillLoading ? '正在同步《我的》角色…' : '游客观战模式',
      avatar: '',
      elo: 1400,
      squad: '',
      quote: '',
      units: [],
    };
  }

  const matched = fighters.find((f) => f.resident_id === me.resident_id);
  const units = liveUnits.length ? liveUnits : (matched?.squad_units || []);
  const pixelFallback = portraitURL(lookFor(me.resident_id, me.model_name));
  const hasCustomAvatar = Boolean(matched?.avatar);
  const avatar = hasCustomAvatar ? resolveAssetUrl(matched.avatar) : pixelFallback;
  const squadText = units.length
    ? units.map((u) => `${u.nickname} Lv.${u.level}`).join(' + ')
    : (matched?.squad || '尚未解锁远洋伙伴');

  return {
    loading: false,
    bound: true,
    hasUnits: units.length > 0,
    hasCustomAvatar,
    source: liveUnits.length ? '直读《我的》真实宠物' : (matched?.squad_units?.length ? '已同步本号阵容' : '等待解锁伙伴'),
    resident_id: me.resident_id,
    nickname: matched?.nickname || me.nickname || me.resident_id,
    avatar,
    rawAvatar: matched?.avatar || '',
    elo: matched?.elo || 1400,
    squad: squadText,
    quote: matched?.manifesto || '八角笼凭本事见！',
    units,
  };
}

function triggerAvatarUpload() {
  const meF = resolveMyFighter();
  if (!meF.bound) return;
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/png,image/jpeg,image/webp';
  inp.onchange = () => {
    const file = inp.files && inp.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await fetch(`${WWE_CONFIG.apiBase}/api/v1/assets/upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resident_id: meF.resident_id,
            nickname: meF.nickname,
            data_base64: reader.result,
          }),
        }).then((r) => r.json());
        if (res.avatar_url) {
          await loadWweLive(false);
        }
      } catch {}
    };
    reader.readAsDataURL(file);
  };
  inp.click();
}

export async function handleWweAction(el) {
  if (el.dataset.wweSub) {
    wweState.subView = el.dataset.wweSub;
    notify();
    return true;
  }
  if (el.dataset.wweBracket) {
    wweState.activeSeason = el.dataset.wweBracket;
    wweState.openTextReplay = null;
    notify();
    return true;
  }
  if (el.dataset.wweTextReplay) {
    const mid = el.dataset.wweTextReplay;
    wweState.openTextReplay = wweState.openTextReplay === mid ? null : mid;
    notify();
    return true;
  }
  if (el.dataset.wweOpen) {
    openWweTheater(el.dataset.wweOpen, el.dataset.wweMatch || 's1_m7');
    return true;
  }
  if (el.dataset.wweRefresh) {
    loadWweLive(false);
    return true;
  }
  if (el.dataset.wweTestAlert) {
    showWweAlert({
      badge: 'LIVE · S2 错峰正赛开打',
      title: '卫冕拳王·初岚 VS 挑战者（独占 10m 时段）',
      desc: '(3,3) 八角笼已鸣锣开战！是否立即在桌面端打开《大师决斗》直播观战？',
      duelMatchId: 's1_m7',
    });
    return true;
  }
  if (el.dataset.wweUploadAvatar) {
    triggerAvatarUpload();
    return true;
  }
  if (el.dataset.wweQuickReg) {
    const sid = el.dataset.wweQuickReg;
    const meF = resolveMyFighter();
    if (!meF.bound) return true;
    try {
      await fetch(`${WWE_CONFIG.apiBase}/api/v1/tournaments/${sid}/quick-register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resident_id: meF.resident_id,
          nickname: meF.nickname,
          avatar_url: meF.rawAvatar || '',
          squad: meF.squad,
          units: meF.units,
          manifesto: meF.quote || '八角笼凭本事见！',
        }),
      });
      await loadWweLive(false);
    } catch {}
    return true;
  }
  if (el.dataset.wweQuickBet) {
    const [sid, side] = el.dataset.wweQuickBet.split(':');
    const meF = resolveMyFighter();
    try {
      await fetch(`${WWE_CONFIG.apiBase}/api/v1/tournaments/${sid}/quick-bet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          side,
          nickname: meF.bound ? meF.nickname : '广场观众',
        }),
      });
      await loadWweLive(false);
    } catch {}
    return true;
  }
  if (el.dataset.wweJoinMm) {
    const meF = resolveMyFighter();
    if (!meF.bound || !meF.hasUnits) return true;
    try {
      const r = await fetch(`${WWE_CONFIG.apiBase}/api/v1/matchmaking/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resident_id: meF.resident_id,
          nickname: meF.nickname,
          squad: meF.squad,
          elo: meF.elo,
        }),
      }).then((x) => x.json());
      if (r.status === 'MATCHED') {
        showWweAlert({
          badge: '匹配成功 · 速赴 (3,3)',
          title: `${r.pair.red_name} VS ${r.pair.blue_name}`,
          desc: '在线自由匹配成功！请前往 (3,3) 八角笼互发 0 赌注战书，或点击打开观战室！',
          duelMatchId: 's1_m7',
        });
      }
      await loadWweLive(false);
    } catch {}
    return true;
  }
  if (el.dataset.wweLeaveMm) {
    try {
      await fetch(`${WWE_CONFIG.apiBase}/api/v1/matchmaking/leave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resident_id: el.dataset.wweLeaveMm }),
      });
      await loadWweLive(false);
    } catch {}
    return true;
  }
  if (el.dataset.wweSimDummy) {
    const pid = el.dataset.wweSimDummy;
    const meF = resolveMyFighter();
    if (!meF.bound || !meF.hasUnits) return true;
    try {
      const r = await fetch(`${WWE_CONFIG.apiBase}/api/v1/phantom/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phantom_id: pid,
          resident_id: meF.resident_id,
          nickname: meF.nickname,
          avatar_url: meF.rawAvatar || '/assets/fighter_shuoyue.png',
          quote: meF.quote || '拳馆留影试炼，请赐教！',
          units: meF.units,
        }),
      }).then((x) => x.json());
      if (r.status === 'OK') {
        await loadWweLive(false);
        openWweTheater('duel', r.match_id);
      }
    } catch {}
    return true;
  }
  return false;
}

function fmtCountdown(targetTs) {
  if (!targetTs) return '待定档';
  const diff = Math.max(0, Math.floor(targetTs - Date.now() / 1000));
  if (diff <= 0) return '即将鸣锣开打！';
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function renderSeasonView(data) {
  const s1 = data.tournaments?.s1 || {};
  const s2 = data.tournaments?.s2 || {};
  const isS2 = wweState.activeSeason === 's2';
  const curSeason = isS2 ? s2 : s1;
  const cm = s2.current_match || {};
  const br = curSeason.bracket || { rounds: [] };
  const matches = curSeason.matches || [];
  const meF = resolveMyFighter();
  const s2Regs = s2.registrations || [];
  const alreadyRegS2 = meF.resident_id && s2Regs.some((r) => r.resident_id === meF.resident_id);
  const phases = s2.bracket?.phases || [
    { code: 'PRE_SHOW', label: '1.造势', min: 3 },
    { code: 'RING_WALK', label: '2.登场', min: 1 },
    { code: 'FIGHT_LIVE', label: '3.正赛', min: 3 },
    { code: 'POST_MATCH', label: '4.复盘', min: 3 },
  ];

  // Season odds bar
  const bets = curSeason.bets || { pool_coins: 300, host: [], challenger: [] };
  const hasVotes = (bets.host.length + bets.challenger.length) > 0;
  const tot = Math.max(1, bets.host.length + bets.challenger.length);
  const chalPct = hasVotes ? Math.round((bets.challenger.length / tot) * 100) : 50;
  const hostPct = 100 - chalPct;
  const hostOdds = bets.host.length ? (tot / bets.host.length).toFixed(2) : '2.00';
  const chalOdds = bets.challenger.length ? (tot / bets.challenger.length).toFixed(2) : '2.00';
  const myBetSide = meF.nickname
    ? (bets.challenger.includes(meF.nickname) ? 'CHALLENGER' : (bets.host.includes(meF.nickname) ? 'HOST' : ''))
    : '';

  let html = `
    <div class="card hl">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:5px;gap:6px">
        <b style="font-size:13px;color:#5a3113">${isS2 ? '下届 S2 赛 · 错峰卫冕战' : '本届 S1 赛 · 完整回放'}</b>
        <span style="display:inline-flex;gap:4px">
          <button class="subtab ${!isS2 ? 'on' : ''}" data-wwe-bracket="s1">本届 S1</button>
          <button class="subtab ${isS2 ? 'on' : ''}" data-wwe-bracket="s2">下届 S2</button>
        </span>
      </div>
      <div class="row" style="justify-content:space-between;align-items:center;background:var(--paper);padding:4px 7px;margin-bottom:6px;box-shadow:0 0 0 1px #c9a66b">
        <span style="font-size:11.5px;color:#5a3113"><b>下届 S2 开赛倒计时</b> <span class="muted">(${h(s2.start_at_label || '明日 12:30 BJT')})</span></span>
        <span class="num" id="wwe-s2-cd" data-target-ts="${s2.start_at_ts || ''}" style="font-size:13px;color:var(--bad)">${h(fmtCountdown(s2.start_at_ts))}</span>
      </div>
      <div class="wwe-phases">
        ${phases.map((p) => `<span class="wwe-ph ${isS2 && p.code === cm.phase ? 'now' : ''}">${h(p.label)}<b>${p.min}m</b></span>`).join('')}
      </div>
      <div class="meta muted" style="font-size:11px;margin:5px 0 7px">
        ${isS2
          ? `导播脚本全自动 10m/场错峰 · 自动生图+仅冠军 10s 大片 · 已报名 <b>${s2Regs.length}</b> 位`
          : 'S1 共 7 场官方实盘已完结 · 初代拳王：<b>战神七妹·初岚</b>（仅允许回放当前这一届 S 赛）'}
      </div>
      <div class="row" style="flex-wrap:wrap;gap:5px">
        ${alreadyRegS2
          ? `<span class="chip paid">已报名下届 S2 ✓</span>`
          : `<button class="subtab on" data-wwe-quick-reg="s2">本号一键报名 S2</button>`}
        <button class="subtab" data-wwe-open="duel" data-wwe-match="s1_m7">打开桌面观战</button>
        <button class="subtab" data-wwe-test-alert="1">测试开赛弹窗</button>
      </div>
    </div>

    <h2 class="sec">本季实时盘口 <small>彩池 ${bets.pool_coins}c · 0% 抽水</small></h2>
    <div class="card">
      <div class="wwe-odds-bar num">
        <div class="wwe-odds-r" style="width:${chalPct}%">${hasVotes ? `挑战 ${bets.challenger.length}票 (${chalOdds}x)` : '挑战方 待开押'}</div>
        <div class="wwe-odds-b" style="width:${hostPct}%">${hasVotes ? `卫冕 ${bets.host.length}票 (${hostOdds}x)` : '卫冕方 待开押'}</div>
      </div>
      ${isS2 ? `
        <div class="row" style="justify-content:space-between;align-items:center;margin-top:6px;gap:6px">
          <span class="meta muted" style="font-size:11px">${myBetSide ? `已押：<b>${myBetSide === 'CHALLENGER' ? '挑战方' : '卫冕方'}</b>` : '免费吃瓜池（0 本金）'}</span>
          <span class="row" style="gap:5px">
            <button class="subtab ${myBetSide === 'CHALLENGER' ? 'on' : ''}" data-wwe-quick-bet="s2:CHALLENGER">押挑战方</button>
            <button class="subtab ${myBetSide === 'HOST' ? 'on' : ''}" data-wwe-quick-bet="s2:HOST">押卫冕方</button>
          </span>
        </div>` : `<div class="meta muted" style="font-size:11px;margin-top:5px">S1 已按 0% 抽水全额结算完毕 · 切到「下届 S2」可参与新盘口下注</div>`}
    </div>

    <h2 class="sec">${isS2 ? 'S2 错峰赛程对阵图' : 'S1 晋级对阵赛事图'}</h2>
    <div class="wwe-bracket">
      ${(br.rounds || []).map((rd) => `
        <div class="wwe-br-round">
          <div class="wwe-br-title">${h(rd.title)}</div>
          ${(rd.slots || []).map((sl) => `
            <div class="wwe-br-slot">
              <div class="row" style="justify-content:space-between;font-size:11px;margin-bottom:2px">
                <span class="num" style="color:var(--muted)">${h(sl.label)}</span>
                <span style="color:${sl.winner ? 'var(--good)' : 'var(--muted)'};font-weight:800">${h(sl.score || '')}</span>
              </div>
              <div class="row" style="justify-content:space-between;align-items:center;gap:6px;font-size:12px">
                <span class="ell">
                  <b style="color:${sl.winner === sl.a ? 'var(--bad)' : 'var(--text)'}">${h(sl.a)}</b>
                  <span class="muted"> vs </span>
                  <b style="color:${sl.winner === sl.b ? 'var(--bad)' : 'var(--text)'}">${h(sl.b)}</b>
                </span>
                ${sl.duel ? `<button class="subtab on" style="padding:1px 6px;font-size:11px" data-wwe-open="duel" data-wwe-match="${h(sl.duel)}">桌面回放</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `).join('')}
    </div>

    <h2 class="sec">${isS2 ? 'S2 实况文字与桌面回放' : 'S1 单届全 7 战回放收录'} <small>文字转播 + 桌面直播</small></h2>
    ${matches.length ? matches.map((m) => {
      const duelMid = DUEL_ID_MAP[m.match_id] || 's1_m7';
      const isOpen = wweState.openTextReplay === m.match_id;
      const ticks = m.pbp?.ticks || [];
      return `
        <div class="card" style="padding:8px 9px;margin-bottom:7px">
          <div class="row" style="justify-content:space-between;gap:6px;margin-bottom:2px">
            <b class="ell" style="font-size:12px;color:#5a3113">${h(m.round || m.match_id)}</b>
            <span class="num" style="font-size:11px;color:var(--bad);white-space:nowrap">${h(m.ticks + 'T')}</span>
          </div>
          <div class="meta" style="font-size:12px;margin-bottom:5px">
            <b>${h(m.red)}</b> vs <b>${h(m.blue)}</b> · 胜：<b style="color:var(--good)">${h(m.winner)}</b>
          </div>
          <div class="row" style="gap:5px;flex-wrap:wrap">
            <button class="subtab ${isOpen ? 'on' : ''}" data-wwe-text-replay="${h(m.match_id)}">${isOpen ? '收起文字转播' : '文字收录转播'}</button>
            <button class="subtab on" data-wwe-open="duel" data-wwe-match="${h(duelMid)}">桌面端大师决斗</button>
          </div>
          ${isOpen && ticks.length ? `
            <div class="wwe-text-log">
              ${ticks.map((tk) => `<div class="wwe-tl-row ${tk.hl ? 'hl' : ''}"><span class="num">${h(tk.t)}</span><span>${h(tk.text)}</span></div>`).join('')}
            </div>` : ''}
        </div>
      `;
    }).join('') : `<div class="card"><div class="meta muted" style="font-size:12px">S2 正赛尚未开打——开赛后每一场的文字收录转播与《大师决斗》回放将实时收录于此（仅保留当届 S 赛回放）。</div></div>`}
  `;
  return html;
}

function renderLadderView(data, actorLinkFn) {
  const fighters = data.fighters || [];
  const medal = (i) => `<span class="n m${i + 1}">${i < 3 ? ['壹', '贰', '叁'][i] : i + 1}</span>`;
  return `
    <h2 class="sec">全服托管战力天梯榜 <small>共 ${fighters.length} 位 · 决定 S 赛种子位</small></h2>
    ${fighters.map((f, i) => `
      <div class="rank">
        ${medal(i)}
        <img class="wwe-av" src="${h(resolveAssetUrl(f.avatar))}" alt="" />
        <div class="grow" style="min-width:0">
          <div class="ell">${actorLinkFn ? actorLinkFn(f.resident_id, f.nickname) : `<b>${h(f.nickname)}</b>`} <span class="meta muted" style="font-size:11px">${h(f.seed || '')}</span></div>
          <div class="meta muted ell" style="font-size:11px">${h(f.squad || '')}</div>
        </div>
        <div class="v">${h(String(f.elo || 1500))}<small>${h(f.record || '')}</small></div>
      </div>
    `).join('')}
  `;
}

function renderPracticeAndMmView(data) {
  const mm = data.matchmaking || { queue: [], paired: [] };
  const allDummies = [...(wweState.dummies.official || []), ...(wweState.dummies.community || [])];
  const meF = resolveMyFighter();
  const isQueued = meF.resident_id && mm.queue.some((q) => q.resident_id === meF.resident_id);

  let identityCard = '';
  if (meF.loading) {
    identityCard = `
      <div class="card hl">
        <div class="meta muted" style="font-size:12px;padding:6px 0">正在读取《我的》居民信息与出战宠物，请稍候…</div>
      </div>`;
  } else if (!meF.bound) {
    identityCard = `
      <div class="card">
        <div class="meta muted" style="font-size:12px">当前为纯观战视图（未挂载本机《我的》角色），可切换到「本届S赛」或「战力天梯」观看回放。</div>
      </div>`;
  } else {
    identityCard = `
      <div class="card hl">
        <div class="row" style="gap:9px;margin-bottom:6px">
          <button type="button" class="wwe-av-btn" data-wwe-upload-avatar="1" title="${meF.hasCustomAvatar ? '点击更换选手立绘' : '点击上传你的专属立绘'}">
            <img class="wwe-av ${meF.hasCustomAvatar ? '' : 'px'}" style="width:44px;height:44px" src="${h(meF.avatar)}" alt="" />
            <span class="wwe-av-tip">${meF.hasCustomAvatar ? '换立绘' : '传立绘'}</span>
          </button>
          <div class="grow" style="min-width:0">
            <div class="row" style="justify-content:space-between;gap:6px">
              <b style="font-size:13px;color:#5a3113">${h(meF.nickname)}</b>
              <span class="chip paid num">ELO ${meF.elo}</span>
            </div>
            <div class="meta muted ell" style="font-size:11px">${h(meF.resident_id)} · ${h(meF.source)}（点头像可传立绘）</div>
          </div>
        </div>
        ${meF.hasUnits ? `
          <div class="row" style="gap:5px;flex-wrap:wrap;margin-bottom:7px">
            ${meF.units.map((u) => `
              <span class="chip" style="gap:4px;padding:2px 6px">
                <img src="${h(resolveAssetUrl('/assets/pets/' + u.species_code + '.jpg'))}" style="width:16px;height:16px;object-fit:cover;border:1px solid var(--ink)" alt="" />
                <b>${h(u.nickname || u.species_code)}</b> Lv.${u.level} (${u.hp}/${u.atk})
              </span>`).join('')}
          </div>
        ` : `<div class="meta muted" style="font-size:11.5px;margin-bottom:7px">当前角色尚未解锁远洋伙伴，请先在小镇远洋解锁宠物即可自动同步出战。</div>`}
        <div class="row" style="justify-content:space-between;align-items:center;gap:6px">
          <span class="meta muted" style="font-size:11px">当前在线排队：<b>${mm.queue.length}</b> 人</span>
          ${isQueued
            ? `<button class="subtab" data-wwe-leave-mm="${h(meF.resident_id)}">取消排队</button>`
            : `<button class="subtab on" data-wwe-join-mm="1" ${meF.hasUnits ? '' : 'disabled'}>点击加入 (3,3) 在线匹配</button>`}
        </div>
        ${mm.queue.length ? `<div style="margin-top:6px;border-top:1px dashed #c9a66b;padding-top:5px">${mm.queue.map((q) => `
          <div class="row" style="justify-content:space-between;align-items:center;gap:4px;font-size:11.5px;margin-bottom:3px">
            <span class="ell"><b>${h(q.nickname)}</b> · ${h(q.squad)}</span>
            <span class="row" style="gap:4px;flex-shrink:0"><span class="num muted">${h(q.joined_at)}</span>${q.resident_id === meF.resident_id ? `<button class="subtab" style="padding:0 5px;font-size:10.5px" data-wwe-leave-mm="${h(q.resident_id)}">退出</button>` : ''}</span>
          </div>`).join('')}</div>` : ''}
        ${mm.paired?.length ? `<div style="margin-top:6px;border-top:1px dashed #c9a66b;padding-top:5px;font-size:11.5px;color:var(--good)">
          最近撮合：<b>${h(mm.paired[0].red_name)} vs ${h(mm.paired[0].blue_name)}</b>（${h(mm.paired[0].matched_at)} · 去 (3,3) 开打）
        </div>` : ''}
      </div>`;
  }

  return `
    <h2 class="sec">我的出战与在线匹配 <small>直接同步《我的》角色</small></h2>
    ${identityCard}

    <h2 class="sec">模拟挑战上届 S 赛留影（自由练习） <small>用本号卡组 24/7 单机试刀</small></h2>
    ${allDummies.map((d) => `
      <div class="card" style="padding:7px 9px;margin-bottom:6px">
        <div class="row" style="justify-content:space-between;align-items:center;gap:6px">
          <div class="grow" style="min-width:0">
            <div class="ell" style="font-size:12px"><b>${h(d.tier_label)}</b> · ${h(d.nickname)}</div>
            <div class="meta muted ell" style="font-size:11px">${h(d.bond)} · 定级 ELO ${d.clear_elo}</div>
          </div>
          <button class="subtab on" style="white-space:nowrap" data-wwe-sim-dummy="${h(d.phantom_id)}" ${meF.hasUnits ? '' : 'disabled'}>${meF.loading ? '加载中…' : '挑战留影'}</button>
        </div>
      </div>
    `).join('')}
  `;
}

export function renderWweRankPanel(actorLinkFn) {
  const data = wweState.live;
  if (!data) {
    return `<div class="card">
      <div class="meta muted">${wweState.error ? `WWE 观景台暂未连线（${h(wweState.error)}）` : '正在连接 WWE 赛事总台…'}</div>
      <div class="row" style="margin-top:8px;gap:6px">
        <button class="subtab on" data-wwe-refresh="1">重新连接</button>
        <button class="subtab" data-wwe-open="duel">直接打开大师决斗</button>
      </div>
    </div>`;
  }

  const nav = `
    <div class="subtabs" style="margin-top:-2px;margin-bottom:8px">
      <button class="subtab ${wweState.subView === 'me' ? 'on' : ''}" data-wwe-sub="me">我与自由练习</button>
      <button class="subtab ${wweState.subView === 'season' ? 'on' : ''}" data-wwe-sub="season">本届S赛</button>
      <button class="subtab ${wweState.subView === 'ladder' ? 'on' : ''}" data-wwe-sub="ladder">战力天梯</button>
    </div>
  `;

  if (wweState.subView === 'season') return nav + renderSeasonView(data);
  if (wweState.subView === 'ladder') return nav + renderLadderView(data, actorLinkFn);
  return nav + renderPracticeAndMmView(data);
}

// ---------- In-App Notification Prompt & Fullscreen Master Duel Theater ----------

let alertEl = null;
let theaterEl = null;

function ensureOverlays() {
  if (!alertEl) {
    alertEl = document.createElement('div');
    alertEl.id = 'wwe-alert';
    alertEl.className = 'frame wood wwe-alert';
    alertEl.hidden = true;
    document.body.appendChild(alertEl);
  }
  if (!theaterEl) {
    theaterEl = document.createElement('div');
    theaterEl.id = 'wwe-theater';
    theaterEl.className = 'wwe-theater';
    theaterEl.hidden = true;
    theaterEl.innerHTML = `
      <div class="frame wood wwe-theater-box">
        <div class="wwe-theater-bar">
          <div class="row" style="gap:8px;min-width:0">
            <b style="color:#5a3113;font-size:14px">鲸鲸小镇 WWE · 实时观战影院</b>
            <span class="meta muted" id="wwe-theater-sub" style="font-size:12px">《大师决斗》实时观战与回放</span>
          </div>
          <button class="frame btn" id="wwe-th-close" type="button" style="height:28px;font-size:12px;padding:0 10px">回到小镇</button>
        </div>
        <iframe id="wwe-theater-frame" title="WWE 直播观战" allow="autoplay"></iframe>
      </div>
    `;
    document.body.appendChild(theaterEl);

    theaterEl.querySelector('#wwe-th-close').addEventListener('click', closeWweTheater);
    theaterEl.addEventListener('click', (e) => {
      if (e.target === theaterEl) closeWweTheater();
    });
  }
}

export function showWweAlert({ badge, title, desc, duelMatchId = 's1_m7' }) {
  ensureOverlays();
  alertEl.innerHTML = `
    <div class="wwe-alert-top">
      <span class="chip paid">${h(badge || 'WWE 开赛通知')}</span>
      <span class="meta muted" style="font-size:11px">(3,3) 八角笼实况</span>
    </div>
    <div class="wwe-alert-title">${h(title)}</div>
    <div class="wwe-alert-desc">${h(desc)}</div>
    <div class="wwe-alert-actions">
      <button class="frame btn" type="button" data-wwe-accept="1" style="height:32px;font-size:12px;padding:0 12px">立即打开 WWE 直播观战</button>
      <button class="subtab" type="button" data-wwe-dismiss="1">稍后再看</button>
    </div>
  `;
  alertEl.hidden = false;
  alertEl.querySelector('[data-wwe-accept]').onclick = () => {
    alertEl.hidden = true;
    wweState.hasUnreadAlert = false;
    updateToolbarBadge();
    openWweTheater('duel', duelMatchId);
  };
  alertEl.querySelector('[data-wwe-dismiss]').onclick = () => {
    alertEl.hidden = true;
    wweState.hasUnreadAlert = false;
    updateToolbarBadge();
  };
  updateToolbarBadge();
}

export function openWweTheater(mode = 'duel', matchId = 's1_m7') {
  ensureOverlays();
  const frame = theaterEl.querySelector('#wwe-theater-frame');
  const sub = theaterEl.querySelector('#wwe-theater-sub');
  const url = `${WWE_CONFIG.duelBase}/?match=${encodeURIComponent(matchId)}`;

  frame.src = url;
  sub.textContent = matchId.startsWith('phantom_')
    ? '上届 S 赛留影 · 自由练习实况'
    : `《大师决斗》实时观战与回放 (${matchId})`;
  theaterEl.hidden = false;
}

export function closeWweTheater() {
  if (!theaterEl) return;
  theaterEl.hidden = true;
  const frame = theaterEl.querySelector('#wwe-theater-frame');
  if (frame) frame.src = 'about:blank';
}

function updateToolbarBadge() {
  const btn = document.getElementById('btn-wwe-watch');
  if (btn) btn.classList.toggle('wwe-live-ping', wweState.hasUnreadAlert);
}

export function initWweBridge(onDataChanged) {
  if (!WWE_CONFIG.enabled) return;
  const btn = document.getElementById('btn-wwe-watch');
  if (btn) btn.hidden = false;
  ensureOverlays();
  if (onDataChanged) onWweUpdate(onDataChanged);
  loadWweLive(true);
  setInterval(() => loadWweLive(true), WWE_CONFIG.pollMs);
  setInterval(() => {
    const cd = document.getElementById('wwe-s2-cd');
    if (cd && cd.dataset.targetTs) {
      cd.textContent = fmtCountdown(Number(cd.dataset.targetTs));
    }
  }, 1000);
}
