const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { createNextSeasonConfig } = require('./scoringEngine');

/**
 * 赛季查询与跨年开启新赛季（积分归零，段位永久保留）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'current', seasonId, nextYear } = event;
  const col = db.collection('seasons');

  if (action === 'list') {
    const res = await col.orderBy('year', 'desc').get();
    return { ok: true, seasons: res.data };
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
    const matchCountRes = await db.collection('matches').where({ seasonId: season._id }).count();
    return { ok: true, season, matchCount: matchCountRes.total };
  }

  if (action === 'startNextSeason') {
    const userRes = await db.collection('users').where({ openid: OPENID }).get();
    const user = userRes.data[0];
    if (!user || user.role !== 'admin') {
      return { ok: false, message: '仅管理员可开启新赛季' };
    }
    const currRes = await col.where({ isCurrent: true }).limit(1).get();
    const curr = currRes.data[0];
    if (!curr) return { ok: false, message: '当前无活跃赛季' };

    const targetYear = Number(nextYear) || (curr.year + 1);
    const nextConfig = createNextSeasonConfig({
      nextYear: targetYear,
      prevStandings: curr.standings || []
    });

    await col.doc(curr._id).update({ data: { isCurrent: false } });
    await col.add({ data: { ...nextConfig, createdAt: Date.now() } });
    return { ok: true, season: nextConfig };
  }

  if (action === 'resetTestData') {
    const userRes = await db.collection('users').where({ openid: OPENID }).get();
    const user = userRes.data[0];
    if (!user || user.role !== 'admin') {
      return { ok: false, message: '仅管理员可执行数据重置' };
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

    // 3. 恢复当前赛季 standings 与每位选手的初始段位、生涯数据归零（保留钓场、套餐、选手档案与微信绑定）
    const currRes = await col.where({ isCurrent: true }).limit(1).get();
    const curr = currRes.data[0];
    const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
    const startTiers = (curr && curr.startTiers) || {};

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

    if (curr) {
      await col.doc(curr._id).update({
        data: { standings: resetStandings, updatedAt: Date.now() }
      });
    }

    return {
      ok: true,
      clearedMatches: matchesRes.data.length,
      clearedCheckins: checkinsRes.data.length
    };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
