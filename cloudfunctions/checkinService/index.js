const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { evaluateShangAn, replaySeason, computeCareerStats } = require('./scoringEngine');

/**
 * 掐鱼对决房间 + 实时开钓计时 + 全员互认自动结算入榜（零管理员介入、防作弊）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'listToday', roomId, pondId, packageId, weight, fishCount, receiptFileId } = event;
  const col = db.collection('checkins');

  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

  async function settleRoomToMatch(room) {
    // 1. 解析当前活跃赛季
    const currRes = await db.collection('seasons').where({ isCurrent: true }).limit(1).get();
    const season = currRes.data[0];
    if (!season) throw new Error('尚未初始化赛季，请先在首页初始化');

    // 2. 按钓场套餐自动计算每位选手的回鱼金额、盈亏与是否上岸
    const entries = (room.participants || []).map(p => {
      const w = Number(p.weight) || 0;
      const evalRes = evaluateShangAn({
        weight: w,
        fee: room.fee,
        pkg: room.pkgSnapshot
      });
      return {
        playerId: p.playerId,
        weight: w,
        fishCount: Math.max(0, parseInt(p.fishCount, 10) || 0),
        fee: Number(room.fee) || 0,
        returnAmount: evalRes.returnAmount,
        profit: evalRes.profit,
        isShangAn: evalRes.isShangAn
      };
    });

    const matchDoc = {
      seasonId: season._id,
      matchDate: room.date,
      matchTimestamp: Date.now(),
      pondId: room.pondId,
      pondName: room.pondName,
      packageId: room.packageId,
      packageName: room.packageName,
      durationHours: Number(room.plannedHours) || 4,
      fee: Number(room.fee) || 0,
      tiersText: room.tiersText || '',
      remark: room.participants.length > 1 ? `掐鱼对决（${room.participants.length}人互认自动结算）` : '单人出勤自助结算',
      receiptFileIds: (room.participants || []).map(p => p.receiptFileId).filter(Boolean),
      entries,
      createdBy: OPENID,
      sourceRoomId: room._id,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    const addRes = await db.collection('matches').add({ data: matchDoc });

    // 3. 触发全赛季 Replay 重算 + 生涯累计数据更新
    const playersRes = await db.collection('players').where({ isActive: true }).limit(100).get();
    const seasonMatchesRes = await db.collection('matches').where({ seasonId: season._id }).limit(1000).get();
    const { standings, computedMatches } = replaySeason({
      players: playersRes.data,
      startTiers: season.startTiers || {},
      matches: seasonMatchesRes.data
    });

    for (const m of computedMatches) {
      await db.collection('matches').doc(m._id).update({
        data: { entries: m.entries, updatedAt: Date.now() }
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

    return addRes._id;
  }

  if (action === 'listToday') {
    const res = await col.where({ date: today }).orderBy('createdAt', 'desc').get();
    const rooms = res.data.filter(d => d.docType === 'room');
    // 兼容首页顶部实时开钓提示条，汇总所有未结算房间里的作钓中人员
    const activeFishing = [];
    rooms.forEach(r => {
      if (r.status === 'settled') return;
      (r.participants || []).forEach(p => {
        if (p.status === 'fishing') {
          activeFishing.push({ ...p, pondName: r.pondName, status: 'fishing' });
        }
      });
    });
    return { ok: true, date: today, rooms, sessions: activeFishing };
  }

  // 以下写操作均要求已绑定本人选手身份（严禁代签）
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
  if (!user || !user.playerId) {
    return { ok: false, message: '请先在「档案 → 选手档案」绑定您的本人身份' };
  }
  const playerRes = await db.collection('players').doc(user.playerId).get();
  const player = playerRes.data;

  // 1. 任意选手发起一局掐鱼/单人开钓并本人开机
  if (action === 'createRoom') {
    const pondRes = await db.collection('ponds').doc(pondId).get();
    const pond = pondRes.data;
    const pkg = (pond.packages || []).find(k => k.id === packageId) || (pond.packages || [])[0];
    if (!pkg) return { ok: false, message: '所选钓场暂无有效套餐' };

    const roomDoc = {
      docType: 'room',
      date: today,
      status: 'open', // 'open' | 'settled'
      pondId: pond._id,
      pondName: pond.name,
      packageId: pkg.id,
      packageName: pkg.name,
      plannedHours: pkg.durationHours,
      fee: pkg.fee,
      tiersText: pkg.tiersText || '',
      pkgSnapshot: pkg,
      createdBy: OPENID,
      creatorName: player.name,
      participants: [
        {
          openid: OPENID,
          playerId: user.playerId,
          playerName: player.name,
          avatarText: player.avatarText || player.name.slice(-1),
          avatarColor: player.avatarColor || '#2563eb',
          startTime: Date.now(),
          endTime: null,
          status: 'fishing', // 'fishing' | 'reported'
          weight: null,
          fishCount: 0,
          confirmed: false,
          receiptFileId: ''
        }
      ],
      settledMatchId: '',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await col.add({ data: roomDoc });
    return { ok: true, room: { _id: addRes._id, ...roomDoc } };
  }

  // 2. 其他兄弟本人加入该掐鱼局并开始计时
  if (action === 'joinRoom') {
    if (!roomId) return { ok: false, message: '缺少掐鱼局 ID' };
    const roomRes = await col.doc(roomId).get();
    const room = roomRes.data;
    if (room.status !== 'open') return { ok: false, message: '该局已结算结束' };
    if ((room.participants || []).some(p => p.playerId === user.playerId)) {
      return { ok: false, message: '您已在本场掐鱼局中' };
    }
    const participants = [
      ...(room.participants || []).map(p => ({ ...p, confirmed: false })),
      {
        openid: OPENID,
        playerId: user.playerId,
        playerName: player.name,
        avatarText: player.avatarText || player.name.slice(-1),
        avatarColor: player.avatarColor || '#2563eb',
        startTime: Date.now(),
        endTime: null,
        status: 'fishing',
        weight: null,
        fishCount: 0,
        confirmed: false,
        receiptFileId: ''
      }
    ];
    await col.doc(roomId).update({ data: { participants, updatedAt: Date.now() } });
    return { ok: true };
  }

  // 3. 本人收竿报重（严禁代报；改重量时自动重置他人确认状态防止偷改）
  if (action === 'reportInRoom') {
    if (!roomId) return { ok: false, message: '缺少掐鱼局 ID' };
    const roomRes = await col.doc(roomId).get();
    const room = roomRes.data;
    if (room.status !== 'open') return { ok: false, message: '该局已结算，无法修改' };

    const safeWeight = Math.max(0, Number(weight) || 0);
    const safeFish = Math.max(0, parseInt(fishCount, 10) || 0);
    let found = false;
    const participants = (room.participants || []).map(p => {
      if (p.playerId === user.playerId && p.openid === OPENID) {
        found = true;
        return {
          ...p,
          status: 'reported',
          endTime: p.endTime || Date.now(),
          weight: safeWeight,
          fishCount: safeFish,
          receiptFileId: receiptFileId || p.receiptFileId || '',
          confirmed: false
        };
      }
      return { ...p, confirmed: false };
    });
    if (!found) return { ok: false, message: '仅限本局参赛本人报重' };

    // 单人独竿出勤（1人局）：本人报完重直接自动结算入榜，无需再多点确认
    if (participants.length === 1) {
      const soloParticipants = participants.map(p => ({ ...p, confirmed: true }));
      const settledMatchId = await settleRoomToMatch({ ...room, participants: soloParticipants });
      await col.doc(roomId).update({
        data: {
          participants: soloParticipants,
          status: 'settled',
          settledMatchId,
          updatedAt: Date.now()
        }
      });
      return { ok: true, autoSettled: true, matchId: settledMatchId };
    }

    await col.doc(roomId).update({ data: { participants, updatedAt: Date.now() } });
    return { ok: true, autoSettled: false };
  }

  // 4. 本人确认本场无误；当全员均确认时自动结算入榜！
  if (action === 'confirmInRoom') {
    if (!roomId) return { ok: false, message: '缺少掐鱼局 ID' };
    const roomRes = await col.doc(roomId).get();
    const room = roomRes.data;
    if (room.status !== 'open') return { ok: false, message: '该局已结算完成' };

    const participants = room.participants || [];
    if (participants.some(p => p.status !== 'reported')) {
      return { ok: false, message: '还有钓友尚未收竿报重，请等全员报重后再确认' };
    }

    let found = false;
    const updatedParticipants = participants.map(p => {
      if (p.playerId === user.playerId && p.openid === OPENID) {
        found = true;
        return { ...p, confirmed: true };
      }
      return p;
    });
    if (!found) return { ok: false, message: '仅本局参赛者可确认成绩' };

    const allConfirmed = updatedParticipants.every(p => p.confirmed);
    if (allConfirmed) {
      const settledMatchId = await settleRoomToMatch({ ...room, participants: updatedParticipants });
      await col.doc(roomId).update({
        data: {
          participants: updatedParticipants,
          status: 'settled',
          settledMatchId,
          updatedAt: Date.now()
        }
      });
      return { ok: true, autoSettled: true, matchId: settledMatchId };
    }

    await col.doc(roomId).update({ data: { participants: updatedParticipants, updatedAt: Date.now() } });
    return { ok: true, autoSettled: false };
  }

  // 5. 发起人或管理员取消未结算的房间
  if (action === 'cancelRoom') {
    if (!roomId) return { ok: false, message: '缺少掐鱼局 ID' };
    const roomRes = await col.doc(roomId).get();
    const room = roomRes.data;
    if (room.status === 'settled') return { ok: false, message: '已结算场次请在日历中由管理员删除' };
    if (room.createdBy !== OPENID && user.role !== 'admin') {
      return { ok: false, message: '仅发起人或管理员可取消本局' };
    }
    await col.doc(roomId).remove();
    return { ok: true };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
