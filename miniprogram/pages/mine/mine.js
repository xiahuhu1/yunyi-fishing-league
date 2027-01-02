const app = getApp();
const { callCloud, loadPageCache, savePageCache } = require('../../utils/cloud');
const { getTierInfo, normalizeRule, computeFunBadges } = require('../../utils/scoringEngine');

Page({
  data: {
    isAdmin: false,
    isSuperAdmin: false,
    seasonName: '2027 赛季',
    pointsPerTier: 100,
    players: [],
    playerNames: [],
    myPlayer: null,
    myPlayerIndex: 0,
    myStats: {},
    myBadges: [],
    pondStats: [],
    recentMatches: [],
    // 微信头像与个人资料编辑弹窗
    showEditModal: false,
    showSwitchPlayerModal: false,
    keyboardHeight: 0,
    editAvatarPreview: '',
    tempAvatarPath: '',
    editName: '',
    editMotto: '',
    editGear: ''
  },

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onLoad() {
    const cached = loadPageCache('mine');
    if (cached) this.setData(cached);
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 4, hidden: Boolean(this.data.showEditModal) });
    }
    this.bindKeyboardListener();
    this.loadData(false);
  },

  onHide() {
    this.unbindKeyboardListener();
  },

  onUnload() {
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

  onPullDownRefresh() {
    this.loadData(true).finally(() => wx.stopPullDownRefresh());
  },

  async loadData(forceRefresh = false) {
    const [, playerRes, seasonRes, matchRes] = await Promise.all([
      app.refreshAuth(forceRefresh),
      callCloud('playerService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('seasonService', { action: 'current' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('matchService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null)
    ]);
    const user = app.globalData.user || {};
    const isAdmin = user.role === 'admin';
    const isSuperAdmin = Boolean(user.isSuperAdmin);

    const players = (playerRes && playerRes.players) || [];
    const playerNames = players.map(p => p.name);
    const season = (seasonRes && seasonRes.season) || null;
    const allMatches = (matchRes && matchRes.matches) || [];
    const activeRule = normalizeRule(season && season.scoringRule);
    const pointsPerTier = activeRule.pointsPerTier;

    const myPlayerIndex = Math.max(0, players.findIndex(p => p._id === user.playerId));
    const myPlayer = players.find(p => p._id === user.playerId) || null;

    if (!myPlayer) {
      this.setData({
        isAdmin,
        isSuperAdmin,
        seasonName: (season && season.name) || '2027 赛季',
        pointsPerTier,
        players,
        playerNames,
        myPlayer: null,
        myStats: {},
        myBadges: [],
        pondStats: [],
        recentMatches: []
      });
      return;
    }

    const standings = (season && season.standings) || [];
    const hasAnyMatch = standings.some(s => (Number(s.matchCount) || 0) > 0 || (Number(s.seasonPoints) || 0) > 0);
    const st = standings.find(s => s.playerId === myPlayer._id) || {};
    let rankNum = 0;
    if (hasAnyMatch) {
      const myPts = Number(st.seasonPoints) || 0;
      const myTier = Number(st.currentTier) || 0;
      const myW = Number(st.totalWeight) || 0;
      const betterCount = standings.filter(s => {
        const pts = Number(s.seasonPoints) || 0;
        const tier = Number(s.currentTier) || 0;
        const w = Number(s.totalWeight) || 0;
        if (pts !== myPts) return pts > myPts;
        if (tier !== myTier) return tier > myTier;
        return w > myW;
      }).length;
      rankNum = betterCount + 1;
    }
    const career = myPlayer.careerStats || {};

    const currentTier = Number(myPlayer.currentTier || st.currentTier || 0);
    const tierInfo = getTierInfo(currentTier);
    const nextTier = currentTier < 4 ? getTierInfo(currentTier + 1).shortName : '已满级';
    const seasonPoints = Number(st.seasonPoints || 0);
    const progress = currentTier >= 4 ? pointsPerTier : Number((seasonPoints % pointsPerTier).toFixed(2));
    const progressPercent = currentTier >= 4 ? 100 : Math.min(100, Math.round((progress / pointsPerTier) * 100));
    const remainPoints = currentTier < 4 ? Number((pointsPerTier - progress).toFixed(2)) : 0;

    const matchCount = career.matchCount !== undefined ? career.matchCount : (st.matchCount || 0);
    const totalWeight = Number(career.totalWeight !== undefined ? career.totalWeight : (st.totalWeight || 0));
    const totalFishCount = career.totalFishCount !== undefined ? career.totalFishCount : (st.totalFishCount || 0);
    const maxWeight = Number(career.maxWeight !== undefined ? career.maxWeight : (st.maxWeight || 0));
    const shangAnCount = career.shangAnCount !== undefined ? career.shangAnCount : (st.shangAnCount || 0);
    const zhanMaCount = career.zhanMaCount !== undefined ? career.zhanMaCount : (st.zhanMaCount || 0);
    const skunkCount = career.skunkCount !== undefined ? career.skunkCount : (st.skunkCount || 0);
    const totalFee = Number(career.totalFee !== undefined ? career.totalFee : (st.totalFee || 0));
    const totalReturnAmount = Number(career.totalReturnAmount !== undefined ? career.totalReturnAmount : (st.totalReturnAmount || 0));
    const totalProfit = Number(career.totalProfit !== undefined ? career.totalProfit : (st.totalProfit || 0));

    const avgWeight = matchCount > 0 ? (totalWeight / matchCount).toFixed(1) : '0.0';
    const shangAnRateText = matchCount > 0 ? `${Math.round((shangAnCount / matchCount) * 100)}%` : '0%';
    const avgProfit = matchCount > 0 ? Number((totalProfit / matchCount).toFixed(1)) : 0;

    // 趣味荣誉勋章
    const { playerBadges } = computeFunBadges(
      standings.map(item => {
        const pDoc = players.find(p => p._id === item.playerId) || {};
        const c = pDoc.careerStats || {};
        return {
          ...item,
          totalWeight: c.totalWeight !== undefined ? c.totalWeight : (item.totalWeight || 0),
          matchCount: c.matchCount !== undefined ? c.matchCount : (item.matchCount || 0),
          maxWeight: c.maxWeight !== undefined ? c.maxWeight : (item.maxWeight || 0),
          skunkCount: c.skunkCount !== undefined ? c.skunkCount : (item.skunkCount || 0),
          totalProfit: c.totalProfit !== undefined ? c.totalProfit : (item.totalProfit || 0)
        };
      })
    );
    const myBadges = playerBadges[myPlayer._id] || [];

    // 聚合本人参赛记录与常去钓场统计
    const pondMap = {};
    const recentMatches = [];
    for (const m of allMatches) {
      const myEntry = (m.entries || []).find(e => e.playerId === myPlayer._id);
      if (!myEntry) continue;

      const pVal = Number(myEntry.profit || 0);
      if (recentMatches.length < 10) {
        recentMatches.push({
          _id: m._id,
          matchDate: m.matchDate,
          pondName: m.pondName || '黑坑钓场',
          packageName: m.packageName || '',
          myEntry,
          profitText: pVal >= 0 ? `+¥${pVal}` : `-¥${Math.abs(pVal)}`
        });
      }

      const pName = m.pondName || '黑坑钓场';
      if (!pondMap[pName]) {
        pondMap[pName] = { pondName: pName, count: 0, totalWeight: 0, shangAnCount: 0, totalProfit: 0 };
      }
      pondMap[pName].count += 1;
      pondMap[pName].totalWeight = Number((pondMap[pName].totalWeight + (Number(myEntry.weight) || 0)).toFixed(1));
      if (myEntry.isShangAn) pondMap[pName].shangAnCount += 1;
      pondMap[pName].totalProfit = Number((pondMap[pName].totalProfit + pVal).toFixed(1));
    }

    const pondStats = Object.values(pondMap)
      .sort((a, b) => b.count - a.count || b.totalWeight - a.totalWeight)
      .map(item => ({
        ...item,
        avgWeight: (item.totalWeight / item.count).toFixed(1),
        profitText: item.totalProfit >= 0 ? `+¥${item.totalProfit}` : `-¥${Math.abs(item.totalProfit)}`
      }));

    const viewPatch = {
      isAdmin,
      isSuperAdmin,
      seasonName: (season && season.name) || '2027 赛季',
      pointsPerTier,
      players,
      playerNames,
      myPlayer,
      myPlayerIndex,
      myBadges,
      pondStats,
      recentMatches,
      myStats: {
        rankNum,
        seasonPoints,
        tierShort: tierInfo.shortName,
        tierFullName: tierInfo.fullName,
        nextTier,
        progress,
        progressPercent,
        remainPoints,
        matchCount,
        totalWeight,
        totalFishCount,
        maxWeight,
        avgWeight,
        shangAnCount,
        shangAnRateText,
        zhanMaCount,
        firstPlaceCount: st.firstPlaceCount || 0,
        skunkCount,
        totalFee,
        totalReturnAmount,
        totalProfit,
        profitText: totalProfit >= 0 ? `+¥${totalProfit}` : `-¥${Math.abs(totalProfit)}`,
        avgProfit,
        avgProfitText: avgProfit >= 0 ? `+¥${avgProfit}` : `-¥${Math.abs(avgProfit)}`
      }
    };
    this.setData(viewPatch);
    savePageCache('mine', viewPatch);
  },

  async bindSelfPlayer(e) {
    const playerId = e.currentTarget.dataset.id;
    const res = await callCloud('authService', { action: 'bindPlayer', playerId }, { loadingText: '绑定身份中...' });
    if (res && res.ok) {
      wx.showToast({ title: '已绑定本人选手身份', icon: 'success' });
      this.loadData();
    }
  },

  openSwitchPlayerModal() {
    this.setTabBarHidden(true);
    this.setData({ showSwitchPlayerModal: true });
  },

  closeSwitchPlayerModal() {
    this.setData({ showSwitchPlayerModal: false });
    this.setTabBarHidden(false);
  },

  async onPickSwitchPlayer(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const target = this.data.players[idx];
    this.closeSwitchPlayerModal();
    if (!target || (this.data.myPlayer && target._id === this.data.myPlayer._id)) return;
    const res = await callCloud('authService', { action: 'bindPlayer', playerId: target._id }, { loadingText: '切换绑定中...' });
    if (res && res.ok) {
      wx.showToast({ title: `已切换为「${target.name}」`, icon: 'success' });
      this.loadData();
    }
  },

  handleClaimAdmin() {
    wx.showModal({
      title: '管理员身份验证',
      editable: true,
      placeholderText: '请输入管理员口令',
      success: async res => {
        if (!res.confirm) return;
        const claim = await callCloud(
          'authService',
          { action: 'claimAdmin', adminCode: res.content },
          { loadingText: '验证口令中...' }
        );
        if (claim && claim.ok) {
          wx.showToast({ title: '已切换为管理员权限', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  goRecord() {
    wx.navigateTo({ url: '/pages/record/record' });
  },

  openEditModal() {
    const p = this.data.myPlayer;
    if (!p) return;
    this.setTabBarHidden(true);
    this.setData({
      showEditModal: true,
      editAvatarPreview: p.avatarUrl || '',
      tempAvatarPath: '',
      editName: p.name || '',
      editMotto: p.motto || '',
      editGear: p.gear || ''
    });
  },

  closeEditModal() {
    this.setData({ showEditModal: false, tempAvatarPath: '', keyboardHeight: 0 });
    this.setTabBarHidden(false);
  },

  onChooseAvatar(e) {
    const avatarUrl = e && e.detail && e.detail.avatarUrl;
    if (!avatarUrl) return;
    this.setTabBarHidden(true);
    this.setData({
      editAvatarPreview: avatarUrl,
      tempAvatarPath: avatarUrl
    });
  },

  onEditNameInput(e) {
    this.setData({ editName: e.detail.value });
  },

  onEditNameBlur(e) {
    this.setData({ editName: e.detail.value, keyboardHeight: 0 });
  },

  onEditFieldInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ [key]: e.detail.value });
  },

  async saveSelfProfile() {
    const { myPlayer, tempAvatarPath, editAvatarPreview, editName, editMotto, editGear } = this.data;
    if (!myPlayer) return;
    const cleanName = String(editName || '').trim();
    if (!cleanName) {
      wx.showToast({ title: '请输入选手昵称', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '保存个人资料中...', mask: true });
    try {
      let finalAvatarUrl = editAvatarPreview || '';
      let avatarBase64 = '';
      if (tempAvatarPath) {
        try {
          const up = await wx.cloud.uploadFile({
            cloudPath: `avatars/${myPlayer._id}_${Date.now()}.jpg`,
            filePath: tempAvatarPath
          });
          finalAvatarUrl = up.fileID;
        } catch (upErr) {
          console.warn('client uploadFile failed, fallback to cloud base64 upload:', upErr);
          const fs = wx.getFileSystemManager();
          avatarBase64 = fs.readFileSync(tempAvatarPath, 'base64');
          finalAvatarUrl = '';
        }
      }

      const payload = {
        name: cleanName,
        motto: String(editMotto || '').trim(),
        gear: String(editGear || '').trim()
      };
      if (avatarBase64) {
        payload.avatarBase64 = avatarBase64;
      } else {
        payload.avatarUrl = finalAvatarUrl;
      }

      const res = await callCloud(
        'playerService',
        {
          action: 'updateSelfProfile',
          data: payload
        },
        { silent: true }
      );
      wx.hideLoading();
      if (res && res.ok) {
        this.setData({ showEditModal: false, tempAvatarPath: '' });
        this.setTabBarHidden(false);
        wx.showToast({ title: '个人资料已更新', icon: 'success' });
        this.loadData();
      } else if (res && String(res.message || '').includes('未知操作')) {
        wx.showModal({
          title: '请先上传 playerService 云函数',
          content: '请在微信开发者工具左侧右键 cloudfunctions/playerService →「上传并部署：云端安装依赖」，部署后再保存。',
          showCancel: false
        });
      } else {
        wx.showModal({
          title: '保存失败',
          content: (res && res.message) || '云端保存失败，请确认已上传最新 playerService 云函数。',
          showCancel: false
        });
      }
    } catch (err) {
      wx.hideLoading();
      console.error('saveSelfProfile error:', err);
      const detail = (err && (err.errMsg || err.message)) || '未知错误';
      wx.showModal({
        title: '头像上传或保存失败',
        content: String(detail),
        showCancel: false
      });
    }
  }
});
