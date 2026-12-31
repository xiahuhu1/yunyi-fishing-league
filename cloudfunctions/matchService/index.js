const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { replaySeason, computeCareerStats, normalizeRule } = require('./scoringEngine');

/**
 * 比赛记录管理 + 全赛季 Replay 重算引擎（增/删/改仅管理员可用）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'list', seasonId = 'season_2027', matchId, data, monthPrefix } = event;

  async function resolveSeasonId(requestedSeasonId) {
    if (requestedSeasonId) {
      try {
        const res = await db.collection('seasons').doc(requestedSeasonId).get();
        if (res && res.data) return requestedSeasonId;
      } catch (_) {
        // 请求的年份赛季不存在时，自动回落到当前活跃赛季
      }
    }
    const currRes = await db.collection('seasons').where({ isCurrent: true }).limit(1).get();
    if (currRes.data && currRes.data.length > 0) return currRes.data[0]._id;
    return 'season_2027';
  }

  async function recomputeSeason(targetSeasonId) {
    const validSeasonId = await resolveSeasonId(targetSeasonId);
    const seasonRes = await db.collection('seasons').doc(validSeasonId).get();
    const season = seasonRes.data;
    const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
    const matchesRes = await db.collection('matches').where({ seasonId: validSeasonId }).limit(1000).get();

    const activeRule = normalizeRule(season.scoringRule);
    const { standings, computedMatches } = replaySeason({
      players: playersRes.data,
      startTiers: season.startTiers || {},
      matches: matchesRes.data,
      rule: activeRule
    });

    // 同步更新每场比赛的权威算分快照
    for (const m of computedMatches) {
      await db.collection('matches').doc(m._id).update({
        data: {
          entries: m.entries,
          isMixedDuration: Boolean(m.isMixedDuration),
          ruleId: activeRule.id,
          ruleName: activeRule.name,
          updatedAt: Date.now()
        }
      });
    }

    // 同步更新赛季积分榜
    await db.collection('seasons').doc(validSeasonId).update({
      data: { standings, updatedAt: Date.now() }
    });

    // 计算全历史生涯累计数据（跨所有赛季，永久累加不归零）并写回 players
    const allMatchesRes = await db.collection('matches').limit(1000).get();
    const careerMap = computeCareerStats({
      players: playersRes.data,
      allMatches: allMatchesRes.data
    });

    // 同步更新每位选手的最新段位（不低于本赛季初始段位）与生涯总数据
    const startTiers = season.startTiers || {};
    for (const s of standings) {
      const baseTier = startTiers[s.playerId] !== undefined ? Number(startTiers[s.playerId]) : 0;
      const patch = {
        currentTier: Math.max(baseTier, Number(s.currentTier) || 0),
        careerStats: careerMap[s.playerId],
        updatedAt: Date.now()
      };
      await db.collection('players').doc(s.playerId).update({ data: patch });
    }

    return { standings, matchCount: computedMatches.length };
  }

  if (action === 'list') {
    const validSeasonId = await resolveSeasonId(seasonId);
    const res = await db.collection('matches').where({ seasonId: validSeasonId }).orderBy('matchTimestamp', 'desc').limit(200).get();
    let list = res.data;
    if (monthPrefix) {
      list = list.filter(m => String(m.matchDate || '').startsWith(monthPrefix));
    }
    return { ok: true, matches: list };
  }

  // 写操作强制校验管理员权限
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
  if (!user || user.role !== 'admin') {
    return { ok: false, message: '仅管理员可登记、修改或删除正式比赛成绩' };
  }

  if (action === 'create') {
    if (!data || !Array.isArray(data.entries) || data.entries.length === 0) {
      return { ok: false, message: '至少需要 1 位参赛选手' };
    }
    const validSeasonId = await resolveSeasonId(data.seasonId || seasonId);
    const defaultDuration = Number(data.durationHours) || 4;
    const uniqueDurations = new Set(
      data.entries.map(e => Number(e.durationHours) || defaultDuration)
    );
    const doc = {
      seasonId: validSeasonId,
      matchDate: data.matchDate,
      matchTimestamp: data.matchTimestamp || new Date(`${data.matchDate}T12:00:00+08:00`).getTime(),
      pondId: data.pondId || '',
      pondName: data.pondName || '未知黑坑',
      packageId: data.packageId || '',
      packageName: data.packageName || '',
      durationHours: defaultDuration,
      fee: Number(data.fee) || 0,
      tiersText: data.tiersText || '',
      isMixedDuration: uniqueDurations.size > 1,
      remark: String(data.remark || '').trim(),
      receiptFileIds: data.receiptFileIds || [],
      entries: data.entries,
      createdBy: OPENID,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await db.collection('matches').add({ data: doc });
    const summary = await recomputeSeason(doc.seasonId);
    return { ok: true, matchId: addRes._id, ...summary };
  }

  if (action === 'delete') {
    if (!matchId) return { ok: false, message: '缺少比赛 ID' };
    const existing = await db.collection('matches').doc(matchId).get();
    const targetSeasonId = existing.data.seasonId || seasonId;
    await db.collection('matches').doc(matchId).remove();
    const summary = await recomputeSeason(targetSeasonId);
    return { ok: true, ...summary };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
