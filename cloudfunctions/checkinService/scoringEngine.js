/**
 * 黑客上岸记 — 云医竞钓大师积分赛（2027修订版）核心算分与阶梯回鱼引擎
 * 前后端（小程序实时预览 + 微信云函数权威结算）共用本模块，保证 100% 一致
 */

const TIERS = [
  { level: 0, shortName: '无段位', fullName: '无段位', badge: '🥉' },
  { level: 1, shortName: '三级大师', fullName: '云医三级竞钓大师', badge: '🥈' },
  { level: 2, shortName: '二级大师', fullName: '云医二级竞钓大师', badge: '🥇' },
  { level: 3, shortName: '一级大师', fullName: '云医一级竞钓大师', badge: '👑' },
  { level: 4, shortName: '特级大师', fullName: '云医特级竞钓大师', badge: '🏆' }
];

const MAX_TIER_LEVEL = 4;
const POINTS_PER_TIER = 100;
const SHANG_AN_BONUS = 2;
const ZHAN_MA_BONUS = 2;

const DEFAULT_SCORING_RULE = {
  id: 'rule_2027_std',
  name: '云医竞钓大师积分赛（2027修订版）',
  soloPoints: 1,
  rankBasePoints: 1,
  rankStepPoints: 1,
  shangAnBonus: SHANG_AN_BONUS,
  zhanMaBonus: ZHAN_MA_BONUS,
  zhanMaStackable: false,
  pointsPerTier: POINTS_PER_TIER,
  extraNote: ''
};

function toSafeNumber(val, fallback, min = 0) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

/**
 * 规范化赛制规则参数，确保历史数据或部分字段缺失时自动补齐默认值
 */
function normalizeRule(rule) {
  const src = rule && typeof rule === 'object' ? rule : {};
  return {
    id: String(src.id || DEFAULT_SCORING_RULE.id),
    name: String(src.name || DEFAULT_SCORING_RULE.name).trim() || DEFAULT_SCORING_RULE.name,
    soloPoints: toSafeNumber(src.soloPoints, DEFAULT_SCORING_RULE.soloPoints, 0),
    rankBasePoints: toSafeNumber(src.rankBasePoints, DEFAULT_SCORING_RULE.rankBasePoints, 0),
    rankStepPoints: toSafeNumber(src.rankStepPoints, DEFAULT_SCORING_RULE.rankStepPoints, 0),
    shangAnBonus: toSafeNumber(src.shangAnBonus, DEFAULT_SCORING_RULE.shangAnBonus, 0),
    zhanMaBonus: toSafeNumber(src.zhanMaBonus, DEFAULT_SCORING_RULE.zhanMaBonus, 0),
    zhanMaStackable: Boolean(src.zhanMaStackable),
    pointsPerTier: Math.max(1, Math.round(toSafeNumber(src.pointsPerTier, DEFAULT_SCORING_RULE.pointsPerTier, 1))),
    extraNote: String(src.extraNote || '').trim()
  };
}

/**
 * 根据赛制规则参数动态生成可读的规则条款说明（前后端/展示统一）
 */
function buildRuleClauses(rule) {
  const r = normalizeRule(rule);
  const clauses = [
    {
      title: '重量为王',
      text: '每场严格按单场渔获总重量排名，同重并列取同分。'
    },
    {
      title: '动态名次分',
      text: `多人赛最后一名拿 ${r.rankBasePoints} 分起，每升一名递增 ${r.rankStepPoints} 分；单人出勤不掐鱼记 ${r.soloPoints} 分。`
    },
    {
      title: `黑坑上岸奖励（+${r.shangAnBonus}分）`,
      text: r.shangAnBonus > 0
        ? `按钓场固定/阶梯回鱼标准自动计算，回鱼 ≥ 钓费即上岸，单人/多人独立叠加 +${r.shangAnBonus} 分。`
        : '当前赛制已关闭黑坑上岸加分。'
    },
    {
      title: `以下克上斩马分（+${r.zhanMaBonus}分）`,
      text: r.zhanMaBonus > 0
        ? (r.zhanMaStackable
          ? `低段位单场重量严格超过高段位，每击败 1 位高段位叠加 +${r.zhanMaBonus} 分，高段位不扣分。`
          : `低段位单场重量严格超过任意高段位即加 ${r.zhanMaBonus} 分，单场封顶不叠加，高段位不扣分。`)
        : '当前赛制已关闭以下克上斩马加分。'
    },
    {
      title: '荣耀晋级体系',
      text: `段位永久保留绝不降级；跨年全员积分归零，单赛季每满 ${r.pointsPerTier} 分自动晋升 1 级（无段位 ➔ 三级 ➔ 二级 ➔ 一级 ➔ 特级大师）。`
    }
  ];
  if (r.extraNote) {
    clauses.push({ title: '补充说明', text: r.extraNote });
  }
  return clauses;
}

