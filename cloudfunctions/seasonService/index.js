const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const {
  DEFAULT_SCORING_RULE,
  normalizeRule,
  parseTiersText,
  inferTierCalcMode,
  evaluateShangAn,
  replaySeason,
  computeCareerStats,
  createNextSeasonConfig
} = require('./scoringEngine');

/**
 * 确保赛季文档上存在规范化的 ruleSets / activeRuleId / scoringRule
 */
function ensureSeasonRules(season) {
  if (!season) return season;
  const rawList = Array.isArray(season.ruleSets) && season.ruleSets.length > 0
    ? season.ruleSets
    : [season.scoringRule || DEFAULT_SCORING_RULE];
  const ruleSets = rawList.map(normalizeRule);
  const activeRuleId = season.activeRuleId && ruleSets.some(r => r.id === season.activeRuleId)
    ? season.activeRuleId
    : ruleSets[0].id;
  const scoringRule = ruleSets.find(r => r.id === activeRuleId) || ruleSets[0];
  return {
    ...season,
    ruleSets,
    activeRuleId,
    scoringRule
  };
}

/**
 * 按最新生效赛制重演本赛季全部场次，同步更新 matches、seasons.standings 与 players
 */
async function replaySeasonWithRule(season, activeRule) {
  const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
  const matchesRes = await db.collection('matches').where({ seasonId: season._id }).limit(1000).get();

  const { standings, computedMatches } = replaySeason({
    players: playersRes.data,
    startTiers: season.startTiers || {},
    matches: matchesRes.data,
    rule: activeRule
  });

  for (const m of computedMatches) {
    await db.collection('matches').doc(m._id).update({
      data: {
        entries: m.entries,
        ruleId: activeRule.id,
        ruleName: activeRule.name,
        updatedAt: Date.now()
      }
    });
  }

  const allMatchesRes = await db.collection('matches').limit(1000).get();
  const careerMap = computeCareerStats({
    players: playersRes.data,
    allMatches: allMatchesRes.data
  });

  const startTiers = season.startTiers || {};
  for (const s of standings) {
    const baseTier = startTiers[s.playerId] !== undefined ? Number(startTiers[s.playerId]) : 0;
    const nextTier = Math.max(baseTier, Number(s.currentTier) || 0);
    await db.collection('players').doc(s.playerId).update({
      data: {
        currentTier: nextTier,
        careerStats: careerMap[s.playerId],
        updatedAt: Date.now()
      }
    });
  }

  return { standings, matchCount: computedMatches.length };
}

