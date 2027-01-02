/**
 * 黑客上岸记 — 云医竞钓大师积分赛（2027修订版）核心算分与阶梯回鱼引擎
 * 前后端（小程序实时预览 + 微信云函数权威结算）共用本模块，保证 100% 一致
 */

const TIERS = [
  { level: 0, shortName: '无段位', fullName: '无段位', badge: '🥉' },
  { level: 1, shortName: '三级大师', fullName: '云医三级竞钓大师', badge: '🥈' },
  { level: 2, shortName: '二级大师', fullName: '云医二级竞钓大师', badge: '🥇' },
  { level: 3, shortName: '一级大师', fullName: '云医一级竞钓大师', badge: '👑' },
  { level: 4, shortName: '特级大师', fullName: '云医特级竞钓大师', badge: '🏆' }
];

const MAX_TIER_LEVEL = 4;
const POINTS_PER_TIER = 100;
const SHANG_AN_BONUS = 2;
const ZHAN_MA_BONUS = 2;
const FISHING_DAY_CUTOFF_HOUR = 4;

/**
 * 计算垂钓赛日（北京时间凌晨 04:00 日切，跨零点夜钓自动归属前一日赛日）
 * @param {number} [timestampMs=Date.now()]
 * @param {number} [cutoffHour=4]
 * @returns {string} YYYY-MM-DD
 */
function getFishingDateStr(timestampMs = Date.now(), cutoffHour = FISHING_DAY_CUTOFF_HOUR) {
  const ts = Number(timestampMs);
  const base = Number.isFinite(ts) ? ts : Date.now();
  const shifted = base + (8 - cutoffHour) * 3600 * 1000;
  return new Date(shifted).toISOString().slice(0, 10);
}

const DEFAULT_SCORING_RULE = {
  id: 'rule_2027_std',
  name: '云医竞钓大师积分赛（2027修订版）',
  soloPoints: 1,
  rankBasePoints: 1,
  rankStepPoints: 1,
  shangAnBonus: SHANG_AN_BONUS,
  zhanMaBonus: ZHAN_MA_BONUS,
  zhanMaStackable: false,
  pointsPerTier: POINTS_PER_TIER,
  extraNote: ''
};

function toSafeNumber(val, fallback, min = 0) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

/**
 * 规范化赛制规则参数，确保历史数据或部分字段缺失时自动补齐默认值
 */
function normalizeRule(rule) {
  const src = rule && typeof rule === 'object' ? rule : {};
  return {
    id: String(src.id || DEFAULT_SCORING_RULE.id),
    name: String(src.name || DEFAULT_SCORING_RULE.name).trim() || DEFAULT_SCORING_RULE.name,
    soloPoints: toSafeNumber(src.soloPoints, DEFAULT_SCORING_RULE.soloPoints, 0),
    rankBasePoints: toSafeNumber(src.rankBasePoints, DEFAULT_SCORING_RULE.rankBasePoints, 0),
    rankStepPoints: toSafeNumber(src.rankStepPoints, DEFAULT_SCORING_RULE.rankStepPoints, 0),
    shangAnBonus: toSafeNumber(src.shangAnBonus, DEFAULT_SCORING_RULE.shangAnBonus, 0),
    zhanMaBonus: toSafeNumber(src.zhanMaBonus, DEFAULT_SCORING_RULE.zhanMaBonus, 0),
    zhanMaStackable: Boolean(src.zhanMaStackable),
    pointsPerTier: Math.max(1, Math.round(toSafeNumber(src.pointsPerTier, DEFAULT_SCORING_RULE.pointsPerTier, 1))),
    extraNote: String(src.extraNote || '').trim()
  };
}

/**
 * 根据赛制规则参数动态生成可读的规则条款说明（前后端/展示统一）
 */
function buildRuleClauses(rule) {
  const r = normalizeRule(rule);
  const clauses = [
    {
      title: '同日跨坑与时均排名',
      text: '以凌晨 04:00 为垂钓赛日切点，同赛日内所有钓手（含跨钓场、夜钓跨零点）自动合并排名并动态重算；时长相同比总重，时长不同按套餐标准时长的时均重量（斤/时）排名，同值并列同分。同日多场取时均重量最高场次参与排名，全部渔获与盈亏均计入账本。'
    },
    {
      title: '动态名次分',
      text: `多人赛最后一名拿 ${r.rankBasePoints} 分起，每升一名递增 ${r.rankStepPoints} 分；单人出勤不掐鱼记 ${r.soloPoints} 分。`
    },
    {
      title: `黑坑上岸奖励（+${r.shangAnBonus}分）`,
      text: r.shangAnBonus > 0
        ? `按各自钓场固定/阶梯回鱼标准自动计算，回鱼 ≥ 钓费即上岸，单人/多人独立叠加 +${r.shangAnBonus} 分。`
        : '当前赛制已关闭黑坑上岸加分。'
    },
    {
      title: `以下克上斩马分（+${r.zhanMaBonus}分）`,
      text: r.zhanMaBonus > 0
        ? (r.zhanMaStackable
          ? `低段位总重（时长不同时按时均重量）严格超过高段位，每击败 1 位高段位叠加 +${r.zhanMaBonus} 分，高段位不扣分。`
          : `低段位总重（时长不同时按时均重量）严格超过任意高段位即加 ${r.zhanMaBonus} 分，单场封顶不叠加，高段位不扣分。`)
        : '当前赛制已关闭以下克上斩马加分。'
    },
    {
      title: '荣耀晋级体系',
      text: `段位永久保留绝不降级；跨年全员积分归零，单赛季每满 ${r.pointsPerTier} 分自动晋升 1 级（无段位 ➔ 三级 ➔ 二级 ➔ 一级 ➔ 特级大师）。`
    }
  ];
  if (r.extraNote) {
    clauses.push({ title: '补充说明', text: r.extraNote });
  }
  return clauses;
}

function getTierInfo(level) {
  const safe = Math.max(0, Math.min(MAX_TIER_LEVEL, Number(level) || 0));
  return TIERS[safe];
}

/**
 * 解析阶梯回鱼规则文本
 * 示例: "小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元"
 * 也支持固定单价: "固定回鱼 5元/斤" 或 "5元/斤"
 */
