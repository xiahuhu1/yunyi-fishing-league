const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { aggregateDailySessions, evaluateShangAn, calcWeightPerHour, replaySeason, computeCareerStats, normalizeRule } = require('./scoringEngine');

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
    const now = Date.now();

    const incomingRecords = data.entries.map((e, idx) => ({
      playerId: e.playerId,
      pondId: e.pondId || data.pondId || '',
      pondName: e.pondName || data.pondName || '未知黑坑',
      packageId: e.packageId || data.packageId || '',
      packageName: e.packageName || data.packageName || '',
      tiersText: e.tiersText || data.tiersText || '',
      durationHours: Number(e.durationHours) || defaultDuration,
      weight: Number(e.weight) || 0,
      fishCount: parseInt(e.fishCount, 10) || 0,
      fee: e.fee !== undefined ? Number(e.fee) : (Number(data.fee) || 0),
      returnAmount: Number(e.returnAmount) || 0,
      profit: e.profit !== undefined ? Number(e.profit) : Number(((Number(e.returnAmount) || 0) - (Number(e.fee !== undefined ? e.fee : data.fee) || 0)).toFixed(2)),
      isShangAn: Boolean(e.isShangAn),
      startTime: now + idx,
      createdAt: now + idx
    }));

    // 规则 1：同赛日内（含分两次补录不同套餐/不同钓场）自动合并为同一场日赛并按时均重动态重算
    const sameDayRes = await db.collection('matches')
      .where({ seasonId: validSeasonId, matchDate: data.matchDate })
      .limit(20)
      .get();
    const sameDayMatches = sameDayRes.data || [];

    let matchId;
    let merged = false;

    if (sameDayMatches.length > 0) {
      merged = true;
      const primary = sameDayMatches.find(m => m.isDailyMerged) || sameDayMatches[0];
      const existingRecords = [];
      const allReceiptIds = [...(data.receiptFileIds || [])];
      const remarkParts = [];

      for (const m of sameDayMatches) {
        if (Array.isArray(m.receiptFileIds)) allReceiptIds.push(...m.receiptFileIds);
        if (m.remark && !String(m.remark).startsWith('同日') && !String(m.remark).startsWith('单人')) {
          remarkParts.push(m.remark);
        }
        for (const e of m.entries || []) {
          existingRecords.push({
            playerId: e.playerId,
            pondId: e.pondId || m.pondId || '',
            pondName: e.pondName || m.pondName || '黑坑钓场',
            packageId: e.packageId || m.packageId || '',
            packageName: e.packageName || m.packageName || '',
            tiersText: e.tiersText || m.tiersText || '',
            durationHours: Number(e.durationHours) || Number(m.durationHours) || 4,
            weight: Number(e.weight) || 0,
            fishCount: parseInt(e.fishCount, 10) || 0,
            fee: Number(e.fee) || 0,
            returnAmount: Number(e.returnAmount) || 0,
            profit: e.profit !== undefined ? Number(e.profit) : Number(((Number(e.returnAmount) || 0) - (Number(e.fee) || 0)).toFixed(2)),
            isShangAn: Boolean(e.isShangAn),
            startTime: m.createdAt || 0,
            createdAt: m.createdAt || 0
          });
          for (const ex of e.extraSessions || []) {
            existingRecords.push({
              ...ex,
              playerId: e.playerId,
              startTime: m.createdAt || 0,
              createdAt: m.createdAt || 0
            });
          }
        }
      }

      if (data.remark && String(data.remark).trim()) {
        remarkParts.push(String(data.remark).trim());
      }

      const agg = aggregateDailySessions([...existingRecords, ...incomingRecords]);
      const finalRemark = remarkParts.length > 0 ? [...new Set(remarkParts)].join('；') : agg.remark;

      await db.collection('matches').doc(primary._id).update({
        data: {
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
          remark: finalRemark,
          receiptFileIds: [...new Set(allReceiptIds.filter(Boolean))],
          entries: agg.entries,
          updatedAt: now
        }
      });

      // 清理当日多余的拆分场次文档，保证同日仅保留合并后的唯一权威场次
      for (const m of sameDayMatches) {
        if (m._id !== primary._id) {
          await db.collection('matches').doc(m._id).remove();
        }
      }
      matchId = primary._id;
    } else {
      const agg = aggregateDailySessions(incomingRecords);
      const doc = {
        seasonId: validSeasonId,
        matchDate: data.matchDate,
        matchTimestamp: data.matchTimestamp || new Date(`${data.matchDate}T12:00:00+08:00`).getTime(),
        pondId: agg.pondId || data.pondId || '',
        pondName: agg.pondName || data.pondName || '未知黑坑',
        packageId: agg.packageId || data.packageId || '',
        packageName: agg.packageName || data.packageName || '',
        durationHours: agg.durationHours || defaultDuration,
        fee: agg.fee || Number(data.fee) || 0,
        tiersText: agg.tiersText || data.tiersText || '',
        isCrossPond: agg.isCrossPond,
        isMixedDuration: agg.isMixedDuration,
        isDailyMerged: true,
        remark: String(data.remark || '').trim() || agg.remark,
        receiptFileIds: data.receiptFileIds || [],
        entries: agg.entries,
        createdBy: OPENID,
        createdAt: now,
        updatedAt: now
      };
      const addRes = await db.collection('matches').add({ data: doc });
      matchId = addRes._id;
    }

    const summary = await recomputeSeason(validSeasonId);
    return { ok: true, matchId, merged, ...summary };
  }

  if (action === 'updateEntry') {
    const { playerId, weight, fishCount, newDate, moveWholeMatch } = event;
    if (!matchId || !playerId) return { ok: false, message: '缺少比赛或选手 ID' };
    const existingRes = await db.collection('matches').doc(matchId).get();
    const matchDoc = existingRes && existingRes.data;
    if (!matchDoc) return { ok: false, message: '比赛记录不存在' };

    const safeWeight = Math.max(0, Number(weight) || 0);
    const safeFish = Math.max(0, parseInt(fishCount, 10) || 0);
    const targetSeasonId = matchDoc.seasonId || (await resolveSeasonId(seasonId));
    const now = Date.now();

    // 读取钓场库用于按套餐重新计算回鱼、盈亏与上岸状态
    const pondsRes = await db.collection('ponds').where({ isActive: true }).limit(100).get();
    const ponds = pondsRes.data || [];

    let updatedPlayerEntry = null;
    const nextEntries = (matchDoc.entries || []).map(e => {
      if (e.playerId !== playerId) return e;
      const dur = Number(e.durationHours) || Number(matchDoc.durationHours) || 4;
      const pond = ponds.find(p => p._id === (e.pondId || matchDoc.pondId) || p.name === (e.pondName || matchDoc.pondName));
      const pkgs = (pond && pond.packages) || [];
      const pkg =
        pkgs.find(k => k.id === (e.packageId || matchDoc.packageId)) ||
        pkgs.find(k => k.name === (e.packageName || matchDoc.packageName)) ||
        pkgs.find(k => Number(k.fee) === Number(e.fee) && Number(k.durationHours) === dur) ||
        null;

      const fee = Number(e.fee) || (pkg ? Number(pkg.fee) : Number(matchDoc.fee) || 0);
      let returnAmount = Number(e.returnAmount) || 0;
      let profit = e.profit !== undefined ? Number(e.profit) : Number((returnAmount - fee).toFixed(2));
      let isShangAn = Boolean(e.isShangAn);
      if (pkg) {
        const ev = evaluateShangAn({ weight: safeWeight, fee, pkg });
        returnAmount = ev.returnAmount;
        profit = ev.profit;
        isShangAn = ev.isShangAn;
      }
      updatedPlayerEntry = {
        ...e,
        pondId: e.pondId || matchDoc.pondId || '',
        pondName: e.pondName || matchDoc.pondName || '黑坑钓场',
        packageId: e.packageId || matchDoc.packageId || '',
        packageName: e.packageName || matchDoc.packageName || '',
        tiersText: e.tiersText || matchDoc.tiersText || '',
        durationHours: dur,
        weight: safeWeight,
        weightPerHour: calcWeightPerHour(safeWeight, dur),
        fishCount: safeFish,
        fee,
        returnAmount,
        profit,
        isShangAn
      };
      return updatedPlayerEntry;
    });

    if (!updatedPlayerEntry) return { ok: false, message: '未找到该选手记录' };

    const cleanNewDate = String(newDate || '').trim();
    const dateChanged = /^\d{4}-\d{2}-\d{2}$/.test(cleanNewDate) && cleanNewDate !== matchDoc.matchDate;

    if (!dateChanged) {
      await db.collection('matches').doc(matchId).update({
        data: { entries: nextEntries, updatedAt: now }
      });
    } else if (moveWholeMatch || nextEntries.length === 1) {
      // 整场改日期（或本场仅 1 人）
      const targetDayRes = await db.collection('matches')
        .where({ seasonId: targetSeasonId, matchDate: cleanNewDate })
        .limit(20)
        .get();
      const targetDayMatches = (targetDayRes.data || []).filter(m => m._id !== matchId);

      if (targetDayMatches.length > 0) {
        const primary = targetDayMatches.find(m => m.isDailyMerged) || targetDayMatches[0];
        const allRecords = [];
        for (const m of targetDayMatches) {
          for (const e of m.entries || []) {
            allRecords.push({ ...e, pondId: e.pondId || m.pondId, pondName: e.pondName || m.pondName, durationHours: Number(e.durationHours) || Number(m.durationHours) || 4, startTime: m.createdAt || 0, createdAt: m.createdAt || 0 });
            for (const ex of e.extraSessions || []) allRecords.push({ ...ex, playerId: e.playerId, startTime: m.createdAt || 0, createdAt: m.createdAt || 0 });
          }
        }
        for (const e of nextEntries) {
          allRecords.push({ ...e, startTime: now, createdAt: now });
          for (const ex of e.extraSessions || []) allRecords.push({ ...ex, playerId: e.playerId, startTime: now, createdAt: now });
        }
        const agg = aggregateDailySessions(allRecords);
        await db.collection('matches').doc(primary._id).update({
          data: {
            pondId: agg.pondId, pondName: agg.pondName, packageId: agg.packageId, packageName: agg.packageName,
            durationHours: agg.durationHours, fee: agg.fee, tiersText: agg.tiersText,
            isCrossPond: agg.isCrossPond, isMixedDuration: agg.isMixedDuration, isDailyMerged: true,
            remark: agg.remark, entries: agg.entries, updatedAt: now
          }
        });
        await db.collection('matches').doc(matchId).remove();
        for (const m of targetDayMatches) {
          if (m._id !== primary._id) await db.collection('matches').doc(m._id).remove();
        }
      } else {
        await db.collection('matches').doc(matchId).update({
          data: {
            matchDate: cleanNewDate,
            matchTimestamp: new Date(`${cleanNewDate}T12:00:00+08:00`).getTime(),
            entries: nextEntries,
            updatedAt: now
          }
        });
      }
    } else {
      // 仅将该选手单独拆出并移至目标日期，原日期保留其余选手并重聚合
      const remainRecords = [];
      for (const e of nextEntries) {
        if (e.playerId === playerId) continue;
        remainRecords.push({ ...e, pondId: e.pondId || matchDoc.pondId, pondName: e.pondName || matchDoc.pondName, durationHours: Number(e.durationHours) || Number(matchDoc.durationHours) || 4, startTime: matchDoc.createdAt || 0, createdAt: matchDoc.createdAt || 0 });
        for (const ex of e.extraSessions || []) remainRecords.push({ ...ex, playerId: e.playerId, startTime: matchDoc.createdAt || 0, createdAt: matchDoc.createdAt || 0 });
      }
      const remainAgg = aggregateDailySessions(remainRecords);
      await db.collection('matches').doc(matchId).update({
        data: {
          pondId: remainAgg.pondId, pondName: remainAgg.pondName, packageId: remainAgg.packageId, packageName: remainAgg.packageName,
          durationHours: remainAgg.durationHours, fee: remainAgg.fee, tiersText: remainAgg.tiersText,
          isCrossPond: remainAgg.isCrossPond, isMixedDuration: remainAgg.isMixedDuration,
          remark: remainAgg.remark, entries: remainAgg.entries, updatedAt: now
        }
      });

      // 把该选手并入目标日期（若已有场次则合并，否则新建）
      const movedRecords = [{ ...updatedPlayerEntry, startTime: now, createdAt: now }];
      for (const ex of updatedPlayerEntry.extraSessions || []) {
        movedRecords.push({ ...ex, playerId, startTime: now, createdAt: now });
      }
      const targetDayRes = await db.collection('matches')
        .where({ seasonId: targetSeasonId, matchDate: cleanNewDate })
        .limit(20)
        .get();
      const targetDayMatches = targetDayRes.data || [];

      if (targetDayMatches.length > 0) {
        const primary = targetDayMatches.find(m => m.isDailyMerged) || targetDayMatches[0];
        const existingTargetRecords = [];
        for (const m of targetDayMatches) {
          for (const e of m.entries || []) {
            existingTargetRecords.push({ ...e, pondId: e.pondId || m.pondId, pondName: e.pondName || m.pondName, durationHours: Number(e.durationHours) || Number(m.durationHours) || 4, startTime: m.createdAt || 0, createdAt: m.createdAt || 0 });
            for (const ex of e.extraSessions || []) existingTargetRecords.push({ ...ex, playerId: e.playerId, startTime: m.createdAt || 0, createdAt: m.createdAt || 0 });
          }
        }
        const targetAgg = aggregateDailySessions([...existingTargetRecords, ...movedRecords]);
        await db.collection('matches').doc(primary._id).update({
          data: {
            pondId: targetAgg.pondId, pondName: targetAgg.pondName, packageId: targetAgg.packageId, packageName: targetAgg.packageName,
            durationHours: targetAgg.durationHours, fee: targetAgg.fee, tiersText: targetAgg.tiersText,
            isCrossPond: targetAgg.isCrossPond, isMixedDuration: targetAgg.isMixedDuration, isDailyMerged: true,
            remark: targetAgg.remark, entries: targetAgg.entries, updatedAt: now
          }
        });
        for (const m of targetDayMatches) {
          if (m._id !== primary._id) await db.collection('matches').doc(m._id).remove();
        }
      } else {
        const targetAgg = aggregateDailySessions(movedRecords);
        await db.collection('matches').add({
          data: {
            seasonId: targetSeasonId,
            matchDate: cleanNewDate,
            matchTimestamp: new Date(`${cleanNewDate}T12:00:00+08:00`).getTime(),
            pondId: targetAgg.pondId, pondName: targetAgg.pondName, packageId: targetAgg.packageId, packageName: targetAgg.packageName,
            durationHours: targetAgg.durationHours, fee: targetAgg.fee, tiersText: targetAgg.tiersText,
            isCrossPond: targetAgg.isCrossPond, isMixedDuration: targetAgg.isMixedDuration, isDailyMerged: true,
            remark: targetAgg.remark, receiptFileIds: [], entries: targetAgg.entries,
            createdBy: OPENID, createdAt: now, updatedAt: now
          }
        });
      }
    }

    const summary = await recomputeSeason(targetSeasonId);
    return { ok: true, matchDate: dateChanged ? cleanNewDate : matchDoc.matchDate, ...summary };
  }

  if (action === 'updateDate') {
    const newDate = String(event.matchDate || '').trim();
    if (!matchId || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      return { ok: false, message: '缺少有效的比赛 ID 或目标日期' };
    }
    const existingRes = await db.collection('matches').doc(matchId).get();
    const currentMatch = existingRes && existingRes.data;
    if (!currentMatch) return { ok: false, message: '比赛记录不存在' };
    if (currentMatch.matchDate === newDate) return { ok: true, merged: false };

    const targetSeasonId = currentMatch.seasonId || (await resolveSeasonId(seasonId));
    const newTimestamp = new Date(`${newDate}T12:00:00+08:00`).getTime();
    const now = Date.now();

    // 若目标日期已有同赛季比赛，自动合并为同日唯一日赛；否则直接更新该场日期
    const targetDayRes = await db.collection('matches')
      .where({ seasonId: targetSeasonId, matchDate: newDate })
      .limit(20)
      .get();
    const targetDayMatches = (targetDayRes.data || []).filter(m => m._id !== matchId);

    let merged = false;
    if (targetDayMatches.length > 0) {
      merged = true;
      const primary = targetDayMatches.find(m => m.isDailyMerged) || targetDayMatches[0];
      const allDocs = [...targetDayMatches, currentMatch];
      const allRecords = [];
      const allReceiptIds = [];
      const remarkParts = [];
      for (const m of allDocs) {
        if (Array.isArray(m.receiptFileIds)) allReceiptIds.push(...m.receiptFileIds);
        if (m.remark && !String(m.remark).startsWith('同日') && !String(m.remark).startsWith('单人')) {
          remarkParts.push(m.remark);
        }
        for (const e of m.entries || []) {
          allRecords.push({
            playerId: e.playerId,
            pondId: e.pondId || m.pondId || '',
            pondName: e.pondName || m.pondName || '黑坑钓场',
            packageId: e.packageId || m.packageId || '',
            packageName: e.packageName || m.packageName || '',
            tiersText: e.tiersText || m.tiersText || '',
            durationHours: Number(e.durationHours) || Number(m.durationHours) || 4,
            weight: Number(e.weight) || 0,
            fishCount: parseInt(e.fishCount, 10) || 0,
            fee: Number(e.fee) || 0,
            returnAmount: Number(e.returnAmount) || 0,
            profit: e.profit !== undefined ? Number(e.profit) : Number(((Number(e.returnAmount) || 0) - (Number(e.fee) || 0)).toFixed(2)),
            isShangAn: Boolean(e.isShangAn),
            startTime: m.createdAt || 0,
            createdAt: m.createdAt || 0
          });
          for (const ex of e.extraSessions || []) {
            allRecords.push({ ...ex, playerId: e.playerId, startTime: m.createdAt || 0, createdAt: m.createdAt || 0 });
          }
        }
      }
      const agg = aggregateDailySessions(allRecords);
      const finalRemark = remarkParts.length > 0 ? [...new Set(remarkParts)].join('；') : agg.remark;
      await db.collection('matches').doc(primary._id).update({
        data: {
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
          remark: finalRemark,
          receiptFileIds: [...new Set(allReceiptIds.filter(Boolean))],
          entries: agg.entries,
          updatedAt: now
        }
      });
      for (const m of allDocs) {
        if (m._id !== primary._id) {
          await db.collection('matches').doc(m._id).remove();
        }
      }
    } else {
      await db.collection('matches').doc(matchId).update({
        data: {
          matchDate: newDate,
          matchTimestamp: newTimestamp,
          updatedAt: now
        }
      });
    }

    const summary = await recomputeSeason(targetSeasonId);
    return { ok: true, merged, matchDate: newDate, ...summary };
  }

  if (action === 'delete') {
    if (!matchId) return { ok: false, message: '缺少比赛 ID' };
    const existing = await db.collection('matches').doc(matchId).get();
    const matchDoc = existing && existing.data;
    if (!matchDoc) return { ok: false, message: '比赛记录不存在' };
    const targetSeasonId = matchDoc.seasonId || seasonId;

    await db.collection('matches').doc(matchId).remove();

    // 同步清理「开钓中」关联到本场比赛的已结算签到记录，避免日历删除后开钓中仍残留「已入榜」卡片
    const linkedRes = await db.collection('checkins').where({ settledMatchId: matchId }).limit(100).get();
    const removedIds = new Set();
    for (const c of linkedRes.data || []) {
      await db.collection('checkins').doc(c._id).remove();
      removedIds.add(c._id);
    }
    if (matchDoc.matchDate && Array.isArray(matchDoc.entries) && matchDoc.entries.length > 0) {
      const playerIds = new Set(matchDoc.entries.map(e => e.playerId));
      const sameDayRes = await db.collection('checkins')
        .where({ date: matchDoc.matchDate, status: 'reported' })
        .limit(100)
        .get();
      for (const c of sameDayRes.data || []) {
        if (!removedIds.has(c._id) && c.docType !== 'bet' && c.docType !== 'config' && playerIds.has(c.playerId)) {
          await db.collection('checkins').doc(c._id).remove();
        }
      }
    }

    const summary = await recomputeSeason(targetSeasonId);
    return { ok: true, ...summary };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
