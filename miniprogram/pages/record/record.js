const app = getApp();
const { callCloud, getTodayStr } = require('../../utils/cloud');
const {
  getTierInfo,
  DEFAULT_SCORING_RULE,
  normalizeRule,
  calculateShangAnLine,
  evaluateShangAn,
  scoreMatch,
  buildMatchReport
} = require('../../utils/scoringEngine');

Page({
  data: {
    matchDate: '',
    activeRule: DEFAULT_SCORING_RULE,
    ponds: [],
    selectedPondIndex: 0,
    selectedPkgIndex: 0,
    currentPond: null,
    currentPkg: null,
    durationHours: '5',
    fee: '120',
    shangAnLineText: '--',
    remark: '',
    players: [],
    selectedPlayerIds: [],
    entryRows: [],
    previewScored: [],
    receiptFileIds: []
  },

  onLoad() {
    this.setData({ matchDate: getTodayStr() });
    this.initForm();
  },

  async initForm() {
    await app.refreshAuth();
    const user = app.globalData.user || {};
    if (user.role !== 'admin') {
      wx.showModal({
        title: '仅管理员可登记比赛',
        content: '普通选手请在「开钓中」点击本人「收竿报重」提交成绩，由管理员核对结算。',
        showCancel: false,
        success: () => wx.navigateBack()
      });
      return;
    }

    const [pondRes, playerRes, seasonRes] = await Promise.all([
      callCloud('pondService', { action: 'list' }, { silent: true }),
      callCloud('playerService', { action: 'list' }, { silent: true }),
      callCloud('seasonService', { action: 'current' }, { silent: true }).catch(() => null)
    ]);

    const activeRule = normalizeRule(seasonRes && seasonRes.season && seasonRes.season.scoringRule);
    const ponds = (pondRes && pondRes.ponds) || [];
    const players = (playerRes && playerRes.players) || [];
    const pending = app.globalData.pendingImportData;
    app.globalData.pendingImportData = null;

    let pondIdx = 0;
    let pkgIdx = 0;
    let selectedIds = players.slice(0, 4).map(p => p._id);
    const weightMap = {};
    const fishCountMap = {};

    if (pending) {
      const foundPondIdx = ponds.findIndex(p => p._id === pending.pondId);
      if (foundPondIdx >= 0) {
        pondIdx = foundPondIdx;
        const foundPkgIdx = (ponds[pondIdx].packages || []).findIndex(k => k.id === pending.packageId);
        if (foundPkgIdx >= 0) pkgIdx = foundPkgIdx;
      }
      if (Array.isArray(pending.sessions) && pending.sessions.length > 0) {
        selectedIds = [...new Set(pending.sessions.map(s => s.playerId))];
        pending.sessions.forEach(s => {
          if (s.reportedWeight !== null && s.reportedWeight !== undefined) {
            weightMap[s.playerId] = String(s.reportedWeight);
          }
          if (s.reportedFishCount !== null && s.reportedFishCount !== undefined) {
            fishCountMap[s.playerId] = String(s.reportedFishCount);
          }
        });
      }
    }

    const currentPond = ponds[pondIdx] || null;
    const currentPkg = currentPond && (currentPond.packages || [])[pkgIdx] ? currentPond.packages[pkgIdx] : null;
    const fee = currentPkg ? String(currentPkg.fee) : '120';
    const durationHours = currentPkg ? String(currentPkg.durationHours) : '5';

    const entryRows = players.map(p => ({
      playerId: p._id,
      name: p.name,
      avatarText: p.avatarText || p.name.slice(-1),
      avatarColor: p.avatarColor || '#2563eb',
      avatarUrl: p.avatarUrl || '',
      currentTier: p.currentTier || 0,
      tierShort: getTierInfo(p.currentTier || 0).shortName,
      selected: selectedIds.includes(p._id),
      weight: weightMap[p._id] || '',
      fishCount: fishCountMap[p._id] || '',
      manualShangAn: null
    }));

    this.setData({
      activeRule,
      ponds,
      players,
      selectedPondIndex: pondIdx,
      selectedPkgIndex: pkgIdx,
      currentPond,
      currentPkg,
      fee,
      durationHours,
      entryRows
    });
    this.recalcPreview();
  },

  onDateChange(e) {
    this.setData({ matchDate: e.detail.value });
  },

  selectPond(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const pond = this.data.ponds[idx];
    const pkg = (pond.packages || [])[0] || null;
    this.setData({
      selectedPondIndex: idx,
      selectedPkgIndex: 0,
      currentPond: pond,
      currentPkg: pkg,
      fee: pkg ? String(pkg.fee) : this.data.fee,
      durationHours: pkg ? String(pkg.durationHours) : this.data.durationHours
    });
    this.recalcPreview();
  },

  selectPkg(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const pkg = (this.data.currentPond.packages || [])[idx];
    this.setData({
      selectedPkgIndex: idx,
      currentPkg: pkg,
      fee: String(pkg.fee),
      durationHours: String(pkg.durationHours)
    });
    this.recalcPreview();
  },

  onDurationInput(e) {
    this.setData({ durationHours: e.detail.value });
  },

  onFeeInput(e) {
    this.setData({ fee: e.detail.value });
    this.recalcPreview();
  },

  onRemarkInput(e) {
    this.setData({ remark: e.detail.value });
  },

  togglePlayer(e) {
    const id = e.currentTarget.dataset.id;
    const rows = this.data.entryRows.map(r => (r.playerId === id ? { ...r, selected: !r.selected } : r));
    if (!rows.some(r => r.selected)) {
      wx.showToast({ title: '至少保留 1 位参赛选手', icon: 'none' });
      return;
    }
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  onWeightInput(e) {
    const id = e.currentTarget.dataset.id;
    const val = e.detail.value;
    const rows = this.data.entryRows.map(r =>
      r.playerId === id ? { ...r, weight: val, manualShangAn: null } : r
    );
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  onFishCountInput(e) {
    const id = e.currentTarget.dataset.id;
    const val = e.detail.value;
    const rows = this.data.entryRows.map(r => (r.playerId === id ? { ...r, fishCount: val } : r));
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  toggleManualShangAn(e) {
    const id = e.currentTarget.dataset.id;
    const rows = this.data.entryRows.map(r => {
      if (r.playerId !== id) return r;
      return { ...r, manualShangAn: !r.computedShangAn };
    });
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  recalcPreview() {
    const { currentPkg, fee, entryRows, activeRule } = this.data;
    const numFee = parseFloat(fee) || 0;
    const line = calculateShangAnLine(numFee, currentPkg);
    const shangAnLineText = line === null ? '无法仅靠回鱼回本' : `≥ ${line} 斤`;

    const stateMap = {};
    const enrichedRows = entryRows.map(r => {
      stateMap[r.playerId] = { name: r.name, currentTier: r.currentTier };
      const evalRes = evaluateShangAn({
        weight: parseFloat(r.weight) || 0,
        fee: numFee,
        pkg: currentPkg,
        manualShangAn: r.manualShangAn
      });
      return {
        ...r,
        returnAmount: evalRes.returnAmount,
        appliedRate: evalRes.appliedRate,
        profit: evalRes.profit,
        profitAbs: Math.abs(evalRes.profit),
        computedShangAn: evalRes.isShangAn
      };
    });

    const numDuration = parseFloat(this.data.durationHours) || 4;
    const activeEntries = enrichedRows
      .filter(r => r.selected)
      .map(r => ({
        playerId: r.playerId,
        durationHours: numDuration,
        weight: parseFloat(r.weight) || 0,
        fishCount: parseInt(r.fishCount, 10) || 0,
        fee: numFee,
        returnAmount: r.returnAmount,
        profit: r.profit,
        isShangAn: r.computedShangAn
      }));

    const previewScored = scoreMatch(activeEntries, stateMap, activeRule, { defaultDurationHours: numDuration }).map(item => ({
      ...item,
      zhanMaTargetText: (item.zhanMaTargets || []).join('、')
    }));

    this.setData({
      shangAnLineText,
      entryRows: enrichedRows,
      previewScored
    });
  },

  async handleOCRReceipt() {
    try {
      const choose = await wx.chooseMedia({ count: 1, mediaType: ['image'] });
      const filePath = choose.tempFiles[0].tempFilePath;
      wx.showLoading({ title: '上传并AI识图中...' });
      const up = await wx.cloud.uploadFile({
        cloudPath: `receipts/${Date.now()}_ocr.jpg`,
        filePath
      });
      const res = await callCloud('ocrReceipt', { fileID: up.fileID, mode: 'receipt' }, { silent: true });
      wx.hideLoading();
      if (res && res.ok && res.data) {
        const d = res.data;
        if (d.fee) this.setData({ fee: String(d.fee) });
        if (d.date) this.setData({ matchDate: d.date });
        this.setData({ receiptFileIds: [...this.data.receiptFileIds, up.fileID] });
        wx.showToast({ title: `AI识别完成：重量${d.weight || 0}斤`, icon: 'none', duration: 2500 });
        this.recalcPreview();
      } else {
        wx.showModal({
          title: 'AI 识图提示',
          content: (res && res.message) || '未能自动解析截图，可直接手动录入重量。',
          showCancel: false
        });
      }
    } catch (_) {
      wx.hideLoading();
    }
  },

  async submitMatch() {
    const { matchDate, currentPond, currentPkg, durationHours, fee, remark, previewScored, receiptFileIds } = this.data;
    if (previewScored.length === 0) {
      wx.showToast({ title: '请至少选择 1 位参赛选手', icon: 'none' });
      return;
    }

    const payload = {
      seasonId: `season_${matchDate.slice(0, 4)}`,
      matchDate,
      pondId: currentPond ? currentPond._id : '',
      pondName: currentPond ? currentPond.name : '黑坑钓场',
      packageId: currentPkg ? currentPkg.id : '',
      packageName: currentPkg ? currentPkg.name : '',
      durationHours: parseFloat(durationHours) || 4,
      fee: parseFloat(fee) || 0,
      tiersText: currentPkg ? currentPkg.tiersText : '',
      remark,
      receiptFileIds,
      entries: previewScored.map(e => ({
        playerId: e.playerId,
        pondId: currentPond ? currentPond._id : '',
        pondName: currentPond ? currentPond.name : '黑坑钓场',
        packageId: currentPkg ? currentPkg.id : '',
        packageName: currentPkg ? currentPkg.name : '',
        durationHours: parseFloat(durationHours) || 4,
        weight: e.weight,
        weightPerHour: e.weightPerHour,
        fishCount: e.fishCount || 0,
        fee: e.fee,
        returnAmount: e.returnAmount,
        profit: e.profit,
        isShangAn: e.isShangAn
      }))
    };

    const res = await callCloud('matchService', { action: 'create', data: payload }, { loadingText: '结算并更新积分榜...' });
    if (res && res.ok) {
      const reportText = buildMatchReport({ ...payload, entries: previewScored });
      wx.showModal({
        title: '🎉 本场结算完成！',
        content: '积分榜与段位进度已自动更新。是否立即复制微信群单场战报？',
        confirmText: '复制战报',
        cancelText: '返回榜单',
        success: modalRes => {
          if (modalRes.confirm) {
            wx.setClipboardData({ data: reportText });
          }
          wx.switchTab({ url: '/pages/leaderboard/leaderboard' });
        }
      });
    }
  }
});