function parseTiersText(text, fee = 0) {
  if (!text || typeof text !== 'string') return [];

  // 1) 优先识别“回鱼X元/斤，上岸(N斤)后Y元/斤”或“回鱼X元一斤上岸后Y元一斤”分段累进格式
  const splitWithLine = text.match(
    /(?:回鱼)?\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤[\s,，;；]*上岸\s*[（(]\s*(\d+(?:\.\d+)?)\s*斤?\s*[)）]\s*后\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤/
  );
  if (splitWithLine) {
    const preRate = parseFloat(splitWithLine[1]);
    const shangAnWeight = parseFloat(splitWithLine[2]);
    const postRate = parseFloat(splitWithLine[3]);
    if (Number.isFinite(preRate) && Number.isFinite(shangAnWeight) && shangAnWeight > 0 && Number.isFinite(postRate)) {
      return [
        { min: 0, max: shangAnWeight, rate: preRate },
        { min: shangAnWeight, max: null, rate: postRate }
      ];
    }
  }
  const splitNoLine = text.match(
    /(?:回鱼)?\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤[\s,，;；]*上岸后\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤/
  );
  if (splitNoLine && Number(fee) > 0) {
    const preRate = parseFloat(splitNoLine[1]);
    const postRate = parseFloat(splitNoLine[2]);
    if (preRate > 0 && Number.isFinite(postRate)) {
      const shangAnWeight = Number((Number(fee) / preRate).toFixed(1));
      return [
        { min: 0, max: shangAnWeight, rate: preRate },
        { min: shangAnWeight, max: null, rate: postRate }
      ];
    }
  }

  const segments = text.split(/[|｜,，;；]/).map(s => s.trim()).filter(Boolean);
  const parsed = [];

  for (const seg of segments) {
    let m;
    if ((m = seg.match(/(?:小于|低于|<)\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: 0, max: parseFloat(m[1]), rate: parseFloat(m[2]) });
    } else if ((m = seg.match(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: parseFloat(m[1]), max: parseFloat(m[2]), rate: parseFloat(m[3]) });
    } else if ((m = seg.match(/(?:大于|超过|以上|>)\s*(\d+(?:\.\d+)?)\s*斤?\s*[/／:：]\s*(\d+(?:\.\d+)?)/))) {
      parsed.push({ min: parseFloat(m[1]), max: null, rate: parseFloat(m[2]) });
    }
  }

  return parsed.sort((a, b) => a.min - b.min);
}

/**
 * 将中文数字或阿拉伯数字字符串转为数值（支持如 "三"、"四"、"五"、"八"、"十"、"十二"、"3.5"、"三个半"）
 */
function parseChineseNumber(raw) {
  if (raw === undefined || raw === null) return NaN;
  const s = String(raw).trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);

  const digitMap = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  // 处理 "三点五" / "3个半" / "三个半" / "半"
  if (s === '半') return 0.5;
  const halfMatch = s.match(/^(\d+|[一二两三四五六七八九十]+)个?半$/);
  if (halfMatch) {
    const base = parseChineseNumber(halfMatch[1]);
    return Number.isFinite(base) ? base + 0.5 : NaN;
  }
  const dotMatch = s.match(/^([一二两三四五六七八九十]+)点([零一二两三四五六七八九]+)$/);
  if (dotMatch) {
    const intPart = parseChineseNumber(dotMatch[1]);
    const decPart = dotMatch[2]
      .split('')
      .map(ch => (digitMap[ch] !== undefined ? String(digitMap[ch]) : ''))
      .join('');
    return Number.isFinite(intPart) && decPart ? parseFloat(`${intPart}.${decPart}`) : NaN;
  }
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [left, right] = s.split('十');
    const tens = left ? digitMap[left] : 1;
    const ones = right ? digitMap[right] : 0;
    if (tens !== undefined && ones !== undefined) return tens * 10 + ones;
    return NaN;
  }
  if (s.length === 1 && digitMap[s] !== undefined) return digitMap[s];
  return NaN;
}

/**
 * 从单行自然语言或结构化文本中解析黑坑套餐
 * 支持示例：
 * - "30元三小时不回鱼"
 * - "88元三小时回鱼2元一斤上岸后1元一斤"
 * - "128元3小时保底20斤回鱼2元/斤上岸后1元/斤"
 * - "5小时 | 钓费150元 | 小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元"
 */
