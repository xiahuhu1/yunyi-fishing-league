/**
 * 微信云函数统一调用封装（含读缓存、并发去重、写操作自动失效与页面快照秒开）
 */

const READ_ACTION_TTL = {
  'authService:me': 20000,
  'authService:listBoundUsers': 15000,
  'pondService:list': 30000,
  'playerService:list': 20000,
  'seasonService:current': 15000,
  'seasonService:list': 20000,
  'matchService:list': 15000,
  'checkinService:listToday': 5000
};

const memCache = new Map();
const inFlight = new Map();

function buildCacheKey(name, data) {
  const keys = Object.keys(data || {}).sort();
  const norm = {};
  keys.forEach(k => {
    if (data[k] !== undefined) norm[k] = data[k];
  });
  return `${name}:${JSON.stringify(norm)}`;
}

function getReadTtl(name, data) {
  const action = (data && data.action) || '';
  return READ_ACTION_TTL[`${name}:${action}`] || 0;
}

function clearCloudCache() {
  memCache.clear();
}

function callCloud(name, data = {}, options = {}) {
  const { loadingText = '', silent = false, forceRefresh = false } = options;
  const ttl = getReadTtl(name, data);
  const cacheKey = ttl > 0 ? buildCacheKey(name, data) : '';

  if (ttl > 0 && !forceRefresh) {
    const cached = memCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ttl) {
      return Promise.resolve(cached.value);
    }
    if (inFlight.has(cacheKey)) {
      return inFlight.get(cacheKey);
    }
  }

  if (loadingText) {
    wx.showLoading({ title: loadingText, mask: true });
  }

  const req = wx.cloud
    .callFunction({ name, data })
    .then(res => {
      if (loadingText) wx.hideLoading();
      const result = res.result || {};
      if (result.ok === false && !silent && result.message) {
        wx.showToast({ title: result.message, icon: 'none', duration: 2600 });
      }
      if (ttl > 0) {
        if (result.ok !== false) {
          memCache.set(cacheKey, { ts: Date.now(), value: result });
        }
      } else if (result.ok !== false) {
        // 写操作成功后自动清空读缓存，确保紧接着的刷新拿到最新数据
        clearCloudCache();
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
    })
    .finally(() => {
      if (cacheKey) inFlight.delete(cacheKey);
    });

  if (cacheKey) {
    inFlight.set(cacheKey, req);
  }
  return req;
}

function loadPageCache(pageKey) {
  try {
    const raw = wx.getStorageSync(`page_snap_v1_${pageKey}`);
    return raw && typeof raw === 'object' ? raw : null;
  } catch (_) {
    return null;
  }
}

function savePageCache(pageKey, data) {
  try {
    wx.setStorage({
      key: `page_snap_v1_${pageKey}`,
      data
    });
  } catch (_) {
    // 忽略本地存储空间不足等非致命异常
  }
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
  clearCloudCache,
  loadPageCache,
  savePageCache,
  formatElapsed,
  getTodayStr
};
