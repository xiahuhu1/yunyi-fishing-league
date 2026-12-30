const app = getApp();
const { callCloud, formatElapsed } = require('../../utils/cloud');
const { evaluateShangAn } = require('../../utils/scoringEngine');

Page({
  data: {
    isAdmin: false,
    myPlayerId: '',
    myPlayerName: '',
    rooms: [],
    activeCount: 0,
    ponds: [],
    selectedPondIndex: 0,
    selectedPkgIndex: 0,
    currentPond: null,
    currentPkg: null,
    // 报重弹窗
    showReportModal: false,
    reportingRoomId: '',
    reportWeight: '',
    reportFishCount: '',
    reportPreviewText: '',
    reportReceiptFileId: ''
  },

  timer: null,

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1, hidden: false });
    }
    this.loadData();
    this.startTicker();
  },

  onHide() {
    this.stopTicker();
  },

  onUnload() {
    this.stopTicker();
  },

  startTicker() {
    this.stopTicker();
    this.timer = setInterval(() => {
      const hasFishing = this.data.rooms.some(
        r => r.status === 'open' && (r.participants || []).some(p => p.status === 'fishing')
      );
      if (!hasFishing) return;
      this.setData({ rooms: this.decorateRooms(this.data.rooms) });
    }, 1000);
  },

  stopTicker() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  decorateRooms(rawRooms) {
    const now = Date.now();
    const myId = this.data.myPlayerId;
    return rawRooms.map(r => {
      const plannedMs = (Number(r.plannedHours) || 4) * 3600 * 1000;
      const participants = (r.participants || []).map(p => {
        const end = p.status === 'fishing' ? now : (p.endTime || now);
        const elapsedMs = Math.max(0, end - p.startTime);
        const pct = Math.min(100, Math.round((elapsedMs / plannedMs) * 100));
        return {
          ...p,
          elapsedText: formatElapsed(elapsedMs),
          pct
        };
      });
      const joined = Boolean(myId && participants.some(p => p.playerId === myId));
      const myPart = participants.find(p => p.playerId === myId) || null;
      const allReported = participants.length > 0 && participants.every(p => p.status === 'reported');
      const confirmedCount = participants.filter(p => p.confirmed).length;

      return {
        ...r,
        shortPkgName: String(r.packageName || '').replace('【随到随钓】', ''),
        participants,
        joined,
        myPart,
        allReported,
        confirmedCount,
        totalCount: participants.length
      };
    });
  },

  async loadData() {
    await app.refreshAuth();
    const user = app.globalData.user || {};
    const players = app.globalData.players || [];
    const me = players.find(p => p._id === user.playerId);

    const [checkinRes, pondRes] = await Promise.all([
      callCloud('checkinService', { action: 'listToday' }, { silent: true }).catch(() => null),
      callCloud('pondService', { action: 'list' }, { silent: true }).catch(() => null)
    ]);

    const ponds = (pondRes && pondRes.ponds) || [];
    const pondIdx = Math.min(this.data.selectedPondIndex, Math.max(0, ponds.length - 1));
    const currentPond = ponds[pondIdx] || null;
    const pkgs = (currentPond && currentPond.packages) || [];
    const pkgIdx = Math.min(this.data.selectedPkgIndex, Math.max(0, pkgs.length - 1));
    const currentPkg = pkgs[pkgIdx] || null;

    this.setData({
      isAdmin: user.role === 'admin',
      myPlayerId: user.playerId || '',
      myPlayerName: me ? me.name : ''
    });

    const rooms = this.decorateRooms((checkinRes && checkinRes.rooms) || []);
    const activeCount = (checkinRes && checkinRes.sessions ? checkinRes.sessions.length : 0);

    this.setData({
      rooms,
      activeCount,
      ponds,
      selectedPondIndex: pondIdx,
      selectedPkgIndex: pkgIdx,
      currentPond,
      currentPkg
    });
  },

  selectPond(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const pond = this.data.ponds[idx];
    this.setData({
      selectedPondIndex: idx,
      selectedPkgIndex: 0,
      currentPond: pond,
      currentPkg: (pond.packages || [])[0] || null
    });
  },

  selectPkg(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const pkg = (this.data.currentPond.packages || [])[idx];
    this.setData({ selectedPkgIndex: idx, currentPkg: pkg });
  },

  ensureBound() {
    if (!this.data.myPlayerId) {
      wx.showModal({
        title: '请先绑定本人身份',
        content: '为了防作弊，发起或加入掐鱼局前必须先绑定您自己的选手身份。是否前往「档案」页绑定？',
        success: res => {
          if (res.confirm) wx.switchTab({ url: '/pages/profile/profile' });
        }
      });
      return false;
    }
    return true;
  },

  async handleCreateRoom() {
    if (!this.ensureBound()) return;
    if (!this.data.currentPond || !this.data.currentPkg) {
      wx.showToast({ title: '请先选择钓场与套餐', icon: 'none' });
      return;
    }
    const res = await callCloud(
      'checkinService',
      {
        action: 'createRoom',
        pondId: this.data.currentPond._id,
        packageId: this.data.currentPkg.id
      },
      { loadingText: '正在发起掐鱼局...' }
    );
    if (res && res.ok) {
      wx.showToast({ title: '已开局并开始计时！兄弟们可直接加入', icon: 'none', duration: 2400 });
      this.loadData();
    }
  },

  async handleJoinRoom(e) {
    if (!this.ensureBound()) return;
    const roomId = e.currentTarget.dataset.roomid;
    const res = await callCloud(
      'checkinService',
      { action: 'joinRoom', roomId },
      { loadingText: '加入本场掐鱼...' }
    );
    if (res && res.ok) {
      wx.showToast({ title: '已加入本局并开始计时！', icon: 'success' });
      this.loadData();
    }
  },

  openSelfReport(e) {
    const roomId = e.currentTarget.dataset.roomid;
    const room = this.data.rooms.find(r => r._id === roomId);
    if (!room || !room.myPart) return;
    const wStr = room.myPart.weight !== null && room.myPart.weight !== undefined ? String(room.myPart.weight) : '';
    const fStr = room.myPart.fishCount ? String(room.myPart.fishCount) : '';
    this.setTabBarHidden(true);
    this.setData({
      showReportModal: true,
      reportingRoomId: roomId,
      reportWeight: wStr,
      reportFishCount: fStr,
      reportReceiptFileId: room.myPart.receiptFileId || ''
    });
    this.updateReportPreview(wStr, room);
  },

  closeSelfReport() {
    this.setData({ showReportModal: false });
    this.setTabBarHidden(false);
  },

  onReportWeightInput(e) {
    const val = e.detail.value;
    const room = this.data.rooms.find(r => r._id === this.data.reportingRoomId);
    this.setData({ reportWeight: val });
    this.updateReportPreview(val, room);
  },

  onReportFishCountInput(e) {
    this.setData({ reportFishCount: e.detail.value });
  },

  updateReportPreview(val, room) {
    if (!room || !room.pkgSnapshot) return;
    const w = parseFloat(val) || 0;
    const res = evaluateShangAn({ weight: w, fee: room.fee, pkg: room.pkgSnapshot });
    this.setData({
      reportPreviewText: `命中 ${res.appliedRate}元/斤 ➔ 预计回鱼 ¥${res.returnAmount}（${res.isShangAn ? '已达上岸线 +2分' : '未达上岸线'}）`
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
    const res = await callCloud(
      'checkinService',
      {
        action: 'reportInRoom',
        roomId: this.data.reportingRoomId,
        weight: w,
        fishCount: parseInt(this.data.reportFishCount, 10) || 0,
        receiptFileId: this.data.reportReceiptFileId
      },
      { loadingText: '提交本人成绩...' }
    );
    if (res && res.ok) {
      this.setData({ showReportModal: false });
      this.setTabBarHidden(false);
      if (res.autoSettled) {
        wx.showModal({
          title: '单人出勤已自动入榜！',
          content: '积分（保底1分 + 上岸分）、总重量、总尾数与出勤日历已自动更新。',
          confirmText: '去看积分榜',
          cancelText: '留在当前页',
          success: m => {
            if (m.confirm) wx.switchTab({ url: '/pages/leaderboard/leaderboard' });
            else this.loadData();
          }
        });
      } else {
        wx.showToast({ title: '已报重！全员报完后互相确认即自动入榜', icon: 'none', duration: 2500 });
        this.loadData();
      }
    }
  },

  async handleConfirmRoom(e) {
    const roomId = e.currentTarget.dataset.roomid;
    const res = await callCloud(
      'checkinService',
      { action: 'confirmInRoom', roomId },
      { loadingText: '确认并核验结算...' }
    );
    if (res && res.ok) {
      if (res.autoSettled) {
        wx.showModal({
          title: '本场掐鱼已自动结算入榜！',
          content: '全员已互认成绩无误，积分榜、出勤日历、盈亏账本与宿敌战绩均已自动更新。',
          confirmText: '去看积分榜',
          cancelText: '留在当前页',
          success: m => {
            if (m.confirm) wx.switchTab({ url: '/pages/leaderboard/leaderboard' });
            else this.loadData();
          }
        });
      } else {
        wx.showToast({ title: '您已确认，等待其他同局钓友确认', icon: 'none', duration: 2400 });
        this.loadData();
      }
    }
  },

  handleCancelRoom(e) {
    const roomId = e.currentTarget.dataset.roomid;
    wx.showModal({
      title: '取消该掐鱼局？',
      content: '仅可取消尚未结算的房间，确认取消吗？',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud('checkinService', { action: 'cancelRoom', roomId }, { loadingText: '取消中...' });
        if (r && r.ok) {
          wx.showToast({ title: '已取消本局', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  copyInviteText(e) {
    const roomId = e.currentTarget.dataset.roomid;
    const room = this.data.rooms.find(r => r._id === roomId);
    if (!room) return;
    const text = `【黑坑上岸记 · 掐鱼邀战】${room.creatorName} 已在「${room.pondName}」开竿（${room.shortPkgName} · ¥${room.fee}/${room.plannedHours}h），快打开小程序「开钓中」点「加入本场掐鱼」一起开干！`;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '邀战文案已复制，快粘贴到微信群！', icon: 'none', duration: 2400 })
    });
  },

  onShareAppMessage() {
    return {
      title: `快来加入「黑坑上岸记」掐鱼对决！`,
      path: '/pages/checkin/checkin'
    };
  }
});