function parsePackageFromLine(rawLine, seqIndex = 0) {
  const line = String(rawLine || '').replace(/[\u2005\u00a0\u3000]+/g, ' ').trim();
  if (!line) return null;

  // 时长匹配（支持阿拉伯数字与中文数字，如 "3小时"、"三小时"、"3.5h"、"三个半小时"）
  const durMatch = line.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十]+个?半|[一二两三四五六七八九十]+(?:点[零一二三四五六七八九]+)?)\s*(?:个?小时|钟头|h|H)/);
  const durationHours = durMatch ? parseChineseNumber(durMatch[1]) : NaN;

  // 钓费匹配（排除 "2元一斤" / "2元/斤" / "2元每斤" 这种回鱼单价）
  const explicitFeeMatch = line.match(/(?:钓费|正钓|偷驴|票价|鱼票|费用)\s*(\d+(?:\.\d+)?)\s*元?/);
  const naturalFeeMatch = line.match(/(\d+(?:\.\d+)?)\s*元(?!\s*(?:一|每|[/／])\s*斤)/);
  const fee = explicitFeeMatch
    ? parseFloat(explicitFeeMatch[1])
    : (naturalFeeMatch ? parseFloat(naturalFeeMatch[1]) : NaN);

  const isNoReturn = /不回鱼/.test(line);
  const tiers = parseTiersText(line);
  const shangAnSplitMatch = line.match(
    /(?:回鱼)?\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤[\s,，;；]*上岸后\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤/
  );
  const fixedRateMatch = line.match(
    /(?:固定)?回鱼\s*(\d+(?:\.\d+)?)\s*元?\s*(?:一|每|[/／])\s*斤/
  ) || line.match(/(\d+(?:\.\d+)?)\s*元\s*(?:一|每|[/／])\s*斤/);
  const guaranteeMatch = line.match(/保底\s*(\d+(?:\.\d+)?)\s*斤/);
  const minGuaranteeWeight = guaranteeMatch ? parseFloat(guaranteeMatch[1]) : 0;

  const hasReturnInfo = isNoReturn || tiers.length > 0 || Boolean(shangAnSplitMatch) || Boolean(fixedRateMatch);
  const hasFee = Number.isFinite(fee);
  const hasDur = Number.isFinite(durationHours) && durationHours > 0;

  // 必须至少命中（钓费+时长）或（钓费+回鱼规则）或（时长+回鱼规则），避免把标题/公告行误判为套餐
  if (!((hasFee && hasDur) || (hasFee && hasReturnInfo) || (hasDur && hasReturnInfo))) {
    return null;
  }

  const finalDuration = hasDur ? durationHours : 4;
  const finalFee = hasFee ? fee : 0;
  const id = `pkg_${Date.now()}_${seqIndex}_${Math.floor(Math.random() * 1000)}`;

  if (isNoReturn) {
    return {
      id,
      name: `${finalDuration}小时 练竿不回鱼`,
      durationHours: finalDuration,
      fee: finalFee,
      returnMode: 'fixed',
      minGuaranteeWeight,
      fixedRate: 0,
      tiersText: '固定回鱼 0元/斤（不回鱼）',
      tiers: []
    };
  }

  if (shangAnSplitMatch) {
    const preRate = parseFloat(shangAnSplitMatch[1]);
    const postRate = parseFloat(shangAnSplitMatch[2]);
    if (finalFee > 0 && preRate > 0) {
      const shangAnWeight = Number((finalFee / preRate).toFixed(1));
      const splitTiers = [
        { min: 0, max: shangAnWeight, rate: preRate },
        { min: shangAnWeight, max: null, rate: postRate }
      ];
      const guaranteePrefix = minGuaranteeWeight > 0 ? `保底${minGuaranteeWeight}斤 | ` : '';
      return {
        id,
        name: `${finalDuration}小时 回鱼${preRate}元/斤`,
        durationHours: finalDuration,
        fee: finalFee,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        minGuaranteeWeight,
        fixedRate: 0,
        tiersText: `${guaranteePrefix}回鱼${preRate}元/斤，上岸(${shangAnWeight}斤)后${postRate}元/斤`,
        tiers: splitTiers
      };
    }
  }

  if (tiers.length > 0) {
    const tiersText = tiers
      .map(t => {
        if (t.min === 0 && t.max !== null) return `小于${t.max}斤/${t.rate}元`;
        if (t.max === null) return `大于${t.min}斤/${t.rate}元`;
        return `${t.min}-${t.max}斤/${t.rate}元`;
      })
      .join(' | ');
    return {
      id,
      name: `${finalDuration}小时 阶梯回鱼`,
      durationHours: finalDuration,
      fee: finalFee,
      returnMode: 'tiered',
      tierCalcMode: inferTierCalcMode(tiers),
      minGuaranteeWeight,
      fixedRate: 0,
      tiersText: minGuaranteeWeight > 0 ? `保底${minGuaranteeWeight}斤 | ${tiersText}` : tiersText,
      tiers
    };
  }

  const fixedRate = fixedRateMatch ? parseFloat(fixedRateMatch[1]) : 5;
  return {
    id,
    name: `${finalDuration}小时（回鱼${fixedRate}元/斤）`,
    durationHours: finalDuration,
    fee: finalFee,
    returnMode: 'fixed',
    minGuaranteeWeight,
    fixedRate,
    tiersText: minGuaranteeWeight > 0 ? `保底${minGuaranteeWeight}斤 | 固定回鱼 ${fixedRate}元/斤` : `固定回鱼 ${fixedRate}元/斤`,
    tiers: []
  };
}

/**
 * 解析手动粘贴的钓场收费文本（单行带 | 分隔格式）
 * 示例: "杭州渔丰垂钓园 | 5小时 | 钓费120元 | 小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元"
 */
function parsePondImportLine(line) {
  if (!line || !line.trim()) return null;
  const cleaned = String(line).replace(/[\u2005\u00a0\u3000]+/g, ' ').trim();
  if (!/[|｜]/.test(cleaned)) return null;
  const parts = cleaned.split(/[|｜]/).map(s => s.trim()).filter(Boolean);
  const name = parts[0];
  if (!name || parts.length < 2) return null;
  const restText = parts.slice(1).join(' | ');
  const pkg = parsePackageFromLine(restText, 0);
  if (!pkg) return null;
  return {
    pondName: name,
    packageData: pkg
  };
}

/**
 * 智能解析整段粘贴文本（支持微信群公告自然文本 & 传统 | 分隔批量行）
 * @param {string} text
 * @param {Object} [options] - { targetPondName?: string }
 * @returns {{ mode: 'target'|'batch', packages: Array, entries: Array, noticeLines: Array, noticeText: string, cancelGuarantee: boolean }}
 */
function parsePondImportText(text, options = {}) {
  const targetPondName = String(options.targetPondName || '').trim();
  const rawLines = String(text || '')
    .split(/\r?\n/)
    .map(s => s.replace(/[\u2005\u00a0\u3000]+/g, ' ').trim())
    .filter(Boolean);

  const packages = [];
  const entries = [];
  const noticeLines = [];
  let cancelGuarantee = false;

  rawLines.forEach((line, idx) => {
    // 忽略纯 @所有人 / @全体成员 行
    if (/^@(?:所有人|全体成员)\s*$/.test(line)) return;

    if (/取消保底/.test(line)) {
      cancelGuarantee = true;
    }

    // 1) 优先尝试带 "|" 的结构化行
    const pipeParsed = parsePondImportLine(line);
    if (pipeParsed) {
      packages.push(pipeParsed.packageData);
      entries.push({
        pondName: targetPondName || pipeParsed.pondName,
        packageData: pipeParsed.packageData
      });
      return;
    }

    // 2) 尝试自然语言套餐行（如 "88元三小时回鱼2元一斤上岸后1元一斤"）
    const pkg = parsePackageFromLine(line, idx);
    if (pkg) {
      packages.push(pkg);
      if (targetPondName) {
        entries.push({ pondName: targetPondName, packageData: pkg });
      }
      return;
    }

    // 3) 其余文本归类为公告/规则说明行
    noticeLines.push(line);
  });

  // 若公告明确声明“取消保底”，确保所有未单独标保底的套餐保底归零
  if (cancelGuarantee) {
    packages.forEach(p => {
      if (!p.minGuaranteeWeight) p.minGuaranteeWeight = 0;
    });
  }

  return {
    mode: targetPondName ? 'target' : 'batch',
    packages,
    entries,
    noticeLines,
    noticeText: noticeLines.join('\n'),
    cancelGuarantee
  };
}

/**
 * 自动判断阶梯回鱼计费方式：
 * - 若有效档位单价递减（如 杭富钓场 2元->1元->0.5元，或 天天笑 上岸前2元->上岸后1元），应使用分段累进 (progressive)
 * - 若有效档位单价递增（如 渔丰 1元->2元->3元），使用达标全额 (bracket_cap)
 */
function inferTierCalcMode(tiers) {
  if (!Array.isArray(tiers) || tiers.length < 2) return 'bracket_cap';
  const sorted = [...tiers].sort((a, b) => a.min - b.min);
  const payable = sorted.filter(t => !(t.max === null && Number(t.rate) === 0));
  for (let i = 1; i < payable.length; i++) {
    if (Number(payable[i].rate) < Number(payable[i - 1].rate)) {
      return 'progressive';
    }
  }
  return 'bracket_cap';
}

