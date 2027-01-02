const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const {
  getFishingDateStr,
  aggregateDailySessions,
  replaySeason,
  computeCareerStats,
  normalizeRule,
  verifyPondGeofence
} = require('./scoringEngine');
const { INITIAL_PONDS } = require('./defaults');

/**
 * 1) 正常出勤开钓（算 2027 积分赛：以凌晨 04:00 为垂钓赛日切点，同日跨坑/晚开钓报重自动合并并触发全赛季重算）
 * 2) 独立彩头掐鱼局（赌可乐/咖啡/夜宵，完全不影响积分赛！）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'listToday', sessionId, pondId, packageId, weight, fishCount, receiptFileId, betId, stake } = event;
  const col = db.collection('checkins');
  // 垂钓赛日（北京时间凌晨 04:00 日切，晚上 23:00 开机次日 02:00 结束自动归属同一赛日）
  const today = getFishingDateStr(Date.now());

  // 将指定垂钓赛日内全部已报重 session 自动聚合合并进当日唯一日赛，并重算赛季与生涯数据
  async function syncDailyMatch(targetDate) {
    const fishingDate = targetDate || today;
    const currRes = await db.collection('seasons').where({ isCurrent: true }).limit(1).get();
    const season = currRes.data[0];
    if (!season) throw new Error('尚未初始化赛季');

    const dayRes = await col.where({ date: fishingDate }).orderBy('createdAt', 'desc').limit(100).get();
    const reportedSessions = dayRes.data.filter(
      d => d.docType !== 'bet' && d.docType !== 'room' && d.docType !== 'config' && d._id !== 'stake_presets' && d._id !== 'league_settings' && d.status === 'reported'
    );
    if (reportedSessions.length === 0) {
      throw new Error('该赛日暂无已报重的出勤记录');
    }

    const agg = aggregateDailySessions(reportedSessions);
    const now = Date.now();

    // 查找当日是否已有对应的日赛记录（优先匹配已有 settledMatchId 或 isDailyMerged 标记）
    let existingMatch = null;
    const linkedMatchId = (reportedSessions.find(s => s.settledMatchId) || {}).settledMatchId;
    if (linkedMatchId) {
      try {
        const mRes = await db.collection('matches').doc(linkedMatchId).get();
        if (mRes && mRes.data && mRes.data.seasonId === season._id && mRes.data.matchDate === fishingDate) {
          existingMatch = mRes.data;
        }
      } catch (_) {
        // 原比赛可能已被管理员删除，下面重新查或新建
      }
    }
    if (!existingMatch) {
      const sameDayMatches = await db.collection('matches')
        .where({ seasonId: season._id, matchDate: fishingDate })
        .limit(10)
        .get();
      if (sameDayMatches.data && sameDayMatches.data.length > 0) {
        existingMatch = sameDayMatches.data.find(m => m.isDailyMerged) || sameDayMatches.data[0];
      }
    }

    const matchPayload = {
      seasonId: season._id,
      matchDate: fishingDate,
      pondId: agg.pondId,
      pondName: agg.pondName,
      packageId: agg.packageId,
      packageName: agg.packageName,
      durationHours: agg.durationHours,
      fee: agg.fee,
      tiersText: agg.tiersText,
      isCrossPond: agg.isCrossPond,
      isMixedDuration: agg.isMixedDuration,
      isDailyMerged: true,
      remark: agg.remark,
      receiptFileIds: agg.receiptFileIds,
      entries: agg.entries,
      updatedAt: now
    };

    let matchId;
    if (existingMatch) {
      matchId = existingMatch._id;
      await db.collection('matches').doc(matchId).update({ data: matchPayload });
    } else {
      const addRes = await db.collection('matches').add({
        data: {
          ...matchPayload,
          matchTimestamp: new Date(`${fishingDate}T12:00:00+08:00`).getTime(),
          createdBy: OPENID,
          createdAt: now
        }
      });
      matchId = addRes._id;
    }

    const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
    const seasonMatchesRes = await db.collection('matches').where({ seasonId: season._id }).limit(1000).get();
    const activeRule = normalizeRule(season.scoringRule);
    const { standings, computedMatches } = replaySeason({
      players: playersRes.data,
      startTiers: season.startTiers || {},
      matches: seasonMatchesRes.data,
      rule: activeRule
    });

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
    await db.collection('seasons').doc(season._id).update({
      data: { standings, updatedAt: Date.now() }
    });

    const allMatchesRes = await db.collection('matches').limit(1000).get();
    const careerMap = computeCareerStats({
      players: playersRes.data,
      allMatches: allMatchesRes.data
    });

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

    for (const s of reportedSessions) {
      await col.doc(s._id).update({
        data: { settled: true, settledMatchId: matchId, updatedAt: Date.now() }
      });
    }

    return {
      matchId,
      fishingDate,
      playerCount: agg.entries.length,
      isCrossPond: agg.isCrossPond,
      isMixedDuration: agg.isMixedDuration,
      merged: Boolean(existingMatch)
    };
  }

  const DEFAULT_STAKE_PRESETS = ['一瓶冰可乐', '一杯瑞幸咖啡', '一顿夜宵烧烤', '一包鲤鱼饵'];

  async function getStakePresets() {
    try {
      const res = await col.doc('stake_presets').get();
      if (res && res.data && Array.isArray(res.data.presets) && res.data.presets.length > 0) {
        return res.data.presets;
      }
    } catch (_) {
      // 尚未自定义，使用默认列表
    }
    return DEFAULT_STAKE_PRESETS;
  }

  async function getLeagueSettings() {
    try {
      const res = await col.doc('league_settings').get();
      if (res && res.data) {
        return {
          geofenceEnabled: Boolean(res.data.geofenceEnabled)
        };
      }
    } catch (_) {
      // 尚未配置，默认关闭地理位置校验
    }
    return { geofenceEnabled: false };
  }

  if (action === 'getSettings') {
    const settings = await getLeagueSettings();
    return { ok: true, ...settings };
  }

  if (action === 'setGeofenceEnabled') {
    const adminRes = await db.collection('users').where({ openid: OPENID }).get();
    const adminUser = adminRes.data[0];
    if (!adminUser || adminUser.role !== 'admin') {
      return { ok: false, message: '仅管理员可修改地理位置校验开关' };
    }
    const enabled = Boolean(event.enabled);
    try {
      await col.doc('league_settings').update({
        data: { geofenceEnabled: enabled, updatedAt: Date.now() }
      });
    } catch (_) {
      await col.add({
        data: { _id: 'league_settings', docType: 'config', geofenceEnabled: enabled, updatedAt: Date.now() }
      });
    }
    return { ok: true, geofenceEnabled: enabled };
  }

  if (action === 'listToday') {
    const [todayRes, activeFishingRes, pendingBetsRes, stakePresets, leagueSettings] = await Promise.all([
      col.where({ date: today }).orderBy('createdAt', 'desc').get(),
      col.where({ status: 'fishing' }).orderBy('createdAt', 'desc').limit(30).get(),
      col.where({ docType: 'bet', status: 'pending_pay' }).orderBy('createdAt', 'desc').limit(30).get(),
      getStakePresets(),
      getLeagueSettings()
    ]);

    // 合并今日赛日记录 + 跨日仍在作钓未收竿的活跃记录（去重，防止夜钓跨凌晨04:00后找不到收竿入口）
    const sessionMap = {};
    [...todayRes.data, ...activeFishingRes.data].forEach(d => {
      if (d.docType !== 'bet' && d.docType !== 'room' && d.docType !== 'config' && d._id !== 'stake_presets' && d._id !== 'league_settings') {
        sessionMap[d._id] = d;
      }
    });
    const sessions = Object.values(sessionMap).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const todayBets = todayRes.data.filter(d => d.docType === 'bet');

    // 合并今日彩头局 + 历史尚未兑现的彩头账单（去重）
    const betMap = {};
    [...todayBets, ...pendingBetsRes.data].forEach(b => {
      betMap[b._id] = b;
    });
    const bets = Object.values(betMap).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return { ok: true, date: today, sessions, bets, stakePresets, geofenceEnabled: leagueSettings.geofenceEnabled };
  }

  if (action === 'saveStakePresets') {
    const list = (Array.isArray(event.presets) ? event.presets : [])
      .map(s => String(s || '').trim())
      .filter(Boolean);
    const unique = [...new Set(list)].slice(0, 12);
    if (unique.length === 0) return { ok: false, message: '至少保留 1 个常用彩头' };
    try {
      await col.doc('stake_presets').update({ data: { presets: unique, updatedAt: Date.now() } });
    } catch (_) {
      await col.add({ data: { _id: 'stake_presets', docType: 'config', presets: unique, updatedAt: Date.now() } });
    }
    return { ok: true, stakePresets: unique };
  }

  // 以下写操作需已绑定本人选手身份（防作弊）
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
  if (!user || !user.playerId) {
    return { ok: false, message: '请先在「档案 → 选手档案」绑定您的本人身份' };
  }
  const playerRes = await db.collection('players').doc(user.playerId).get();
  const player = playerRes.data;

  // ========== 模块 A：正常出勤开钓（算积分赛 · 严格 GPS 电子围栏防作弊） ==========
  if (action === 'startFishing') {
    const activeRes = await col.where({ playerId: user.playerId, status: 'fishing' }).get();
    if (activeRes.data.some(d => d.docType !== 'bet' && d.docType !== 'room')) {
      return { ok: false, message: '您当前已在作钓计时中，请先收竿报重后再开启下一场' };
    }
    const pondRes = await db.collection('ponds').doc(pondId).get();
    const pond = pondRes.data;
    const pkg = (pond.packages || []).find(k => k.id === packageId) || (pond.packages || [])[0];
    if (!pkg) return { ok: false, message: '所选钓场暂无有效套餐' };

    const leagueSettings = await getLeagueSettings();
    let geoDistance = null;
    let checkinLocation = null;

    if (leagueSettings.geofenceEnabled) {
      // 若云端钓场尚未手动标定位，自动兜底使用内置的杭州钓场默认坐标
      const defaultPond = INITIAL_PONDS.find(p => p._id === pond._id || p.name === pond.name);
      const pondForGeo =
        pond.latitude && pond.longitude
          ? pond
          : {
              ...pond,
              latitude: defaultPond ? defaultPond.latitude : undefined,
              longitude: defaultPond ? defaultPond.longitude : undefined,
              geofenceRadius: pond.geofenceRadius || (defaultPond && defaultPond.geofenceRadius) || 2000
            };

      const geoCheck = verifyPondGeofence({
        pond: pondForGeo,
        userLat: event.userLat,
        userLng: event.userLng,
        defaultRadiusMeters: 2000
      });
      if (!geoCheck.ok) {
        return {
          ok: false,
          geofenceBlocked: true,
          unpinned: Boolean(geoCheck.unpinned),
          distanceMeters: geoCheck.distanceMeters,
          message: geoCheck.message
        };
      }
      geoDistance = geoCheck.distanceMeters;
      checkinLocation = {
        latitude: Number(event.userLat),
        longitude: Number(event.userLng)
      };
    }

    const sessionDoc = {
      docType: 'session',
      date: today,
      openid: OPENID,
      playerId: user.playerId,
      playerName: player.name,
      avatarText: player.avatarText || player.name.slice(-1),
      avatarColor: player.avatarColor || '#2563eb',
      avatarUrl: player.avatarUrl || '',
      pondId: pond._id,
      pondName: pond.name,
      packageId: pkg.id,
      packageName: pkg.name,
      plannedHours: pkg.durationHours,
      fee: pkg.fee,
      tiersText: pkg.tiersText || '',
      pkgSnapshot: pkg,
      checkinDistanceMeters: geoDistance,
      checkinLocation,
      startTime: Date.now(),
      endTime: null,
      status: 'fishing',
      settled: false,
      reportedWeight: null,
      reportedFishCount: null,
      receiptFileId: '',
      createdAt: Date.now()
    };
    const addRes = await col.add({ data: sessionDoc });
    return {
      ok: true,
      geofenceEnabled: leagueSettings.geofenceEnabled,
      distanceMeters: geoDistance,
      session: { _id: addRes._id, ...sessionDoc }
    };
  }

  if (action === 'selfReport') {
    let mySession = null;
    if (sessionId) {
      try {
        const docRes = await col.doc(sessionId).get();
        if (docRes && docRes.data && docRes.data.openid === OPENID && docRes.data.playerId === user.playerId) {
          mySession = docRes.data;
        }
      } catch (_) {
        // fallback below
      }
    }
    if (!mySession) {
      // 优先查找跨日/今日仍在作钓中的记录，其次查找今日赛日最新记录
      const activeRes = await col.where({ openid: OPENID, playerId: user.playerId, status: 'fishing' }).orderBy('createdAt', 'desc').limit(5).get();
      mySession = activeRes.data.find(d => d.docType !== 'bet' && d.docType !== 'room');
    }
    if (!mySession) {
      const todayMine = await col.where({ date: today, openid: OPENID, playerId: user.playerId }).orderBy('createdAt', 'desc').limit(5).get();
      mySession = todayMine.data.find(d => d.docType !== 'bet' && d.docType !== 'room');
    }
    if (!mySession) return { ok: false, message: '未找到您的开钓记录，请先本人开机签到' };

    const safeWeight = Math.max(0, Number(weight) || 0);
    const safeFish = Math.max(0, parseInt(fishCount, 10) || 0);
    const plannedHours = Number(mySession.plannedHours) || 4;
    const maxEndTime = (Number(mySession.startTime) || Date.now()) + plannedHours * 3600 * 1000;
    const rawEndTime = mySession.endTime || Date.now();
    const endTime = Math.min(rawEndTime, maxEndTime);
    const targetDate = mySession.date || today;

    await col.doc(mySession._id).update({
      data: {
        status: 'reported',
        endTime,
        reportedWeight: safeWeight,
        reportedFishCount: safeFish,
        receiptFileId: receiptFileId || mySession.receiptFileId || '',
        reportedAt: Date.now()
      }
    });

    // 同步把本人重量写入该赛日内我参与的未结束彩头掐鱼局（免重复输入！）
    const openBetsRes = await col.where({ docType: 'bet', status: 'open' }).limit(20).get();
    const myOpenBets = openBetsRes.data.filter(
      b => (b.date === targetDate || b.date === today) && (b.participants || []).some(p => p.playerId === user.playerId)
    );
    for (const b of myOpenBets) {
      const updatedParts = (b.participants || []).map(p =>
        p.playerId === user.playerId ? { ...p, weight: safeWeight, reported: true } : p
      );
      await col.doc(b._id).update({ data: { participants: updatedParts, updatedAt: Date.now() } });
    }

    // 无论单人还是多人、同坑还是跨坑、早收竿还是晚收竿，立即合并进该垂钓赛日并动态重算全赛季积分！
    const syncRes = await syncDailyMatch(targetDate);
    return {
      ok: true,
      autoSettled: true,
      ...syncRes
    };
  }

  if (action === 'settleTodayLeague') {
    const syncRes = await syncDailyMatch(today);
    return { ok: true, ...syncRes };
  }

  // ========== 模块 B：独立彩头掐鱼局（绝对不影响积分赛！） ==========
  if (action === 'createBet') {
    const stakeText = String(stake || '').trim() || '一瓶冰可乐';
    const todayAll = await col.where({ date: today }).orderBy('createdAt', 'desc').get();
    const myTodaySession = todayAll.data.find(
      d => d.docType !== 'bet' && d.docType !== 'room' && d.playerId === user.playerId && d.status === 'reported'
    );

    const betDoc = {
      docType: 'bet',
      date: today,
      stake: stakeText,
      status: 'open', // 'open' | 'pending_pay' | 'fulfilled'
      createdBy: OPENID,
      creatorName: player.name,
      participants: [
        {
          openid: OPENID,
          playerId: user.playerId,
          playerName: player.name,
          avatarText: player.avatarText || player.name.slice(-1),
          avatarColor: player.avatarColor || '#2563eb',
          weight: myTodaySession ? Number(myTodaySession.reportedWeight) || 0 : null,
          reported: Boolean(myTodaySession)
        }
      ],
      winnerNames: [],
      loserNames: [],
      resultSummary: '',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await col.add({ data: betDoc });
    return { ok: true, bet: { _id: addRes._id, ...betDoc } };
  }

  if (action === 'joinBet') {
    if (!betId) return { ok: false, message: '缺少掐鱼局 ID' };
    const betRes = await col.doc(betId).get();
    const bet = betRes.data;
    if (bet.status !== 'open') return { ok: false, message: '该彩头局已结束' };
    if ((bet.participants || []).some(p => p.playerId === user.playerId)) {
      return { ok: false, message: '您已接招本场彩头掐鱼' };
    }
    const todayAll = await col.where({ date: today }).orderBy('createdAt', 'desc').get();
    const myTodaySession = todayAll.data.find(
      d => d.docType !== 'bet' && d.docType !== 'room' && d.playerId === user.playerId && d.status === 'reported'
    );
    const participants = [
      ...(bet.participants || []),
      {
        openid: OPENID,
        playerId: user.playerId,
        playerName: player.name,
        avatarText: player.avatarText || player.name.slice(-1),
        avatarColor: player.avatarColor || '#2563eb',
        weight: myTodaySession ? Number(myTodaySession.reportedWeight) || 0 : null,
        reported: Boolean(myTodaySession)
      }
    ];
    await col.doc(betId).update({ data: { participants, updatedAt: Date.now() } });
    return { ok: true };
  }

  if (action === 'reportBetWeight') {
    if (!betId) return { ok: false, message: '缺少掐鱼局 ID' };
    const betRes = await col.doc(betId).get();
    const bet = betRes.data;
    if (bet.status !== 'open') return { ok: false, message: '该彩头局已结束' };
    const safeW = Math.max(0, Number(weight) || 0);
    const participants = (bet.participants || []).map(p =>
      p.playerId === user.playerId && p.openid === OPENID ? { ...p, weight: safeW, reported: true } : p
    );
    await col.doc(betId).update({ data: { participants, updatedAt: Date.now() } });
    return { ok: true };
  }

  if (action === 'finishBet') {
    if (!betId) return { ok: false, message: '缺少掐鱼局 ID' };
    const betRes = await col.doc(betId).get();
    const bet = betRes.data;
    if (bet.status !== 'open') return { ok: false, message: '该彩头局已揭晓' };
    const parts = bet.participants || [];
    if (parts.length < 2) return { ok: false, message: '至少需要 2 位钓友接招才能掐鱼决胜负' };
    if (parts.some(p => !p.reported)) return { ok: false, message: '请等本局参与掐鱼的钓友都填完重量后再揭晓' };

    const sorted = [...parts].sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0));
    const maxW = Number(sorted[0].weight) || 0;
    const minW = Number(sorted[sorted.length - 1].weight) || 0;

    if (maxW === minW) {
      await col.doc(betId).update({
        data: {
          status: 'fulfilled',
          winnerNames: sorted.map(p => p.playerName),
          loserNames: [],
          resultSummary: `平局收场（同为 ${maxW}斤），各自免单！`,
          updatedAt: Date.now()
        }
      });
      return { ok: true, tie: true };
    }

    const winners = sorted.filter(p => Number(p.weight) === maxW);
    const losers = sorted.filter(p => Number(p.weight) < maxW);
    const diff = Number((maxW - Number(losers[0].weight)).toFixed(1));
    const winnerNames = winners.map(p => p.playerName);
    const loserNames = losers.map(p => p.playerName);
    const resultSummary = `${winnerNames.join('、')} 胜出（领先 ${diff}斤） · ${loserNames.join('、')} 请客：${bet.stake}`;

    await col.doc(betId).update({
      data: {
        status: 'pending_pay',
        winnerNames,
        loserNames,
        resultSummary,
        updatedAt: Date.now()
      }
    });
    return { ok: true, resultSummary };
  }

  if (action === 'fulfillBet') {
    if (!betId) return { ok: false, message: '缺少掐鱼局 ID' };
    await col.doc(betId).update({ data: { status: 'fulfilled', fulfilledAt: Date.now(), updatedAt: Date.now() } });
    return { ok: true };
  }

  if (action === 'cancelBet') {
    if (!betId) return { ok: false, message: '缺少掐鱼局 ID' };
    const betRes = await col.doc(betId).get();
    const bet = betRes.data;
    if (bet.createdBy !== OPENID && user.role !== 'admin') {
      return { ok: false, message: '仅发起人或管理员可取消' };
    }
    await col.doc(betId).remove();
    return { ok: true };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
