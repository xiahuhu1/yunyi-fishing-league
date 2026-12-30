/**
 * 黑客上岸记 — 2027 赛季默认初始化数据
 * 包含 5 位初始选手与 5 个杭州常去黑坑钓场（含杭州渔丰垂钓园真实多套餐阶梯回鱼标准）
 */

const { parseTiersText } = require('./scoringEngine');

const INITIAL_SEASON = {
  _id: 'season_2027',
  year: 2027,
  name: '2027 赛季',
  isCurrent: true,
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
    openHours: '05:30-23:59',
    phone: '18958135798',
    fishTypes: ['鲤鱼', '草鱼', '鲫鱼', '鳊鱼'],
    packages: [
      {
        id: 'yf_15',
        name: '【随到随钓】回鱼1.5/斤',
        durationHours: 5,
        fee: 100,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于30斤/1元 | 30-100斤/1.5元 | 大于100斤/0元',
        tiers: parseTiersText('小于30斤/1元 | 30-100斤/1.5元 | 大于100斤/0元')
      },
      {
        id: 'yf_20',
        name: '【随到随钓】最高回鱼2元/斤',
        durationHours: 5,
        fee: 120,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元',
        tiers: parseTiersText('小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元')
      },
      {
        id: 'yf_30_5h',
        name: '【随到随钓】五小时最高回鱼3元/斤',
        durationHours: 5,
        fee: 150,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元',
        tiers: parseTiersText('小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元')
      },
      {
        id: 'yf_30_8h',
        name: '【随到随钓】八小时最高回鱼3元/斤',
        durationHours: 8,
        fee: 200,
        returnMode: 'tiered',
        tierCalcMode: 'bracket_cap',
        tiersText: '小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元',
        tiers: parseTiersText('小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元')
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_kengguan',
    name: '杭州坑冠垂钓基地',
    district: '西湖区',
    address: '浙江省杭州市西湖区',
    openHours: '06:00-22:00',
    phone: '',
    fishTypes: ['鲤鱼', '鲫鱼'],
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
    address: '浙江省杭州市萧山区',
    openHours: '06:00-22:00',
    phone: '',
    fishTypes: ['鲤鱼', '黄金鲫'],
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
    _id: 'pond_tiantianxiao',
    name: '杭州天天笑垂钓基地',
    district: '西湖区',
    address: '浙江省杭州市西湖区',
    openHours: '06:00-22:00',
    phone: '',
    fishTypes: ['鲤鱼'],
    packages: [
      {
        id: 'ttx_reg',
        name: '正钓 4小时（回鱼5.5元/斤）',
        durationHours: 4,
        fee: 220,
        returnMode: 'fixed',
        fixedRate: 5.5,
        tiersText: '固定回鱼 5.5元/斤',
        tiers: []
      },
      {
        id: 'ttx_tl',
        name: '偷驴 4小时（回鱼5.5元/斤）',
        durationHours: 4,
        fee: 120,
        returnMode: 'fixed',
        fixedRate: 5.5,
        tiersText: '固定回鱼 5.5元/斤',
        tiers: []
      }
    ],
    isActive: true
  },
  {
    _id: 'pond_hangfu',
    name: '杭富钓场',
    district: '富阳区',
    address: '浙江省杭州市富阳区',
    openHours: '06:00-22:00',
    phone: '',
    fishTypes: ['鲤鱼'],
    packages: [
      {
        id: 'hf_reg',
        name: '正钓 5小时（回鱼4.5元/斤）',
        durationHours: 5,
        fee: 200,
        returnMode: 'fixed',
        fixedRate: 4.5,
        tiersText: '固定回鱼 4.5元/斤',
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