/**
 * 从套餐对象中解析出有效的阶梯档位（兼容历史数据 tiers 为空但 tiersText 完整的场景）
 */
function resolveEffectiveTiers(pkg, fallbackFee = 0) {
  if (!pkg) return [];
  if (Array.isArray(pkg.tiers) && pkg.tiers.length > 0) {
    return pkg.tiers;
  }
  if (pkg.tiersText && typeof pkg.tiersText === 'string') {
    return parseTiersText(pkg.tiersText, Number(pkg.fee) || Number(fallbackFee) || 0);
  }
  return [];
}

/**
 * 计算回鱼金额（支持固定单价 + 阶梯回鱼：达标全额封顶 / 分段累进 + 保底斤数）
 */
function calculateReturnAmount(weight, pkg) {
  const rawW = Math.max(0, Number(weight) || 0);
  if (!pkg) {
    return { amount: 0, appliedRate: 0, capped: false, effectiveWeight: 0, guaranteed: false };
  }
  const minGuarantee = Math.max(0, Number(pkg.minGuaranteeWeight) || 0);
  const w = minGuarantee > 0 ? Math.max(rawW, minGuarantee) : rawW;
  const guaranteed = minGuarantee > 0 && rawW < minGuarantee;

  if (w <= 0) {
    return { amount: 0, appliedRate: 0, capped: false, effectiveWeight: 0, guaranteed: false };
  }

  const effectiveTiers = resolveEffectiveTiers(pkg);
  if (pkg.returnMode === 'fixed' || effectiveTiers.length === 0) {
    const rate = Number(pkg.fixedRate) || 0;
    return {
      amount: Number((w * rate).toFixed(2)),
      appliedRate: rate,
      capped: false,
      effectiveWeight: w,
      guaranteed
    };
  }

  const tiers = [...effectiveTiers].sort((a, b) => a.min - b.min);
  const calcMode = pkg.tierCalcMode || inferTierCalcMode(tiers);

  if (calcMode === 'progressive') {
    let remaining = w;
    let total = 0;
    let lastRate = 0;
    for (const t of tiers) {
      if (remaining <= 0) break;
      const span = t.max === null ? remaining : Math.max(0, t.max - t.min);
      const chunk = Math.min(remaining, span);
      if (chunk > 0) {
        total += chunk * t.rate;
        if (t.rate > 0) lastRate = t.rate;
        remaining -= chunk;
      }
    }
    return {
      amount: Number(total.toFixed(2)),
      appliedRate: lastRate,
      capped: false,
      effectiveWeight: w,
      guaranteed
    };
  }

  // 默认 bracket_cap：杭州黑坑主流口径（达标全额按档位单价，超过0元封顶线部分不计费）
  const zeroCapTier = tiers.find(t => t.max === null && Number(t.rate) === 0);
  const effectiveWeight = zeroCapTier ? Math.min(w, zeroCapTier.min) : w;
  const capped = Boolean(zeroCapTier && w > zeroCapTier.min);

  const payableTiers = tiers.filter(t => !(t.max === null && Number(t.rate) === 0));
  // 优先匹配 [min, max) 区间；若刚好落在最高有效档上限（如100斤），匹配该最高档
  let matched = payableTiers.find(
    t => effectiveWeight >= t.min && (t.max === null ? true : effectiveWeight < t.max)
  );
  if (!matched) {
    matched = payableTiers.find(
      t => effectiveWeight >= t.min && t.max !== null && effectiveWeight <= t.max
    );
  }
  if (!matched) {
    matched = payableTiers[payableTiers.length - 1] || { rate: 0 };
  }

  const rate = Number(matched.rate) || 0;
  return {
    amount: Number((effectiveWeight * rate).toFixed(2)),
    appliedRate: rate,
    capped,
    effectiveWeight,
    guaranteed
  };
}

/**
 * 反算上岸保本线（斤）
 */
function calculateShangAnLine(fee, pkg) {
  const f = Number(fee) || 0;
  if (f <= 0 || !pkg) return 0;
  const effectiveTiers = resolveEffectiveTiers(pkg, f);
  if (pkg.returnMode === 'fixed' || effectiveTiers.length === 0) {
    const rate = Number(pkg.fixedRate) || 0;
    return rate > 0 ? Number((f / rate).toFixed(1)) : null;
  }
  const resolvedPkg = { ...pkg, tiers: effectiveTiers };
  for (let w = 0.5; w <= 500; w += 0.5) {
    if (calculateReturnAmount(w, resolvedPkg).amount >= f) {
      return Number(w.toFixed(1));
    }
  }
  return null;
}

/**
 * 自动判定是否上岸
 * 若 manualShangAn 为 boolean 则尊重手动覆写（例如标鱼上岸），否则按 回鱼金额 >= 钓费 自动判定
 */
function evaluateShangAn({ weight, fee, pkg, manualShangAn = null }) {
  const ret = calculateReturnAmount(weight, pkg);
  const f = Number(fee) || 0;
  const profit = Number((ret.amount - f).toFixed(2));
  const autoShangAn = f > 0 && ret.amount >= f;
  const isShangAn = typeof manualShangAn === 'boolean' ? manualShangAn : autoShangAn;

  return {
    returnAmount: ret.amount,
    appliedRate: ret.appliedRate,
    capped: ret.capped,
    profit,
    autoShangAn,
    isShangAn
  };
}

function normalizeDurationHours(val, fallback = 4) {
  const n = Number(val);
  if (Number.isFinite(n) && n > 0) return Number(n.toFixed(2));
  const fb = Number(fallback);
  return Number.isFinite(fb) && fb > 0 ? Number(fb.toFixed(2)) : 4;
}

function calcWeightPerHour(weight, durationHours) {
  const w = Math.max(0, Number(weight) || 0);
  const h = normalizeDurationHours(durationHours, 4);
  return Number((w / h).toFixed(2));
}

function getAllSessionRecordsForEntry(entry) {
  if (!entry) return [];
  const extras = Array.isArray(entry.extraSessions) ? entry.extraSessions : [];
  return [entry, ...extras];
}

/**
 * 将同一垂钓赛日内所有已报重 session 聚合为一场日赛数据结构：
 * - 同一人同日多场：取时均重量最高的那一场作为日赛代表成绩，其余场次挂入 extraSessions 完整计入账本与生涯统计
 * - 不同钓场 / 不同套餐时长自动汇总元信息与 isMixedDuration 标志
 */
