const app = getApp();
const { callCloud, loadPageCache, savePageCache, getTodayStr } = require('../../utils/cloud');
const { drawMatchPoster, savePosterToAlbum } = require('../../utils/poster');

Page({
  data: {
    isAdmin: false,
    year: 2027,
    month: 1,
    selectedDate: '',
    filterPlayerId: 'all',
    weekHeaders: ['日', '一', '二', '三', '四', '五', '六'],
    players: [],
    playerChips: [],
    activeDayCount: 0,
    cells: [],
    selectedDayMatches: [],
    allMonthMatches: [],
    showPosterModal: false,
    posterImagePath: '',
    showDateSheet: false,
    editingMatchId: '',
    editingMatchDate: '',
    sheetYear: 2027,
    sheetMonth: 1,
    sheetCells: [],
    todayDateStr: '',
    yesterdayDateStr: '',
    showEditEntryModal: false,
    editEntryMatchId: '',
    editEntryMatchEntries: [],
    editEntryPlayerId: '',
    editEntryPlayerName: '',
    editEntryDate: '',
    editEntryOrigDate: '',
    editEntryMoveWhole: false,
    editEntryWeight: '',
    editEntryFishCount: '',
    keyboardHeight: 0
  },

  setTabBarHidden(hidden) {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ hidden });
    }
  },

  onLoad() {
    const today = getTodayStr();
    const parts = today.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    this.setData({
      year,
      month,
      selectedDate: today
    });
    const cached = loadPageCache(`calendar_${year}_${month}`);
    if (cached) {
      this.setData(cached);
      this.buildCalendar();
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    this.bindKeyboardListener();
    this.loadMonth(false);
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
    this.loadMonth(true).finally(() => wx.stopPullDownRefresh());
  },

  async loadMonth(forceRefresh = false) {
    this.buildCalendar();
    const monthStr = `${this.data.year}-${String(this.data.month).padStart(2, '0')}`;

    const [, res] = await Promise.all([
      app.refreshAuth(forceRefresh),
      callCloud(
        'matchService',
        { action: 'list', seasonId: `season_${this.data.year}`, monthPrefix: monthStr },
        { silent: true, forceRefresh }
      ).catch(() => null)
    ]);

    const user = app.globalData.user || {};
    const players = app.globalData.players || [];
    const matches = (res && res.matches) || [];
    const patch = {
      isAdmin: user.role === 'admin',
      players,
      allMonthMatches: matches
    };
    this.setData(patch);
    savePageCache(`calendar_${this.data.year}_${this.data.month}`, patch);
    this.buildCalendar();
  },

  buildCalendar() {
    const { year, month, players, allMonthMatches, filterPlayerId } = this.data;
    const monthStr = `${year}-${String(month).padStart(2, '0')}`;
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDay = new Date(year, month - 1, 1).getDay();

    const playerMap = {};
    const attendCounts = {};
    players.forEach(p => {
      playerMap[p._id] = p;
      attendCounts[p._id] = 0;
    });

    const dayMap = {};
    allMonthMatches.forEach(m => {
      (m.entries || []).forEach(e => {
        if (attendCounts[e.playerId] !== undefined) attendCounts[e.playerId] += 1;
      });
      const visibleEntries = filterPlayerId === 'all'
        ? (m.entries || [])
        : (m.entries || []).filter(e => e.playerId === filterPlayerId);
      if (visibleEntries.length === 0) return;

      if (!dayMap[m.matchDate]) dayMap[m.matchDate] = { dots: [], dotSet: new Set(), matches: [] };
      visibleEntries.forEach(e => {
        if (!dayMap[m.matchDate].dotSet.has(e.playerId)) {
          dayMap[m.matchDate].dotSet.add(e.playerId);
          const p = playerMap[e.playerId] || { avatarColor: '#2563eb' };
          dayMap[m.matchDate].dots.push(p.avatarColor);
        }
      });
      dayMap[m.matchDate].matches.push(m);
    });

    const cells = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push({ empty: true, key: `empty_${i}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${monthStr}-${String(d).padStart(2, '0')}`;
      const info = dayMap[dateKey];
      cells.push({
        empty: false,
        key: dateKey,
        day: d,
        dateKey,
        dots: info ? info.dots : [],
        hasActivity: Boolean(info && info.dots.length > 0)
      });
    }

    // 若当前选中日期不在本月，默认选中本月有记录的第一天或 1 号
    let selectedDate = this.data.selectedDate;
    if (!selectedDate.startsWith(monthStr)) {
      const firstActive = Object.keys(dayMap).sort()[0];
      selectedDate = firstActive || `${monthStr}-01`;
    }

    const selectedDayMatches = ((dayMap[selectedDate] && dayMap[selectedDate].matches) || []).map(m => ({
      ...m,
      entries: (m.entries || []).map(e => {
        const p = playerMap[e.playerId] || {};
        return {
          ...e,
          avatarText: p.avatarText || (e.name || '').slice(-1),
          avatarColor: p.avatarColor || '#2563eb',
          avatarUrl: p.avatarUrl || ''
        };
      })
    }));

    const playerChips = players.map(p => ({
      id: p._id,
      name: p.name,
      color: p.avatarColor || '#2563eb',
      count: attendCounts[p._id] || 0
    }));

    this.setData({
      selectedDate,
      cells,
      activeDayCount: Object.keys(dayMap).length,
      playerChips,
      selectedDayMatches
    });
  },

  shiftMonth(e) {
    const delta = Number(e.currentTarget.dataset.delta);
    let { year, month } = this.data;
    month += delta;
    if (month > 12) { month = 1; year += 1; }
    if (month < 1) { month = 12; year -= 1; }
    this.setData({ year, month, selectedDate: `${year}-${String(month).padStart(2, '0')}-01` });
    this.loadMonth();
  },

  selectFilter(e) {
    this.setData({ filterPlayerId: e.currentTarget.dataset.id });
    this.buildCalendar();
  },

  selectDate(e) {
    const dateKey = e.currentTarget.dataset.date;
    if (!dateKey) return;
    this.setData({ selectedDate: dateKey });
    this.buildCalendar();
  },

  onPickDate(e) {
    const dateKey = e.detail.value;
    if (!dateKey) return;
    const parts = dateKey.split('-');
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const needReload = y !== this.data.year || m !== this.data.month;
    this.setData({ year: y, month: m, selectedDate: dateKey });
    if (needReload) {
      this.loadMonth();
    } else {
      this.buildCalendar();
    }
  },

  jumpToday() {
    const today = getTodayStr();
    const parts = today.split('-');
    this.setData({
      year: Number(parts[0]),
      month: Number(parts[1]),
      selectedDate: today
    });
    this.loadMonth();
  },

  buildSheetCells(y, m) {
    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const totalDays = new Date(y, m, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ key: `e_${i}`, empty: true });
    }
    for (let d = 1; d <= totalDays; d++) {
      const dateKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ key: dateKey, empty: false, day: d, dateKey });
    }
    return cells;
  },

  openDateSheetForEdit() {
    const curDate = this.data.editEntryDate || this.data.selectedDate || getTodayStr();
    const parts = curDate.split('-').map(Number);
    const sheetYear = parts[0] || this.data.year;
    const sheetMonth = parts[1] || this.data.month;
    const todayDateStr = getTodayStr();
    const yd = new Date(Date.now() - 86400 * 1000);
    const yesterdayDateStr = `${yd.getFullYear()}-${String(yd.getMonth() + 1).padStart(2, '0')}-${String(yd.getDate()).padStart(2, '0')}`;
    this.setData({
      showDateSheet: true,
      editingMatchDate: curDate,
      sheetYear,
      sheetMonth,
      sheetCells: this.buildSheetCells(sheetYear, sheetMonth),
      todayDateStr,
      yesterdayDateStr
    });
  },

  closeDateSheet() {
    this.setData({ showDateSheet: false });
    if (!this.data.showEditEntryModal) {
      this.setTabBarHidden(false);
    }
  },

  shiftSheetMonth(e) {
    const delta = Number(e.currentTarget.dataset.delta) || 0;
    let y = this.data.sheetYear;
    let m = this.data.sheetMonth + delta;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    this.setData({
      sheetYear: y,
      sheetMonth: m,
      sheetCells: this.buildSheetCells(y, m)
    });
  },

  onPickSheetDate(e) {
    const newDate = e.currentTarget.dataset.date;
    if (!newDate) return;
    this.setData({
      editEntryDate: newDate,
      showDateSheet: false
    });
  },

  openEditEntryModal(e) {
    if (!this.data.isAdmin) return;
    const { matchid, playerid } = e.currentTarget.dataset;
    const match = (this.data.selectedDayMatches || []).find(m => m._id === matchid);
    if (!match || !Array.isArray(match.entries) || match.entries.length === 0) return;
    const entry = (playerid && match.entries.find(en => en.playerId === playerid)) || match.entries[0];
    this.setTabBarHidden(true);
    this.setData({
      showEditEntryModal: true,
      editEntryMatchId: matchid,
      editEntryMatchEntries: match.entries,
      editEntryPlayerId: entry.playerId,
      editEntryPlayerName: entry.name || '',
      editEntryDate: match.matchDate || this.data.selectedDate,
      editEntryOrigDate: match.matchDate || this.data.selectedDate,
      editEntryMoveWhole: false,
      editEntryWeight: String(entry.weight !== undefined && entry.weight !== null ? entry.weight : ''),
      editEntryFishCount: String(entry.fishCount !== undefined && entry.fishCount !== null ? entry.fishCount : '')
    });
  },

  onSwitchEditPlayer(e) {
    const pid = e.currentTarget.dataset.playerid;
    const entry = (this.data.editEntryMatchEntries || []).find(en => en.playerId === pid);
    if (!entry) return;
    this.setData({
      editEntryPlayerId: entry.playerId,
      editEntryPlayerName: entry.name || '',
      editEntryWeight: String(entry.weight !== undefined && entry.weight !== null ? entry.weight : ''),
      editEntryFishCount: String(entry.fishCount !== undefined && entry.fishCount !== null ? entry.fishCount : '')
    });
  },

  onToggleMoveWhole(e) {
    const whole = e.currentTarget.dataset.whole === 'true';
    this.setData({ editEntryMoveWhole: whole });
  },

  closeEditEntryModal() {
    this.setData({ showEditEntryModal: false, showDateSheet: false, keyboardHeight: 0 });
    this.setTabBarHidden(false);
  },

  onEditEntryInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ [key]: e.detail.value });
  },

  async saveEditEntry() {
    const {
      editEntryMatchId,
      editEntryPlayerId,
      editEntryWeight,
      editEntryFishCount,
      editEntryDate,
      editEntryMoveWhole
    } = this.data;
    const weight = parseFloat(editEntryWeight);
    if (!Number.isFinite(weight) || weight < 0) {
      wx.showToast({ title: '请输入有效的重量', icon: 'none' });
      return;
    }
    const fishCount = parseInt(editEntryFishCount, 10) || 0;
    const res = await callCloud(
      'matchService',
      {
        action: 'updateEntry',
        matchId: editEntryMatchId,
        playerId: editEntryPlayerId,
        weight,
        fishCount,
        newDate: editEntryDate,
        moveWholeMatch: Boolean(editEntryMoveWhole)
      },
      { loadingText: '保存并重算积分...', silent: true }
    );
    if (res && res.ok) {
      this.closeEditEntryModal();
      const targetDate = res.matchDate || editEntryDate;
      if (targetDate && targetDate !== this.data.selectedDate) {
        const [y, m] = targetDate.split('-').map(Number);
        this.setData({ year: y, month: m, selectedDate: targetDate });
      }
      wx.showToast({ title: '已修正并重算', icon: 'success' });
      this.loadMonth(true);
    } else if (res && String(res.message || '').includes('未知操作')) {
      wx.showModal({
        title: '请先上传云函数 matchService',
        content: '云端 matchService 还是旧版本，请在微信开发者工具右键 cloudfunctions/matchService →「上传并部署：云端安装依赖」后再修改。',
        showCancel: false
      });
    } else if (res && res.message) {
      wx.showToast({ title: res.message, icon: 'none' });
    }
  },

  deleteMatch(e) {
    const matchId = e.currentTarget.dataset.id;
    wx.showModal({
      title: '删除该场比赛？',
      content: '删除后系统将自动按 2027 赛制重新计算全赛季积分与段位。',
      success: async res => {
        if (!res.confirm) return;
        const delRes = await callCloud('matchService', { action: 'delete', matchId }, { loadingText: '删除并重算中...' });
        if (delRes && delRes.ok) {
          wx.showToast({ title: '已删除并完成重算', icon: 'success' });
          this.loadMonth();
        }
      }
    });
  },

  async generateMatchPoster(e) {
    const matchId = e.currentTarget.dataset.id;
    const match = this.data.selectedDayMatches.find(m => m._id === matchId);
    if (!match) return;
    wx.showLoading({ title: '生成单场战报图...', mask: true });
    try {
      const path = await drawMatchPoster(this, 'matchPosterCanvas', match);
      wx.hideLoading();
      this.setTabBarHidden(true);
      this.setData({ posterImagePath: path, showPosterModal: true });
    } catch (err) {
      wx.hideLoading();
      console.error('match poster error:', err);
      wx.showToast({ title: '海报生成失败', icon: 'none' });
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
  }
});
