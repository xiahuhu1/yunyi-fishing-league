const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

/**
 * 选手档案管理（读取全员开放；本人可编辑自己的微信头像/昵称/宣言/装备；新增与改段位仅管理员可用）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'list', playerId, data } = event;
  const col = db.collection('players');

  if (action === 'list') {
    const res = await col.where({ isActive: true }).get();
    return { ok: true, players: res.data };
  }

  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];

  async function syncStandingSnapshot(pid, patch) {
    try {
      const seasonRes = await db.collection('seasons').where({ isCurrent: true }).limit(1).get();
      const season = seasonRes.data[0];
      if (!season || !Array.isArray(season.standings)) return;
      let changed = false;
      const standings = season.standings.map(s => {
        if (s.playerId !== pid) return s;
        changed = true;
        return {
          ...s,
          name: patch.name !== undefined ? patch.name : s.name,
          avatarText: patch.avatarText !== undefined ? patch.avatarText : s.avatarText,
          avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : (s.avatarUrl || '')
        };
      });
      if (changed) {
        await db.collection('seasons').doc(season._id).update({
          data: { standings, updatedAt: Date.now() }
        });
      }
    } catch (_) {
      // ignore snapshot sync failure
    }
  }

  // 本人自助更新微信头像、昵称、宣言、装备（普通选手与管理员均可用）
  if (action === 'updateSelfProfile') {
    if (!user || !user.playerId) {
      return { ok: false, message: '请先绑定您的选手身份' };
    }
    const patch = { updatedAt: Date.now() };
    if (data?.name !== undefined) {
      const cleanName = String(data.name).trim();
      if (!cleanName) return { ok: false, message: '昵称不能为空' };
      patch.name = cleanName;
      patch.avatarText = cleanName.slice(-1);
    }
    if (data && data.avatarBase64) {
      const cleanB64 = String(data.avatarBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      try {
        const upRes = await cloud.uploadFile({
          cloudPath: `avatars/${user.playerId}_${Date.now()}.jpg`,
          fileContent: Buffer.from(cleanB64, 'base64')
        });
        patch.avatarUrl = upRes.fileID;
      } catch (uploadErr) {
        console.warn('server cloud.uploadFile failed, fallback to inline data URI:', uploadErr);
        if (cleanB64.length > 200000) {
          return { ok: false, message: '头像图片过大，请换一张更小的图片' };
        }
        patch.avatarUrl = `data:image/jpeg;base64,${cleanB64}`;
      }
    } else if (data && data.avatarUrl !== undefined) {
      patch.avatarUrl = String(data.avatarUrl || '').trim();
    }
    if (data?.motto !== undefined) {
      patch.motto = String(data.motto || '').trim();
    }
    if (data?.gear !== undefined) {
      patch.gear = String(data.gear || '').trim();
    }
    await col.doc(user.playerId).update({ data: patch });
    await syncStandingSnapshot(user.playerId, patch);
    return { ok: true, playerId: user.playerId, patch };
  }

  // 其余写操作强制校验管理员权限
  if (!user || user.role !== 'admin') {
    return { ok: false, message: '仅管理员可新增或修改选手档案' };
  }

  if (action === 'create') {
    const name = String(data?.name || '').trim();
    if (!name) return { ok: false, message: '选手昵称不能为空' };
    const doc = {
      name,
      avatarText: String(data.avatarText || name.slice(-1)).slice(0, 1),
      avatarColor: data.avatarColor || '#2563eb',
      currentTier: Math.max(0, Math.min(4, Number(data.currentTier) || 0)),
      motto: String(data.motto || '').trim(),
      gear: String(data.gear || '').trim(),
      isActive: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await col.add({ data: doc });
    return { ok: true, player: { _id: addRes._id, ...doc } };
  }

  if (action === 'update') {
    if (!playerId) return { ok: false, message: '缺少选手 ID' };
    const patch = {
      updatedAt: Date.now()
    };
    if (data?.name !== undefined) patch.name = String(data.name).trim();
    if (data?.avatarText !== undefined) patch.avatarText = String(data.avatarText).trim().slice(0, 1);
    if (data?.avatarColor !== undefined) patch.avatarColor = data.avatarColor;
    if (data?.avatarUrl !== undefined) patch.avatarUrl = String(data.avatarUrl || '').trim();
    if (data?.currentTier !== undefined) patch.currentTier = Math.max(0, Math.min(4, Number(data.currentTier) || 0));
    if (data?.motto !== undefined) patch.motto = String(data.motto).trim();
    if (data?.gear !== undefined) patch.gear = String(data.gear).trim();

    await col.doc(playerId).update({ data: patch });
    await syncStandingSnapshot(playerId, patch);
    return { ok: true };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