function aggregateDailySessions(sessions = []) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    return {
      entries: [],
      pondId: '',
      pondName: '黑坑钓场',
      packageId: '',
      packageName: '',
      durationHours: 4,
      fee: 0,
      tiersText: '',
      isCrossPond: false,
      isMixedDuration: false,
      remark: '',
      receiptFileIds: []
    };
  }

  const normalized = sessions.map(s => {
    const weight = Math.max(0, Number(s.reportedWeight !== undefined && s.reportedWeight !== null ? s.reportedWeight : s.weight) || 0);
    const fishCount = Math.max(0, parseInt(s.reportedFishCount !== undefined && s.reportedFishCount !== null ? s.reportedFishCount : s.fishCount, 10) || 0);
    const durationHours = normalizeDurationHours(s.plannedHours || s.durationHours, 4);
    const weightPerHour = calcWeightPerHour(weight, durationHours);
    const fee = Number(s.fee) || 0;
    const evalRes = s.pkgSnapshot
      ? evaluateShangAn({ weight, fee, pkg: s.pkgSnapshot })
      : {
          returnAmount: Number(s.returnAmount) || 0,
          profit: s.profit !== undefined ? Number(s.profit) || 0 : Number(((Number(s.returnAmount) || 0) - fee).toFixed(2)),
          isShangAn: Boolean(s.isShangAn)
        };
    return {
      sessionId: s._id || s.sessionId || '',
      playerId: s.playerId,
      pondId: s.pondId || '',
      pondName: s.pondName || '黑坑钓场',
      packageId: s.packageId || '',
      packageName: s.packageName || '',
      tiersText: s.tiersText || '',
      durationHours,
      weight,
      weightPerHour,
      fishCount,
      fee,
      returnAmount: evalRes.returnAmount,
      profit: evalRes.profit,
      isShangAn: evalRes.isShangAn,
      receiptFileId: s.receiptFileId || '',
      startTime: Number(s.startTime) || 0,
      createdAt: Number(s.createdAt) || 0
    };
  });

  const byPlayer = {};
  for (const rec of normalized) {
    if (!rec.playerId) continue;
    if (!byPlayer[rec.playerId]) byPlayer[rec.playerId] = [];
    byPlayer[rec.playerId].push(rec);
  }

  const entries = Object.values(byPlayer).map(list => {
    const sorted = [...list].sort(
      (a, b) =>
        b.weightPerHour - a.weightPerHour ||
        b.weight - a.weight ||
        (b.isShangAn ? 1 : 0) - (a.isShangAn ? 1 : 0) ||
        b.startTime - a.startTime ||
        b.createdAt - a.createdAt
    );
    const best = sorted[0];
    const extraSessions = sorted.slice(1).map(ex => ({
      sessionId: ex.sessionId,
      pondId: ex.pondId,
      pondName: ex.pondName,
      packageId: ex.packageId,
      packageName: ex.packageName,
      durationHours: ex.durationHours,
      weight: ex.weight,
      weightPerHour: ex.weightPerHour,
      fishCount: ex.fishCount,
      fee: ex.fee,
      returnAmount: ex.returnAmount,
      profit: ex.profit,
      isShangAn: ex.isShangAn
    }));
    const entry = {
      playerId: best.playerId,
      pondId: best.pondId,
      pondName: best.pondName,
      packageId: best.packageId,
      packageName: best.packageName,
      durationHours: best.durationHours,
      weight: best.weight,
      weightPerHour: best.weightPerHour,
      fishCount: best.fishCount,
      fee: best.fee,
      returnAmount: best.returnAmount,
      profit: best.profit,
      isShangAn: best.isShangAn
    };
    if (extraSessions.length > 0) {
      entry.extraSessions = extraSessions;
    }
    return entry;
  });

  const uniquePondNames = [...new Set(entries.map(e => e.pondName).filter(Boolean))];
  const uniqueDurations = [...new Set(entries.map(e => e.durationHours))].sort((a, b) => a - b);
  const uniquePackageNames = [...new Set(entries.map(e => e.packageName).filter(Boolean))];
  const isCrossPond = uniquePondNames.length > 1;
  const isMixedDuration = uniqueDurations.length > 1;
  const first = entries[0] || {};

  const pondName = isCrossPond
    ? `跨坑赛（${uniquePondNames.join(' / ')}）`
    : (uniquePondNames[0] || '黑坑钓场');

  const packageName = uniquePackageNames.length === 1
    ? uniquePackageNames[0]
    : (isMixedDuration ? `多时长混合（${uniqueDurations.join('/')}h）` : `${uniqueDurations[0] || 4}h 多套餐`);

  let remark = '单人独竿出勤';
  if (entries.length > 1) {
    if (isCrossPond && isMixedDuration) {
      remark = `同日跨坑积分赛（${entries.length}人 · 按时均重排名）`;
    } else if (isCrossPond) {
      remark = `同日跨坑积分赛（${entries.length}人）`;
    } else if (isMixedDuration) {
      remark = `同日积分赛（${entries.length}人 · 按时均重排名）`;
    } else {
      remark = `同日积分赛（${entries.length}人）`;
    }
  }

  return {
    entries,
    pondId: isCrossPond ? '' : (first.pondId || ''),
    pondName,
    packageId: uniquePackageNames.length === 1 ? (first.packageId || '') : '',
    packageName,
    durationHours: first.durationHours || 4,
    fee: entries.length === 1 ? (first.fee || 0) : (isCrossPond ? 0 : (first.fee || 0)),
    tiersText: isCrossPond ? '' : (normalized[0].tiersText || ''),
    isCrossPond,
    isMixedDuration,
    remark,
    receiptFileIds: normalized.map(s => s.receiptFileId).filter(Boolean)
  };
}

/**
 * 计算单场比赛全部选手得分
 * @param {Array} rawEntries - [{ playerId, weight, durationHours?, isShangAn, fee?, returnAmount?, profit?, extraSessions? }]
 * @param {Object} playerStateMap - { [playerId]: { name, currentTier, ... } }
 * @param {Object} rule - 生效的赛制规则参数（缺省使用 DEFAULT_SCORING_RULE）
 * @param {Object} [options] - { defaultDurationHours? }
 */
