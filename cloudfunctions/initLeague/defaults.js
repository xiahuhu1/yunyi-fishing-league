/**
 * 黑客上岸记 — 2027 赛季默认初始化数据
 * 包含 5 位初始选手与 5 个杭州常去黑坑钓场（含杭州渔丰垂钓园真实多套餐阶梯回鱼标准）
 */

const { parseTiersText, DEFAULT_SCORING_RULE } = require('./scoringEngine');

const INITIAL_SEASON = {
  _id: 'season_2027',
  year: 2027,
  name: '2027 赛季',
  isCurrent: true,
  activeRuleId: DEFAULT_SCORING_RULE.id,
  scoringRule: { ...DEFAULT_SCORING_RULE },
  ruleSets: [{ ...DEFAULT_SCORING_RULE }],
  startTiers: {
    p_wufuhu: 1,
    p_sudouwan: 1,
    p_honglongshui: 1,
    p_sudoubao: 0,
    p_hengruihuo: 0
  }
};

const INITIAL_PLAYERS = [
  {
    _id: 'p_wufuhu',
    name: '五福虎',
    avatarText: '虎',
    avatarColor: '#2563eb',
    currentTier: 1,
    motto: '稳中求胜，从不空军',
    gear: '4.5米综合竿 / 2.0+1.2',
    isActive: true
  },
  {
    _id: 'p_sudouwan',
    name: '速斗万',
    avatarText: '万',
    avatarColor: '#4f46e5',
    currentTier: 1,
    motto: '抢鱼狂魔，开竿连竿',
    gear: '4.5米硬调 / 2.5+1.5',
    isActive: true
  },
  {
    _id: 'p_honglongshui',
    name: '红龙水',
    avatarText: '水',
    avatarColor: '#0891b2',
    currentTier: 1,
    motto: '静水深流，后程发力',
    gear: '4.5米鲤鱼竿 / 2.0+1.0',
    isActive: true
  },
  {
    _id: 'p_sudoubao',
    name: '速斗豹',
    avatarText: '豹',
    avatarColor: '#d97706',
    currentTier: 0,
    motto: '专斩高段位大师！',
    gear: '4.5米轻硬 / 1.5+0.8',
    isActive: true
  },
  {
    _id: 'p_hengruihuo',
    name: '恒瑞火',
    avatarText: '火',
    avatarColor: '#e11d48',
    currentTier: 0,
    motto: '重在参与，争取上岸',
    gear: '4.5米黑坑竿 / 2.0+1.2',
    isActive: true
  }
];