/**
 * 赛季查询、赛制规则增改切换与跨年开启新赛季（积分归零，段位永久保留）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'current', seasonId, nextYear, ruleData, ruleId, setActive } = event;
  const col = db.collection('seasons');

  if (action === 'list') {
    const res = await col.orderBy('year', 'desc').get();
    return { ok: true, seasons: res.data.map(ensureSeasonRules) };
  }

  if (action === 'current') {
    let season;
    if (seasonId) {
      const res = await col.doc(seasonId).get();
      season = res.data;
    } else {
      const res = await col.where({ isCurrent: true }).limit(1).get();
      season = res.data[0];
    }
    if (!season) return { ok: false, needInit: true, message: '尚未初始化赛季数据' };
    const normalizedSeason = ensureSeasonRules(season);
    const matchCountRes = await db.collection('matches').where({ seasonId: season._id }).count();
    return { ok: true, season: normalizedSeason, matchCount: matchCountRes.total };
  }

  if (action === 'saveRule' || action === 'activateRule' || action === 'deleteRule') {
    const userRes = await db.collection('users').where({ openid: OPENID }).get();
    const user = userRes.data[0];
    if (!user || user.role !== 'admin') {
      return { ok: false, message: '仅管理员可新增或修改赛制规则' };
    }

    let curr;
    if (seasonId) {
      const res = await col.doc(seasonId).get();
      curr = res.data;
    } else {
      const res = await col.where({ isCurrent: true }).limit(1).get();
      curr = res.data[0];
    }
    if (!curr) return { ok: false, message: '当前无活跃赛季' };

    const normalizedSeason = ensureSeasonRules(curr);
    let ruleSets = [...normalizedSeason.ruleSets];
    let activeRuleId = normalizedSeason.activeRuleId;
    let shouldReplay = false;

    if (action === 'saveRule') {
      if (!ruleData || !String(ruleData.name || '').trim()) {
        return { ok: false, message: '请填写赛制规则名称' };
      }
      const isEdit = Boolean(ruleData.id && ruleSets.some(r => r.id === ruleData.id));
      const newRule = normalizeRule({
        ...ruleData,
        id: isEdit ? ruleData.id : `rule_${Date.now()}_${Math.floor(Math.random() * 1000)}`
      });

      if (isEdit) {
        ruleSets = ruleSets.map(r => (r.id === newRule.id ? newRule : r));
        if (newRule.id === activeRuleId || setActive) {
          activeRuleId = newRule.id;
          shouldReplay = true;
        }
      } else {
        ruleSets.push(newRule);
        if (setActive !== false) {
          activeRuleId = newRule.id;
          shouldReplay = true;
        }
      }
    } else if (action === 'activateRule') {
      const target = ruleSets.find(r => r.id === ruleId);
      if (!target) return { ok: false, message: '未找到指定赛制规则' };
      activeRuleId = target.id;
      shouldReplay = true;
    } else if (action === 'deleteRule') {
      if (ruleSets.length <= 1) {
        return { ok: false, message: '至少需要保留一套赛制规则' };
      }
      if (ruleId === activeRuleId) {
        return { ok: false, message: '请先切换启用其他赛制，再删除当前赛制' };
      }
      ruleSets = ruleSets.filter(r => r.id !== ruleId);
    }

    const activeRule = ruleSets.find(r => r.id === activeRuleId) || ruleSets[0];
    const patch = {
      ruleSets,
      activeRuleId: activeRule.id,
      scoringRule: activeRule,
      updatedAt: Date.now()
    };

    let matchCount = 0;
    if (shouldReplay) {
      const summary = await replaySeasonWithRule(normalizedSeason, activeRule);
      patch.standings = summary.standings;
      matchCount = summary.matchCount;
    }

    await col.doc(normalizedSeason._id).update({ data: patch });
    return {
      ok: true,
      replayed: shouldReplay,
      matchCount,
      ruleSets,
      activeRuleId: activeRule.id,
      scoringRule: activeRule
    };
  }

  // 一键修复钓场缺失阶梯档位 + 重新核算本赛季全部比赛的回鱼金额、上岸判定与积分榜
  if (action === 'recomputeAll') {
    const userRes = await db.collection('users').where({ openid: OPENID }).get();
    const user = userRes.data[0];
    if (!user || user.role !== 'admin') {
      return { ok: false, message: '仅管理员可执行全赛季积分与盈亏重算' };
    }

    // 1. 修复 ponds 中可能因旧版导入导致 tiers 为空的阶梯套餐
    const pondsRes = await db.collection('ponds').where({ isActive: true }).limit(100).get();
    const pondMap = {};
    let repairedPonds = 0;
    for (const pond of pondsRes.data || []) {
      let changed = false;
      const fixedPkgs = (pond.packages || []).map(pkg => {
        if (pkg.returnMode === 'tiered' && (!Array.isArray(pkg.tiers) || pkg.tiers.length === 0) && pkg.tiersText) {
          const parsed = parseTiersText(pkg.tiersText, Number(pkg.fee) || 0);
          if (parsed.length > 0) {
            changed = true;
            return { ...pkg, tiers: parsed, tierCalcMode: pkg.tierCalcMode || inferTierCalcMode(parsed) };
          }
        }
        return pkg;
      });
      if (changed) {
        await db.collection('ponds').doc(pond._id).update({ data: { packages: fixedPkgs, updatedAt: Date.now() } });
        repairedPonds++;
      }
      pondMap[pond._id] = { ...pond, packages: fixedPkgs };
    }

    // 2. 获取当前赛季，重新核算每场比赛中受影响的回鱼金额与上岸状态
    const currRes = await col.where({ isCurrent: true }).limit(1).get();
    const curr = currRes.data[0];
    if (!curr) return { ok: false, message: '当前无活跃赛季' };
    const normalizedSeason = ensureSeasonRules(curr);

    const matchesRes = await db.collection('matches').where({ seasonId: normalizedSeason._id }).limit(1000).get();
    let repairedEntries = 0;

    function findPkgForRecord(rec, fallbackPondId, fallbackPkgId, fallbackPkgName) {
      const pid = rec.pondId || fallbackPondId;
      const pond = pondMap[pid] || Object.values(pondMap).find(p => p.name === rec.pondName);
      if (!pond) return null;
      const pkgs = pond.packages || [];
      const kid = rec.packageId || fallbackPkgId;
      const kname = rec.packageName || fallbackPkgName;
      return (
        pkgs.find(k => k.id === kid) ||
        pkgs.find(k => k.name === kname) ||
        pkgs.find(k => Number(k.fee) === Number(rec.fee) && Number(k.durationHours) === Number(rec.durationHours)) ||
        null
      );
    }

    function recalcRecord(rec, fallbackPondId, fallbackPkgId, fallbackPkgName) {
      const pkg = findPkgForRecord(rec, fallbackPondId, fallbackPkgId, fallbackPkgName);
      if (!pkg) return { rec, changed: false };
      const weight = Number(rec.weight) || 0;
      const fee = Number(rec.fee) || Number(pkg.fee) || 0;
      const ev = evaluateShangAn({ weight, fee, pkg });
      const changed =
        Number(rec.returnAmount) !== ev.returnAmount ||
        Number(rec.profit) !== ev.profit ||
        Boolean(rec.isShangAn) !== ev.isShangAn;
      if (!changed) return { rec, changed: false };
      repairedEntries++;
      return {
        rec: {
          ...rec,
          fee,
          returnAmount: ev.returnAmount,
          profit: ev.profit,
          isShangAn: ev.isShangAn
        },
        changed: true
      };
    }

    for (const m of matchesRes.data || []) {
      let matchChanged = false;
      const fixedEntries = (m.entries || []).map(e => {
        const mainRes = recalcRecord(e, m.pondId, m.packageId, m.packageName);
        let nextEntry = mainRes.rec;
        if (mainRes.changed) matchChanged = true;
        if (Array.isArray(e.extraSessions) && e.extraSessions.length > 0) {
          const fixedExtras = e.extraSessions.map(ex => {
            const exRes = recalcRecord(ex, m.pondId, m.packageId, m.packageName);
            if (exRes.changed) matchChanged = true;
            return exRes.rec;
          });
          nextEntry = { ...nextEntry, extraSessions: fixedExtras };
        }
        return nextEntry;
      });
      if (matchChanged) {
        await db.collection('matches').doc(m._id).update({ data: { entries: fixedEntries, updatedAt: Date.now() } });
      }
    }

    // 3. 重演全赛季积分榜与生涯账本
    const summary = await replaySeasonWithRule(normalizedSeason, normalizedSeason.scoringRule);
    await col.doc(normalizedSeason._id).update({
      data: { standings: summary.standings, updatedAt: Date.now() }
    });

    return {
      ok: true,
      repairedPonds,
      repairedEntries,
      matchCount: summary.matchCount
    };
  }

  async function isSuperAdminOpenid(openid) {
    const userRes = await db.collection('users').where({ openid }).get();
    const user = userRes.data[0];
    if (!user || user.role !== 'admin') return false;
    if (typeof user.isSuperAdmin === 'boolean') return user.isSuperAdmin;
    if (user.playerId === 'p_wufuhu') return true;
    const adminsRes = await db.collection('users').where({ role: 'admin' }).limit(50).get();
    const admins = adminsRes.data || [];
    const explicitSuper = admins.find(a => a.isSuperAdmin === true || a.playerId === 'p_wufuhu');
    if (explicitSuper) return explicitSuper.openid === openid;
    admins.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return Boolean(admins[0] && admins[0].openid === openid);
  }

  if (action === 'startNextSeason') {
    if (!(await isSuperAdminOpenid(OPENID))) {
      return { ok: false, message: '仅主管理员可跨年开启新赛季' };
    }
    const currRes = await col.where({ isCurrent: true }).limit(1).get();
    const curr = currRes.data[0];
    if (!curr) return { ok: false, message: '当前无活跃赛季' };

    const normalizedCurr = ensureSeasonRules(curr);
    const targetYear = Number(nextYear) || (normalizedCurr.year + 1);
    const nextConfig = createNextSeasonConfig({
      nextYear: targetYear,
      prevStandings: normalizedCurr.standings || [],
      scoringRule: normalizedCurr.scoringRule,
      ruleSets: normalizedCurr.ruleSets,
      activeRuleId: normalizedCurr.activeRuleId
    });

    await col.doc(normalizedCurr._id).update({ data: { isCurrent: false } });
    await col.add({ data: { ...nextConfig, createdAt: Date.now() } });
    return { ok: true, season: nextConfig };
  }

  if (action === 'resetTestData') {
    if (!(await isSuperAdminOpenid(OPENID))) {
      return { ok: false, message: '仅主管理员可执行清空与重置操作' };
    }

    // 1. 清空全部测试比赛记录
    const matchesRes = await db.collection('matches').limit(1000).get();
    for (const m of matchesRes.data) {
      await db.collection('matches').doc(m._id).remove();
    }

    // 2. 清空全部测试开钓签到记录
    const checkinsRes = await db.collection('checkins').limit(1000).get();
    for (const c of checkinsRes.data) {
      await db.collection('checkins').doc(c._id).remove();
    }

    // 3. 清理测试期间误开的多余未来赛季（>2027），恢复 2027 赛季为当前赛季，并保留已自定义的赛制规则、钓场、选手头像与微信绑定
    const allSeasonsRes = await col.limit(100).get();
    const curr = allSeasonsRes.data.find(s => s.isCurrent) || allSeasonsRes.data[0];
    const normalizedCurr = curr ? ensureSeasonRules(curr) : null;
    let baseSeason = allSeasonsRes.data.find(s => s._id === 'season_2027' || s.year === 2027) || curr;

    for (const s of allSeasonsRes.data) {
      if (baseSeason && s._id !== baseSeason._id && Number(s.year) > 2027) {
        await col.doc(s._id).remove();
      } else if (baseSeason && s._id !== baseSeason._id && s.isCurrent) {
        await col.doc(s._id).update({ data: { isCurrent: false } });
      }
    }

    const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
    const startTiers = (baseSeason && baseSeason.startTiers) || {};

    const resetStandings = [];
    for (const p of playersRes.data) {
      const initTier = startTiers[p._id] !== undefined ? Number(startTiers[p._id]) : (Number(p.currentTier) || 0);
      await db.collection('players').doc(p._id).update({
        data: {
          currentTier: initTier,
          careerStats: {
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
          },
          updatedAt: Date.now()
        }
      });
      resetStandings.push({
        playerId: p._id,
        name: p.name,
        avatarText: p.avatarText || p.name.slice(-1),
        avatarColor: p.avatarColor || '#2563eb',
        avatarUrl: p.avatarUrl || '',
        startTier: initTier,
        currentTier: initTier,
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
      });
    }

    resetStandings.sort(
      (a, b) =>
        (Number(b.currentTier) || 0) - (Number(a.currentTier) || 0) ||
        String(a.name || '').localeCompare(String(b.name || ''))
    );

    if (baseSeason) {
      await col.doc(baseSeason._id).update({
        data: {
          year: 2027,
          name: '2027 赛季',
          isCurrent: true,
          ruleSets: normalizedCurr ? normalizedCurr.ruleSets : [DEFAULT_SCORING_RULE],
          activeRuleId: normalizedCurr ? normalizedCurr.activeRuleId : DEFAULT_SCORING_RULE.id,
          scoringRule: normalizedCurr ? normalizedCurr.scoringRule : DEFAULT_SCORING_RULE,
          standings: resetStandings,
          updatedAt: Date.now()
        }
      });
    }

    return {
      ok: true,
      seasonName: '2027 赛季',
      clearedMatches: matchesRes.data.length,
      clearedCheckins: checkinsRes.data.length
    };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