function getTierInfo(level) {
  const safe = Math.max(0, Math.min(MAX_TIER_LEVEL, Number(level) || 0));
  return TIERS[safe];
}

/**
 * 解析阶梯回鱼规则文本
 * 示例: "小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元"
 * 也支持固定单价: "固定回鱼 5元/斤" 或 "5元/斤"
 */
function parseTiersText(text) {
  if (!text || typeof text !== 'string') return [];
  const segments = text.split(/[|｜,，;；]/).map(s => s.trim()).filter(Boolean);
  const parsed = [];

  for (const seg of segments) {
    let m;
    if ((m = seg.match(/(?:小于|低于|<)\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: 0, max: parseFloat(m[1]), rate: parseFloat(m[2]) });
    } else if ((m = seg.match(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: parseFloat(m[1]), max: parseFloat(m[2]), rate: parseFloat(m[3]) });
    } else if ((m = seg.match(/(?:大于|超过|以上|>)\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: parseFloat(m[1]), max: null, rate: parseFloat(m[2]) });
    }
  }

  return parsed.sort((a, b) => a.min - b.min);
}

/**
 * 解析手动粘贴的钓场收费文本（每行一条）
 * 示例: "杭州渔丰垂钓园 | 5小时 | 钓费120元 | 小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元"
 */
