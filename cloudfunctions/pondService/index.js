const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { parseTiersText, parsePondImportLine } = require('./scoringEngine');

/**
 * 黑坑钓场、多套餐与阶梯回鱼标准管理（支持文本批量导入，写操作仅管理员可用）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'list', pondId, data, packageData, importText } = event;
  const col = db.collection('ponds');

  if (action === 'list') {
    const res = await col.where({ isActive: true }).get();
    return { ok: true, ponds: res.data };
  }

  // 管理员鉴权
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
  if (!user || user.role !== 'admin') {
    return { ok: false, message: '仅管理员可新增、修改或导入黑坑钓场收费标准' };
  }

  function normalizePackage(pkg) {
    const tiersText = String(pkg.tiersText || '').trim();
    const parsedTiers = parseTiersText(tiersText);
    const isTiered = pkg.returnMode === 'tiered' || parsedTiers.length > 0;
    return {
      id: pkg.id || 'pkg_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: String(pkg.name || '标准套餐').trim(),
      durationHours: Number(pkg.durationHours) || 4,
      fee: Number(pkg.fee) || 0,
      returnMode: isTiered ? 'tiered' : 'fixed',
      tierCalcMode: pkg.tierCalcMode || 'bracket_cap',
      fixedRate: isTiered ? 0 : (Number(pkg.fixedRate) || 5),
      tiersText: isTiered ? tiersText : `固定回鱼 ${Number(pkg.fixedRate) || 5}元/斤`,
      tiers: isTiered ? parsedTiers : []
    };
  }

  if (action === 'create') {
    const name = String(data?.name || '').trim();
    if (!name) return { ok: false, message: '钓场名称不能为空' };
    const packages = (data.packages || []).map(normalizePackage);
    const doc = {
      name,
      district: String(data.district || '杭州市').trim(),
      address: String(data.address || '').trim(),
      openHours: String(data.openHours || '06:00-22:00').trim(),
      phone: String(data.phone || '').trim(),
      fishTypes: Array.isArray(data.fishTypes) ? data.fishTypes : ['鲤鱼'],
      packages,
      isActive: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const addRes = await col.add({ data: doc });
    return { ok: true, pond: { _id: addRes._id, ...doc } };
  }

  if (action === 'update') {
    if (!pondId) return { ok: false, message: '缺少钓场 ID' };
    const patch = { updatedAt: Date.now() };
    if (data?.name !== undefined) patch.name = String(data.name).trim();
    if (data?.district !== undefined) patch.district = String(data.district).trim();
    if (data?.openHours !== undefined) patch.openHours = String(data.openHours).trim();
    if (data?.phone !== undefined) patch.phone = String(data.phone).trim();
    if (Array.isArray(data?.fishTypes)) patch.fishTypes = data.fishTypes;
    if (Array.isArray(data?.packages)) patch.packages = data.packages.map(normalizePackage);

    await col.doc(pondId).update({ data: patch });
    return { ok: true };
  }

  if (action === 'addPackage') {
    if (!pondId || !packageData) return { ok: false, message: '缺少钓场或套餐参数' };
    const pondRes = await col.doc(pondId).get();
    const packages = [...(pondRes.data.packages || []), normalizePackage(packageData)];
    await col.doc(pondId).update({ data: { packages, updatedAt: Date.now() } });
    return { ok: true, packages };
  }

  if (action === 'updatePackage') {
    if (!pondId || !packageData || !packageData.id) return { ok: false, message: '缺少钓场或套餐 ID' };
    const pondRes = await col.doc(pondId).get();
    const normalized = normalizePackage(packageData);
    const packages = (pondRes.data.packages || []).map(k => (k.id === packageData.id ? normalized : k));
    await col.doc(pondId).update({ data: { packages, updatedAt: Date.now() } });
    return { ok: true, packages };
  }

  if (action === 'deletePackage') {
    const { packageId } = event;
    if (!pondId || !packageId) return { ok: false, message: '缺少钓场或套餐 ID' };
    const pondRes = await col.doc(pondId).get();
    const packages = (pondRes.data.packages || []).filter(k => k.id !== packageId);
    await col.doc(pondId).update({ data: { packages, updatedAt: Date.now() } });
    return { ok: true, packages };
  }

  if (action === 'importText') {
    const lines = String(importText || '').split('\n').map(s => s.trim()).filter(Boolean);
    let added = 0;
    let updated = 0;
    for (const line of lines) {
      const parsed = parsePondImportLine(line);
      if (!parsed) continue;
      const existing = await col.where({ name: parsed.pondName }).get();
      if (existing.data.length > 0) {
        const pond = existing.data[0];
        const packages = [...(pond.packages || []), parsed.packageData];
        await col.doc(pond._id).update({ data: { packages, updatedAt: Date.now() } });
        updated++;
      } else {
        await col.add({
          data: {
            name: parsed.pondName,
            district: '杭州市',
            openHours: '06:00-22:00',
            fishTypes: ['鲤鱼'],
            packages: [parsed.packageData],
            isActive: true,
            createdAt: Date.now(),
            updatedAt: Date.now()
          }
        });
        added++;
      }
    }
    return { ok: true, added, updated };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