function scoreMatch(rawEntries, playerStateMap, rule = DEFAULT_SCORING_RULE, options = {}) {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) return [];
  const r = normalizeRule(rule);
  const n = rawEntries.length;
  const fallbackDuration = normalizeDurationHours(options.defaultDurationHours, 4);

  const prepared = rawEntries.map(entry => {
    const pState = playerStateMap[entry.playerId] || { name: entry.name || '未知选手', currentTier: 0 };
    const weight = Number(entry.weight) || 0;
    const durationHours = normalizeDurationHours(entry.durationHours, fallbackDuration);
    const weightPerHour = calcWeightPerHour(weight, durationHours);
    return {
      ...entry,
      name: pState.name,
      weight,
      durationHours,
      weightPerHour,
      fishCount: Math.max(0, parseInt(entry.fishCount, 10) || 0),
      fee: Number(entry.fee) || 0,
      returnAmount: Number(entry.returnAmount) || 0,
      profit: entry.profit !== undefined ? Number(entry.profit) || 0 : Number(((Number(entry.returnAmount) || 0) - (Number(entry.fee) || 0)).toFixed(2)),
      isShangAn: Boolean(entry.isShangAn),
      preTier: Number(pState.currentTier) || 0
    };
  });

  const uniqueDurations = new Set(prepared.map(e => e.durationHours));
  const isMixedDuration = uniqueDurations.size > 1;
  const metricOf = e => (isMixedDuration ? e.weightPerHour : e.weight);

  const scored = prepared.map(self => {
    // 1. 动态名次分（单人作钓记 soloPoints；多人同时长按总重量降序，不同时长按时均重量降序，同值并列同分）
    const selfMetric = metricOf(self);
    const heavierCount = prepared.filter(o => metricOf(o) > selfMetric).length;
    const rank = n === 1 ? 1 : heavierCount + 1;
    const rankPoints = n === 1 ? r.soloPoints : r.rankBasePoints + (n - rank) * r.rankStepPoints;

    // 2. 黑坑上岸奖励（每人独立叠加）
    const shangAnPoints = self.isShangAn ? r.shangAnBonus : 0;

    // 3. 以下克上斩马分（时长相同比总重，时长不同同步按时均重量判定；支持封顶或叠加）
    const beatenHigher = prepared.filter(o => o.preTier > self.preTier && selfMetric > metricOf(o));
    const zhanMaPoints =
      beatenHigher.length > 0 && r.zhanMaBonus > 0
        ? (r.zhanMaStackable ? beatenHigher.length * r.zhanMaBonus : r.zhanMaBonus)
        : 0;

    const totalPoints = Number((rankPoints + shangAnPoints + zhanMaPoints).toFixed(2));

    return {
      ...self,
      rankedByHourly: isMixedDuration,
      rank,
      rankPoints,
      shangAnPoints,
      zhanMaPoints,
      zhanMaTargets: beatenHigher.map(o => o.name),
      totalPoints
    };
  });

  return scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.totalPoints - a.totalPoints ||
      metricOf(b) - metricOf(a) ||
      b.weight - a.weight
  );
}

/**
 * 全赛季 Replay 重算引擎
 * 按比赛时间正序重演本赛季全部场次，保证修改/删除/补录历史场次或变更赛制规则时斩马分与段位晋升零误差
 */
function replaySeason({ players, startTiers = {}, matches = [], rule = DEFAULT_SCORING_RULE }) {
  const r = normalizeRule(rule);
  const stats = {};
  for (const p of players) {
    const startTier = startTiers[p._id] !== undefined ? Number(startTiers[p._id]) : (Number(p.currentTier) || 0);
    stats[p._id] = {
      playerId: p._id,
      name: p.name,
      avatarText: p.avatarText || p.name.slice(-1),
      avatarColor: p.avatarColor || '#2563eb',
      avatarUrl: p.avatarUrl || '',
      startTier,
      currentTier: startTier,
      seasonPoints: 0,
      matchCount: 0,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      maxWeight: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      firstPlaceCount: 0
    };
  }

  const orderedMatches = [...matches].sort((a, b) => {
    const ta = a.matchTimestamp || new Date(a.matchDate).getTime() || 0;
    const tb = b.matchTimestamp || new Date(b.matchDate).getTime() || 0;
    return ta - tb;
  });

  const computedMatches = orderedMatches.map(match => {
    const validEntries = (match.entries || []).filter(e => stats[e.playerId]);
    const scoredEntries = scoreMatch(validEntries, stats, r, {
      defaultDurationHours: Number(match.durationHours) || 4
    });

    for (const entry of scoredEntries) {
      const st = stats[entry.playerId];
      st.seasonPoints = Number((st.seasonPoints + entry.totalPoints).toFixed(2));
      if (entry.zhanMaPoints > 0) st.zhanMaCount += 1;
      if (entry.rank === 1 && scoredEntries.length > 1) st.firstPlaceCount += 1;

      // 同一赛日若有多场，代表场次与 extraSessions 的真实渔获、出勤与盈亏均完整计入账本
      const allRecords = getAllSessionRecordsForEntry(entry);
      for (const rec of allRecords) {
        const w = Number(rec.weight) || 0;
        const fc = Math.max(0, parseInt(rec.fishCount, 10) || 0);
        const fee = Number(rec.fee) || 0;
        const ret = Number(rec.returnAmount) || 0;
        st.matchCount += 1;
        st.totalWeight = Number((st.totalWeight + w).toFixed(2));
        st.totalFishCount += fc;
        st.totalFee = Number((st.totalFee + fee).toFixed(2));
        st.totalReturnAmount = Number((st.totalReturnAmount + ret).toFixed(2));
        st.totalProfit = Number((st.totalReturnAmount - st.totalFee).toFixed(2));
        if (w === 0) st.skunkCount += 1;
        if (w > st.maxWeight) st.maxWeight = w;
        if (rec.isShangAn) st.shangAnCount += 1;
      }

      // 单赛季每累计满 pointsPerTier 分晋升 1 级，永久不降级，特级大师（4）封顶
      const newTier = Math.min(MAX_TIER_LEVEL, st.startTier + Math.floor(st.seasonPoints / r.pointsPerTier));
      entry.postTier = newTier;
      entry.promoted = newTier > entry.preTier;
      st.currentTier = newTier;
    }

    const isMixedDuration = scoredEntries.some(e => e.rankedByHourly);
    return {
      ...match,
      isMixedDuration,
      entries: scoredEntries
    };
  });

  const standings = Object.values(stats).sort(
    (a, b) =>
      b.seasonPoints - a.seasonPoints ||
      b.currentTier - a.currentTier ||
      b.totalWeight - a.totalWeight
  );

  return { standings, stats, computedMatches };
}

/**
 * 计算每位选手跨所有赛季的生涯累计总数据（永久累计，跨年绝不归零）
 */