function parsePondImportLine(line) {
  if (!line || !line.trim()) return null;
  const parts = line.split(/[|｜]/).map(s => s.trim()).filter(Boolean);
  const name = parts[0];
  if (!name) return null;

  const durMatch = line.match(/(\d+(?:\.\d+)?)\s*小时/);
  const feeMatch = line.match(/(?:钓费|正钓|票价)\s*(\d+(?:\.\d+)?)/);
  const fixedRateMatch = line.match(/(?:固定)?回鱼\s*(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*斤/);
  const tiers = parseTiersText(line);

  const durationHours = durMatch ? parseFloat(durMatch[1]) : 4;
  const fee = feeMatch ? parseFloat(feeMatch[1]) : 200;

  if (tiers.length > 0) {
    const tiersText = tiers
      .map(t => {
        if (t.min === 0 && t.max !== null) return `小于${t.max}斤/${t.rate}元`;
        if (t.max === null) return `大于${t.min}斤/${t.rate}元`;
        return `${t.min}-${t.max}斤/${t.rate}元`;
      })
      .join(' | ');
    return {
      pondName: name,
      packageData: {
        id: 'pkg_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        name: `【导入】${durationHours}小时阶梯回鱼`,
        durationHours,
        fee,
        returnMode: 'tiered',
        tierCalcMode: inferTierCalcMode(tiers),
        tiersText,
        tiers
      }
    };
  }

  const fixedRate = fixedRateMatch ? parseFloat(fixedRateMatch[1]) : 5;
  return {
    pondName: name,
    packageData: {
      id: 'pkg_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: `【导入】${durationHours}小时（回鱼${fixedRate}元/斤）`,
      durationHours,
      fee,
      returnMode: 'fixed',
      fixedRate,
      tiersText: `固定回鱼 ${fixedRate}元/斤`,
      tiers: []
    }
  };
}

/**
 * 自动判断阶梯回鱼计费方式：
 * - 若有效档位单价递减（如 杭富钓场 2元->1元->0.5元，或 天天笑 上岸前2元->上岸后1元），应使用分段累进 (progressive)
 * - 若有效档位单价递增（如 渔丰 1元->2元->3元），使用达标全额 (bracket_cap)
 */
function inferTierCalcMode(tiers) {
  if (!Array.isArray(tiers) || tiers.length < 2) return 'bracket_cap';
  const sorted = [...tiers].sort((a, b) => a.min - b.min);
  const payable = sorted.filter(t => !(t.max === null && Number(t.rate) === 0));
  for (let i = 1; i < payable.length; i++) {
    if (Number(payable[i].rate) < Number(payable[i - 1].rate)) {
      return 'progressive';
    }
  }
  return 'bracket_cap';
}

/**
 * 计算回鱼金额（支持固定单价 + 阶梯回鱼：达标全额封顶 / 分段累进 + 保底斤数）
 */
function calculateReturnAmount(weight, pkg) {
  const rawW = Math.max(0, Number(weight) || 0);
  if (!pkg) {
    return { amount: 0, appliedRate: 0, capped: false, effectiveWeight: 0, guaranteed: false };
  }
  const minGuarantee = Math.max(0, Number(pkg.minGuaranteeWeight) || 0);
  const w = minGuarantee > 0 ? Math.max(rawW, minGuarantee) : rawW;
  const guaranteed = minGuarantee > 0 && rawW < minGuarantee;

  if (w <= 0) {
    return { amount: 0, appliedRate: 0, capped: false, effectiveWeight: 0, guaranteed: false };
  }

  if (pkg.returnMode === 'fixed' || !pkg.tiers || pkg.tiers.length === 0) {
    const rate = Number(pkg.fixedRate) || 0;
    return {
      amount: Number((w * rate).toFixed(2)),
      appliedRate: rate,
      capped: false,
      effectiveWeight: w,
      guaranteed
    };
  }

  const tiers = [...pkg.tiers].sort((a, b) => a.min - b.min);
  const calcMode = pkg.tierCalcMode || inferTierCalcMode(tiers);

  if (calcMode === 'progressive') {
    let remaining = w;
    let total = 0;
    let lastRate = 0;
    for (const t of tiers) {
      if (remaining <= 0) break;
      const span = t.max === null ? remaining : Math.max(0, t.max - t.min);
      const chunk = Math.min(remaining, span);
      if (chunk > 0) {
        total += chunk * t.rate;
        if (t.rate > 0) lastRate = t.rate;
        remaining -= chunk;
      }
    }
    return {
      amount: Number(total.toFixed(2)),
      appliedRate: lastRate,
      capped: false,
      effectiveWeight: w,
      guaranteed
    };
  }

  // 默认 bracket_cap：杭州黑坑主流口径（达标全额按档位单价，超过0元封顶线部分不计费）
  const zeroCapTier = tiers.find(t => t.max === null && Number(t.rate) === 0);
  const effectiveWeight = zeroCapTier ? Math.min(w, zeroCapTier.min) : w;
  const capped = Boolean(zeroCapTier && w > zeroCapTier.min);

  const payableTiers = tiers.filter(t => !(t.max === null && Number(t.rate) === 0));
  // 优先匹配 [min, max) 区间；若刚好落在最高有效档上限（如100斤），匹配该最高档
  let matched = payableTiers.find(
    t => effectiveWeight >= t.min && (t.max === null ? true : effectiveWeight < t.max)
  );
  if (!matched) {
    matched = payableTiers.find(
      t => effectiveWeight >= t.min && t.max !== null && effectiveWeight <= t.max
    );
  }
  if (!matched) {
    matched = payableTiers[payableTiers.length - 1] || { rate: 0 };
  }

  const rate = Number(matched.rate) || 0;
  return {
    amount: Number((effectiveWeight * rate).toFixed(2)),
    appliedRate: rate,
    capped,
    effectiveWeight,
    guaranteed
  };
}

/**
 * 反算上岸保本线（斤）
 */
function calculateShangAnLine(fee, pkg) {
  const f = Number(fee) || 0;
  if (f <= 0 || !pkg) return 0;
  if (pkg.returnMode === 'fixed' || !pkg.tiers || pkg.tiers.length === 0) {
    const rate = Number(pkg.fixedRate) || 0;
    return rate > 0 ? Number((f / rate).toFixed(1)) : null;
  }
  for (let w = 0.5; w <= 500; w += 0.5) {
    if (calculateReturnAmount(w, pkg).amount >= f) {
      return Number(w.toFixed(1));
    }
  }
  return null;
}

/**
 * 自动判定是否上岸
 * 若 manualShangAn 为 boolean 则尊重手动覆写（例如标鱼上岸），否则按 回鱼金额 >= 钓费 自动判定
 */
function evaluateShangAn({ weight, fee, pkg, manualShangAn = null }) {
  const ret = calculateReturnAmount(weight, pkg);
  const f = Number(fee) || 0;
  const profit = Number((ret.amount - f).toFixed(2));
  const autoShangAn = f > 0 && ret.amount >= f;
  const isShangAn = typeof manualShangAn === 'boolean' ? manualShangAn : autoShangAn;

  return {
    returnAmount: ret.amount,
    appliedRate: ret.appliedRate,
    capped: ret.capped,
    profit,
    autoShangAn,
    isShangAn
  };
}

/**
 * 计算单场比赛全部选手得分
 * @param {Array} rawEntries - [{ playerId, weight, isShangAn, fee?, returnAmount?, profit? }]
 * @param {Object} playerStateMap - { [playerId]: { name, currentTier, ... } }
 * @param {Object} rule - 生效的赛制规则参数（缺省使用 DEFAULT_SCORING_RULE）
 */
function scoreMatch(rawEntries, playerStateMap, rule = DEFAULT_SCORING_RULE) {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) return [];
  const r = normalizeRule(rule);
  const n = rawEntries.length;

  const prepared = rawEntries.map(entry => {
    const pState = playerStateMap[entry.playerId] || { name: entry.name || '未知选手', currentTier: 0 };
    return {
      ...entry,
      name: pState.name,
      weight: Number(entry.weight) || 0,
      fishCount: Math.max(0, parseInt(entry.fishCount, 10) || 0),
      fee: Number(entry.fee) || 0,
      returnAmount: Number(entry.returnAmount) || 0,
      profit: entry.profit !== undefined ? Number(entry.profit) || 0 : Number(((Number(entry.returnAmount) || 0) - (Number(entry.fee) || 0)).toFixed(2)),
      isShangAn: Boolean(entry.isShangAn),
      preTier: Number(pState.currentTier) || 0
    };
  });

  const scored = prepared.map(self => {
    // 1. 动态名次分（单人作钓记 soloPoints；多人按总重量降序，同重并列同分）
    const heavierCount = prepared.filter(o => o.weight > self.weight).length;
    const rank = n === 1 ? 1 : heavierCount + 1;
    const rankPoints = n === 1 ? r.soloPoints : r.rankBasePoints + (n - rank) * r.rankStepPoints;

    // 2. 黑坑上岸奖励（每人独立叠加）
    const shangAnPoints = self.isShangAn ? r.shangAnBonus : 0;

    // 3. 以下克上斩马分（严格重于任意更高段位选手；支持单场封顶或按击败人数叠加）
    const beatenHigher = prepared.filter(o => o.preTier > self.preTier && self.weight > o.weight);
    const zhanMaPoints =
      beatenHigher.length > 0 && r.zhanMaBonus > 0
        ? (r.zhanMaStackable ? beatenHigher.length * r.zhanMaBonus : r.zhanMaBonus)
        : 0;

    const totalPoints = Number((rankPoints + shangAnPoints + zhanMaPoints).toFixed(2));

    return {
      ...self,
      rank,
      rankPoints,
      shangAnPoints,
      zhanMaPoints,
      zhanMaTargets: beatenHigher.map(o => o.name),
      totalPoints
    };
  });

  return scored.sort((a, b) => a.rank - b.rank || b.totalPoints - a.totalPoints || b.weight - a.weight);
}

