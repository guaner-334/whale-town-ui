// Pure browser-side live expedition state-diff recorder.
// Works strictly from official read-only /local/expedition-status + /local/subusers snapshots
// with zero server-side file writes and zero dependence on external CLI journal formats.

const ZONE_NAMES = { 1: '鲸口浅滩', 2: '鲸胃迷宫', 3: '深渊心腔' };
const TIER_TOTAL_NODES = { 1: 6, 2: 9, 3: 12 };
const NODE_LABELS = {
  COMBAT: ['遭遇敌阵', '遭遇'],
  WILD: ['野生栖息点', '野生'],
  CAPTURE: ['野生栖息点', '野生'],
  EVENT: ['鲸腹奇遇', '奇遇'],
  REST: ['漂流休整点', '休整'],
  BOSS: ['关底 Boss', 'BOSS'],
};
const RUN_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const TERMINAL_OUTCOMES = new Set(['DUNGEON_CLEARED', 'COMPLETED', 'VICTORY', 'CLEARED', 'RETREATED', 'FAILED', 'DEFEATED', 'WIPED', 'ENDED']);

function safeInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function pctInt(v, fallback = 60) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n > 0 && n <= 1 ? n * 100 : n);
}

function shortName(name, fallback = '') {
  const s = String(name || '').split('·').pop().trim();
  return s || fallback;
}

function inferElement(code) {
  const c = String(code || '').toUpperCase()[0];
  return { W: 'WATER', G: 'GRASS', F: 'FIRE', C: 'CYBER', A: 'ABYSS' }[c] || 'ABYSS';
}

export function normalizeSubuser(x) {
  const stats = x && typeof x.stats === 'object' ? x.stats : {};
  const sp = String(x?.species_code || x?.code || '').trim();
  const full = String(x?.full_name || x?.name || x?.nickname || sp);
  return {
    subuser_id: String(x?.subuser_id || x?.id || ''),
    species_code: sp,
    name: shortName(x?.name || x?.nickname || full, sp || '随从'),
    full_name: full,
    role: String(x?.role || ''),
    element: String(x?.element || inferElement(sp)).toUpperCase(),
    rarity: String(x?.rarity || 'COMMON').toUpperCase(),
    star: safeInt(x?.star_level ?? x?.stars ?? x?.star, 0),
    level: safeInt(x?.level, 1),
    max_hp: safeInt(stats.max_hp ?? x?.max_hp, 500),
    atk: safeInt(stats.atk ?? x?.atk, 50),
    def: safeInt(stats.def ?? x?.def, 50),
    spd: safeInt(stats.spd ?? x?.spd, 50),
  };
}

function normalizeEnemy(e) {
  const stats = e && typeof e.stats === 'object' ? e.stats : {};
  const sp = String(e?.species_code || e?.code || 'A03_MAW').trim();
  return {
    species_code: sp,
    name: shortName(e?.name, sp || '怪物'),
    role: String(e?.role || ''),
    element: String(e?.element || inferElement(sp)).toUpperCase(),
    rarity: String(e?.rarity || 'RARE').toUpperCase(),
    is_boss: Boolean(e?.is_boss),
    level: safeInt(e?.level, 1),
    star: safeInt(e?.star_level ?? e?.stars ?? e?.star, 1),
    max_hp: safeInt(e?.max_hp ?? stats.max_hp, 600),
  };
}

function normalizeWild(node) {
  const w = node && typeof node.wild === 'object' && node.wild ? node.wild : {};
  const sp = String(w.species_code || node?.wild_species_code || '').trim();
  const ntype = String(node?.node_type || '').toUpperCase();
  if (!sp && ntype !== 'WILD' && ntype !== 'CAPTURE') return null;
  return {
    species_code: sp || 'W03_CRAB',
    name: shortName(w.name || node?.wild_name || sp, '野生随从'),
    element: String(w.element || node?.wild_element || inferElement(sp || 'W03_CRAB')).toUpperCase(),
    rarity: String(w.rarity || node?.wild_rarity || 'RARE').toUpperCase(),
    is_shiny: Boolean(w.is_shiny ?? node?.is_shiny),
    whale_rate: pctInt(w.whale_rate ?? node?.whale_lure_rate, 60),
    golden_rate: pctInt(w.golden_rate ?? node?.golden_lure_rate, 85),
  };
}