function computeCareerStats({ players = [], allMatches = [] }) {
  const career = {};
  for (const p of players) {
    career[p._id] = {
      playerId: p._id,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      matchCount: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      maxWeight: 0
    };
  }
  for (const m of allMatches) {
    for (const e of m.entries || []) {
      const c = career[e.playerId];
      if (!c) continue;
      if ((Number(e.zhanMaPoints) || 0) > 0) c.zhanMaCount += 1;
      const allRecords = getAllSessionRecordsForEntry(e);
      for (const rec of allRecords) {
        const w = Number(rec.weight) || 0;
        const fc = Math.max(0, parseInt(rec.fishCount, 10) || 0);
        const fee = Number(rec.fee) || 0;
        const ret = Number(rec.returnAmount) || 0;
        c.matchCount += 1;
        c.totalWeight = Number((c.totalWeight + w).toFixed(2));
        c.totalFishCount += fc;
        c.totalFee = Number((c.totalFee + fee).toFixed(2));
        c.totalReturnAmount = Number((c.totalReturnAmount + ret).toFixed(2));
        c.totalProfit = Number((c.totalReturnAmount - c.totalFee).toFixed(2));
        if (w === 0) c.skunkCount += 1;
        if (rec.isShangAn) c.shangAnCount += 1;
        if (w > c.maxWeight) c.maxWeight = w;
      }
    }
  }
  return career;
}

/**
 * 计算两位选手之间的历史同场交手战绩（宿敌 H2H）
 */
function computeHeadToHead(allMatches = [], playerAId, playerBId) {
  const result = {
    playerAId,
    playerBId,
    meetings: 0,
    aWins: 0,
    bWins: 0,
    ties: 0,
    aTotalWeight: 0,
    bTotalWeight: 0,
    weightDiff: 0,
    aZhanMaB: 0,
    bZhanMaA: 0
  };
  if (!playerAId || !playerBId || playerAId === playerBId) return result;

  for (const m of allMatches) {
    const entries = m.entries || [];
    const a = entries.find(e => e.playerId === playerAId);
    const b = entries.find(e => e.playerId === playerBId);
    if (!a || !b) continue;

    result.meetings += 1;
    const wa = Number(a.weight) || 0;
    const wb = Number(b.weight) || 0;
    result.aTotalWeight = Number((result.aTotalWeight + wa).toFixed(2));
    result.bTotalWeight = Number((result.bTotalWeight + wb).toFixed(2));

    const useHourly = Boolean(m.isMixedDuration || a.rankedByHourly || b.rankedByHourly);
    const ma = useHourly && a.weightPerHour !== undefined ? Number(a.weightPerHour) : wa;
    const mb = useHourly && b.weightPerHour !== undefined ? Number(b.weightPerHour) : wb;

    if (ma > mb) result.aWins += 1;
    else if (mb > ma) result.bWins += 1;
    else result.ties += 1;

    if ((Number(a.preTier) || 0) < (Number(b.preTier) || 0) && ma > mb) {
      result.aZhanMaB += 1;
    }
    if ((Number(b.preTier) || 0) < (Number(a.preTier) || 0) && mb > ma) {
      result.bZhanMaA += 1;
    }
  }

  result.weightDiff = Number((result.aTotalWeight - result.bTotalWeight).toFixed(1));
  return result;
}

/**
 * 趣味荣誉勋章自动评选
 * 基于生涯/赛季数据自动评选 6 大趣味头衔（仅当最高值 > 0 时颁发）
 */
function computeFunBadges(standings = []) {
  const awards = [];
  const playerBadges = {};
  standings.forEach(p => {
    playerBadges[p.playerId] = [];
  });

  function pickTop(list, getter, tieBreaker) {
    const valid = list.filter(item => getter(item) > 0);
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      const diff = getter(b) - getter(a);
      if (diff !== 0) return diff;
      return tieBreaker ? tieBreaker(b) - tieBreaker(a) : 0;
    });
    return valid[0];
  }

  const rules = [
    {
      key: 'zhanma',
      title: '斩马狂魔',
      getter: p => Number(p.zhanMaCount) || 0,
      desc: p => `累计斩马 ${p.zhanMaCount} 次`
    },
    {
      key: 'shangan',
      title: '上岸之王',
      getter: p => Number(p.shangAnCount) || 0,
      tieBreaker: p => (p.matchCount ? p.shangAnCount / p.matchCount : 0),
      desc: p => `上岸 ${p.shangAnCount} 次`
    },
    {
      key: 'maxw',
      title: '爆护天花板',
      getter: p => Number(p.maxWeight) || 0,
      desc: p => `单场最高 ${p.maxWeight} 斤`
    },
    {
      key: 'atm',
      title: '黑坑提款机',
      getter: p => Number(p.totalProfit) || 0,
      desc: p => `净赚 ¥${p.totalProfit}`
    },
    {
      key: 'labor',
      title: '全勤劳模',
      getter: p => Number(p.matchCount) || 0,
      desc: p => `出勤 ${p.matchCount} 场`
    },
    {
      key: 'skunk',
      title: '空军总司令',
      getter: p => Number(p.skunkCount) || 0,
      desc: p => `空军 ${p.skunkCount} 次`
    }
  ];

  for (const r of rules) {
    const winner = pickTop(standings, r.getter, r.tieBreaker);
    if (winner) {
      awards.push({
        key: r.key,
        title: r.title,
        playerId: winner.playerId,
        playerName: winner.name,
        desc: r.desc(winner)
      });
      if (!playerBadges[winner.playerId]) playerBadges[winner.playerId] = [];
      playerBadges[winner.playerId].push(r.title);
    }
  }

  return { awards, playerBadges };
}

/**
 * 跨年开启新赛季：积分清零，永久保留上一赛季末已获得的段位，并继承当前赛制规则列表
 */
function createNextSeasonConfig({ nextYear, prevStandings, scoringRule, ruleSets, activeRuleId }) {
  const startTiers = {};
  for (const s of prevStandings) {
    startTiers[s.playerId] = s.currentTier;
  }
  const normalizedRule = normalizeRule(scoringRule);
  const normalizedRuleSets = Array.isArray(ruleSets) && ruleSets.length > 0
    ? ruleSets.map(normalizeRule)
    : [normalizedRule];
  return {
    _id: `season_${nextYear}`,
    year: nextYear,
    name: `${nextYear} 赛季`,
    isCurrent: true,
    activeRuleId: activeRuleId || normalizedRule.id,
    scoringRule: normalizedRule,
    ruleSets: normalizedRuleSets,
    startTiers,
    standings: prevStandings.map(s => ({
      ...s,
      startTier: s.currentTier,
      seasonPoints: 0,
      matchCount: 0,
      totalWeight: 0,
      totalFishCount: 0,
      totalFee: 0,
      totalReturnAmount: 0,
      totalProfit: 0,
      skunkCount: 0,
      maxWeight: 0,
      shangAnCount: 0,
      zhanMaCount: 0,
      firstPlaceCount: 0
    }))
  };
}