/**
 * 全赛季 Replay 重算引擎
 * 按比赛时间正序重演本赛季全部场次，保证修改/删除/补录历史场次或变更赛制规则时斩马分与段位晋升零误差
 */
function replaySeason({ players, startTiers = {}, matches = [], rule = DEFAULT_SCORING_RULE }) {
  const r = normalizeRule(rule);
  const stats = {};
  for (const p of players) {
    const startTier = startTiers[p._id] !== undefined ? Number(startTiers[p._id]) : (Number(p.currentTier) || 0);
    stats[p._id] = {
      playerId: p._id,
      name: p.name,
      avatarText: p.avatarText || p.name.slice(-1),
      avatarColor: p.avatarColor || '#2563eb',
      avatarUrl: p.avatarUrl || '',
      startTier,
      currentTier: startTier,
      seasonPoints: 0,
      matchCount: 0,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      maxWeight: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      firstPlaceCount: 0
    };
  }

  const orderedMatches = [...matches].sort((a, b) => {
    const ta = a.matchTimestamp || new Date(a.matchDate).getTime() || 0;
    const tb = b.matchTimestamp || new Date(b.matchDate).getTime() || 0;
    return ta - tb;
  });

  const computedMatches = orderedMatches.map(match => {
    const validEntries = (match.entries || []).filter(e => stats[e.playerId]);
    const scoredEntries = scoreMatch(validEntries, stats, r);

    for (const entry of scoredEntries) {
      const st = stats[entry.playerId];
      st.seasonPoints = Number((st.seasonPoints + entry.totalPoints).toFixed(2));
      st.matchCount += 1;
      st.totalWeight = Number((st.totalWeight + entry.weight).toFixed(2));
      st.totalFishCount += Math.max(0, parseInt(entry.fishCount, 10) || 0);
      st.totalFee = Number((st.totalFee + (Number(entry.fee) || 0)).toFixed(2));
      st.totalReturnAmount = Number((st.totalReturnAmount + (Number(entry.returnAmount) || 0)).toFixed(2));
      st.totalProfit = Number((st.totalReturnAmount - st.totalFee).toFixed(2));
      if (entry.weight === 0) st.skunkCount += 1;
      if (entry.weight > st.maxWeight) st.maxWeight = entry.weight;
      if (entry.isShangAn) st.shangAnCount += 1;
      if (entry.zhanMaPoints > 0) st.zhanMaCount += 1;
      if (entry.rank === 1 && scoredEntries.length > 1) st.firstPlaceCount += 1;

      // 单赛季每累计满 pointsPerTier 分晋升 1 级，永久不降级，特级大师（4）封顶
      const newTier = Math.min(MAX_TIER_LEVEL, st.startTier + Math.floor(st.seasonPoints / r.pointsPerTier));
      entry.postTier = newTier;
      entry.promoted = newTier > entry.preTier;
      st.currentTier = newTier;
    }

    return {
      ...match,
      entries: scoredEntries
    };
  });

  const standings = Object.values(stats).sort(
    (a, b) =>
      b.seasonPoints - a.seasonPoints ||
      b.currentTier - a.currentTier ||
      b.totalWeight - a.totalWeight
  );

  return { standings, stats, computedMatches };
}

