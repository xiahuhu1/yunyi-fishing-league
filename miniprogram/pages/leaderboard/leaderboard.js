const app = getApp();
const { callCloud, loadPageCache, savePageCache } = require('../../utils/cloud');
const { getTierInfo, normalizeRule, computeFunBadges, buildLeaderboardReport } = require('../../utils/scoringEngine');
const { drawLeaderboardPoster, savePosterToAlbum } = require('../../utils/poster');

Page({
  data: {
    needInit: false,
    isAdmin: false,
    seasonName: '2027 赛季',
    pointsPerTier: 100,
    matchCount: 0,
    totalWeight: '0.0',
    totalFishCount: 0,
    totalShangAn: 0,
    totalZhanMa: 0,
    standings: [],
    awards: [],
    activeFishingCount: 0,
    activeFishingNames: '',
    showPosterModal: false,
    posterImagePath: '',
    showBindModal: false,
    bindDismissed: false,
    bindPlayers: []
  },

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onLoad() {
    const cached = loadPageCache('leaderboard');
    if (cached) this.setData(cached);
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0, hidden: false });
    }
    this.loadData(false);
  },

  onPullDownRefresh() {
    this.loadData(true).finally(() => wx.stopPullDownRefresh());
  },

  async loadData(forceRefresh = false) {
    let seasonRes = null;
    let checkinRes = null;
    try {
      [, seasonRes, checkinRes] = await Promise.all([
        app.refreshAuth(forceRefresh),
        callCloud('seasonService', { action: 'current' }, { silent: true, forceRefresh }).catch(() => null),
        callCloud('checkinService', { action: 'listToday' }, { silent: true, forceRefresh }).catch(() => null)
      ]);
    } catch (_) {
      // 兜底进入初始化引导
    }

    const user = app.globalData.user;
    const isAdmin = Boolean(user && user.role === 'admin');

    const sessions = (checkinRes && checkinRes.sessions) || [];
    const fishing = sessions.filter(s => s.status === 'fishing');

    if (!seasonRes || !seasonRes.ok) {
      this.setData({
        needInit: true,
        isAdmin,
        activeFishingCount: fishing.length,
        activeFishingNames: fishing.map(s => s.playerName).join('、')
      });
      return;
    }

    const players = app.globalData.players || [];
    const playerMap = {};
    players.forEach(p => { playerMap[p._id] = p; });

    const season = seasonRes.season;
    const activeRule = normalizeRule(season.scoringRule);
    const pointsPerTier = activeRule.pointsPerTier;
    const sortedStandings = [...(season.standings || [])].sort(
      (a, b) =>
        (Number(b.seasonPoints) || 0) - (Number(a.seasonPoints) || 0) ||
        (Number(b.currentTier) || 0) - (Number(a.currentTier) || 0) ||
        (Number(b.totalWeight) || 0) - (Number(a.totalWeight) || 0)
    );
    const rawStandings = sortedStandings.map((item, idx) => {
      const pDoc = playerMap[item.playerId] || {};
      const career = pDoc.careerStats || {};
      const tier = getTierInfo(item.currentTier);
      const nextTier = item.currentTier < 4 ? getTierInfo(item.currentTier + 1).shortName : '已满级';
      const progress = item.currentTier >= 4 ? pointsPerTier : Number((item.seasonPoints % pointsPerTier).toFixed(2));
      const progressPercent = item.currentTier >= 4 ? 100 : Math.min(100, Math.round((progress / pointsPerTier) * 100));
      const rankNum = idx + 1;
      const totalProfit = career.totalProfit !== undefined ? career.totalProfit : (item.totalProfit || 0);
      return {
        ...item,
        avatarUrl: pDoc.avatarUrl || item.avatarUrl || '',
        totalWeight: career.totalWeight !== undefined ? career.totalWeight : (item.totalWeight || 0),
        totalFishCount: career.totalFishCount !== undefined ? career.totalFishCount : (item.totalFishCount || 0),
        matchCount: career.matchCount !== undefined ? career.matchCount : (item.matchCount || 0),
        maxWeight: career.maxWeight !== undefined ? career.maxWeight : (item.maxWeight || 0),
        skunkCount: career.skunkCount !== undefined ? career.skunkCount : (item.skunkCount || 0),
        totalProfit,
        profitText: totalProfit >= 0 ? `+¥${totalProfit}` : `-¥${Math.abs(totalProfit)}`,
        rankNum,
        tierShort: tier.shortName,
        nextTier,
        progress,
        progressPercent,
        remainPoints: item.currentTier < 4 ? Number((pointsPerTier - progress).toFixed(2)) : 0
      };
    });

    const AWARD_META = {
      zhanma: { icon: '⚔️', theme: 'award-rose' },
      shangan: { icon: '👑', theme: 'award-gold' },
      maxw: { icon: '🐟', theme: 'award-blue' },
      atm: { icon: '💰', theme: 'award-green' },
      labor: { icon: '🔥', theme: 'award-indigo' },
      skunk: { icon: '🪂', theme: 'award-slate' }
    };
    const { awards: rawAwards, playerBadges } = computeFunBadges(rawStandings);
    const standingById = {};
    rawStandings.forEach(s => {
      standingById[s.playerId] = s;
    });
    const awards = rawAwards.map(a => {
      const meta = AWARD_META[a.key] || { icon: '🏅', theme: 'award-blue' };
      const st = standingById[a.playerId] || {};
      return {
        ...a,
        icon: meta.icon,
        theme: meta.theme,
        avatarUrl: st.avatarUrl || '',
        avatarText: st.avatarText || String(a.playerName || '').slice(-1),
        avatarColor: st.avatarColor || '#2563eb'
      };
    });
    const standings = rawStandings.map(s => ({
      ...s,
      funBadges: (playerBadges[s.playerId] || []).slice(0, 2)
    }));

    const totalWeight = standings.reduce((s, p) => s + (Number(p.totalWeight) || 0), 0).toFixed(1);
    const totalFishCount = standings.reduce((s, p) => s + (Number(p.totalFishCount) || 0), 0);
    const totalShangAn = standings.reduce((s, p) => s + (Number(p.shangAnCount) || 0), 0);
    const totalZhanMa = standings.reduce((s, p) => s + (Number(p.zhanMaCount) || 0), 0);

    const needBindPrompt = Boolean(user && !user.playerId && players.length > 0 && !this.data.bindDismissed);
    if (needBindPrompt) {
      this.setTabBarHidden(true);
    }

    const viewPatch = {
      needInit: false,
      isAdmin,
      seasonName: season.name,
      pointsPerTier,
      matchCount: seasonRes.matchCount || 0,
      totalWeight,
      totalFishCount,
      totalShangAn,
      totalZhanMa,
      standings,
      awards,
      activeFishingCount: fishing.length,
      activeFishingNames: fishing.map(s => s.playerName).join('、')
    };

    this.setData({
      ...viewPatch,
      bindPlayers: players,
      showBindModal: needBindPrompt
    });
    savePageCache('leaderboard', viewPatch);
  },

  async handleQuickBind(e) {
    const playerId = e.currentTarget.dataset.id;
    const res = await callCloud('authService', { action: 'bindPlayer', playerId }, { loadingText: '绑定身份中...' });
    if (res && res.ok) {
      this.setData({ showBindModal: false, bindDismissed: true });
      this.setTabBarHidden(false);
      wx.showToast({ title: '身份绑定成功！', icon: 'success' });
      this.loadData();
    }
  },

  dismissBindModal() {
    this.setData({ showBindModal: false, bindDismissed: true });
    this.setTabBarHidden(false);
  },

  async handleInitLeague() {
    const res = await callCloud('initLeague', {}, { loadingText: '初始化2027赛季...' });
    if (res && res.ok) {
      wx.showToast({ title: '初始化成功！您已成为首位管理员', icon: 'none', duration: 2500 });
      this.loadData();
    }
  },

  goCheckin() {
    wx.switchTab({ url: '/pages/checkin/checkin' });
  },

  goRecord() {
    wx.navigateTo({ url: '/pages/record/record' });
  },

  copyGroupReport() {
    const text = buildLeaderboardReport({
      seasonName: this.data.seasonName,
      matchCount: this.data.matchCount,
      standings: this.data.standings
    });
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '榜单已复制，可粘贴到微信群', icon: 'none' })
    });
  },

  async handleGeneratePoster() {
    wx.showLoading({ title: '生成战报海报中...', mask: true });
    try {
      const path = await drawLeaderboardPoster(this, 'posterCanvas', {
        seasonName: this.data.seasonName,
        matchCount: this.data.matchCount,
        totalWeight: this.data.totalWeight,
        totalFishCount: this.data.totalFishCount,
        standings: this.data.standings,
        awards: this.data.awards
      });
      wx.hideLoading();
      this.setTabBarHidden(true);
      this.setData({ posterImagePath: path, showPosterModal: true });
    } catch (err) {
      wx.hideLoading();
      console.error('generate poster error:', err);
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    }
  },

  closePosterModal() {
    this.setData({ showPosterModal: false });
    this.setTabBarHidden(false);
  },

  async handleSavePoster() {
    if (!this.data.posterImagePath) return;
    try {
      await savePosterToAlbum(this.data.posterImagePath);
    } catch (_) {
      // handled in helper
    }
  },

  onShareAppMessage() {
    return {
      title: `🎣 黑坑上岸记 · ${this.data.seasonName}积分榜`,
      path: '/pages/leaderboard/leaderboard'
    };
  }
});
