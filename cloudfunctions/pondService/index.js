const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { parseTiersText, inferTierCalcMode, parsePondImportText } = require('./scoringEngine');
const { INITIAL_PONDS } = require('./defaults');

/**
 * 黑坑钓场、多套餐与阶梯回鱼标准管理（支持文本批量导入，写操作仅管理员可用）
 */
exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action = 'list', pondId, data, packageData, importText } = event;
  const col = db.collection('ponds');

  if (action === 'list') {
    const res = await col.where({ isActive: true }).get();
    const ponds = (res.data || []).map(pond => {
      const fallback = INITIAL_PONDS.find(p => p._id === pond._id || p.name === pond.name);
      if (!fallback) return pond;
      const merged = { ...pond };
      if ((!merged.address || String(merged.address).startsWith('高德导航')) && fallback.address) {
        merged.address = fallback.address;
      }
      if (merged.latitude === undefined || merged.latitude === null || merged.longitude === undefined || merged.longitude === null) {
        merged.latitude = fallback.latitude;
        merged.longitude = fallback.longitude;
        if (!merged.geofenceRadius) merged.geofenceRadius = fallback.geofenceRadius || 2000;
      }
      return merged;
    });
    ponds.sort((a, b) => {
      const aTop = a._id === 'pond_tiantianxiao' || String(a.name || '').includes('天天笑') ? 0 : 1;
      const bTop = b._id === 'pond_tiantianxiao' || String(b.name || '').includes('天天笑') ? 0 : 1;
      return aTop - bTop;
    });
    return { ok: true, ponds };
  }

  // 管理员鉴权
  const userRes = await db.collection('users').where({ openid: OPENID }).get();
  const user = userRes.data[0];
  if (!user || user.role !== 'admin') {
    return { ok: false, message: '仅管理员可新增、修改或导入黑坑钓场收费标准' };
  }

  function normalizePackage(pkg) {
    const fee = Number(pkg.fee) || 0;
    const tiersText = String(pkg.tiersText || '').trim();
    const existingTiers = Array.isArray(pkg.tiers) && pkg.tiers.length > 0 ? pkg.tiers : [];
    const parsedFromText = parseTiersText(tiersText, fee);
    const effectiveTiers = parsedFromText.length > 0 ? parsedFromText : existingTiers;
    const isTiered = pkg.returnMode === 'tiered' || effectiveTiers.length > 0;
    const rawRate = pkg.fixedRate !== undefined && pkg.fixedRate !== '' ? Number(pkg.fixedRate) : 5;
    const safeFixedRate = Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 5;
    const minGuaranteeWeight = Math.max(0, Number(pkg.minGuaranteeWeight) || 0);
    return {
      id: pkg.id || 'pkg_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: String(pkg.name || '标准套餐').trim(),
      durationHours: Number(pkg.durationHours) || 4,
      fee,
      returnMode: isTiered ? 'tiered' : 'fixed',
      tierCalcMode: pkg.tierCalcMode || inferTierCalcMode(effectiveTiers),
      minGuaranteeWeight,
      fixedRate: isTiered ? 0 : safeFixedRate,
      tiersText: isTiered ? tiersText : (tiersText || `固定回鱼 ${safeFixedRate}元/斤`),
      tiers: isTiered ? effectiveTiers : []
    };
  }

  if (action === 'syncDefaults') {
    let updated = 0;
    let added = 0;
    for (const pond of INITIAL_PONDS) {
      const { _id, ...rest } = pond;
      const payload = { ...rest, updatedAt: Date.now() };
      let exists = false;
      try {
        const docRes = await col.doc(_id).get();
        if (docRes && docRes.data) exists = true;
      } catch (_) {
        exists = false;
      }
      if (exists) {
        await col.doc(_id).update({ data: payload });
        updated++;
      } else {
        await col.add({ data: { _id, ...payload, createdAt: Date.now() } });
        added++;
      }
    }
    return { ok: true, updated, added };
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
    if (data?.address !== undefined) patch.address = String(data.address).trim();
    if (data?.openHours !== undefined) patch.openHours = String(data.openHours).trim();
    if (data?.phone !== undefined) patch.phone = String(data.phone).trim();
    if (data?.pondRules !== undefined) patch.pondRules = String(data.pondRules).trim();
    if (data?.latitude !== undefined) patch.latitude = Number(data.latitude);
    if (data?.longitude !== undefined) patch.longitude = Number(data.longitude);
    if (data?.geofenceRadius !== undefined) patch.geofenceRadius = Math.max(100, Number(data.geofenceRadius) || 2000);
    if (Array.isArray(data?.fishTypes)) patch.fishTypes = data.fishTypes;
    if (Array.isArray(data?.packages)) patch.packages = data.packages.map(normalizePackage);

    await col.doc(pondId).update({ data: patch });
    return { ok: true };
  }

  if (action === 'updateLocation') {
    if (!pondId) return { ok: false, message: '缺少钓场 ID' };
    const lat = Number(event.latitude);
    const lng = Number(event.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { ok: false, message: '无效的经纬度坐标' };
    }
    const patch = {
      latitude: lat,
      longitude: lng,
      geofenceRadius: Math.max(100, Number(event.geofenceRadius) || 2000),
      updatedAt: Date.now()
    };
    if (event.address) patch.address = String(event.address).trim();
    await col.doc(pondId).update({ data: patch });
    return { ok: true, ...patch };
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

  if (action === 'delete') {
    if (!pondId) return { ok: false, message: '缺少钓场 ID' };
    await col.doc(pondId).update({ data: { isActive: false, updatedAt: Date.now() } });
    return { ok: true };
  }

  if (action === 'importText') {
    const targetPondId = String(event.targetPondId || '').trim();
    const replacePackages = Boolean(event.replacePackages);
    const updateNotice = Boolean(event.updateNotice);

    if (targetPondId) {
      let pondDoc = null;
      try {
        const pondRes = await col.doc(targetPondId).get();
        pondDoc = pondRes && pondRes.data ? pondRes.data : null;
      } catch (_) {
        pondDoc = null;
      }
      if (!pondDoc) {
        return { ok: false, message: '目标钓场不存在，请刷新后重试' };
      }

      const parsed = parsePondImportText(importText, { targetPondName: pondDoc.name });
      if (!parsed.packages || parsed.packages.length === 0) {
        return {
          ok: false,
          message: '未识别到有效套餐，请检查文本是否包含价格与时长（如：88元三小时回鱼2元一斤）'
        };
      }

      const normalizedPkgs = parsed.packages.map(normalizePackage);
      const nextPackages = replacePackages
        ? normalizedPkgs
        : [...(pondDoc.packages || []), ...normalizedPkgs];

      const patch = {
        packages: nextPackages,
        updatedAt: Date.now()
      };
      if (updateNotice && parsed.noticeText) {
        patch.pondRules = parsed.noticeText;
      }

      await col.doc(targetPondId).update({ data: patch });
      return {
        ok: true,
        mode: 'target',
        pondName: pondDoc.name,
        packageCount: normalizedPkgs.length,
        replaced: replacePackages,
        updatedNotice: Boolean(updateNotice && parsed.noticeText),
        added: 0,
        updated: 1
      };
    }

    // 批量新建/更新模式：仅接受带 "|" 分隔的规范行，防止群公告每行被误建为新钓场
    const parsed = parsePondImportText(importText);
    if (!parsed.entries || parsed.entries.length === 0) {
      return {
        ok: false,
        message: '未识别到带「|」分隔的批量格式；导入微信群公告请先在上方选择目标钓场'
      };
    }

    let added = 0;
    let updated = 0;
    for (const entry of parsed.entries) {
      const normalizedPkg = normalizePackage(entry.packageData);
      const existing = await col.where({ name: entry.pondName, isActive: true }).get();
      if (existing.data.length > 0) {
        const pond = existing.data[0];
        const packages = [...(pond.packages || []), normalizedPkg];
        await col.doc(pond._id).update({ data: { packages, updatedAt: Date.now() } });
        updated++;
      } else {
        await col.add({
          data: {
            name: entry.pondName,
            district: '杭州市',
            openHours: '06:00-22:00',
            fishTypes: ['鲤鱼'],
            packages: [normalizedPkg],
            isActive: true,
            createdAt: Date.now(),
            updatedAt: Date.now()
          }
        });
        added++;
      }
    }
    return { ok: true, mode: 'batch', added, updated };
  }

  return { ok: false, message: `未知操作: ${action}` };
};