const INITIAL_PONDS = [
  {
    _id: 'pond_yufeng',
    name: '杭州渔丰垂钓园',
    district: '余杭区',
    address: '浙江省杭州市余杭区上湖村七里组九田乌',
    latitude: 30.2720,
    longitude: 119.9360,
    geofenceRadius: 1500,
    openHours: '05:30-23:59',
    phone: '18958135798',
    fishTypes: ['鲤鱼', '草鱼', '鲫鱼', '鳊鱼'],
    pondRules: '无限回锅鲤鱼为主，鲫鱼、草鱼、鳊鱼少量；随到随钓，支持多档阶梯回鱼。',
    packages: [
      {
        id: 'yf_qia_1h',
        name: '【随到随钓】掐鱼开机',
        durationHours: 1,
        fee: 1,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '固定回鱼 0元/斤（掐鱼开机）',
        tiers: []
      },
      {
        id: 'yf_15',
        name: '【随到随钓】回鱼1.5/斤',
        durationHours: 5,
        fee: 108,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于30斤/1元 | 30-100斤/1.5元 | 大于100斤/0元',
        tiers: parseTiersText('小于30斤/1元 | 30-100斤/1.5元 | 大于100斤/0元')
      },
      {
        id: 'yf_20',
        name: '【随到随钓】最高回鱼2元/斤',
        durationHours: 5,
        fee: 128,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元',
        tiers: parseTiersText('小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元')
      },
      {
        id: 'yf_scale_5h',
        name: '【随到随钓】开机称重',
        durationHours: 5,
        fee: 0,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '固定回鱼 0元/斤（开机称重）',
        tiers: []
      },
      {
        id: 'yf_30_5h',
        name: '【随到随钓】五小时最高回鱼3元/斤',
        durationHours: 5,
        fee: 150,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-80斤/2元 | 大于80斤/3元',
        tiers: parseTiersText('小于40斤/1元 | 40-80斤/2元 | 大于80斤/3元')
      },
      {
        id: 'yf_30_8h',
        name: '【随到随钓】八小时最高回鱼3元/斤',
        durationHours: 8,
        fee: 200,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-90斤/2元 | 大于90斤/3元',
        tiers: parseTiersText('小于40斤/1元 | 40-90斤/2元 | 大于90斤/3元')
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_tiantianxiao',
    name: '杭州天天笑垂钓基地',
    district: '西湖区',
    address: '浙江省杭州市西湖区双浦镇四号浦路1号',
    latitude: 30.1380,
    longitude: 120.1110,
    geofenceRadius: 1000,
    openHours: '05:00-23:59 | 00:00-02:00',
    phone: '18867031616',
    fishTypes: ['鲤鱼'],
    pondRules:
      '1号池大塘竞技掐鱼池（平掐100/场，塘费10元/场）；4号池斤养塘（20元/斤）；3号池鲤鱼无限回锅（2亩，水深2.3米，28钓位，智能鱼护回鱼，工作日8人以上开地氧，休息日全天开地氧）。随到随钓自选钓位，换位5元/次；限竿3.6-4.5米，主线+子线≤5米，3.6米竿梢以内禁钓，限漂60cm内。禁散炮/红虫/秒粘豆/玉米/活饵/拟饵/打浮/无铅飞铅/手抛窝/倒刺钩/越位/串护，违规清护拉黑。小卖部提供饵料及渔具租赁，鱼票不退不改签。',
    packages: [
      {
        id: 'ttx_3h',
        name: '3号池 3小时（保底20斤）',
        durationHours: 3,
        fee: 128,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        minGuaranteeWeight: 20,
        tiersText: '保底20斤 | 回鱼2元/斤，上岸(64斤)后1元/斤',
        tiers: parseTiersText('小于64斤/2元 | 大于64斤/1元')
      },
      {
        id: 'ttx_4h',
        name: '3号池 4小时（保底30斤）',
        durationHours: 4,
        fee: 158,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        minGuaranteeWeight: 30,
        tiersText: '保底30斤 | 回鱼2元/斤，上岸(79斤)后1元/斤',
        tiers: parseTiersText('小于79斤/2元 | 大于79斤/1元')
      },
      {
        id: 'ttx_5h',
        name: '3号池 5小时（保底40斤）',
        durationHours: 5,
        fee: 188,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        minGuaranteeWeight: 40,
        tiersText: '保底40斤 | 回鱼2元/斤，上岸(94斤)后1元/斤',
        tiers: parseTiersText('小于94斤/2元 | 大于94斤/1元')
      },
      {
        id: 'ttx_8h',
        name: '3号池 8小时（保底70斤）',
        durationHours: 8,
        fee: 278,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        minGuaranteeWeight: 70,
        tiersText: '保底70斤 | 回鱼2元/斤，上岸(139斤)后1元/斤',
        tiers: parseTiersText('小于139斤/2元 | 大于139斤/1元')
      },
      {
        id: 'ttx_practice',
        name: '3号池 练竿3小时（不回鱼）',
        durationHours: 3,
        fee: 50,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '固定回鱼 0元/斤（练竿不回鱼）',
        tiers: []
      },
      {
        id: 'ttx_pool1',
        name: '1号池 竞技掐鱼池（塘费10元）',
        durationHours: 4,
        fee: 10,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '平掐100元/场，塘费10元/场（不回鱼）',
        tiers: []
      },
      {
        id: 'ttx_pool4',
        name: '4号池 斤养塘（20元/斤）',
        durationHours: 4,
        fee: 0,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '斤养塘收费20元/斤（按实际鱼获结算）',
        tiers: []
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_hangfu',
    name: '杭富钓场',
    district: '富阳区',
    address: '浙江省杭州市富阳区银湖街道大庄村九龙二环路杭富垂钓园',
    latitude: 30.1180,
    longitude: 120.0150,
    geofenceRadius: 1500,
    openHours: '00:00-23:59',
    phone: '18966161651',
    fishTypes: ['鲤鱼'],
    pondRules: '24小时营业，环境优美交通便利；随到随钓，支持分段阶梯回鱼与连竿练竿场。',
    packages: [
      {
        id: 'hf_68_4h',
        name: '【随到随钓】鲤鱼68一场已经加开机费',
        durationHours: 4,
        fee: 68,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        tiersText: '小于30斤/2元 | 30-70斤/0.5元 | 大于70斤/0.5元',
        tiers: parseTiersText('小于30斤/2元 | 30-70斤/0.5元 | 大于70斤/0.5元')
      },
      {
        id: 'hf_39_3h',
        name: '【随到随钓】连竿3个小时30元+开机9元不回鱼',
        durationHours: 3,
        fee: 39,
        returnMode: 'fixed',
        fixedRate: 0,
        tiersText: '固定回鱼 0元/斤（不回鱼）',
        tiers: []
      },
      {
        id: 'hf_88_5h',
        name: '【随到随钓】5个小时垂钓',
        durationHours: 5,
        fee: 88,
        returnMode: 'tiered',
        tierCalcMode: 'progressive',
        tiersText: '小于30斤/2元 | 30-50斤/1元 | 大于50斤/0.5元',
        tiers: parseTiersText('小于30斤/2元 | 30-50斤/1元 | 大于50斤/0.5元')
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_kengguan',
    name: '杭州坑冠垂钓基地',
    district: '西湖区',
    address: '浙江省杭州市西湖区三墩镇振华路525号',
    latitude: 30.3095,
    longitude: 120.0408,
    geofenceRadius: 1000,
    openHours: '00:00-23:59',
    phone: '',
    fishTypes: ['鲤鱼', '鲫鱼'],
    pondRules: '',
    packages: [
      {
        id: 'kg_reg',
        name: '正钓 4小时（回鱼5元/斤）',
        durationHours: 4,
        fee: 200,
        returnMode: 'fixed',
        fixedRate: 5,
        tiersText: '固定回鱼 5元/斤',
        tiers: []
      },
      {
        id: 'kg_tl',
        name: '偷驴 4小时（回鱼5元/斤）',
        durationHours: 4,
        fee: 100,
        returnMode: 'fixed',
        fixedRate: 5,
        tiersText: '固定回鱼 5元/斤',
        tiers: []
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_haha',
    name: '哈哈钓场',
    district: '萧山区',
    address: '浙江省杭州市萧山区新塘街道拱秀路哈哈钓场',
    latitude: 30.1500,
    longitude: 120.1600,
    geofenceRadius: 1500,
    openHours: '05:00-23:59 | 00:00-02:00',
    phone: '',
    fishTypes: ['鲤鱼', '黄金鲫'],
    pondRules: '',
    packages: [
      {
        id: 'hh_reg',
        name: '正钓 4小时（回鱼5元/斤）',
        durationHours: 4,
        fee: 180,
        returnMode: 'fixed',
        fixedRate: 5,
        tiersText: '固定回鱼 5元/斤',
        tiers: []
      },
      {
        id: 'hh_tl',
        name: '偷驴 4小时（回鱼5元/斤）',
        durationHours: 4,
        fee: 100,
        returnMode: 'fixed',
        fixedRate: 5,
        tiersText: '固定回鱼 5元/斤',
        tiers: []
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_yinhu',
    name: '富阳银湖欢乐塘',
    district: '富阳区',
    address: '浙江省杭州市富阳区银湖街道富阳银湖欢乐塘',
    latitude: 30.0992,
    longitude: 119.9364,
    geofenceRadius: 1500,
    openHours: '00:00-23:59',
    phone: '',
    fishTypes: ['鲤鱼', '鲫鱼'],
    pondRules: '随到随钓，鲤鱼鲫鱼混养。',
    packages: [
      {
        id: 'yh_std',
        name: '【随到随钓】标准场',
        durationHours: 4,
        fee: 100,
        returnMode: 'fixed',
        fixedRate: 4,
        tiersText: '固定回鱼 4元/斤',
        tiers: []
      }
    ],
    isActive: true
  }
];

module.exports = {
  INITIAL_SEASON,
  INITIAL_PLAYERS,
  INITIAL_PONDS
};
