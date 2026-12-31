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

  async function resolveSuperAdmin(userDoc) {
    if (!userDoc || userDoc.role !== 'admin') return false;
    if (typeof userDoc.isSuperAdmin === 'boolean') return userDoc.isSuperAdmin;
    if (userDoc.playerId === 'p_wufuhu') return true;
    const adminsRes = await usersCol.where({ role: 'admin' }).limit(50).get();
    const admins = adminsRes.data || [];
    const explicitSuper = admins.find(a => a.isSuperAdmin === true || a.playerId === 'p_wufuhu');
    if (explicitSuper) return explicitSuper.openid === userDoc.openid;
    admins.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return Boolean(admins[0] && admins[0].openid === userDoc.openid);
  }

  const me = await getOrCreateUser();
  const meIsSuperAdmin = await resolveSuperAdmin(me);

  if (action === 'me') {
    const playersRes = await db.collection('players').where({ isActive: true }).get();
    return { ok: true, user: { ...me, isSuperAdmin: meIsSuperAdmin }, players: playersRes.data };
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
    const expectedCode = process.env.ADMIN_SECRET || '339303xiaHU';
    if (String(adminCode || '').trim() !== String(expectedCode)) {
      return { ok: false, message: '管理员口令不正确' };
    }
    await usersCol.doc(me._id).update({
      data: { role: 'admin', updatedAt: Date.now() }
    });
    return { ok: true, user: { ...me, role: 'admin' } };
  }

  if (action === 'listBoundUsers') {
    if (me.role !== 'admin') return { ok: false, message: '仅管理员可查看绑定列表' };
    const allUsers = await usersCol.limit(100).get();
    const admins = allUsers.data.filter(u => u.role === 'admin');
    const explicitSuper = admins.find(a => a.isSuperAdmin === true || a.playerId === 'p_wufuhu');
    const sortedAdmins = [...admins].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const superOpenid = explicitSuper ? explicitSuper.openid : (sortedAdmins[0] ? sortedAdmins[0].openid : '');
    return {
      ok: true,
      users: allUsers.data.map(u => {
        const isSuper = u.role === 'admin' && (typeof u.isSuperAdmin === 'boolean' ? u.isSuperAdmin : u.openid === superOpenid);
        return {
          openid: u.openid,
          playerId: u.playerId || '',
          role: u.role || 'player',
          isSuperAdmin: isSuper
        };
      })
    };
  }

  if (action === 'togglePlayerAdmin') {
    if (!meIsSuperAdmin) return { ok: false, message: '仅主管理员可设置或取消副管理员' };
    const { makeAdmin } = event;
    if (!playerId) return { ok: false, message: '缺少选手 ID' };
    const targetRes = await usersCol.where({ playerId }).get();
    if (targetRes.data.length === 0) {
      return { ok: false, message: '该选手尚未绑定微信号，请先让对方打开小程序点击「绑定为我本人」' };
    }
    const target = targetRes.data[0];
    if (target.openid === OPENID && !makeAdmin) {
      return { ok: false, message: '不能取消您自己的管理员权限' };
    }
    const nextRole = makeAdmin ? 'admin' : 'player';
    await usersCol.doc(target._id).update({
      data: { role: nextRole, isSuperAdmin: false, updatedAt: Date.now() }
    });
    return { ok: true, role: nextRole, isSuperAdmin: false };
  }

  if (action === 'unbindPlayer') {
    if (me.role !== 'admin') return { ok: false, message: '仅管理员可解除选手微信绑定' };
    if (!playerId) return { ok: false, message: '缺少选手 ID' };
    const targetRes = await usersCol.where({ playerId }).get();
    if (targetRes.data.length === 0) {
      return { ok: false, message: '该选手当前未绑定微信号' };
    }
    for (const u of targetRes.data) {
      await usersCol.doc(u._id).update({
        data: { playerId: '', updatedAt: Date.now() }
      });
    }
    return { ok: true };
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