/**
 * 生成微信群排行榜播报文案
 */
function buildLeaderboardReport({ seasonName = '2027 赛季', matchCount = 0, standings = [] }) {
  const lines = [
    `🎣 黑坑上岸记 · 云医竞钓大师赛（${seasonName}）`,
    `📊 累计已战 ${matchCount} 场`,
    '----------------------'
  ];
  standings.forEach((p, idx) => {
    const tier = getTierInfo(p.currentTier);
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
    lines.push(
      `${medal}【${tier.shortName}】${p.name}：${p.seasonPoints}分（出勤${p.matchCount}场 / 总重${p.totalWeight || 0}斤 / ${p.totalFishCount || 0}尾 / 上岸${p.shangAnCount}次）`
    );
  });
  lines.push('----------------------');
  lines.push('🔥 斩马逆袭还是大师卫冕？水畔见真章！');
  return lines.join('\n');
}

/**
 * 生成单场微信群战报文案
 */
function buildMatchReport(match) {
  const isMixed = Boolean(match.isMixedDuration || (match.entries || []).some(e => e.rankedByHourly));
  const lines = [
    `🎣 黑坑上岸记 · 单场战报`,
    `📅 ${match.matchDate}  📍 ${match.pondName}`,
    match.packageName ? `🎫 套餐：${match.packageName}${match.fee ? `（¥${match.fee}）` : ''}${isMixed ? ' · 按时均重排名' : ''}` : (isMixed ? '⏱ 多时长赛：按时均重量排名' : ''),
    '----------------------'
  ].filter(Boolean);

  (match.entries || []).forEach(e => {
    const tags = [];
    if (e.shangAnPoints > 0) tags.push(`上岸+${e.shangAnPoints}`);
    if (e.zhanMaPoints > 0) tags.push(`⚔斩马(${(e.zhanMaTargets || []).join('、')})+${e.zhanMaPoints}`);
    if (e.promoted) tags.push(`🎉晋升${getTierInfo(e.postTier).shortName}`);
    const tagStr = tags.length ? ` [${tags.join(' | ')}]` : '';
    const fishStr = e.fishCount > 0 ? `/${e.fishCount}尾` : '';
    const hourlyStr = isMixed && e.weightPerHour !== undefined ? `（${e.durationHours || 4}h · ${e.weightPerHour}斤/时）` : '';
    const pondStr = match.isCrossPond && e.pondName ? ` @${e.pondName}` : '';
    lines.push(`#${e.rank} ${e.name}${pondStr}：${e.weight}斤${fishStr}${hourlyStr} ➔ +${e.totalPoints}分${tagStr}`);
  });

  return lines.join('\n');
}

/**
 * 计算两个 GCJ-02 经纬度坐标之间的球面直线距离（米）
 */
function calculateDistanceMeters(lat1, lng1, lat2, lng2) {
  const toRad = deg => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * 严格黑坑电子围栏校验（防被窝云开钓）
 */
function verifyPondGeofence({ pond, userLat, userLng, defaultRadiusMeters = 800 }) {
  if (!pond) {
    return { ok: false, message: '未找到对应黑坑钓场' };
  }
  const pondLat = Number(pond.latitude);
  const pondLng = Number(pond.longitude);
  if (!Number.isFinite(pondLat) || !Number.isFinite(pondLng) || (pondLat === 0 && pondLng === 0)) {
    return {
      ok: false,
      unpinned: true,
      message: `「${pond.name}」尚未标定 GPS 坐标，请管理员先在「档案 → 黑坑钓场」点击「标定位」完成定位设置`
    };
  }

  const uLat = Number(userLat);
  const uLng = Number(userLng);
  if (!Number.isFinite(uLat) || !Number.isFinite(uLng) || (uLat === 0 && uLng === 0)) {
    return {
      ok: false,
      message: '未获取到您的实时定位，请授权微信定位权限后再开机签到'
    };
  }

  const radiusMeters = Math.max(100, Number(pond.geofenceRadius) || defaultRadiusMeters);
  const distanceMeters = calculateDistanceMeters(uLat, uLng, pondLat, pondLng);
  if (distanceMeters > radiusMeters) {
    const distText =
      distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(1)} 公里` : `${distanceMeters} 米`;
    return {
      ok: false,
      distanceMeters,
      radiusMeters,
      message: `您当前距离「${pond.name}」约 ${distText}（需在 ${radiusMeters} 米内），请到达黑坑现场后再开机签到！`
    };
  }

  return {
    ok: true,
    distanceMeters,
    radiusMeters
  };
}

/**
 * 权限校验工具（供云函数服务端使用）
 */
function assertPermission({ user, action, targetPlayerId }) {
  if (!user) {
    throw new Error('UNAUTHORIZED: 请先完成微信登录');
  }
  const adminActions = ['manage_match', 'manage_player', 'manage_pond', 'manage_season'];
  if (adminActions.includes(action)) {
    if (user.role !== 'admin') {
      throw new Error('FORBIDDEN: 仅管理员可执行该操作');
    }
    return true;
  }
  if (action === 'self_checkin' || action === 'self_report') {
    if (!user.playerId) {
      throw new Error('FORBIDDEN: 请先绑定您的选手身份');
    }
    if (targetPlayerId && targetPlayerId !== user.playerId) {
      throw new Error('FORBIDDEN: 严禁替他人代签或代报重，仅可操作本人');
    }
    return true;
  }
  return true;
}

module.exports = {
  TIERS,
  MAX_TIER_LEVEL,
  POINTS_PER_TIER,
  FISHING_DAY_CUTOFF_HOUR,
  DEFAULT_SCORING_RULE,
  getFishingDateStr,
  normalizeRule,
  buildRuleClauses,
  getTierInfo,
  parseTiersText,
  inferTierCalcMode,
  parseChineseNumber,
  parsePackageFromLine,
  parsePondImportLine,
  parsePondImportText,
  calculateReturnAmount,
  calculateShangAnLine,
  evaluateShangAn,
  normalizeDurationHours,
  calcWeightPerHour,
  aggregateDailySessions,
  scoreMatch,
  replaySeason,
  computeCareerStats,
  computeHeadToHead,
  computeFunBadges,
  createNextSeasonConfig,
  buildLeaderboardReport,
  buildMatchReport,
  calculateDistanceMeters,
  verifyPondGeofence,
  assertPermission
};
