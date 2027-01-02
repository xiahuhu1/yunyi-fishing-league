const app = getApp();
const { callCloud, loadPageCache, savePageCache } = require('../../utils/cloud');
const {
  getTierInfo,
  computeHeadToHead,
  DEFAULT_SCORING_RULE,
  normalizeRule,
  buildRuleClauses,
  parsePondImportText
} = require('../../utils/scoringEngine');

Page({
  data: {
    subTab: 'ponds', // 'ponds' | 'players' | 'rules'
    isAdmin: false,
    isSuperAdmin: false,
    myPlayerId: '',
    myPlayerName: '未绑定',
    geofenceEnabled: false,
    ponds: [],
    players: [],
    playerNames: [],
    allMatches: [],
    h2hIndexA: 0,
    h2hIndexB: 1,
    h2hStats: null,
    showH2HPickerModal: false,
    h2hPickerSide: 'A',
    // 弹窗状态
    showPlayerModal: false,
    editingPlayerId: '',
    pmName: '',
    pmAvatar: '',
    pmTierIndex: 0,
    pmMotto: '',
    pmGear: '',
    tierOptions: ['无段位', '三级大师', '二级大师', '一级大师', '特级大师'],

    showPkgModal: false,
    targetPondId: '',
    editingPkgId: '',
    pkName: '',
    pkHours: '5',
    pkFee: '120',
    pkTiersText: '小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元',

    showImportModal: false,
    keyboardHeight: 0,
    importText: '',
    importPondOptions: [],
    importTargetIndex: 0,
    importReplacePackages: true,
    importUpdateNotice: true,
    importPreview: null,

    // 钓场公告与基础信息详情/编辑弹窗
    showPondNoticeModal: false,
    noticePondId: '',
    noticePondName: '',
    noticeDistrict: '',
    noticeOpenHours: '',
    noticePhone: '',
    noticeContent: '',
    epName: '',
    epDistrict: '',
    epOpenHours: '',
    epPhone: '',
    noticeDraft: '',
    editingNotice: false,

    // 赛制规则管理
    activeRuleId: DEFAULT_SCORING_RULE.id,
    ruleList: [],
    showRuleModal: false,
    editingRuleId: '',
    editingRuleIsActive: false,
    rmName: '',
    rmSoloPoints: '1',
    rmRankBasePoints: '1',
    rmRankStepPoints: '1',
    rmShangAnBonus: '2',
    rmZhanMaBonus: '2',
    rmZhanMaStackable: false,
    rmPointsPerTier: '100',
    rmExtraNote: '',
    rmSetActive: true
  },

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onLoad() {
    const cached = loadPageCache('profile');
    if (cached) {
      this.setData(cached);
      this.recalcH2H();
    }
  },

  onShow() {
    const anyModalOpen = Boolean(
      this.data.showPlayerModal ||
      this.data.showPkgModal ||
      this.data.showImportModal ||
      this.data.showPondNoticeModal ||
      this.data.showRuleModal
    );
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3, hidden: anyModalOpen });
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

  onPullDownRefresh() {
    this.loadData(true).finally(() => wx.stopPullDownRefresh());
  },

  async loadData(forceRefresh = false) {
    const wasAdmin = Boolean(app.globalData.user && app.globalData.user.role === 'admin');
    const [, pondRes, playerRes, seasonRes, matchRes, settingsRes, initialBoundRes] = await Promise.all([
      app.refreshAuth(forceRefresh),
      callCloud('pondService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('playerService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('seasonService', { action: 'current' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('matchService', { action: 'list' }, { silent: true, forceRefresh }).catch(() => null),
      callCloud('checkinService', { action: 'getSettings' }, { silent: true, forceRefresh }).catch(() => null),
      wasAdmin ? callCloud('authService', { action: 'listBoundUsers' }, { silent: true, forceRefresh }).catch(() => null) : Promise.resolve(null)
    ]);

    const user = app.globalData.user || {};
    const isAdmin = user.role === 'admin';
    const boundRes = initialBoundRes || (isAdmin && !wasAdmin
      ? await callCloud('authService', { action: 'listBoundUsers' }, { silent: true, forceRefresh }).catch(() => null)
      : null);

    const boundMap = {};
    ((boundRes && boundRes.users) || []).forEach(u => {
      if (u.playerId) boundMap[u.playerId] = u;
    });

    const standingMap = {};
    ((seasonRes && seasonRes.season && seasonRes.season.standings) || []).forEach(s => {
      standingMap[s.playerId] = s;
    });

    const players = ((playerRes && playerRes.players) || []).map(p => {
      const st = standingMap[p._id] || {};
      const career = p.careerStats || {};
      const boundUser = boundMap[p._id] || null;
      const totalFee = career.totalFee !== undefined ? career.totalFee : (st.totalFee || 0);
      const totalReturnAmount = career.totalReturnAmount !== undefined ? career.totalReturnAmount : (st.totalReturnAmount || 0);
      const totalProfit = career.totalProfit !== undefined ? career.totalProfit : (st.totalProfit || 0);
      return {
        ...p,
        tierInfo: getTierInfo(p.currentTier || 0),
        isBound: Boolean(boundUser),
        isPlayerSuperAdmin: Boolean(boundUser && boundUser.isSuperAdmin),
        isPlayerAdmin: Boolean(boundUser && boundUser.role === 'admin'),
        isSelf: p._id === user.playerId,
        seasonPoints: st.seasonPoints || 0,
        totalWeight: career.totalWeight !== undefined ? career.totalWeight : (st.totalWeight || 0),
        totalFishCount: career.totalFishCount !== undefined ? career.totalFishCount : (st.totalFishCount || 0),
        matchCount: career.matchCount !== undefined ? career.matchCount : (st.matchCount || 0),
        shangAnCount: career.shangAnCount !== undefined ? career.shangAnCount : (st.shangAnCount || 0),
        zhanMaCount: career.zhanMaCount !== undefined ? career.zhanMaCount : (st.zhanMaCount || 0),
        totalFee,
        totalReturnAmount,
        totalProfit,
        profitText: totalProfit >= 0 ? `+¥${totalProfit}` : `-¥${Math.abs(totalProfit)}`
      };
    });
    const me = players.find(p => p._id === user.playerId);

    const allMatches = (matchRes && matchRes.matches) || [];
    const playerNames = players.map(p => p.name);
    const idxA = Math.min(this.data.h2hIndexA, Math.max(0, players.length - 1));
    const idxB = players.length > 1 ? (this.data.h2hIndexB === idxA ? (idxA === 0 ? 1 : 0) : Math.min(this.data.h2hIndexB, players.length - 1)) : 0;

    const season = (seasonRes && seasonRes.season) || null;
    const rawRules = (season && Array.isArray(season.ruleSets) && season.ruleSets.length > 0)
      ? season.ruleSets
      : [(season && season.scoringRule) || DEFAULT_SCORING_RULE];
    const activeRuleId = (season && season.activeRuleId) || normalizeRule(rawRules[0]).id;
    const ruleList = rawRules.map(r => {
      const nr = normalizeRule(r);
      return {
        ...nr,
        isActive: nr.id === activeRuleId,
        clauses: buildRuleClauses(nr)
      };
    });

    const ponds = [...((pondRes && pondRes.ponds) || [])].sort((a, b) => {
      const aTop = a._id === 'pond_tiantianxiao' || String(a.name || '').includes('天天笑') ? 0 : 1;
      const bTop = b._id === 'pond_tiantianxiao' || String(b.name || '').includes('天天笑') ? 0 : 1;
      return aTop - bTop;
    });

    const viewPatch = {
      isAdmin: user.role === 'admin',
      isSuperAdmin: Boolean(user.isSuperAdmin),
      myPlayerId: user.playerId || '',
      myPlayerName: me ? me.name : '未绑定（点击下方选手绑定）',
      geofenceEnabled: Boolean(settingsRes && settingsRes.geofenceEnabled),
      ponds,
      players,
      playerNames,
      allMatches,
      h2hIndexA: idxA,
      h2hIndexB: idxB,
      activeRuleId,
      ruleList
    };
    this.setData(viewPatch);
    savePageCache('profile', viewPatch);
    this.recalcH2H();
  },

  recalcH2H() {
    const { players, allMatches, h2hIndexA, h2hIndexB } = this.data;
    if (players.length < 2) return;
    const pA = players[h2hIndexA];
    const pB = players[h2hIndexB];
    if (!pA || !pB) return;
    const stats = computeHeadToHead(allMatches, pA._id, pB._id);
    this.setData({
      h2hStats: {
        ...stats,
        nameA: pA.name,
        nameB: pB.name,
        diffText: stats.weightDiff >= 0 ? `+${stats.weightDiff}斤` : `${stats.weightDiff}斤`
      }
    });
  },

  openH2HPicker(e) {
    const side = e.currentTarget.dataset.side || 'A';
    this.setTabBarHidden(true);
    this.setData({ showH2HPickerModal: true, h2hPickerSide: side });
  },

  onSelectH2HPlayer(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const key = this.data.h2hPickerSide === 'B' ? 'h2hIndexB' : 'h2hIndexA';
    this.setData({ [key]: idx, showH2HPickerModal: false });
    this.setTabBarHidden(false);
    this.recalcH2H();
  },

  switchSubTab(e) {
    this.setData({ subTab: e.currentTarget.dataset.tab });
  },

  async bindSelfPlayer(e) {
    const playerId = e.currentTarget.dataset.id;
    const res = await callCloud('authService', { action: 'bindPlayer', playerId }, { loadingText: '绑定身份中...' });
    if (res && res.ok) {
      wx.showToast({ title: '已绑定本人选手身份', icon: 'success' });
      this.loadData();
    }
  },

  handleUnbindPlayer(e) {
    const playerId = e.currentTarget.dataset.id;
    const player = this.data.players.find(p => p._id === playerId);
    if (!player) return;
    wx.showModal({
      title: `解除「${player.name}」的微信绑定？`,
      content: '解绑后，该选手名额将重新释放，本人打开小程序可重新认领绑定（历史比赛数据不受影响）。',
      confirmColor: '#e11d48',
      confirmText: '确认解绑',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'authService',
          { action: 'unbindPlayer', playerId },
          { loadingText: '解除绑定中...' }
        );
        if (r && r.ok) {
          wx.showToast({ title: `已解除「${player.name}」绑定`, icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  handleTogglePlayerAdmin(e) {
    const playerId = e.currentTarget.dataset.id;
    const player = this.data.players.find(p => p._id === playerId);
    if (!player) return;
    if (!player.isBound) {
      wx.showModal({
        title: '尚未绑定微信号',
        content: `请先让「${player.name}」用自己的微信打开小程序，在「档案 → 选手档案」点「绑定为我本人」后，即可一键设为管理员。`,
        showCancel: false
      });
      return;
    }
    const makeAdmin = !player.isPlayerAdmin;
    wx.showModal({
      title: makeAdmin ? `将「${player.name}」设为副管理员？` : `取消「${player.name}」的管理员权限？`,
      content: makeAdmin
        ? '设为管理员后，对方可登记/删改比赛、管理黑坑钓场与选手档案。'
        : '取消后，对方将恢复为普通选手权限。',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'authService',
          { action: 'togglePlayerAdmin', playerId, makeAdmin },
          { loadingText: '更新权限中...' }
        );
        if (r && r.ok) {
          wx.showToast({ title: makeAdmin ? '已设为副管理员' : '已取消管理员', icon: 'success' });
          this.loadData();
        }
      }
    });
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

  // --- 选手档案新增与编辑 ---
  openPlayerModal(e) {
    this.setTabBarHidden(true);
    const id = e.currentTarget.dataset.id || '';
    if (id) {
      const p = this.data.players.find(x => x._id === id);
      this.setData({
        showPlayerModal: true,
        editingPlayerId: id,
        pmName: p.name,
        pmAvatar: p.avatarText || '',
        pmTierIndex: p.currentTier || 0,
        pmMotto: p.motto || '',
        pmGear: p.gear || ''
      });
    } else {
      this.setData({
        showPlayerModal: true,
        editingPlayerId: '',
        pmName: '',
        pmAvatar: '',
        pmTierIndex: 0,
        pmMotto: '',
        pmGear: ''
      });
    }
  },

  onFieldInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ [key]: e.detail.value });
  },

  onSelectTierChip(e) {
    this.setData({ pmTierIndex: Number(e.currentTarget.dataset.index) || 0 });
  },

  async savePlayer() {
    const { editingPlayerId, pmName, pmAvatar, pmTierIndex, pmMotto, pmGear } = this.data;
    if (!pmName.trim()) {
      wx.showToast({ title: '请输入选手昵称', icon: 'none' });
      return;
    }
    const payload = {
      name: pmName.trim(),
      avatarText: pmAvatar.trim() || pmName.trim().slice(-1),
      currentTier: pmTierIndex,
      motto: pmMotto.trim(),
      gear: pmGear.trim()
    };
    const res = await callCloud(
      'playerService',
      editingPlayerId ? { action: 'update', playerId: editingPlayerId, data: payload } : { action: 'create', data: payload },
      { loadingText: '保存选手档案...' }
    );
    if (res && res.ok) {
      this.setData({ showPlayerModal: false });
      this.setTabBarHidden(false);
      wx.showToast({ title: '选手档案已保存', icon: 'success' });
      this.loadData();
    }
  },

  // --- 钓场套餐新增、修改、删除 ---
  openPkgModal(e) {
    this.setTabBarHidden(true);
    const pondId = e.currentTarget.dataset.pondid;
    const pkgId = e.currentTarget.dataset.pkgid || '';
    if (pkgId) {
      const pond = this.data.ponds.find(p => p._id === pondId);
      const pkg = pond && (pond.packages || []).find(k => k.id === pkgId);
      if (pkg) {
        this.setData({
          showPkgModal: true,
          targetPondId: pondId,
          editingPkgId: pkgId,
          pkName: pkg.name || '',
          pkHours: String(pkg.durationHours || 4),
          pkFee: String(pkg.fee || 0),
          pkTiersText: pkg.tiersText || ''
        });
        return;
      }
    }
    this.setData({
      showPkgModal: true,
      targetPondId: pondId,
      editingPkgId: '',
      pkName: '【随到随钓】五小时最高回鱼3元/斤',
      pkHours: '5',
      pkFee: '150',
      pkTiersText: '小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元'
    });
  },

  async savePackage() {
    const { targetPondId, editingPkgId, pkName, pkHours, pkFee, pkTiersText } = this.data;
    if (!pkName.trim()) {
      wx.showToast({ title: '请输入套餐名称', icon: 'none' });
      return;
    }
    const fixedMatch = String(pkTiersText || '').match(/(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*斤/);
    const pond = this.data.ponds.find(p => p._id === targetPondId);
    const oldPkg = editingPkgId && pond ? (pond.packages || []).find(k => k.id === editingPkgId) : null;
    const packageData = {
      id: editingPkgId || undefined,
      name: pkName.trim(),
      durationHours: parseFloat(pkHours) || 4,
      fee: parseFloat(pkFee) || 0,
      fixedRate: fixedMatch ? parseFloat(fixedMatch[1]) : (oldPkg && oldPkg.fixedRate !== undefined ? oldPkg.fixedRate : 5),
      minGuaranteeWeight: oldPkg ? (oldPkg.minGuaranteeWeight || 0) : 0,
      tiersText: pkTiersText.trim()
    };
    const res = await callCloud(
      'pondService',
      {
        action: editingPkgId ? 'updatePackage' : 'addPackage',
        pondId: targetPondId,
        packageData
      },
      { loadingText: '保存套餐中...' }
    );
    if (res && res.ok) {
      this.setData({ showPkgModal: false, editingPkgId: '' });
      this.setTabBarHidden(false);
      wx.showToast({ title: editingPkgId ? '套餐已修改' : '新套餐已生效', icon: 'success' });
      this.loadData();
    }
  },

  deletePackage(e) {
    const pondId = e.currentTarget.dataset.pondid;
    const packageId = e.currentTarget.dataset.pkgid;
    wx.showModal({
      title: '删除该套餐？',
      content: '删除后不影响历史已结算的比赛记录。',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'pondService',
          { action: 'deletePackage', pondId, packageId },
          { loadingText: '删除中...' }
        );
        if (r && r.ok) {
          wx.showToast({ title: '已删除套餐', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  openImportModal() {
    const pondOptions = [
      ...this.data.ponds.map(p => p.name),
      '按「|」格式批量新建/更新钓场'
    ];
    this.setTabBarHidden(true);
    this.setData({
      showImportModal: true,
      importText: '',
      importPondOptions: pondOptions,
      importTargetIndex: 0,
      importReplacePackages: true,
      importUpdateNotice: true,
      importPreview: null
    });
  },

  updateImportPreview(text, targetIndex) {
    const ponds = this.data.ponds || [];
    const targetPond = ponds[targetIndex] || null;
    const raw = String(text || '').trim();
    if (!raw) {
      this.setData({ importPreview: null });
      return;
    }
    const parsed = parsePondImportText(raw, {
      targetPondName: targetPond ? targetPond.name : ''
    });
    this.setData({
      importPreview: {
        isTargetMode: Boolean(targetPond),
        targetPondName: targetPond ? targetPond.name : '',
        packages: parsed.packages || [],
        entries: parsed.entries || [],
        noticeText: parsed.noticeText || '',
        cancelGuarantee: Boolean(parsed.cancelGuarantee)
      }
    });
  },

  onImportTextInput(e) {
    const val = e.detail.value;
    this.setData({ importText: val });
    this.updateImportPreview(val, this.data.importTargetIndex);
  },

  onSelectImportTargetChip(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    this.setData({ importTargetIndex: idx });
    this.updateImportPreview(this.data.importText, idx);
  },

  setImportReplaceMode(e) {
    const replace = e.currentTarget.dataset.replace === 'true';
    this.setData({ importReplacePackages: replace });
  },

  onImportUpdateNoticeChange(e) {
    this.setData({ importUpdateNotice: Boolean(e.detail.value) });
  },

  deletePond(e) {
    const pondId = e.currentTarget.dataset.pondid;
    const pond = this.data.ponds.find(p => p._id === pondId);
    if (!pond) return;
    wx.showModal({
      title: `删除「${pond.name}」？`,
      content: '删除后该钓场将从列表隐藏，不影响历史已结算的比赛记录。',
      confirmColor: '#e11d48',
      confirmText: '确认删除',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'pondService',
          { action: 'delete', pondId },
          { loadingText: '删除钓场中...', silent: true }
        );
        if (r && r.ok) {
          wx.showToast({ title: '已删除钓场', icon: 'success' });
          this.loadData(true);
        } else if (r && String(r.message || '').includes('未知操作')) {
          wx.showModal({
            title: '请先上传云函数 pondService',
            content: '云端 pondService 还是旧版本，暂不支持删除钓场与新版导入。请在微信开发者工具左侧右键 cloudfunctions/pondService →「上传并部署：云端安装依赖」，完成后再试。',
            showCancel: false
          });
        } else if (r && r.message) {
          wx.showToast({ title: r.message, icon: 'none', duration: 2400 });
        }
      }
    });
  },

  callPondPhone(e) {
    const phone = e.currentTarget.dataset.phone;
    if (!phone) return;
    wx.makePhoneCall({ phoneNumber: String(phone) });
  },

  openPondMapNav(e) {
    const pondId = e.currentTarget.dataset.pondid;
    const pond = this.data.ponds.find(p => p._id === pondId);
    if (!pond || !pond.latitude || !pond.longitude) return;
    wx.openLocation({
      latitude: Number(pond.latitude),
      longitude: Number(pond.longitude),
      name: pond.name || '黑坑钓场',
      address: pond.address || pond.district || '',
      scale: 15
    });
  },

  handlePinPondLocation(e) {
    const pondId = e.currentTarget.dataset.pondid;
    const pond = this.data.ponds.find(p => p._id === pondId);
    if (!pond) return;
    if (this.data.showPondNoticeModal) {
      this.setData({ showPondNoticeModal: false, editingNotice: false });
      this.setTabBarHidden(false);
    }
    wx.chooseLocation({
      latitude: pond.latitude || undefined,
      longitude: pond.longitude || undefined,
      success: loc => {
        wx.showActionSheet({
          itemList: ['围栏半径 1500 米（较严）', '围栏半径 2000 米（推荐·适配模糊定位）', '围栏半径 3000 米（宽松）'],
          success: async pick => {
            const radii = [1500, 2000, 3000];
            const geofenceRadius = radii[pick.tapIndex] || 2000;
            const res = await callCloud(
              'pondService',
              {
                action: 'updateLocation',
                pondId,
                latitude: loc.latitude,
                longitude: loc.longitude,
                address: loc.address || loc.name || pond.address,
                geofenceRadius
              },
              { loadingText: '保存钓场定位...' }
            );
            if (res && res.ok) {
              wx.showToast({ title: `已标定坐标（${geofenceRadius}米围栏）`, icon: 'none', duration: 2400 });
              this.loadData(true);
            }
          }
        });
      },
      fail: err => {
        const msg = String((err && err.errMsg) || '');
        if (msg.includes('cancel')) return;
        wx.showModal({
          title: '无法打开地图选点',
          content: '请先授权微信定位权限；如提示无 chooseLocation 权限，请在微信公众平台「开发管理 → 接口设置」开通。',
          showCancel: false
        });
      }
    });
  },

  syncDefaultPonds() {
    wx.showModal({
      title: '同步最新内置钓场库？',
      content: '将把渔丰垂钓园、杭州天天笑垂钓基地、杭富钓场等最新收费套餐、阶梯回鱼与钓场规则同步更新到云端（保留您手动新增的其他钓场）。',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud('pondService', { action: 'syncDefaults' }, { loadingText: '同步最新钓场库...', silent: true });
        if (r && r.ok) {
          wx.showToast({ title: `已更新 ${r.updated} 个，新增 ${r.added} 个钓场`, icon: 'none', duration: 2400 });
          this.loadData();
        } else if (r && String(r.message || '').includes('未知操作')) {
          wx.showModal({
            title: '请先重新上传云函数',
            content: '云端 pondService 还是昨天部署的旧版本。请在微信开发者工具左侧右键 cloudfunctions → 确认「当前环境」，然后右键 pondService →「上传并部署：云端安装依赖」，部署完成后再点同步。',
            showCancel: false
          });
        } else if (r && r.message) {
          wx.showToast({ title: r.message, icon: 'none', duration: 2600 });
        }
      }
    });
  },

  async runPondImport() {
    const {
      importText,
      ponds,
      importTargetIndex,
      importReplacePackages,
      importUpdateNotice,
      importPreview
    } = this.data;

    if (!String(importText || '').trim()) {
      wx.showToast({ title: '请先粘贴钓场规则文本', icon: 'none' });
      return;
    }

    const targetPond = (ponds || [])[importTargetIndex] || null;
    if (targetPond) {
      const count = (importPreview && importPreview.packages && importPreview.packages.length) || 0;
      if (count === 0) {
        wx.showToast({ title: '未识别到有效套餐，请检查文本', icon: 'none' });
        return;
      }
    } else {
      const count = (importPreview && importPreview.entries && importPreview.entries.length) || 0;
      if (count === 0) {
        wx.showToast({ title: '批量模式需使用「|」分隔，或先选择目标钓场', icon: 'none', duration: 2600 });
        return;
      }
    }

    const res = await callCloud(
      'pondService',
      {
        action: 'importText',
        importText,
        targetPondId: targetPond ? targetPond._id : '',
        replacePackages: Boolean(importReplacePackages),
        updateNotice: Boolean(importUpdateNotice)
      },
      { loadingText: '解析导入中...' }
    );
    if (res && res.ok) {
      this.setData({ showImportModal: false, importText: '', importPreview: null });
      this.setTabBarHidden(false);
      if (res.mode === 'target') {
        wx.showToast({
          title: `已${res.replaced ? '覆盖' : '追加'} ${res.packageCount} 个套餐`,
          icon: 'success'
        });
      } else {
        wx.showToast({ title: `新增 ${res.added} 个，更新 ${res.updated} 个`, icon: 'none' });
      }
      this.loadData(true);
    }
  },

  async ocrPondScreenshot() {
    try {
      const choose = await wx.chooseMedia({ count: 1, mediaType: ['image'] });
      const filePath = choose.tempFiles[0].tempFilePath;
      wx.showLoading({ title: 'AI解析钓场截图中...' });
      const up = await wx.cloud.uploadFile({ cloudPath: `ponds/${Date.now()}_pond.jpg`, filePath });
      const res = await callCloud('ocrReceipt', { fileID: up.fileID, mode: 'pond' }, { silent: true });
      wx.hideLoading();
      if (res && res.ok && res.data && res.data.pondName) {
        await callCloud('pondService', { action: 'create', data: res.data }, { loadingText: '保存识别钓场...' });
        wx.showToast({ title: `已识别并导入：${res.data.pondName}`, icon: 'none' });
        this.loadData();
      } else {
        wx.showModal({
          title: '钓场截图识图提示',
          content: (res && res.message) || '请先配置 ocrReceipt 视觉接口 Key，或使用「粘贴文本导入」。',
          showCancel: false
        });
      }
    } catch (_) {
      wx.hideLoading();
    }
  },

  async onToggleGeofence(e) {
    const enabled = Boolean(e && e.detail && e.detail.value);
    const prev = this.data.geofenceEnabled;
    this.setData({ geofenceEnabled: enabled });
    const res = await callCloud(
      'checkinService',
      { action: 'setGeofenceEnabled', enabled },
      { loadingText: enabled ? '开启定位校验...' : '关闭定位校验...', silent: true }
    );
    if (res && res.ok) {
      wx.showToast({
        title: enabled ? '已开启地理位置校验' : '已关闭地理位置校验',
        icon: 'success'
      });
    } else {
      this.setData({ geofenceEnabled: prev });
      if (res && String(res.message || '').includes('未知操作')) {
        wx.showModal({
          title: '请先上传云函数 checkinService',
          content: '云端 checkinService 还是旧版本，请在微信开发者工具右键 cloudfunctions/checkinService →「上传并部署：云端安装依赖」后再切换。',
          showCancel: false
        });
      } else {
        wx.showToast({ title: (res && res.message) || '设置失败', icon: 'none' });
      }
    }
  },

  handleStartNextSeason() {
    wx.showModal({
      title: '开启跨年新赛季？',
      content: '全员积分将清零重新起跑，所有已获得的竞钓大师段位永久保留绝不降级。确认开启吗？',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud('seasonService', { action: 'startNextSeason' }, { loadingText: '开启新赛季中...' });
        if (r && r.ok) {
          wx.showToast({ title: `已开启 ${r.season.name}`, icon: 'success' });
        }
      }
    });
  },

  handleResetTestData() {
    wx.showModal({
      title: '高危操作：清空比赛与签到？',
      content: '此操作将永久删除所有比赛与签到记录、清空生涯数据并将段位恢复为初始状态（保留钓场、规则、选手与微信绑定）。确定继续吗？',
      confirmColor: '#e11d48',
      confirmText: '继续',
      success: res => {
        if (!res.confirm) return;
        setTimeout(() => {
          wx.showModal({
            title: '二次确认（防误触）',
            editable: true,
            placeholderText: '请输入：确认清空',
            confirmColor: '#e11d48',
            confirmText: '确认清空',
            success: async res2 => {
              if (!res2.confirm) return;
              if (String(res2.content || '').trim() !== '确认清空') {
                wx.showToast({ title: '输入不匹配，已取消清空', icon: 'none', duration: 2200 });
                return;
              }
              const r = await callCloud('seasonService', { action: 'resetTestData' }, { loadingText: '正在恢复 2027 赛季...' });
              if (r && r.ok) {
                wx.showToast({ title: '已恢复 2027 赛季并清空测试数据', icon: 'none', duration: 2400 });
                this.loadData(true);
              }
            }
          });
        }, 150);
      }
    });
  },

  // --- 赛制规则新增、修改、启用、删除 ---
  openRuleModal(e) {
    this.setTabBarHidden(true);
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || '';
    if (id) {
      const target = this.data.ruleList.find(r => r.id === id);
      if (target) {
        this.setData({
          showRuleModal: true,
          editingRuleId: target.id,
          editingRuleIsActive: Boolean(target.isActive),
          rmName: target.name,
          rmSoloPoints: String(target.soloPoints),
          rmRankBasePoints: String(target.rankBasePoints),
          rmRankStepPoints: String(target.rankStepPoints),
          rmShangAnBonus: String(target.shangAnBonus),
          rmZhanMaBonus: String(target.zhanMaBonus),
          rmZhanMaStackable: Boolean(target.zhanMaStackable),
          rmPointsPerTier: String(target.pointsPerTier),
          rmExtraNote: target.extraNote || '',
          rmSetActive: Boolean(target.isActive)
        });
        return;
      }
    }
    this.setData({
      showRuleModal: true,
      editingRuleId: '',
      editingRuleIsActive: false,
      rmName: '',
      rmSoloPoints: '1',
      rmRankBasePoints: '1',
      rmRankStepPoints: '1',
      rmShangAnBonus: '2',
      rmZhanMaBonus: '2',
      rmZhanMaStackable: false,
      rmPointsPerTier: '100',
      rmExtraNote: '',
      rmSetActive: true
    });
  },

  onRuleStackableChange(e) {
    this.setData({ rmZhanMaStackable: Boolean(e.detail.value) });
  },

  onRuleSetActiveChange(e) {
    this.setData({ rmSetActive: Boolean(e.detail.value) });
  },

  async saveRule() {
    const {
      editingRuleId,
      editingRuleIsActive,
      rmName,
      rmSoloPoints,
      rmRankBasePoints,
      rmRankStepPoints,
      rmShangAnBonus,
      rmZhanMaBonus,
      rmZhanMaStackable,
      rmPointsPerTier,
      rmExtraNote,
      rmSetActive
    } = this.data;

    if (!String(rmName || '').trim()) {
      wx.showToast({ title: '请输入赛制名称', icon: 'none' });
      return;
    }
    const ptsPerTier = parseInt(rmPointsPerTier, 10);
    if (!ptsPerTier || ptsPerTier < 1) {
      wx.showToast({ title: '晋级所需积分需大于等于 1', icon: 'none' });
      return;
    }

    const ruleData = {
      id: editingRuleId || undefined,
      name: rmName.trim(),
      soloPoints: parseFloat(rmSoloPoints),
      rankBasePoints: parseFloat(rmRankBasePoints),
      rankStepPoints: parseFloat(rmRankStepPoints),
      shangAnBonus: parseFloat(rmShangAnBonus),
      zhanMaBonus: parseFloat(rmZhanMaBonus),
      zhanMaStackable: Boolean(rmZhanMaStackable),
      pointsPerTier: ptsPerTier,
      extraNote: String(rmExtraNote || '').trim()
    };

    const willReplay = editingRuleIsActive || rmSetActive;
    const res = await callCloud(
      'seasonService',
      {
        action: 'saveRule',
        ruleData,
        setActive: editingRuleIsActive ? true : Boolean(rmSetActive)
      },
      { loadingText: willReplay ? '保存赛制并重算积分...' : '保存赛制中...' }
    );
    if (res && res.ok) {
      this.setData({ showRuleModal: false, editingRuleId: '' });
      this.setTabBarHidden(false);
      wx.showToast({
        title: res.replayed ? '赛制已生效并完成重算' : '赛制规则已保存',
        icon: 'success'
      });
      this.loadData();
    }
  },

  activateRule(e) {
    const ruleId = e.currentTarget.dataset.id;
    const target = this.data.ruleList.find(r => r.id === ruleId);
    if (!target) return;
    wx.showModal({
      title: `启用「${target.name}」？`,
      content: '切换后将立即按该赛制规则重新计算本赛季全部场次得分与段位进度。',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'seasonService',
          { action: 'activateRule', ruleId },
          { loadingText: '切换赛制并重算中...' }
        );
        if (r && r.ok) {
          wx.showToast({ title: '已切换赛制并重算积分', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  deleteRule(e) {
    const ruleId = e.currentTarget.dataset.id;
    const target = this.data.ruleList.find(r => r.id === ruleId);
    if (!target) return;
    wx.showModal({
      title: `删除「${target.name}」？`,
      content: '删除后不可恢复，不影响当前生效赛制与历史比赛记录。',
      confirmColor: '#e11d48',
      success: async res => {
        if (!res.confirm) return;
        const r = await callCloud(
          'seasonService',
          { action: 'deleteRule', ruleId },
          { loadingText: '删除中...' }
        );
        if (r && r.ok) {
          wx.showToast({ title: '已删除赛制', icon: 'success' });
          this.loadData();
        }
      }
    });
  },

  openPondNoticeModal(e) {
    const pondId = e.currentTarget.dataset.pondid;
    const pond = this.data.ponds.find(p => p._id === pondId);
    if (!pond) return;
    this.setTabBarHidden(true);
    const content = pond.pondRules || '';
    this.setData({
      showPondNoticeModal: true,
      noticePondId: pond._id,
      noticePondName: pond.name || '',
      noticeDistrict: pond.district || '',
      noticeOpenHours: pond.openHours || '',
      noticePhone: pond.phone || '',
      noticeContent: content,
      epName: pond.name || '',
      epDistrict: pond.district || '',
      epOpenHours: pond.openHours || '',
      epPhone: pond.phone || '',
      noticeDraft: content,
      editingNotice: false
    });
  },

  startEditPondNotice() {
    this.setData({
      editingNotice: true,
      epName: this.data.noticePondName,
      epDistrict: this.data.noticeDistrict,
      epOpenHours: this.data.noticeOpenHours,
      epPhone: this.data.noticePhone,
      noticeDraft: this.data.noticeContent
    });
  },

  cancelEditPondNotice() {
    this.setData({
      editingNotice: false,
      noticeDraft: this.data.noticeContent
    });
  },

  async savePondNotice() {
    const { noticePondId, epName, epDistrict, epOpenHours, epPhone, noticeDraft } = this.data;
    if (!noticePondId) return;
    if (!String(epName || '').trim()) {
      wx.showToast({ title: '钓场名称不能为空', icon: 'none' });
      return;
    }
    const payload = {
      name: String(epName).trim(),
      district: String(epDistrict || '').trim(),
      openHours: String(epOpenHours || '').trim(),
      phone: String(epPhone || '').trim(),
      pondRules: String(noticeDraft || '').trim()
    };
    const res = await callCloud(
      'pondService',
      { action: 'update', pondId: noticePondId, data: payload },
      { loadingText: '保存钓场信息...' }
    );
    if (res && res.ok) {
      this.setData({
        noticePondName: payload.name,
        noticeDistrict: payload.district,
        noticeOpenHours: payload.openHours,
        noticePhone: payload.phone,
        noticeContent: payload.pondRules,
        editingNotice: false
      });
      wx.showToast({ title: '钓场信息已更新', icon: 'success' });
      this.loadData();
    }
  },

  onInputBlur() {
    if (this.data.keyboardHeight !== 0) {
      this.setData({ keyboardHeight: 0 });
    }
  },

  closeModals() {
    this.setData({
      showPlayerModal: false,
      showPkgModal: false,
      showImportModal: false,
      showRuleModal: false,
      showPondNoticeModal: false,
      showH2HPickerModal: false,
      editingNotice: false,
      keyboardHeight: 0
    });
    this.setTabBarHidden(false);
  }
});