/**
 * 计算每位选手跨所有赛季的生涯累计总数据（永久累计，跨年绝不归零）
 */
function computeCareerStats({ players = [], allMatches = [] }) {
  const career = {};
  for (const p of players) {
    career[p._id] = {
      playerId: p._id,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      matchCount: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      maxWeight: 0
    };
  }
  for (const m of allMatches) {
    for (const e of m.entries || []) {
      const c = career[e.playerId];
      if (!c) continue;
      const w = Number(e.weight) || 0;
      const fc = Math.max(0, parseInt(e.fishCount, 10) || 0);
      const fee = Number(e.fee) || 0;
      const ret = Number(e.returnAmount) || 0;
      c.matchCount += 1;
      c.totalWeight = Number((c.totalWeight + w).toFixed(2));
      c.totalFishCount += fc;
      c.totalFee = Number((c.totalFee + fee).toFixed(2));
      c.totalReturnAmount = Number((c.totalReturnAmount + ret).toFixed(2));
      c.totalProfit = Number((c.totalReturnAmount - c.totalFee).toFixed(2));
      if (w === 0) c.skunkCount += 1;
      if (e.isShangAn) c.shangAnCount += 1;
      if ((Number(e.zhanMaPoints) || 0) > 0) c.zhanMaCount += 1;
      if (w > c.maxWeight) c.maxWeight = w;
    }
  }
  return career;
}

/**
 * 计算两位选手之间的历史同场交手战绩（宿敌 H2H）
 */
