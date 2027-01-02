const app = getApp();
const { callCloud, loadPageCache, savePageCache, formatElapsed } = require('../../utils/cloud');
const { evaluateShangAn, calcWeightPerHour } = require('../../utils/scoringEngine');

Page({
  data: {
    isAdmin: false,
    myPlayerId: '',
    myPlayerName: '',
    // 模块 A：正常出勤（积分赛）
    sessions: [],
    activeCount: 0,
    unsettledCount: 0,
    canSettleMulti: false,
    myActiveFishing: false,
    myOvertimeSession: null,
    geofenceEnabled: false,
    ponds: [],
    selectedPondIndex: 0,
    selectedPkgIndex: 0,
    currentPond: null,
    currentPkg: null,
    // 模块 B：独立彩头掐鱼（不影响积分）
    bets: [],
    stakePresets: ['一瓶冰可乐', '一杯瑞幸咖啡', '一顿夜宵烧烤', '一包鲤鱼饵'],
    showBetModal: false,
    keyboardHeight: 0,
    betStakeInput: '一瓶冰可乐',
    // 报重弹窗（共用：type='session' | 'bet'）
    showReportModal: false,
    reportTargetType: 'session',
    reportTargetId: '',
    reportWeight: '',
    reportFishCount: '',
    reportPreviewText: '',
    reportReceiptFileId: ''
  },

  timer: null,
  hasUserPickedPond: false,
  remindedSessionIds: {},

  formatClockTime(ts, refStartTs) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '--:--';
    const d = new Date(n);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    let prefix = '';
    if (refStartTs) {
      const ref = new Date(Number(refStartTs));
      if (d.getDate() !== ref.getDate() || d.getMonth() !== ref.getMonth()) {
        prefix = '次日';
      }
    }
    return `${prefix}${hh}:${mm}`;
  },

  resolveDefaultSelection(ponds) {
    if (!Array.isArray(ponds) || ponds.length === 0) {
      return { pondIdx: 0, pkgIdx: 0, currentPond: null, currentPkg: null };
    }
    let pondIdx = ponds.findIndex(p => p._id === 'pond_tiantianxiao' || String(p.name || '').includes('天天笑'));
    if (pondIdx < 0) pondIdx = 0;
    const currentPond = ponds[pondIdx] || null;
    const pkgs = (currentPond && currentPond.packages) || [];
    let pkgIdx = pkgs.findIndex(k => Number(k.durationHours) === 4 || String(k.name || '').includes('4小时'));
    if (pkgIdx < 0) pkgIdx = 0;
    const currentPkg = pkgs[pkgIdx] || null;
    return { pondIdx, pkgIdx, currentPond, currentPkg };
  },

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onLoad() {
    const cached = loadPageCache('checkin');
    if (cached) {
      const def = this.resolveDefaultSelection(cached.ponds || []);
      this.setData({
        ...cached,
        selectedPondIndex: def.pondIdx,
        selectedPkgIndex: def.pkgIdx,
        currentPond: def.currentPond,
        currentPkg: def.currentPkg,
        sessions: this.decorateSessions(cached.sessions || [])
      });
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, hidden: Boolean(this.data.showBetModal || this.data.showReportModal) });
    }
    this.bindKeyboardListener();
    this.loadData(false);
    this.startTicker();
  },

  onHide() {
    this.stopTicker();
    this.unbindKeyboardListener();
  },

  onUnload() {
    this.stopTicker();
    this.unbindKeyboardListener();
  },

  bindKeyboardListener() {
    this.unbindKeyboardListener();
    if (typeof wx.onKeyboardHeightChange === 'function') {
      this._kbHandler = res => {
        const h = Number(res && res.height) || 0;
        if (h !== this.data.keyboardHeight) {
          this.setData({ keyboardHeight: h });
        }
      };
      wx.onKeyboardHeightChange(this._kbHandler);
    }
  },

  unbindKeyboardListener() {
    if (this._kbHandler && typeof wx.offKeyboardHeightChange === 'function') {
      wx.offKeyboardHeightChange(this._kbHandler);
    }
    this._kbHandler = null;
    if (this.data.keyboardHeight !== 0) {
      this.setData({ keyboardHeight: 0 });
    }
  },

  onInputBlur() {
    if (this.data.keyboardHeight !== 0) {
      this.setData({ keyboardHeight: 0 });
    }
  },

  startTicker() {
    this.stopTicker();
    this.timer = setInterval(() => {
      if (!this.data.sessions.some(s => s.status === 'fishing' && !s.isTimeUp)) return;
      const updated = this.decorateSessions(this.data.sessions);
      const activeCount = updated.filter(s => s.status === 'fishing' && !s.isTimeUp).length;
      const overtime = this.findMyOvertimeSession(updated, this.data.myPlayerId);
      this.setData({ sessions: updated, activeCount, myOvertimeSession: overtime });
      if (overtime) {
        this.triggerOvertimeReminder(overtime);
      }
    }, 1000);
  },

  findMyOvertimeSession(sessions, myPlayerId) {
    if (!myPlayerId || !Array.isArray(sessions)) return null;
    return sessions.find(s => s.playerId === myPlayerId && s.status === 'fishing' && s.isTimeUp) || null;
  },

  triggerOvertimeReminder(session) {
    if (!session || !session._id) return;
    if (this.remindedSessionIds[session._id] || this.data.showReportModal) return;
    this.remindedSessionIds[session._id] = true;
    if (typeof wx.vibrateLong === 'function') {
      wx.vibrateLong({ fail: () => {} });
    }
    wx.showModal({
      title: '垂钓时间已到，请录入成绩',
      content: `您在「${session.pondName}」${session.startTimeText} 开机的 ${session.plannedHours} 小时场次已于 ${session.plannedEndTimeText} 结束，请及时收竿称重并录入成绩。`,
      confirmText: '立即录入',
      cancelText: '稍后再录',
      success: res => {
        if (res.confirm) {
          this.openSelfReport({ currentTarget: { dataset: { id: session._id } } });
        }
      }
    });
  },

  stopTicker() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  decorateSessions(rawList) {
    const now = Date.now();
    return rawList.map(s => {
      const plannedHours = Number(s.plannedHours) || 4;
      const plannedMs = plannedHours * 3600 * 1000;
      const plannedEndTime = s.startTime + plannedMs;
      const isTimeUp = s.status === 'fishing' && now >= plannedEndTime;
      // 只能提前结束，不能超过套餐时长：计时与结束时间均以 plannedEndTime 封顶
      const effectiveEnd = s.status === 'fishing'
        ? Math.min(now, plannedEndTime)
        : Math.min(s.endTime || plannedEndTime, plannedEndTime);
      const elapsedMs = Math.max(0, Math.min(effectiveEnd - s.startTime, plannedMs));
      const pct = Math.min(100, Math.round((elapsedMs / plannedMs) * 100));
      const startTimeText = this.formatClockTime(s.startTime);
      const plannedEndTimeText = this.formatClockTime(plannedEndTime, s.startTime);
      const displayEndTimeText = s.status === 'fishing'
        ? plannedEndTimeText
        : this.formatClockTime(effectiveEnd, s.startTime);
      const timeTagText = `${startTimeText}-${displayEndTimeText}`;
      const weightPerHour = s.status === 'reported' && Number(s.reportedWeight) > 0
        ? calcWeightPerHour(s.reportedWeight, plannedHours)
        : null;
      const shortPkgName = String(s.packageName || '').replace('【随到随钓】', '');
      const fullSubText = `${s.pondName || ''} · ${shortPkgName}`;
      return {
        ...s,
        elapsedText: formatElapsed(elapsedMs),
        pct,
        isTimeUp,
        startTimeText,
        plannedEndTimeText,
        timeTagText,
        weightPerHour,
        shortPkgName,
        fullSubText,
        needMarquee: true
      };
    });
  },

  decorateBets(rawBets, myPlayerId) {
    return rawBets.map(b => {
      const parts = b.participants || [];
      const joined = Boolean(myPlayerId && parts.some(p => p.playerId === myPlayerId));
      const allReported = parts.length >= 2 && parts.every(p => p.reported);
      return {
        ...b,
        joined,
        allReported,
        count: parts.length
      };
    });
  },

  onPullDownRefresh() {
    this.loadData(true).finally(() => wx.stopPullDownRefresh());
  },

  async loadData(forceRefresh = false) {
    const [, checkinRes, pondRes] = await Promise.all([
      app.refreshAuth(forceRefresh),
      callCloud('checkinService', { action: 'listToday' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('pondService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null)
    ]);
    const user = app.globalData.user || {};
    const players = app.globalData.players || [];
    const me = players.find(p => p._id === user.playerId);

    const ponds = (pondRes && pondRes.ponds) || [];
    let pondIdx;
    let pkgIdx;
    let currentPond;
    let currentPkg;
    if (this.hasUserPickedPond) {
      pondIdx = Math.min(this.data.selectedPondIndex, Math.max(0, ponds.length - 1));
      currentPond = ponds[pondIdx] || null;
      const pkgs = (currentPond && currentPond.packages) || [];
      pkgIdx = Math.min(this.data.selectedPkgIndex, Math.max(0, pkgs.length - 1));
      currentPkg = pkgs[pkgIdx] || null;
    } else {
      const def = this.resolveDefaultSelection(ponds);
      pondIdx = def.pondIdx;
      pkgIdx = def.pkgIdx;
      currentPond = def.currentPond;
      currentPkg = def.currentPkg;
    }

    const sessions = this.decorateSessions((checkinRes && checkinRes.sessions) || []);
    const activeCount = sessions.filter(s => s.status === 'fishing' && !s.isTimeUp).length;
    const unsettled = sessions.filter(s => !s.settled);
    const uniqueUnsettled = new Set(unsettled.map(s => s.playerId)).size;
    const canSettleMulti = uniqueUnsettled >= 2 && unsettled.every(s => s.status === 'reported');
    const myActiveFishing = Boolean(user.playerId && sessions.some(s => s.playerId === user.playerId && s.status === 'fishing'));
    const myOvertimeSession = this.findMyOvertimeSession(sessions, user.playerId);
    const bets = this.decorateBets((checkinRes && checkinRes.bets) || [], user.playerId);
    const stakePresets = (checkinRes && checkinRes.stakePresets) || this.data.stakePresets;
    const geofenceEnabled = Boolean(checkinRes && checkinRes.geofenceEnabled);

    const viewPatch = {
      isAdmin: user.role === 'admin',
      myPlayerId: user.playerId || '',
      myPlayerName: me ? me.name : '',
      sessions,
      activeCount,
      unsettledCount: uniqueUnsettled,
      canSettleMulti,
      myActiveFishing,
      myOvertimeSession,
      geofenceEnabled,
      ponds,
      selectedPondIndex: pondIdx,
      selectedPkgIndex: pkgIdx,
      currentPond,
      currentPkg,
      bets,
      stakePresets
    };
    this.setData(viewPatch);
    savePageCache('checkin', viewPatch);
    if (myOvertimeSession) {
      this.triggerOvertimeReminder(myOvertimeSession);
    }
  },

  ensureBound() {
    if (!this.data.myPlayerId) {
      wx.showModal({
        title: '请先绑定本人身份',
        content: '为了防作弊，开机签到或参与彩头掐鱼前必须先绑定您自己的选手身份。是否前往「档案」页绑定？',
        success: res => {
          if (res.confirm) wx.switchTab({ url: '/pages/profile/profile' });
        }
      });
      return false;
    }
    return true;
  },

  selectPond(e) {
    this.hasUserPickedPond = true;
    const idx = Number(e.currentTarget.dataset.index);
    const pond = this.data.ponds[idx];
    const pkgs = (pond && pond.packages) || [];
    let defaultPkgIdx = 0;
    if (String((pond && pond.name) || '').includes('天天笑')) {
      const fourH = pkgs.findIndex(k => Number(k.durationHours) === 4 || String(k.name || '').includes('4小时'));
      if (fourH >= 0) defaultPkgIdx = fourH;
    }
    this.setData({
      selectedPondIndex: idx,
      selectedPkgIndex: defaultPkgIdx,
      currentPond: pond,
      currentPkg: pkgs[defaultPkgIdx] || null
    });
  },

  selectPkg(e) {
    this.hasUserPickedPond = true;
    const idx = Number(e.currentTarget.dataset.index);
    const pkg = (this.data.currentPond.packages || [])[idx];
    this.setData({ selectedPkgIndex: idx, currentPkg: pkg });
  },

  getHighAccuracyLocation() {
    return new Promise((resolve, reject) => {
      if (typeof wx.getLocation !== 'function') {
        reject(new Error('getLocation unavailable'));
        return;
      }
      wx.getLocation({
        type: 'gcj02',
        isHighAccuracy: true,
        highAccuracyExpireTime: 4000,
        success: res => resolve({ ...res, accuracySource: 'gps' }),
        fail: err => reject(err)
      });
    });
  },

  getFuzzyLocationOnce() {
    return new Promise((resolve, reject) => {
      wx.getFuzzyLocation({
        type: 'gcj02',
        success: res => resolve({ ...res, accuracySource: 'fuzzy' }),
        fail: err => reject(err)
      });
    });
  },

  async getRealtimeLocation() {
    // 优先高精度 GPS 定位（gcj02），若小程序未开通 getLocation 权限则自动回退 getFuzzyLocation，并支持 1 次自动重试
    try {
      return await this.getHighAccuracyLocation();
    } catch (err1) {
      const msg1 = String((err1 && err1.errMsg) || '');
      if (msg1.includes('auth deny') || msg1.includes('authorize')) {
        throw err1;
      }
      try {
        return await this.getFuzzyLocationOnce();
      } catch (err2) {
        const msg2 = String((err2 && err2.errMsg) || '');
        if (msg2.includes('auth deny') || msg2.includes('authorize')) {
          throw err2;
        }
        // 短暂信号抖动时自动重试一次
        await new Promise(r => setTimeout(r, 600));
        return await this.getFuzzyLocationOnce();
      }
    }
  },

  async handleStartFishing() {
    if (!this.ensureBound()) return;
    if (!this.data.currentPond || !this.data.currentPkg) {
      wx.showToast({ title: '请先选择钓场与套餐', icon: 'none' });
      return;
    }

    let userLat;
    let userLng;

    // 仅当管理员开启「地理位置校验」时才请求定位，默认关闭直接允许开机签到
    if (this.data.geofenceEnabled) {
      wx.showLoading({ title: '正在核验水边定位...', mask: true });
      try {
        const loc = await this.getRealtimeLocation();
        userLat = loc.latitude;
        userLng = loc.longitude;
      } catch (err) {
        wx.hideLoading();
        const msg = String((err && err.errMsg) || '');
        if (msg.includes('auth deny') || msg.includes('authorize')) {
          wx.showModal({
            title: '需要开启定位权限',
            content: '当前已开启地理位置校验，请在设置中允许使用位置信息后重试。',
            confirmText: '去开启',
            success: m => {
              if (m.confirm) wx.openSetting();
            }
          });
        } else {
          wx.showModal({
            title: '获取实时定位失败',
            content: '定位信号弱或获取超时，请移步空旷处点击重试（管理员也可在「档案 → 黑坑钓场」关闭地理位置校验）。',
            confirmText: '重新定位',
            success: m => {
              if (m.confirm) this.handleStartFishing();
            }
          });
        }
        return;
      }
      wx.hideLoading();
    }

    const res = await callCloud(
      'checkinService',
      {
        action: 'startFishing',
        pondId: this.data.currentPond._id,
        packageId: this.data.currentPkg.id,
        userLat,
        userLng
      },
      { loadingText: this.data.geofenceEnabled ? '核验围栏并开机...' : '开机签到中...', silent: true }
    );
    if (res && res.ok) {
      const distTip = res.distanceMeters !== undefined && res.distanceMeters !== null ? `（距坑 ${res.distanceMeters}米）` : '';
      wx.showToast({ title: `开机成功${distTip}！祝今日爆护上岸`, icon: 'none', duration: 2400 });
      this.loadData(true);
    } else if (res && res.geofenceBlocked) {
      wx.showModal({
        title: res.unpinned ? '钓场尚未标定坐标' : '未到达黑坑围栏范围',
        content: `${res.message}\n\n若您已在水边但定位漂移，可点「重新定位」重试，或由管理员在「档案 → 黑坑钓场」重新标定钓场坐标 / 关闭地理位置校验。`,
        confirmText: '重新定位',
        cancelText: '知道了',
        success: m => {
          if (m.confirm) this.handleStartFishing();
        }
      });
    } else if (res && res.message) {
      wx.showToast({ title: res.message, icon: 'none', duration: 2600 });
    }
  },

  openSelfReport(e) {
    const session = this.data.sessions.find(s => s._id === e.currentTarget.dataset.id);
    if (!session || session.playerId !== this.data.myPlayerId) return;
    const wStr = session.reportedWeight !== null && session.reportedWeight !== undefined ? String(session.reportedWeight) : '';
    const fStr = session.reportedFishCount !== null && session.reportedFishCount !== undefined ? String(session.reportedFishCount) : '';
    this.setTabBarHidden(true);
    this.setData({
      showReportModal: true,
      reportTargetType: 'session',
      reportTargetId: session._id,
      reportWeight: wStr,
      reportFishCount: fStr,
      reportReceiptFileId: session.receiptFileId || ''
    });
    this.updateReportPreview(wStr, session);
  },

  openBetReport(e) {
    const betId = e.currentTarget.dataset.betid;
    const bet = this.data.bets.find(b => b._id === betId);
    const me = bet && (bet.participants || []).find(p => p.playerId === this.data.myPlayerId);
    if (!me) return;
    this.setTabBarHidden(true);
    this.setData({
      showReportModal: true,
      reportTargetType: 'bet',
      reportTargetId: betId,
      reportWeight: me.weight !== null && me.weight !== undefined ? String(me.weight) : '',
      reportFishCount: '',
      reportPreviewText: '彩头掐鱼仅比拼单场总重量，绝不影响积分榜'
    });
  },

  closeSelfReport() {
    this.setData({ showReportModal: false, keyboardHeight: 0 });
    this.setTabBarHidden(false);
  },

  onReportWeightInput(e) {
    const val = e.detail.value;
    this.setData({ reportWeight: val });
    if (this.data.reportTargetType === 'session') {
      const s = this.data.sessions.find(x => x._id === this.data.reportTargetId);
      this.updateReportPreview(val, s);
    }
  },

  onReportFishCountInput(e) {
    this.setData({ reportFishCount: e.detail.value });
  },

  updateReportPreview(val, session) {
    if (!session || !session.pkgSnapshot) return;
    const w = parseFloat(val) || 0;
    const hours = Number(session.plannedHours) || 4;
    const wph = calcWeightPerHour(w, hours);
    const res = evaluateShangAn({ weight: w, fee: session.fee, pkg: session.pkgSnapshot });
    this.setData({
      reportPreviewText: `时均 ${wph}斤/时（${hours}h）· 命中 ${res.appliedRate}元/斤 ➔ 预计回鱼 ¥${res.returnAmount}（${res.isShangAn ? '已达上岸线 +2分' : '未达上岸线'}）`
    });
  },

  async uploadReceipt() {
    try {
      const choose = await wx.chooseMedia({ count: 1, mediaType: ['image'] });
      const filePath = choose.tempFiles[0].tempFilePath;
      wx.showLoading({ title: '上传凭证中...' });
      const up = await wx.cloud.uploadFile({
        cloudPath: `receipts/${Date.now()}_${Math.floor(Math.random() * 1000)}.jpg`,
        filePath
      });
      wx.hideLoading();
      this.setData({ reportReceiptFileId: up.fileID });
      wx.showToast({ title: '凭证已上传', icon: 'success' });
    } catch (_) {
      wx.hideLoading();
    }
  },

  async submitSelfReport() {
    const w = parseFloat(this.data.reportWeight);
    if (Number.isNaN(w) || w < 0) {
      wx.showToast({ title: '请输入有效的渔获重量', icon: 'none' });
      return;
    }

    if (this.data.reportTargetType === 'bet') {
      const r = await callCloud(
        'checkinService',
        { action: 'reportBetWeight', betId: this.data.reportTargetId, weight: w },
        { loadingText: '提交掐鱼重量...' }
      );
      if (r && r.ok) {
        this.closeSelfReport();
        wx.showToast({ title: '已记录掐鱼重量', icon: 'success' });
        this.loadData();
      }
      return;
    }

    const fishCountNum = parseInt(this.data.reportFishCount, 10) || 0;
    const res = await callCloud(
      'checkinService',
      {
        action: 'selfReport',
        sessionId: this.data.reportTargetId,
        weight: w,
        fishCount: fishCountNum,
        receiptFileId: this.data.reportReceiptFileId
      },
      { loadingText: '提交并重算日赛积分...' }
    );
    if (res && res.ok) {
      this.closeSelfReport();
      // 立即乐观更新本地状态，零延迟切换为「已入积分榜」
      const targetId = this.data.reportTargetId;
      const now = Date.now();
      const updatedSessions = this.decorateSessions(
        this.data.sessions.map(s =>
          s._id === targetId
            ? {
                ...s,
                status: 'reported',
                settled: true,
                endTime: s.endTime || now,
                reportedWeight: w,
                reportedFishCount: fishCountNum
              }
            : s
        )
      );
      this.setData({
        sessions: updatedSessions,
        activeCount: updatedSessions.filter(s => s.status === 'fishing').length,
        myActiveFishing: updatedSessions.some(s => s.playerId === this.data.myPlayerId && s.status === 'fishing')
      });
      // 同时后台静默拉取云端最新数据确保完全一致
      this.loadData();

      const count = Number(res.playerCount) || 1;
      const modalTitle = count > 1 ? `已合并入 ${res.fishingDate || '今日'} ${count}人日赛！` : '成绩已自动入榜！';
      const modalContent = count > 1
        ? `已自动合并当日全部已报重钓手并重新计算积分${res.isMixedDuration ? '（存在不同套餐时长，已按时均重量排名与判斩马）' : ''}，积分榜与出勤日历已同步更新。`
        : '积分、总重量与出勤日历已更新；若稍后有其他钓友同赛日（次日04:00前）报重，系统会自动合并并重算积分。';

      wx.showModal({
        title: modalTitle,
        content: modalContent,
        confirmText: '去看积分榜',
        cancelText: '留在当前页',
        success: m => {
          if (m.confirm) wx.switchTab({ url: '/pages/leaderboard/leaderboard' });
        }
      });
    }
  },

  async handleSettleTodayLeague() {
    const res = await callCloud('checkinService', { action: 'settleTodayLeague' }, { loadingText: '正在结算今日积分赛...' });
    if (res && res.ok) {
      const updatedSessions = this.data.sessions.map(s => ({ ...s, settled: true }));
      this.setData({ sessions: updatedSessions, canSettleMulti: false, unsettledCount: 0 });
      this.loadData();
      wx.showModal({
        title: '今日积分赛已结算入榜！',
        content: '全员动态名次分、上岸分、斩马分与盈亏账本已自动更新。',
        confirmText: '去看积分榜',
        cancelText: '留在当前页',
        success: m => {
          if (m.confirm) wx.switchTab({ url: '/pages/leaderboard/leaderboard' });
        }
      });
    }
  },

  // ========== 独立彩头掐鱼操作（不影响积分） ==========
  openBetModal() {
    if (!this.ensureBound()) return;
    this.setTabBarHidden(true);
    this.setData({ showBetModal: true, betStakeInput: '一瓶冰可乐' });
  },

  closeBetModal() {
    this.setData({ showBetModal: false, keyboardHeight: 0 });
    this.setTabBarHidden(false);
  },

  selectStakePreset(e) {
    this.setData({ betStakeInput: e.currentTarget.dataset.stake });
  },

  onStakeInput(e) {
    this.setData({ betStakeInput: e.detail.value });
  },

  async addStakePreset() {
    const val = String(this.data.betStakeInput || '').trim();
    if (!val) {
      wx.showToast({ title: '请先在下方输入彩头名称', icon: 'none' });
      return;
    }
    if (this.data.stakePresets.includes(val)) {
      wx.showToast({ title: '该常用彩头已存在', icon: 'none' });
      return;
    }
    const next = [...this.data.stakePresets, val];
    const res = await callCloud('checkinService', { action: 'saveStakePresets', presets: next }, { loadingText: '保存常用彩头...' });
    if (res && res.ok) {
      this.setData({ stakePresets: res.stakePresets });
      wx.showToast({ title: '已存为全员常用彩头', icon: 'success' });
    }
  },

  async removeStakePreset(e) {
    const target = e.currentTarget.dataset.stake;
    if (this.data.stakePresets.length <= 1) {
      wx.showToast({ title: '至少保留 1 个常用彩头', icon: 'none' });
      return;
    }
    const next = this.data.stakePresets.filter(s => s !== target);
    const res = await callCloud('checkinService', { action: 'saveStakePresets', presets: next }, { silent: true });
    if (res && res.ok) {
      this.setData({ stakePresets: res.stakePresets });
      if (this.data.betStakeInput === target) {
        this.setData({ betStakeInput: res.stakePresets[0] || '' });
      }
    }
  },

  async submitCreateBet() {
    const stake = String(this.data.betStakeInput || '').trim();
    if (!stake) {
      wx.showToast({ title: '请填写彩头内容', icon: 'none' });
      return;
    }
    const res = await callCloud('checkinService', { action: 'createBet', stake }, { loadingText: '发起彩头掐鱼...' });
    if (res && res.ok) {
      this.closeBetModal();
      wx.showToast({ title: '彩头局已发起！快叫兄弟接招', icon: 'none' });
      this.loadData();
    }
  },

  async handleJoinBet(e) {
    if (!this.ensureBound()) return;
    const betId = e.currentTarget.dataset.betid;
    const res = await callCloud('checkinService', { action: 'joinBet', betId }, { loadingText: '接招参战中...' });
    if (res && res.ok) {
      wx.showToast({ title: '已接招！干就完了', icon: 'success' });
      this.loadData();
    }
  },

  async handleFinishBet(e) {
    const betId = e.currentTarget.dataset.betid;
    const res = await callCloud('checkinService', { action: 'finishBet', betId }, { loadingText: '揭晓胜负...' });
    if (res && res.ok) {
      wx.showModal({
        title: '彩头掐鱼揭晓！',
        content: res.resultSummary || '平局收场，各自免单！',
        showCancel: false
      });
      this.loadData();
    }
  },

  async handleFulfillBet(e) {
    const betId = e.currentTarget.dataset.betid;
    const res = await callCloud('checkinService', { action: 'fulfillBet', betId }, { loadingText: '确认销账...' });
    if (res && res.ok) {
      wx.showToast({ title: '彩头已兑现销账！', icon: 'success' });
      this.loadData();
    }
  },

  handleCancelBet(e) {
    const betId = e.currentTarget.dataset.betid;
    wx.showModal({
      title: '取消该彩头局？',
      content: '确认取消这场彩头掐鱼吗？',
      success: async m => {
        if (!m.confirm) return;
        const res = await callCloud('checkinService', { action: 'cancelBet', betId }, { loadingText: '取消中...' });
        if (res && res.ok) {
          wx.showToast({ title: '已取消', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  copyBetInvite(e) {
    const bet = this.data.bets.find(b => b._id === e.currentTarget.dataset.betid);
    if (!bet) return;
    const text = `【黑坑上岸记 · 彩头掐鱼战书】${bet.creatorName} 发起一局额外掐鱼，彩头：「${bet.stake}」（不影响积分榜）！敢接招的打开小程序「开钓中」点「接招参战」！`;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '战书已复制，快发群里下战书！', icon: 'none' })
    });
  }
});
