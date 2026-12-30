/**
 * 微信云函数统一调用封装
 */

function callCloud(name, data = {}, options = {}) {
  const { loadingText = '', silent = false } = options;
  if (loadingText) {
    wx.showLoading({ title: loadingText, mask: true });
  }
  return wx.cloud
    .callFunction({ name, data })
    .then(res => {
      if (loadingText) wx.hideLoading();
      const result = res.result || {};
      if (result.ok === false && !silent && result.message) {
        wx.showToast({ title: result.message, icon: 'none', duration: 2600 });
      }
      return result;
    })
    .catch(err => {
      if (loadingText) wx.hideLoading();
      console.error(`callCloud [${name}] error:`, err);
      if (!silent) {
        wx.showToast({ title: '云服务调用失败，请检查云环境配置', icon: 'none', duration: 2600 });
      }
      throw err;
    });
}

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

module.exports = {
  callCloud,
  formatElapsed,
  getTodayStr
};