function computeHeadToHead(allMatches = [], playerAId, playerBId) {
  const result = {
    playerAId,
    playerBId,
    meetings: 0,
    aWins: 0,
    bWins: 0,
    ties: 0,
    aTotalWeight: 0,
    bTotalWeight: 0,
    weightDiff: 0,
    aZhanMaB: 0,
    bZhanMaA: 0
  };
  if (!playerAId || !playerBId || playerAId === playerBId) return result;

  for (const m of allMatches) {
    const entries = m.entries || [];
    const a = entries.find(e => e.playerId === playerAId);
    const b = entries.find(e => e.playerId === playerBId);
    if (!a || !b) continue;

    result.meetings += 1;
    const wa = Number(a.weight) || 0;
    const wb = Number(b.weight) || 0;
    result.aTotalWeight = Number((result.aTotalWeight + wa).toFixed(2));
    result.bTotalWeight = Number((result.bTotalWeight + wb).toFixed(2));

    if (wa > wb) result.aWins += 1;
    else if (wb > wa) result.bWins += 1;
    else result.ties += 1;

    if ((Number(a.preTier) || 0) < (Number(b.preTier) || 0) && wa > wb) {
      result.aZhanMaB += 1;
    }
    if ((Number(b.preTier) || 0) < (Number(a.preTier) || 0) && wb > wa) {
      result.bZhanMaA += 1;
    }
  }

  result.weightDiff = Number((result.aTotalWeight - result.bTotalWeight).toFixed(1));
  return result;
}

/**
 * 趣味荣誉勋章自动评选
 * 基于生涯/赛季数据自动评选 6 大趣味头衔（仅当最高值 > 0 时颁发）
 */
function computeFunBadges(standings = []) {
  const awards = [];
  const playerBadges = {};
  standings.forEach(p => {
    playerBadges[p.playerId] = [];
  });

  function pickTop(list, getter, tieBreaker) {
    const valid = list.filter(item => getter(item) > 0);
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      const diff = getter(b) - getter(a);
      if (diff !== 0) return diff;
      return tieBreaker ? tieBreaker(b) - tieBreaker(a) : 0;
    });
    return valid[0];
  }

  const rules = [
    {
      key: 'zhanma',
      title: '斩马狂魔',
      getter: p => Number(p.zhanMaCount) || 0,
      desc: p => `累计斩马 ${p.zhanMaCount} 次`
    },
    {
      key: 'shangan',
      title: '上岸之王',
      getter: p => Number(p.shangAnCount) || 0,
      tieBreaker: p => (p.matchCount ? p.shangAnCount / p.matchCount : 0),
      desc: p => `上岸 ${p.shangAnCount} 次`
    },
    {
      key: 'maxw',
      title: '爆护天花板',
      getter: p => Number(p.maxWeight) || 0,
      desc: p => `单场最高 ${p.maxWeight} 斤`
    },
    {
      key: 'atm',
      title: '黑坑提款机',
      getter: p => Number(p.totalProfit) || 0,
      desc: p => `净赚 ¥${p.totalProfit}`
    },
    {
      key: 'labor',
      title: '全勤劳模',
      getter: p => Number(p.matchCount) || 0,
      desc: p => `出勤 ${p.matchCount} 场`
    },
    {
      key: 'skunk',
      title: '空军总司令',
      getter: p => Number(p.skunkCount) || 0,
      desc: p => `空军 ${p.skunkCount} 次`
    }
  ];

  for (const r of rules) {
    const winner = pickTop(standings, r.getter, r.tieBreaker);
    if (winner) {
      awards.push({
        key: r.key,
        title: r.title,
        playerId: winner.playerId,
        playerName: winner.name,
        desc: r.desc(winner)
      });
      if (!playerBadges[winner.playerId]) playerBadges[winner.playerId] = [];
      playerBadges[winner.playerId].push(r.title);
    }
  }

  return { awards, playerBadges };
}

/**
 * 跨年开启新赛季：积分清零，永久保留上一赛季末已获得的段位，并继承当前赛制规则列表
 */