function normalizeEvent(node) {
  const ev = node && typeof node.event === 'object' && node.event ? node.event : null;
  if (!ev && String(node?.node_type || '').toUpperCase() !== 'EVENT') return null;
  const src = ev || {};
  const title = String(src.title || src.name || '深渊奇遇');
  const kind = String(src.kind || (/消化|囊|SAC/i.test(title) ? 'sac' : 'wreck'));
  let prob = src.prob;
  if (prob == null && Array.isArray(src.choices) && src.choices.length) {
    prob = pctInt(src.choices[0]?.pos_prob, 60);
  } else {
    prob = pctInt(prob, 60);
  }
  return {
    kind,
    title,
    prob,
    success: src.success ?? null,
    reward_badge: String(src.reward_badge || ''),
  };
}

function normalizeBranches(node) {
  const raw = node?.next_branches || node?.branches || [];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((b) => b && typeof b === 'object')
    .map((b) => {
      const bt = String(b.node_type || 'COMBAT').toUpperCase();
      return {
        node_type: bt,
        label: String(b.label || NODE_LABELS[bt]?.[0] || bt),
        chosen: Boolean(b.chosen),
      };
    });
}

function resolveSquad(run, st, subusers) {
  const arr = Array.isArray(subusers) ? subusers : (subusers?.items || subusers?.subusers || []);
  const normSubs = [];
  const byId = new Map();
  for (const x of arr) {
    if (!x || typeof x !== 'object') continue;
    const nx = normalizeSubuser(x);
    normSubs.push(nx);
    if (nx.subuser_id) byId.set(nx.subuser_id, nx);
  }

  const rawSquad = run?.squad || st?.squad;
  if (Array.isArray(rawSquad) && rawSquad.length && typeof rawSquad[0] === 'object') {
    return rawSquad.slice(0, 3).map((item) => {
      const sid = String(item.subuser_id || item.id || '');
      const base = byId.get(sid) || {};
      const norm = normalizeSubuser(item);
      const merged = { ...base };
      for (const [k, v] of Object.entries(norm)) {
        if (v !== '' && v !== 0 && v != null) merged[k] = v;
      }
      return merged;
    });
  }

  let squadIds = run?.squad_ids || st?.squad_ids || [];
  if (!Array.isArray(squadIds) || !squadIds.length) {
    const hpMap = run?.hp_map || st?.hp_map || {};
    if (hpMap && typeof hpMap === 'object') squadIds = Object.keys(hpMap).slice(0, 3);
  }
  if (squadIds.length && byId.size) {
    const picked = squadIds.map((id) => byId.get(String(id))).filter(Boolean);
    if (picked.length) return picked.slice(0, 3);
  }

  const deployed = arr
    .filter((x) => x && (x.in_squad || x.deployed || x.is_deployed || x.squad_slot != null || x.slot != null))
    .map(normalizeSubuser);
  return (deployed.length ? deployed : normSubs).slice(0, 3);
}

