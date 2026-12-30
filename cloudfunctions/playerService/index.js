const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

/**
 * 选手档案管理（读取全员开放；新增与修改仅管理员可用）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'list', playerId, data } = event;
  const col = db.collection('players');

  if (action === 'list') {
    const res = await col.where({ isActive: true }).get();
    return { ok: true, players: res.data };
  }

  // 写操作强制校验管理员权限
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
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
    if (data?.currentTier !== undefined) patch.currentTier = Math.max(0, Math.min(4, Number(data.currentTier) || 0));
    if (data?.motto !== undefined) patch.motto = String(data.motto).trim();
    if (data?.gear !== undefined) patch.gear = String(data.gear).trim();

    await col.doc(playerId).update({ data: patch });
    return { ok: true };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
