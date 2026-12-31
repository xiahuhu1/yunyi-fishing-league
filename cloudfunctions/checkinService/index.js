const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { evaluateShangAn, replaySeason, computeCareerStats, normalizeRule } = require('./scoringEngine');

/**
 * 1) 正常出勤开钓（算 2027 积分赛：单人报重直通入榜，多人报完一键结算）
 * 2) 独立彩头掐鱼局（赌可乐/咖啡/夜宵，完全不影响积分赛！）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'listToday', pondId, packageId, weight, fishCount, receiptFileId, betId, stake } = event;
  const col = db.collection('checkins');
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

  // 将一批今日出勤 session 正式结算写入 matches 并重算赛季与生涯数据
  async function settleSessionsToMatch(sessions) {
    const currRes = await db.collection('seasons').where({ isCurrent: true }).limit(1).get();
    const season = currRes.data[0];
    if (!season) throw new Error('尚未初始化赛季');

    // 按 playerId 去重（取每人最新一条已报重记录）
    const byPlayer = {};
    for (const s of sessions) {
      if (!byPlayer[s.playerId] || (s.startTime || 0) > (byPlayer[s.playerId].startTime || 0)) {
        byPlayer[s.playerId] = s;
      }
    }
    const uniqueSessions = Object.values(byPlayer);
    const first = uniqueSessions[0];

    const entries = uniqueSessions.map(s => {
      const w = Number(s.reportedWeight) || 0;
      const evalRes = evaluateShangAn({
        weight: w,
        fee: s.fee,
        pkg: s.pkgSnapshot
      });
      return {
        playerId: s.playerId,
        weight: w,
        fishCount: Math.max(0, parseInt(s.reportedFishCount, 10) || 0),
        fee: Number(s.fee) || 0,
        returnAmount: evalRes.returnAmount,
        profit: evalRes.profit,
        isShangAn: evalRes.isShangAn
      };
    });

    const matchDoc = {
      seasonId: season._id,
      matchDate: first.date || today,
      matchTimestamp: Date.now(),
      pondId: first.pondId || '',
      pondName: first.pondName || '黑坑钓场',
      packageId: first.packageId || '',
      packageName: first.packageName || '',
      durationHours: Number(first.plannedHours) || 4,
      fee: Number(first.fee) || 0,
      tiersText: first.tiersText || '',
      remark: uniqueSessions.length > 1 ? `同场出勤积分赛（${uniqueSessions.length}人）` : '单人独竿出勤',
      receiptFileIds: uniqueSessions.map(s => s.receiptFileId).filter(Boolean),
      entries,
      createdBy: OPENID,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    const addRes = await db.collection('matches').add({ data: matchDoc });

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
        data: { entries: m.entries, ruleId: activeRule.id, ruleName: activeRule.name, updatedAt: Date.now() }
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

    for (const s of standings) {
      const pDoc = playersRes.data.find(x => x._id === s.playerId);
      const patch = { careerStats: careerMap[s.playerId], updatedAt: Date.now() };
      if (pDoc && s.currentTier > (pDoc.currentTier || 0)) {
        patch.currentTier = s.currentTier;
      }
      await db.collection('players').doc(s.playerId).update({ data: patch });
    }

    for (const s of sessions) {
      await col.doc(s._id).update({
        data: { settled: true, settledMatchId: addRes._id, updatedAt: Date.now() }
      });
    }

    return addRes._id;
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

  if (action === 'listToday') {
    const [todayRes, pendingBetsRes, stakePresets] = await Promise.all([
      col.where({ date: today }).orderBy('createdAt', 'desc').get(),
      col.where({ docType: 'bet', status: 'pending_pay' }).orderBy('createdAt', 'desc').limit(30).get(),
      getStakePresets()
    ]);

    const sessions = todayRes.data.filter(d => d.docType !== 'bet' && d.docType !== 'room' && d._id !== 'stake_presets');
    const todayBets = todayRes.data.filter(d => d.docType === 'bet');

    // 合并今日彩头局 + 历史尚未兑现的彩头账单（去重）
    const betMap = {};
    [...todayBets, ...pendingBetsRes.data].forEach(b => {
      betMap[b._id] = b;
    });
    const bets = Object.values(betMap).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return { ok: true, date: today, sessions, bets, stakePresets };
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

  // ========== 模块 A：正常出勤开钓（算积分赛） ==========
  if (action === 'startFishing') {
    const activeRes = await col.where({ date: today, playerId: user.playerId, status: 'fishing' }).get();
    if (activeRes.data.some(d => d.docType !== 'bet' && d.docType !== 'room')) {
      return { ok: false, message: '您当前已在作钓计时中，请勿重复开机' };
    }
    const pondRes = await db.collection('ponds').doc(pondId).get();
    const pond = pondRes.data;
    const pkg = (pond.packages || []).find(k => k.id === packageId) || (pond.packages || [])[0];
    if (!pkg) return { ok: false, message: '所选钓场暂无有效套餐' };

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
    return { ok: true, session: { _id: addRes._id, ...sessionDoc } };
  }

  if (action === 'selfReport') {
    const todayAll = await col.where({ date: today }).orderBy('createdAt', 'desc').get();
    const todaySessions = todayAll.data.filter(d => d.docType !== 'bet' && d.docType !== 'room' && !d.settled);
    const mySession = todaySessions.find(d => d.openid === OPENID && d.playerId === user.playerId);
    if (!mySession) return { ok: false, message: '未找到您今日未结算的开钓记录，请先本人开机签到' };

    const safeWeight = Math.max(0, Number(weight) || 0);
    const safeFish = Math.max(0, parseInt(fishCount, 10) || 0);
    const endTime = mySession.endTime || Date.now();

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

    // 同步把本人重量写入今天我参与的未结束彩头掐鱼局（免重复输入！）
    const myOpenBets = todayAll.data.filter(
      d => d.docType === 'bet' && d.status === 'open' && (d.participants || []).some(p => p.playerId === user.playerId)
    );
    for (const b of myOpenBets) {
      const updatedParts = (b.participants || []).map(p =>
        p.playerId === user.playerId ? { ...p, weight: safeWeight, reported: true } : p
      );
      await col.doc(b._id).update({ data: { participants: updatedParts, updatedAt: Date.now() } });
    }

    // 检查今日未结算的出勤人数：如果今天只有我 1 个人去偷驴，直接一步自动入榜！
    const uniquePlayerIds = new Set(todaySessions.map(s => s.playerId));
    if (uniquePlayerIds.size === 1) {
      const updatedMe = {
        ...mySession,
        status: 'reported',
        endTime,
        reportedWeight: safeWeight,
        reportedFishCount: safeFish,
        receiptFileId: receiptFileId || mySession.receiptFileId || ''
      };
      const matchId = await settleSessionsToMatch([updatedMe]);
      return { ok: true, autoSettled: true, matchId };
    }

    return { ok: true, autoSettled: false };
  }

  if (action === 'settleTodayLeague') {
    const todayAll = await col.where({ date: today }).orderBy('createdAt', 'desc').get();
    const unsettled = todayAll.data.filter(d => d.docType !== 'bet' && d.docType !== 'room' && !d.settled);
    if (unsettled.length === 0) return { ok: false, message: '今日暂无待结算的出勤记录' };
    if (unsettled.some(s => s.status !== 'reported')) {
      return { ok: false, message: '还有同场钓友尚未收竿报重，请等全员报重后再结算' };
    }
    const matchId = await settleSessionsToMatch(unsettled);
    return { ok: true, matchId };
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
