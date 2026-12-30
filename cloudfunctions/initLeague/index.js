const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const { INITIAL_SEASON, INITIAL_PLAYERS, INITIAL_PONDS } = require('./defaults');

/**
 * 一键初始化 2027 赛季、5 位初始选手、5 个杭州黑坑钓场
 * 幂等执行；首个初始化的微信号自动成为首位管理员
 */
exports.main = async () => {
  const { OPENID } = cloud.getWXContext();

  async function upsertDoc(colName, doc) {
    const col = db.collection(colName);
    try {
      const existing = await col.doc(doc._id).get();
      if (existing && existing.data) return false;
    } catch (_) {
      // 不存在时写入
    }
    await col.add({ data: doc });
    return true;
  }

  let playersCreated = 0;
  for (const p of INITIAL_PLAYERS) {
    if (await upsertDoc('players', { ...p, createdAt: Date.now() })) playersCreated++;
  }

  let pondsCreated = 0;
  for (const pond of INITIAL_PONDS) {
    if (await upsertDoc('ponds', { ...pond, createdAt: Date.now() })) pondsCreated++;
  }

  const standings = INITIAL_PLAYERS.map(p => ({
    playerId: p._id,
    name: p.name,
    avatarText: p.avatarText,
    avatarColor: p.avatarColor,
    startTier: p.currentTier,
    currentTier: p.currentTier,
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
  }));

  const seasonCreated = await upsertDoc('seasons', {
    ...INITIAL_SEASON,
    standings,
    createdAt: Date.now()
  });

  // 若尚无任何管理员，将当前初始化者设为首位管理员
  const adminsRes = await db.collection('users').where({ role: 'admin' }).get();
  if (adminsRes.data.length === 0) {
    const meRes = await db.collection('users').where({ openid: OPENID }).get();
    if (meRes.data.length > 0) {
      await db.collection('users').doc(meRes.data[0]._id).update({
        data: { role: 'admin', updatedAt: Date.now() }
      });
    } else {
      await db.collection('users').add({
        data: {
          openid: OPENID,
          role: 'admin',
          playerId: 'p_wufuhu',
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      });
    }
  }

  return {
    ok: true,
    playersCreated,
    pondsCreated,
    seasonCreated,
    message: '2027 赛季、初始选手与杭州黑坑钓场初始化完成'
  };
};
