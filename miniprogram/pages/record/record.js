const app = getApp();
const { callCloud, getTodayStr, loadPageCache, savePageCache } = require('../../utils/cloud');
const {
  getTierInfo,
  DEFAULT_SCORING_RULE,
  normalizeRule,
  parseChineseNumber,
  calculateShangAnLine,
  evaluateShangAn,
  scoreMatch,
  buildMatchReport
} = require('../../utils/scoringEngine');

function formatOffsetDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

Page({
  data: {
    matchDate: '',
    todayStr: '',
    yesterdayStr: '',
    activeRule: DEFAULT_SCORING_RULE,
    ponds: [],
    selectedPondIndex: 0,
    selectedPkgIndex: 0,
    defaultMultiRange: [[], []],
    defaultPickerValue: [0, 0],
    currentPond: null,
    currentPkg: null,
    pondNames: [],
    durationHours: '4',
    fee: '118',
    shangAnLineText: '--',
    isCrossPondPreview: false,
    isMixedDurationPreview: false,
    selectedCount: 0,
    stickySummaryText: '',
    remark: '',
    players: [],
    selectedPlayerIds: [],
    entryRows: [],
    previewScored: [],
    receiptFileIds: [],
    showQuickPasteModal: false,
    quickPasteText: '',
    showPkgSheet: false,
    pkgSheetTargetId: '', // '' 表示设置顶部默认，否则为具体 playerId
    pkgSheetTitle: '选择默认钓场与套餐',
    pkgSheetPondIdx: 0,
    pkgSheetPkgIdx: 0,
    keyboardHeight: 0
  },

  onLoad() {
    const todayStr = getTodayStr();
    const yesterdayStr = formatOffsetDate(-1);
    this.setData({ matchDate: todayStr, todayStr, yesterdayStr });
    // 秒开优化：优先从本地缓存瞬间渲染钓场、选手与赛制，无需等云函数返回
    const cachedMeta = loadPageCache('record_meta') || loadPageCache('profile');
    if (cachedMeta && Array.isArray(cachedMeta.ponds) && cachedMeta.ponds.length > 0 && Array.isArray(cachedMeta.players) && cachedMeta.players.length > 0) {
      const cachedRule = cachedMeta.activeRule || (Array.isArray(cachedMeta.ruleList) && (cachedMeta.ruleList.find(r => r.isActive) || cachedMeta.ruleList[0])) || DEFAULT_SCORING_RULE;
      this.applyLoadedMeta({
        ponds: cachedMeta.ponds,
        players: cachedMeta.players,
        activeRule: normalizeRule(cachedRule)
      });
    }
    this.initForm();
  },

  onShow() {
    this.bindKeyboardListener();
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

  async initForm() {
    // 全部请求并行发起，避免串行等待鉴权导致页面白屏延迟
    const [, pondRes, playerRes, seasonRes] = await Promise.all([
      app.refreshAuth(false),
      callCloud('pondService', { action: 'list' }, { silent: true }).catch(() => null),
      callCloud('playerService', { action: 'list' }, { silent: true }).catch(() => null),
      callCloud('seasonService', { action: 'current' }, { silent: true }).catch(() => null)
    ]);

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

    const activeRule = normalizeRule(seasonRes && seasonRes.season && seasonRes.season.scoringRule);
    const ponds = (pondRes && pondRes.ponds) || [];
    const players = (playerRes && playerRes.players) || [];
    if (ponds.length > 0 && players.length > 0) {
      savePageCache('record_meta', { ponds, players, activeRule });
      // 若用户已经在缓存首屏开始输入重量，仅静默刷新规则而不覆盖已输入内容
      const userHasTyped = (this.data.entryRows || []).some(r => String(r.weight || '').trim() !== '' || String(r.fishCount || '').trim() !== '');
      if (userHasTyped) {
        this.setData({ activeRule });
        this.recalcPreview();
        return;
      }
      this.applyLoadedMeta({ ponds, players, activeRule });
    }
  },

  applyLoadedMeta({ ponds, players, activeRule }) {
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
    const pkgs = (currentPond && currentPond.packages) || [];
    if (!pending && currentPond && String(currentPond.name || '').includes('天天笑')) {
      const fourH = pkgs.findIndex(k => Number(k.durationHours) === 4 || String(k.name || '').includes('4小时'));
      if (fourH >= 0) pkgIdx = fourH;
    }
    const currentPkg = pkgs[pkgIdx] || null;
    const pondNames = ponds.map(p => p.name);
    const fee = currentPkg ? String(currentPkg.fee) : '120';
    const durationHours = currentPkg ? String(currentPkg.durationHours) : '4';

    const entryRows = players.map(p => ({
      playerId: p._id,
      name: p.name,
      avatarText: p.avatarText || p.name.slice(-1),
      avatarColor: p.avatarColor || '#2563eb',
      avatarUrl: p.avatarUrl || '',
      currentTier: p.currentTier || 0,
      tierShort: getTierInfo(p.currentTier || 0).shortName,
      selected: selectedIds.includes(p._id),
      customPondIdx: null,
      customPkgIdx: null,
      weight: weightMap[p._id] || '',
      fishCount: fishCountMap[p._id] || '',
      manualShangAn: null
    }));

    this.setData({
      activeRule,
      ponds,
      pondNames,
      players,
      selectedPondIndex: pondIdx,
      selectedPkgIndex: pkgIdx,
      defaultMultiRange: [pondNames, this.buildPkgLabels(currentPond)],
      defaultPickerValue: [pondIdx, pkgIdx],
      currentPond,
      currentPkg,
      fee,
      durationHours,
      entryRows
    });
    this.recalcPreview();
  },

  pickQuickDate(e) {
    const date = e.currentTarget.dataset.date;
    if (date) this.setData({ matchDate: date });
  },

  onDefaultPickerColumnChange(e) {
    const { column, value } = e.detail;
    if (column !== 0) return;
    const targetPond = (this.data.ponds || [])[value] || null;
    this.setData({
      defaultMultiRange: [this.data.pondNames, this.buildPkgLabels(targetPond)],
      defaultPickerValue: [value, 0]
    });
  },

  onDefaultPickerChange(e) {
    const val = Array.isArray(e.detail.value) ? e.detail.value : [0, 0];
    const pIdx = Number(val[0]) || 0;
    const kIdx = Number(val[1]) || 0;
    const pond = (this.data.ponds || [])[pIdx] || null;
    const pkgs = (pond && pond.packages) || [];
    const pkg = pkgs[kIdx] || pkgs[0] || null;
    this.setData({
      selectedPondIndex: pIdx,
      selectedPkgIndex: kIdx,
      defaultMultiRange: [this.data.pondNames, this.buildPkgLabels(pond)],
      defaultPickerValue: [pIdx, kIdx],
      currentPond: pond,
      currentPkg: pkg,
      fee: pkg ? String(pkg.fee) : this.data.fee,
      durationHours: pkg ? String(pkg.durationHours) : this.data.durationHours
    });
    this.recalcPreview();
  },

  openPkgSheet(e) {
    const targetId = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || '';
    let pondIdx = this.data.selectedPondIndex;
    let pkgIdx = this.data.selectedPkgIndex;
    let title = '选择默认钓场与套餐';
    if (targetId) {
      const row = this.data.entryRows.find(r => r.playerId === targetId);
      if (row) {
        title = `为「${row.name}」选择钓场与套餐`;
        pondIdx = row.pickerValue ? row.pickerValue[0] : pondIdx;
        pkgIdx = row.pickerValue ? row.pickerValue[1] : pkgIdx;
      }
    }
    this.setData({
      showPkgSheet: true,
      pkgSheetTargetId: targetId,
      pkgSheetTitle: title,
      pkgSheetPondIdx: pondIdx,
      pkgSheetPkgIdx: pkgIdx
    });
  },

  closePkgSheet() {
    this.setData({ showPkgSheet: false });
  },

  onSheetSelectPond(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const pond = (this.data.ponds || [])[idx];
    const pkgs = (pond && pond.packages) || [];
    let defaultPkgIdx = 0;
    if (pond && String(pond.name || '').includes('天天笑')) {
      const fourH = pkgs.findIndex(k => Number(k.durationHours) === 4 || String(k.name || '').includes('4小时'));
      if (fourH >= 0) defaultPkgIdx = fourH;
    }
    this.setData({ pkgSheetPondIdx: idx, pkgSheetPkgIdx: defaultPkgIdx });
  },

  onSheetSelectPkg(e) {
    const kIdx = Number(e.currentTarget.dataset.index) || 0;
    const pIdx = this.data.pkgSheetPondIdx;
    const targetId = this.data.pkgSheetTargetId;
    const pond = (this.data.ponds || [])[pIdx] || null;
    const pkgs = (pond && pond.packages) || [];
    const pkg = pkgs[kIdx] || pkgs[0] || null;

    if (!targetId) {
      this.setData({
        showPkgSheet: false,
        selectedPondIndex: pIdx,
        selectedPkgIndex: kIdx,
        defaultMultiRange: [this.data.pondNames, this.buildPkgLabels(pond)],
        defaultPickerValue: [pIdx, kIdx],
        currentPond: pond,
        currentPkg: pkg,
        fee: pkg ? String(pkg.fee) : this.data.fee,
        durationHours: pkg ? String(pkg.durationHours) : this.data.durationHours
      });
    } else {
      const isSameAsDefault = pIdx === this.data.selectedPondIndex && kIdx === this.data.selectedPkgIndex;
      const rows = this.data.entryRows.map(r =>
        r.playerId === targetId
          ? {
              ...r,
              customPondIdx: isSameAsDefault ? null : pIdx,
              customPkgIdx: isSameAsDefault ? null : kIdx,
              manualShangAn: null
            }
          : r
      );
      this.setData({
        showPkgSheet: false,
        entryRows: rows
      });
    }
    this.recalcPreview();
  },

  clearSelectedPlayers() {
    const rows = this.data.entryRows.map(r => ({ ...r, selected: false }));
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  openQuickPasteModal() {
    this.setData({ showQuickPasteModal: true, quickPasteText: '' });
  },

  closeQuickPasteModal() {
    this.setData({ showQuickPasteModal: false, keyboardHeight: 0 });
  },

  onQuickPasteInput(e) {
    this.setData({ quickPasteText: e.detail.value });
  },

  applyQuickPaste() {
    const raw = String(this.data.quickPasteText || '').replace(/[\u2005\u00a0\u3000]+/g, ' ').trim();
    if (!raw) {
      wx.showToast({ title: '请先粘贴或输入成绩文本', icon: 'none' });
      return;
    }
    const { entryRows, ponds, selectedPondIndex, selectedPkgIndex } = this.data;

    // 按选手姓名出现的位置自动分段（同时支持多行粘贴 & 同行空格/逗号连续粘贴）
    const sortedPlayers = [...entryRows].sort((a, b) => b.name.length - a.name.length);
    const hits = [];
    for (const p of sortedPlayers) {
      if (!p.name) continue;
      let pos = raw.indexOf(p.name);
      while (pos !== -1) {
        const overlaps = hits.some(h => pos >= h.index && pos < h.index + h.player.name.length);
        if (!overlaps) {
          hits.push({ index: pos, player: p });
        }
        pos = raw.indexOf(p.name, pos + p.name.length);
      }
    }
    hits.sort((a, b) => a.index - b.index);

    if (hits.length === 0) {
      wx.showToast({ title: '未匹配到选手姓名，请检查格式', icon: 'none' });
      return;
    }

    const matchedMap = {};
    for (let i = 0; i < hits.length; i++) {
      const { index, player } = hits[i];
      const end = i + 1 < hits.length ? hits[i + 1].index : raw.length;
      const segment = raw.slice(index, end).trim();

      // 尝试匹配该段是否指定了不同钓场
      let customPondIdx = null;
      let customPkgIdx = null;
      const foundPondIdx = ponds.findIndex(p => {
        const shortName = String(p.name || '').replace(/^杭州/, '').replace(/(垂钓基地|垂钓园|钓场|欢乐塘)$/, '');
        return segment.includes(p.name) || (shortName.length >= 2 && segment.includes(shortName));
      });
      const targetPondIdx = foundPondIdx >= 0 ? foundPondIdx : selectedPondIndex;
      const targetPond = ponds[targetPondIdx];

      // 尝试匹配该段是否指定了不同时长（如 3小时 / 三小时 / 4h）
      const durMatch = segment.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个?小时|h|H)/);
      const parsedDur = durMatch ? parseChineseNumber(durMatch[1]) : NaN;
      if (targetPond && (foundPondIdx >= 0 || Number.isFinite(parsedDur))) {
        const pkgs = targetPond.packages || [];
        let kIdx = targetPondIdx === selectedPondIndex ? selectedPkgIndex : 0;
        if (Number.isFinite(parsedDur)) {
          const matchedPkgIdx = pkgs.findIndex(
            k => Number(k.durationHours) === parsedDur && !/不回鱼|掐鱼|开机/.test(String(k.name || ''))
          );
          if (matchedPkgIdx >= 0) kIdx = matchedPkgIdx;
          else {
            const anyDurIdx = pkgs.findIndex(k => Number(k.durationHours) === parsedDur);
            if (anyDurIdx >= 0) kIdx = anyDurIdx;
          }
        }
        if (targetPondIdx !== selectedPondIndex || kIdx !== selectedPkgIndex) {
          customPondIdx = targetPondIdx;
          customPkgIdx = kIdx;
        }
      }

      // 去除选手名与时长片段后再提取重量与尾数，避免把“3小时”里的3当成重量
      const cleaned = segment
        .slice(player.name.length)
        .replace(/(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个?小时|h|H)/g, ' ');
      const fishMatch = cleaned.match(/(\d+)\s*(?:尾|条|个)/);
      const withoutFish = cleaned.replace(/(\d+)\s*(?:尾|条|个)/g, ' ');
      const weightMatch = withoutFish.match(/(\d+(?:\.\d+)?)\s*斤/) || withoutFish.match(/(\d+(?:\.\d+)?)/);

      matchedMap[player.playerId] = {
        weight: weightMatch ? weightMatch[1] : '',
        fishCount: fishMatch ? fishMatch[1] : '',
        customPondIdx,
        customPkgIdx
      };
    }

    const matchedIds = Object.keys(matchedMap);
    const nextRows = entryRows.map(r => {
      const m = matchedMap[r.playerId];
      if (!m) return { ...r, selected: false };
      return {
        ...r,
        selected: true,
        weight: m.weight,
        fishCount: m.fishCount,
        customPondIdx: m.customPondIdx,
        customPkgIdx: m.customPkgIdx,
        manualShangAn: null
      };
    });

    this.setData({
      entryRows: nextRows,
      showQuickPasteModal: false,
      keyboardHeight: 0
    });
    this.recalcPreview();
    wx.showToast({ title: `已填入 ${matchedIds.length} 人`, icon: 'success' });
  },

  buildPkgLabels(pond) {
    const pkgs = (pond && pond.packages) || [];
    if (pkgs.length === 0) return ['暂无套餐'];
    return pkgs.map(k => `${k.name}（${k.durationHours}h·¥${k.fee}）`);
  },

  onDateChange(e) {
    this.setData({ matchDate: e.detail.value });
  },

  selectPond(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const pond = this.data.ponds[idx];
    const pkgs = (pond && pond.packages) || [];
    let defaultPkgIdx = 0;
    if (pond && String(pond.name || '').includes('天天笑')) {
      const fourH = pkgs.findIndex(k => Number(k.durationHours) === 4 || String(k.name || '').includes('4小时'));
      if (fourH >= 0) defaultPkgIdx = fourH;
    }
    const pkg = pkgs[defaultPkgIdx] || null;
    this.setData({
      selectedPondIndex: idx,
      selectedPkgIndex: defaultPkgIdx,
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

  onPlayerPickerColumnChange(e) {
    const id = e.currentTarget.dataset.id;
    const { column, value } = e.detail;
    if (column !== 0) return;
    const ponds = this.data.ponds || [];
    const targetPond = ponds[value] || null;
    const newPkgLabels = this.buildPkgLabels(targetPond);
    const rows = this.data.entryRows.map(r => {
      if (r.playerId !== id) return r;
      return {
        ...r,
        multiRange: [this.data.pondNames, newPkgLabels],
        pickerValue: [value, 0]
      };
    });
    this.setData({ entryRows: rows });
  },

  onPlayerPickerChange(e) {
    const id = e.currentTarget.dataset.id;
    const val = Array.isArray(e.detail.value) ? e.detail.value : [0, 0];
    const pIdx = Number(val[0]) || 0;
    const kIdx = Number(val[1]) || 0;
    const isSameAsDefault = pIdx === this.data.selectedPondIndex && kIdx === this.data.selectedPkgIndex;
    const rows = this.data.entryRows.map(r =>
      r.playerId === id
        ? {
            ...r,
            customPondIdx: isSameAsDefault ? null : pIdx,
            customPkgIdx: isSameAsDefault ? null : kIdx,
            manualShangAn: null
          }
        : r
    );
    this.setData({ entryRows: rows });
    this.recalcPreview();
  },

  onDurationInput(e) {
    this.setData({ durationHours: e.detail.value });
    this.recalcPreview();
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
    const { ponds, pondNames, currentPond, currentPkg, selectedPondIndex, selectedPkgIndex, fee, durationHours, entryRows, activeRule } = this.data;
    const defaultFee = parseFloat(fee) || 0;
    const defaultDuration = parseFloat(durationHours) || 4;
    const line = calculateShangAnLine(defaultFee, currentPkg);
    const shangAnLineText = line === null ? '无法仅靠回鱼回本' : `≥ ${line} 斤`;

    const stateMap = {};
    const enrichedRows = entryRows.map(r => {
      stateMap[r.playerId] = { name: r.name, currentTier: r.currentTier };
      const hasCustom = r.customPondIdx !== null && r.customPondIdx !== undefined && ponds[r.customPondIdx];
      const rowPondIdx = hasCustom ? r.customPondIdx : selectedPondIndex;
      const rowPond = ponds[rowPondIdx] || currentPond;
      const rowPkgs = (rowPond && rowPond.packages) || [];
      const rowPkgIdx = hasCustom
        ? Math.min(Number(r.customPkgIdx) || 0, Math.max(0, rowPkgs.length - 1))
        : selectedPkgIndex;
      const rowPkg = rowPkgs[rowPkgIdx] || currentPkg;
      const rowFee = hasCustom ? (Number(rowPkg && rowPkg.fee) || 0) : defaultFee;
      const rowDuration = hasCustom ? (Number(rowPkg && rowPkg.durationHours) || 4) : defaultDuration;

      const evalRes = evaluateShangAn({
        weight: parseFloat(r.weight) || 0,
        fee: rowFee,
        pkg: rowPkg,
        manualShangAn: r.manualShangAn
      });
      return {
        ...r,
        isCustomized: Boolean(hasCustom),
        multiRange: [pondNames, this.buildPkgLabels(rowPond)],
        pickerValue: [rowPondIdx, rowPkgIdx],
        effectivePondId: rowPond ? rowPond._id : '',
        effectivePondName: rowPond ? rowPond.name : '黑坑钓场',
        effectivePkgId: rowPkg ? rowPkg.id : '',
        effectivePkgName: rowPkg ? rowPkg.name : '',
        effectiveTiersText: rowPkg ? (rowPkg.tiersText || '') : '',
        effectiveDuration: rowDuration,
        effectiveFee: rowFee,
        returnAmount: evalRes.returnAmount,
        appliedRate: evalRes.appliedRate,
        profit: evalRes.profit,
        profitAbs: Math.abs(evalRes.profit),
        computedShangAn: evalRes.isShangAn
      };
    });

    const activeEntries = enrichedRows
      .filter(r => r.selected)
      .map(r => ({
        playerId: r.playerId,
        pondId: r.effectivePondId,
        pondName: r.effectivePondName,
        packageId: r.effectivePkgId,
        packageName: r.effectivePkgName,
        tiersText: r.effectiveTiersText,
        durationHours: r.effectiveDuration,
        weight: parseFloat(r.weight) || 0,
        fishCount: parseInt(r.fishCount, 10) || 0,
        fee: r.effectiveFee,
        returnAmount: r.returnAmount,
        profit: r.profit,
        isShangAn: r.computedShangAn
      }));

    const uniquePonds = new Set(activeEntries.map(e => e.pondName).filter(Boolean));
    const uniqueDurs = new Set(activeEntries.map(e => e.durationHours));
    const previewScored = scoreMatch(activeEntries, stateMap, activeRule, { defaultDurationHours: defaultDuration }).map(item => ({
      ...item,
      zhanMaTargetText: (item.zhanMaTargets || []).join('、')
    }));

    const stickySummaryText = previewScored.length > 0
      ? previewScored.map(p => `#${p.rank}${p.name}+${p.totalPoints}`).join('  ')
      : '请先勾选参赛选手并录入重量';

    this.setData({
      shangAnLineText,
      isCrossPondPreview: uniquePonds.size > 1,
      isMixedDurationPreview: uniqueDurs.size > 1,
      selectedCount: activeEntries.length,
      stickySummaryText,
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
        pondId: e.pondId || (currentPond ? currentPond._id : ''),
        pondName: e.pondName || (currentPond ? currentPond.name : '黑坑钓场'),
        packageId: e.packageId || (currentPkg ? currentPkg.id : ''),
        packageName: e.packageName || (currentPkg ? currentPkg.name : ''),
        tiersText: e.tiersText || (currentPkg ? currentPkg.tiersText : ''),
        durationHours: e.durationHours || parseFloat(durationHours) || 4,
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
        title: res.merged ? '🎉 已自动合并同日赛果并重算！' : '🎉 本场结算完成！',
        content: res.merged
          ? '已与当日已有记录合并排名（不同时长自动按时均重排名），积分榜与段位进度已同步更新。'
          : '积分榜与段位进度已自动更新。是否立即复制微信群单场战报？',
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