function createNextSeasonConfig({ nextYear, prevStandings, scoringRule, ruleSets, activeRuleId }) {
  const startTiers = {};
  for (const s of prevStandings) {
    startTiers[s.playerId] = s.currentTier;
  }
  const normalizedRule = normalizeRule(scoringRule);
  const normalizedRuleSets = Array.isArray(ruleSets) && ruleSets.length > 0
    ? ruleSets.map(normalizeRule)
    : [normalizedRule];
  return {
    _id: `season_${nextYear}`,
    year: nextYear,
    name: `${nextYear} 赛季`,
    isCurrent: true,
    activeRuleId: activeRuleId || normalizedRule.id,
    scoringRule: normalizedRule,
    ruleSets: normalizedRuleSets,
    startTiers,
    standings: prevStandings.map(s => ({
      ...s,
      startTier: s.currentTier,
      seasonPoints: 0,
      matchCount: 0,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      maxWeight: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      firstPlaceCount: 0
    }))
  };
}

/**
 * 生成微信群排行榜播报文案
 */
function buildLeaderboardReport({ seasonName = '2027 赛季', matchCount = 0, standings = [] }) {
  const lines = [
    `🎣 黑坑上岸记 · 云医竞钓大师赛（${seasonName}）`,
    `📊 累计已战 ${matchCount} 场`,
    '----------------------'
  ];
  standings.forEach((p, idx) => {
    const tier = getTierInfo(p.currentTier);
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
    lines.push(
      `${medal}【${tier.shortName}】${p.name}：${p.seasonPoints}分（出勤${p.matchCount}场 / 总重${p.totalWeight || 0}斤 / ${p.totalFishCount || 0}尾 / 上岸${p.shangAnCount}次）`
    );
  });
  lines.push('----------------------');
  lines.push('🔥 斩马逆袭还是大师卫冕？水畔见真章！');
  return lines.join('\n');
}

/**
 * 生成单场微信群战报文案
 */
function buildMatchReport(match) {
  const lines = [
    `🎣 黑坑上岸记 · 单场战报`,
    `📅 ${match.matchDate}  📍 ${match.pondName}`,
    match.packageName ? `🎫 套餐：${match.packageName}（¥${match.fee || 0}）` : '',
    '----------------------'
  ].filter(Boolean);

  (match.entries || []).forEach(e => {
    const tags = [];
    if (e.shangAnPoints > 0) tags.push(`上岸+${e.shangAnPoints}`);
    if (e.zhanMaPoints > 0) tags.push(`⚔斩马(${(e.zhanMaTargets || []).join('、')})+${e.zhanMaPoints}`);
    if (e.promoted) tags.push(`🎉晋升${getTierInfo(e.postTier).shortName}`);
    const tagStr = tags.length ? ` [${tags.join(' | ')}]` : '';
    const fishStr = e.fishCount > 0 ? `/${e.fishCount}尾` : '';
    lines.push(`#${e.rank} ${e.name}：${e.weight}斤${fishStr} ➔ +${e.totalPoints}分${tagStr}`);
  });

  return lines.join('\n');
}

/**
 * 权限校验工具（供云函数服务端使用）
 */
function assertPermission({ user, action, targetPlayerId }) {
  if (!user) {
    throw new Error('UNAUTHORIZED: 请先完成微信登录');
  }
  const adminActions = ['manage_match', 'manage_player', 'manage_pond', 'manage_season'];
  if (adminActions.includes(action)) {
    if (user.role !== 'admin') {
      throw new Error('FORBIDDEN: 仅管理员可执行该操作');
    }
    return true;
  }
  if (action === 'self_checkin' || action === 'self_report') {
    if (!user.playerId) {
      throw new Error('FORBIDDEN: 请先绑定您的选手身份');
    }
    if (targetPlayerId && targetPlayerId !== user.playerId) {
      throw new Error('FORBIDDEN: 严禁替他人代签或代报重，仅可操作本人');
    }
    return true;
  }
  return true;
}

module.exports = {
  TIERS,
  MAX_TIER_LEVEL,
  POINTS_PER_TIER,
  DEFAULT_SCORING_RULE,
  normalizeRule,
  buildRuleClauses,
  getTierInfo,
  parseTiersText,
  inferTierCalcMode,
  parsePondImportLine,
  calculateReturnAmount,
  calculateShangAnLine,
  evaluateShangAn,
  scoreMatch,
  replaySeason,
  computeCareerStats,
  computeHeadToHead,
  computeFunBadges,
  createNextSeasonConfig,
  buildLeaderboardReport,
  buildMatchReport,
  assertPermission
};
