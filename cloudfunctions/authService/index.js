const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

/**
 * 微信 OPENID 静默登录、绑定本人选手身份与管理员口令提权
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'me', playerId, adminCode, targetOpenid, role } = event;
  const usersCol = db.collection('users');

  async function getOrCreateUser() {
    const res = await usersCol.where({ openid: OPENID }).get();
    if (res.data.length > 0) return res.data[0];
    const doc = {
      openid: OPENID,
      role: 'player',
      playerId: '',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await usersCol.add({ data: doc });
    return { _id: addRes._id, ...doc };
  }

  const me = await getOrCreateUser();

  if (action === 'me') {
    const playersRes = await db.collection('players').where({ isActive: true }).get();
    return { ok: true, user: me, players: playersRes.data };
  }

  if (action === 'bindPlayer') {
    if (!playerId) return { ok: false, message: '请选择要绑定的选手身份' };
    // 检查该选手是否已被其他微信号绑定
    const occupied = await usersCol.where({ playerId }).get();
    if (occupied.data.some(u => u.openid !== OPENID)) {
      return { ok: false, message: '该选手身份已被其他微信号绑定，请联系管理员处理' };
    }
    await usersCol.doc(me._id).update({
      data: { playerId, updatedAt: Date.now() }
    });
    return { ok: true, user: { ...me, playerId } };
  }

  if (action === 'claimAdmin') {
    // 管理员口令可在云函数环境变量 ADMIN_SECRET 配置，默认 202788
    const expectedCode = process.env.ADMIN_SECRET || '202788';
    if (String(adminCode || '').trim() !== String(expectedCode)) {
      return { ok: false, message: '管理员口令不正确' };
    }
    await usersCol.doc(me._id).update({
      data: { role: 'admin', updatedAt: Date.now() }
    });
    return { ok: true, user: { ...me, role: 'admin' } };
  }

  if (action === 'setRole') {
    if (me.role !== 'admin') return { ok: false, message: '仅管理员可调整角色' };
    if (!targetOpenid || !['admin', 'player'].includes(role)) {
      return { ok: false, message: '参数无效' };
    }
    const targetRes = await usersCol.where({ openid: targetOpenid }).get();
    if (targetRes.data.length === 0) return { ok: false, message: '目标用户不存在' };
    await usersCol.doc(targetRes.data[0]._id).update({
      data: { role, updatedAt: Date.now() }
    });
    return { ok: true };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
