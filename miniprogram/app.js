const { callCloud } = require('./utils/cloud');

App({
  globalData: {
    user: null,
    players: [],
    ponds: [],
    pendingImportData: null
  },

  onLaunch() {
    if (!wx.cloud) {
      wx.showModal({
        title: '提示',
        content: '请使用 2.2.3 或以上版本基础库以支持微信云开发',
        showCancel: false
      });
      return;
    }
    wx.cloud.init({
      traceUser: true
    });
    this.refreshAuth();
  },

  async refreshAuth(forceRefresh = false) {
    try {
      const res = await callCloud('authService', { action: 'me' }, { silent: true, forceRefresh });
      if (res && res.ok) {
        this.globalData.user = res.user;
        this.globalData.players = res.players || [];
      }
      return res;
    } catch (err) {
      console.warn('refreshAuth warning:', err);
      return null;
    }
  }
});