function formatClock(tsSec) {
  const d = new Date(tsSec * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export class BrowserExpeditionRecorder {
  constructor({ onArchive } = {}) {
    this.onArchive = typeof onArchive === 'function' ? onArchive : null;
    this.activeRun = null;
    this.nodesByNum = new Map();
    this.prevSnap = null;
    this.crystals = [];
    this.buffs = [];
    this.archivedIds = new Set();
  }

  ingest(st, subusers = null) {
    if (!st || typeof st !== 'object') {
      return { live: Boolean(this.activeRun), run: this.snapshot(), archived: null };
    }
    const run = st.run && typeof st.run === 'object' ? st.run : st;
    const rawStatus = String(run.final_status || run.outcome || run.status || st.final_status || st.outcome || '').toUpperCase();
    const isTerminal = TERMINAL_OUTCOMES.has(rawStatus);
    const activeFlag = st.in_expedition === true && !isTerminal;

    if (!activeFlag) {
      const archived = this._finalizeActive(rawStatus || 'COMPLETED', run);
      return { live: false, run: null, archived };
    }

    const node = (run.node && typeof run.node === 'object') ? run.node : (st.node && typeof st.node === 'object' ? st.node : {});
    let rid = String(run.run_id || st.run_id || '').trim();
    if (!RUN_ID_RE.test(rid)) rid = `exp_${Math.floor(Date.now() / 1000)}`;

    let archived = null;
    if (this.activeRun && this.activeRun.run_id !== rid) {
      archived = this._finalizeActive('COMPLETED', null);
    }

    const tier = Math.max(1, Math.min(9, safeInt(run.tier ?? st.tier, 1)));
    const zoneName = String(run.zone_name || st.zone_name || ZONE_NAMES[tier] || `T${tier}远洋`);
    const tnodes = Math.max(1, safeInt(run.total_nodes ?? st.total_nodes, TIER_TOTAL_NODES[tier] || 12));
    const cnode = Math.max(1, safeInt(run.current_node ?? st.current_node, 1));
    const san = safeInt(run.san ?? st.san, 100);
    const hpMap = (run.hp_map && typeof run.hp_map === 'object') ? { ...run.hp_map } : (st.hp_map && typeof st.hp_map === 'object' ? { ...st.hp_map } : {});

    const enemiesRaw = Array.isArray(node.enemies) ? node.enemies : [];
    const ntypeRaw = String(node.node_type || 'COMBAT').toUpperCase();
    const isBoss = enemiesRaw.some((e) => e && e.is_boss) || ntypeRaw === 'BOSS';
    const ntype = isBoss ? 'BOSS' : ntypeRaw;
    const resolved = Boolean(node.resolved);
    const tempCaps = run.captured_temp || run.temp_captures || st.temp_captures || [];
    const tempCnt = Array.isArray(tempCaps) ? tempCaps.length : 0;

    for (const c of (run.crystals || st.crystals || [])) {
      const cs = String(c);
      if (cs && !this.crystals.includes(cs)) this.crystals.push(cs);
    }
    for (const b of (run.active_buffs || run.buffs || st.active_buffs || [])) {
      const bs = typeof b === 'object' && b ? String(b.label || b.code || '') : String(b);
      if (bs && !this.buffs.includes(bs)) this.buffs.push(bs);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!this.activeRun) {
      this.nodesByNum.clear();
      this.prevSnap = null;
      this.activeRun = {
        run_id: rid,
        tier,
        zone_name: zoneName,
        title: `T${tier} ${zoneName} · 浏览器实录`,
        recorded_at: formatClock(nowSec),
        updated_at: nowSec,
        outcome: 'LIVE',
        summary: '正在实时远征中…',
        total_nodes: Math.max(tnodes, cnode),
        current_node: cnode,
        san,
        hp_map: hpMap,
        synergy: String(run.synergy || st.synergy || ''),
        squad: [],
        nodes: [],
      };
    }

    const rec = this.activeRun;
    rec.tier = tier;
    rec.zone_name = zoneName;
    rec.total_nodes = Math.max(tnodes, cnode);
    rec.current_node = cnode;
    rec.san = san;
    rec.hp_map = hpMap;
    rec.updated_at = nowSec;
    if (run.synergy || st.synergy) rec.synergy = String(run.synergy || st.synergy);
    if (subusers || !rec.squad.length) {
      const sq = resolveSquad(run, st, subusers);
      if (sq.length) rec.squad = sq;
    }

    const prevCnode = safeInt(this.prevSnap?.current_node, 0);
    if (prevCnode >= 1 && cnode > prevCnode) {
      this._inferPreviousNode(prevCnode, cnode, san, hpMap, ntype, tempCnt, false);
    }

    const enemies = enemiesRaw.filter((e) => e && typeof e === 'object').map(normalizeEnemy);
    const wild = normalizeWild(node);
    const event = normalizeEvent(node);
    const branches = normalizeBranches(node);
    const [lbl, sht] = NODE_LABELS[ntype] || [ntype, ntype.slice(0, 2)];

    let nr = this.nodesByNum.get(cnode);
    if (!nr) {
      nr = {
        num: cnode,
        node_type: ntype,
        action: 'pending',
        san_before: san,
        san_after: san,
        label: lbl,
        short: sht,
        ticker: `到达 N${cnode}/${rec.total_nodes} · ${lbl}（SAN ${san}）`,
        enemies,
        wild,
        event,
        branches,
        resolved,
        hp_map: hpMap,
        loot: { crystals: [...this.crystals], buffs: [...this.buffs] },
      };
      this.nodesByNum.set(cnode, nr);
    } else {
      if (nr.node_type !== ntype && ntype === 'BOSS') {
        nr.node_type = 'BOSS';
        [nr.label, nr.short] = NODE_LABELS.BOSS;
      }
      if (enemies.length && !nr.enemies?.length) nr.enemies = enemies;
      if (wild && !nr.wild) nr.wild = wild;
      if (event && !nr.event) nr.event = event;
      if (branches.length && (!nr.branches?.length || nr.branches.length !== branches.length)) nr.branches = branches;
      nr.san_after = san;
      if (Object.keys(hpMap).length) nr.hp_map = hpMap;
      if (Boolean(nr.resolved) !== resolved) {
        nr.resolved = resolved;
        if (resolved && (!nr.action || nr.action === 'pending')) {
          this._inferPreviousNode(cnode, cnode, san, hpMap, ntype, tempCnt, true);
        }
      }
      nr.loot = { crystals: [...this.crystals], buffs: [...this.buffs] };
    }

    this.prevSnap = {
      run_id: rid,
      current_node: cnode,
      san,
      hp_map: hpMap,
      temp_captures_count: tempCnt,
      resolved,
      node_type: ntype,
    };

    return { live: true, run: this.snapshot(), archived };
  }

  _inferPreviousNode(prevNum, newCnode, newSan, newHpMap, newNtype, newTempCnt, resolvedNow) {
    const prevNr = this.nodesByNum.get(prevNum);
    if (!prevNr) return;
    const snap = this.prevSnap || {};
    prevNr.san_after = newSan;
    if (newHpMap && Object.keys(newHpMap).length) prevNr.hp_map = { ...newHpMap };
    const prevSan = safeInt(snap.san, safeInt(prevNr.san_before, newSan));
    const prevHp = (snap.hp_map && typeof snap.hp_map === 'object') ? snap.hp_map : {};
    const prevType = String(prevNr.node_type || 'COMBAT').toUpperCase();

    if (!prevNr.action || prevNr.action === 'pending') {
      const sanDelta = newSan - prevSan;
      const hpDropped = Object.entries(prevHp).some(([k, v]) => k in newHpMap && safeInt(newHpMap[k], 0) < safeInt(v, 0));
      const hpGained = Object.entries(prevHp).some(([k, v]) => k in newHpMap && safeInt(newHpMap[k], 0) > safeInt(v, 0));

      if (prevType === 'COMBAT' || prevType === 'BOSS') {
        if (sanDelta <= -8 && !hpDropped) {
          prevNr.action = 'bypass';
          prevNr.short = '绕怪';
          prevNr.ticker = `N${prevNum} 💨 潜行绕过敌阵（SAN ${prevSan} → ${newSan} · 全队无伤）`;
        } else {
          const won = newCnode > prevNum || resolvedNow;
          prevNr.action = 'fight';
          prevNr.battle_result = won ? 'WIN' : (prevNr.battle_result || '');
          prevNr.short = won ? '激战✓' : '激战';
          prevNr.ticker = newCnode > prevNum
            ? `N${prevNum} ⚔️ 击败敌阵推进至第 ${newCnode} 层（SAN ${newSan}）`
            : `N${prevNum} ⚔️ 击败敌阵，准备选择下一航线（SAN ${newSan}）`;
        }
      } else if (prevType === 'WILD' || prevType === 'CAPTURE') {
        const prevTc = safeInt(snap.temp_captures_count, 0);
        if (newTempCnt > prevTc) {
          prevNr.action = 'capture_win';
          prevNr.short = '捕获✓';
          prevNr.ticker = `N${prevNum} 🎉 成功捕获野生随从！`;
        } else {
          prevNr.action = 'skip';
          prevNr.short = '跳过';
          prevNr.ticker = `N${prevNum} 👋 离开野生栖息点，继续深潜`;
        }
      } else if (prevType === 'EVENT') {
        prevNr.action = 'event_done';
        prevNr.short = '奇遇✓';
        if (prevNr.event && prevNr.event.success == null) prevNr.event.success = sanDelta >= 0 || hpGained;
        prevNr.ticker = `N${prevNum} ✨ 鲸腹奇遇结算完成（SAN ${prevSan} → ${newSan}）`;
      } else if (prevType === 'REST') {
        prevNr.action = 'rest';
        prevNr.short = '休整';
        prevNr.ticker = `N${prevNum} 🏝️ 漂流沙洲休整恢复（SAN ${prevSan} → ${newSan}）`;
      }
    }

    if (newCnode > prevNum && Array.isArray(prevNr.branches) && prevNr.branches.length && !prevNr.branches.some((b) => b.chosen)) {
      const hit = prevNr.branches.find((b) => String(b.node_type || '').toUpperCase() === newNtype);
      if (hit) hit.chosen = true;
    }
  }

  _finalizeActive(outcome, finalRun) {
    if (!this.activeRun) return null;
    const rec = this.activeRun;
    const nums = [...this.nodesByNum.keys()].sort((a, b) => a - b);
    const lastNum = nums[nums.length - 1];
    if (lastNum != null) {
      const last = this.nodesByNum.get(lastNum);
      if (last && (!last.action || last.action === 'pending') && (last.node_type === 'COMBAT' || last.node_type === 'BOSS')) {
        const cleared = /CLEAR|WIN|VICTORY|COMPLETE/.test(outcome);
        last.action = 'fight';
        last.battle_result = cleared ? 'WIN' : 'LOSS';
        last.short = cleared ? '通关✓' : '撤离';
        last.ticker = cleared ? `N${lastNum} 🏆 击败关底敌阵，远征通关！` : `N${lastNum} ⚓ 远征结算撤离（${outcome}）`;
      }
    }
    const nodes = nums.map((k) => this.nodesByNum.get(k));
    const cleared = /CLEAR|WIN|VICTORY/.test(outcome);
    const finished = {
      ...rec,
      outcome: outcome || 'COMPLETED',
      updated_at: Math.floor(Date.now() / 1000),
      title: `T${rec.tier} ${rec.zone_name} · ${cleared ? '通关实录' : '远征录像'} (${nodes.length}/${rec.total_nodes}层)`,
      summary: `${finalRun?.summary || ''}共记录 ${nodes.length}/${rec.total_nodes} 层 · 结束 SAN ${rec.san}`.trim(),
      nodes,
      is_demo: false,
    };

    this.activeRun = null;
    this.nodesByNum.clear();
    this.prevSnap = null;
    this.crystals = [];
    this.buffs = [];

    if (finished.nodes.length && !this.archivedIds.has(finished.run_id)) {
      this.archivedIds.add(finished.run_id);
      this.onArchive?.(finished);
      return finished;
    }
    return null;
  }

  snapshot() {
    if (!this.activeRun) return null;
    const nodes = [...this.nodesByNum.keys()].sort((a, b) => a - b).map((k) => this.nodesByNum.get(k));
    return { ...this.activeRun, nodes };
  }
}
