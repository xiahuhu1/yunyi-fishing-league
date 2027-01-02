const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getFishingDateStr,
  aggregateDailySessions,
  parseTiersText,
  parsePondImportLine,
  parsePondImportText,
  calculateReturnAmount,
  calculateShangAnLine,
  evaluateShangAn,
  scoreMatch,
  replaySeason,
  computeCareerStats,
  computeHeadToHead,
  computeFunBadges,
  createNextSeasonConfig,
  buildLeaderboardReport,
  buildMatchReport,
  buildRuleClauses,
  normalizeRule,
  calculateDistanceMeters,
  verifyPondGeofence,
  assertPermission
} = require('../shared/scoringEngine');
const { INITIAL_PLAYERS, INITIAL_SEASON, INITIAL_PONDS } = require('../shared/defaults');

test('1. 标准 4 人赛动态名次分（4/3/2/1）', () => {
  const stateMap = {
    p_wufuhu: { name: '五福虎', currentTier: 1 },
    p_sudouwan: { name: '速斗万', currentTier: 1 },
    p_honglongshui: { name: '红龙水', currentTier: 1 },
    p_sudoubao: { name: '速斗豹', currentTier: 1 }
  };
  const res = scoreMatch(
    [
      { playerId: 'p_wufuhu', weight: 40, isShangAn: false },
      { playerId: 'p_sudouwan', weight: 30, isShangAn: false },
      { playerId: 'p_honglongshui', weight: 20, isShangAn: false },
      { playerId: 'p_sudoubao', weight: 10, isShangAn: false }
    ],
    stateMap
  );
  assert.deepEqual(
    res.map(r => [r.name, r.rank, r.rankPoints, r.totalPoints]),
    [
      ['五福虎', 1, 4, 4],
      ['速斗万', 2, 3, 3],
      ['红龙水', 3, 2, 2],
      ['速斗豹', 4, 1, 1]
    ]
  );
});

test('2. 单人出勤不掐鱼记 1 分，若上岸则 1 + 2 = 3 分', () => {
  const stateMap = { p_wufuhu: { name: '五福虎', currentTier: 1 } };
  const soloNormal = scoreMatch([{ playerId: 'p_wufuhu', weight: 15, isShangAn: false }], stateMap);
  assert.equal(soloNormal[0].rankPoints, 1);
  assert.equal(soloNormal[0].totalPoints, 1);

  const soloShangAn = scoreMatch([{ playerId: 'p_wufuhu', weight: 50, isShangAn: true }], stateMap);
  assert.equal(soloShangAn[0].rankPoints, 1);
  assert.equal(soloShangAn[0].shangAnPoints, 2);
  assert.equal(soloShangAn[0].totalPoints, 3);
});

test('3. 同重并列取同分（第1名4分，两人并列第2各3分，第4名1分）', () => {
  const stateMap = {
    a: { name: 'A', currentTier: 1 },
    b: { name: 'B', currentTier: 1 },
    c: { name: 'C', currentTier: 1 },
    d: { name: 'D', currentTier: 1 }
  };
  const res = scoreMatch(
    [
      { playerId: 'a', weight: 30, isShangAn: false },
      { playerId: 'b', weight: 20, isShangAn: false },
      { playerId: 'c', weight: 20, isShangAn: false },
      { playerId: 'd', weight: 0, isShangAn: false }
    ],
    stateMap
  );
  const byId = Object.fromEntries(res.map(r => [r.playerId, r]));
  assert.equal(byId.a.rankPoints, 4);
  assert.equal(byId.b.rankPoints, 3);
  assert.equal(byId.c.rankPoints, 3);
  assert.equal(byId.d.rankPoints, 1);
});

test('4. 以下克上斩马分：赢多个高段位封顶+2，同段位/同重不触发，高段位不扣分', () => {
  const stateMap = {
    p_wufuhu: { name: '五福虎', currentTier: 1 },
    p_sudouwan: { name: '速斗万', currentTier: 1 },
    p_sudoubao: { name: '速斗豹', currentTier: 0 },
    p_hengruihuo: { name: '恒瑞火', currentTier: 0 }
  };
  const res = scoreMatch(
    [
      { playerId: 'p_sudoubao', weight: 45, isShangAn: true }, // 超过两位三级大师
      { playerId: 'p_wufuhu', weight: 30, isShangAn: false },
      { playerId: 'p_hengruihuo', weight: 30, isShangAn: false }, // 与五福虎同重，高于速斗万
      { playerId: 'p_sudouwan', weight: 20, isShangAn: false }
    ],
    stateMap
  );
  const byId = Object.fromEntries(res.map(r => [r.playerId, r]));
  // 速斗豹: 第1名(4) + 上岸(2) + 斩马封顶(2) = 8
  assert.equal(byId.p_sudoubao.zhanMaPoints, 2);
  assert.deepEqual(byId.p_sudoubao.zhanMaTargets.sort(), ['五福虎', '速斗万'].sort());
  assert.equal(byId.p_sudoubao.totalPoints, 8);
  // 恒瑞火: 与五福虎同重不算赢五福虎，但严格超过速斗万(20斤)，触发斩马+2
  assert.equal(byId.p_hengruihuo.zhanMaPoints, 2);
  assert.deepEqual(byId.p_hengruihuo.zhanMaTargets, ['速斗万']);
  // 高段位五福虎不扣分，不拿斩马分
  assert.equal(byId.p_wufuhu.zhanMaPoints, 0);
  assert.equal(byId.p_wufuhu.totalPoints, 3);
});

test('5. 杭州渔丰垂钓园真实阶梯回鱼计算与自动判上岸', () => {
  const yufeng = INITIAL_PONDS.find(p => p._id === 'pond_yufeng');
  const pkg2 = yufeng.packages.find(k => k.id === 'yf_20'); // 小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元, 钓费128

  // 35斤 (<40斤): 35 * 1 = 35元，未上岸
  const r1 = evaluateShangAn({ weight: 35, fee: 128, pkg: pkg2 });
  assert.equal(r1.returnAmount, 35);
  assert.equal(r1.isShangAn, false);

  // 64斤 (40-100斤): 64 * 2 = 128元，刚好上岸
  const r2 = evaluateShangAn({ weight: 64, fee: 128, pkg: pkg2 });
  assert.equal(r2.returnAmount, 128);
  assert.equal(r2.isShangAn, true);

  // 120斤 (>100斤封顶0元): 按100斤封顶 * 2 = 200元
  const r3 = calculateReturnAmount(120, pkg2);
  assert.equal(r3.amount, 200);
  assert.equal(r3.capped, true);

  // 反算上岸线应为 64 斤
  assert.equal(calculateShangAnLine(128, pkg2), 64);

  // 手动覆写（例如钓到标鱼）
  const r4 = evaluateShangAn({ weight: 10, fee: 128, pkg: pkg2, manualShangAn: true });
  assert.equal(r4.isShangAn, true);

  // 五小时最高3元/斤: 小于40斤/1元 | 40-80斤/2元 | 大于80斤/3元
  const pkg3 = yufeng.packages.find(k => k.id === 'yf_30_5h');
  assert.equal(calculateReturnAmount(85, pkg3).amount, 255);
});

test('6. 阶梯回鱼与钓场粘贴文本解析器', () => {
  const tiers = parseTiersText('小于30斤/1元 | 30-100斤/1.5元 | 大于100斤/0元');
  assert.equal(tiers.length, 3);
  assert.deepEqual(tiers[1], { min: 30, max: 100, rate: 1.5 });

  const parsed = parsePondImportLine('余杭金鲤垂钓中心 | 5小时 | 钓费150元 | 小于40斤/1元 | 40-100斤/3元 | 大于100斤/0元');
  assert.equal(parsed.pondName, '余杭金鲤垂钓中心');
  assert.equal(parsed.packageData.durationHours, 5);
  assert.equal(parsed.packageData.fee, 150);
  assert.equal(parsed.packageData.returnMode, 'tiered');
  assert.equal(parsed.packageData.tiers.length, 3);
});

test('7. 全赛季 Replay 重算：满100分晋级、满200分连升两级、特级封顶与跨年归零保留段位', () => {
  // 构造 15 场，每场速斗豹(无段位)拿 8 分 (4+2+2) -> 13场=104分晋升三级，此时不再对三级大师斩马(每场拿6分)
  const matches = [];
  for (let i = 1; i <= 15; i++) {
    matches.push({
      _id: `m_${i}`,
      matchDate: `2027-01-${String(i).padStart(2, '0')}`,
      matchTimestamp: new Date(`2027-01-${String(i).padStart(2, '0')}T12:00:00Z`).getTime(),
      entries: [
        { playerId: 'p_sudoubao', weight: 50, fishCount: 22, isShangAn: true },
        { playerId: 'p_wufuhu', weight: 30, fishCount: 14, isShangAn: false },
        { playerId: 'p_sudouwan', weight: 20, fishCount: 9, isShangAn: false },
        { playerId: 'p_honglongshui', weight: 10, fishCount: 5, isShangAn: false }
      ]
    });
  }

  const { standings, stats, computedMatches } = replaySeason({
    players: INITIAL_PLAYERS,
    startTiers: INITIAL_SEASON.startTiers,
    matches
  });

  // 第 13 场后速斗豹从 96 + 8 = 104 分，触发晋升三级大师！
  const m13Bao = computedMatches[12].entries.find(e => e.playerId === 'p_sudoubao');
  assert.equal(m13Bao.preTier, 0);
  assert.equal(m13Bao.postTier, 1);
  assert.equal(m13Bao.promoted, true);

  // 第 14 场速斗豹已是三级大师，与五福虎/速斗万同段位，不再拿斩马分（仅 4+2=6 分）
  const m14Bao = computedMatches[13].entries.find(e => e.playerId === 'p_sudoubao');
  assert.equal(m14Bao.preTier, 1);
  assert.equal(m14Bao.zhanMaPoints, 0);
  assert.equal(m14Bao.totalPoints, 6);

  assert.equal(stats.p_sudoubao.seasonPoints, 104 + 6 + 6);
  assert.equal(stats.p_sudoubao.currentTier, 1);
  assert.equal(stats.p_sudoubao.matchCount, 15);
  assert.equal(stats.p_sudoubao.totalWeight, 750);
  assert.equal(stats.p_sudoubao.totalFishCount, 330);

  // 跨年开启 2028 赛季：积分清零，段位永久保留
  const season2028 = createNextSeasonConfig({ nextYear: 2028, prevStandings: standings });
  assert.equal(season2028.year, 2028);
  assert.equal(season2028.startTiers.p_sudoubao, 1);
  assert.equal(season2028.standings.find(s => s.playerId === 'p_sudoubao').seasonPoints, 0);
  assert.equal(season2028.standings.find(s => s.playerId === 'p_sudoubao').totalFishCount, 0);

  // 生涯累计统计（2027 15场 + 2028 1场 = 16场，跨赛季永久累计不归零）
  const career = computeCareerStats({
    players: INITIAL_PLAYERS,
    allMatches: [
      ...computedMatches,
      {
        _id: 'm_2028_1',
        entries: [{ playerId: 'p_sudoubao', weight: 60, fishCount: 30, isShangAn: true, zhanMaPoints: 0 }]
      }
    ]
  });
  assert.equal(career.p_sudoubao.matchCount, 16);
  assert.equal(career.p_sudoubao.totalWeight, 810);
  assert.equal(career.p_sudoubao.totalFishCount, 360);
  assert.equal(career.p_sudoubao.maxWeight, 60);

  const report = buildLeaderboardReport({ seasonName: '2027 赛季', matchCount: 15, standings });
  assert.match(report, /黑坑上岸记/);
  assert.match(report, /速斗豹/);
});

test('8. 权限与防作弊校验：普通选手不可录分/改档，任何人不可替他人代签/代报重', () => {
  const adminUser = { openid: 'o_admin', role: 'admin', playerId: 'p_wufuhu' };
  const playerUser = { openid: 'o_player', role: 'player', playerId: 'p_hengruihuo' };

  assert.equal(assertPermission({ user: adminUser, action: 'manage_match' }), true);
  assert.throws(() => assertPermission({ user: playerUser, action: 'manage_match' }), /仅管理员/);
  assert.throws(() => assertPermission({ user: playerUser, action: 'manage_pond' }), /仅管理员/);

  // 本人签到/报重允许
  assert.equal(assertPermission({ user: playerUser, action: 'self_checkin', targetPlayerId: 'p_hengruihuo' }), true);
  assert.equal(assertPermission({ user: playerUser, action: 'self_report', targetPlayerId: 'p_hengruihuo' }), true);

  // 严禁代签（即使是管理员也不允许替别人代签）
  assert.throws(
    () => assertPermission({ user: adminUser, action: 'self_checkin', targetPlayerId: 'p_sudouwan' }),
    /严禁替他人代签/
  );
});

test('9. 盈亏账本统计与趣味荣誉勋章自动评选', () => {
  const { standings } = replaySeason({
    players: INITIAL_PLAYERS,
    startTiers: INITIAL_SEASON.startTiers,
    matches: [
      {
        _id: 'm1',
        matchDate: '2027-01-05',
        entries: [
          { playerId: 'p_sudoubao', weight: 70, fishCount: 30, fee: 120, returnAmount: 140, isShangAn: true },
          { playerId: 'p_wufuhu', weight: 40, fishCount: 18, fee: 120, returnAmount: 80, isShangAn: false },
          { playerId: 'p_hengruihuo', weight: 0, fishCount: 0, fee: 120, returnAmount: 0, isShangAn: false }
        ]
      }
    ]
  });

  const bao = standings.find(s => s.playerId === 'p_sudoubao');
  const huo = standings.find(s => s.playerId === 'p_hengruihuo');
  assert.equal(bao.totalFee, 120);
  assert.equal(bao.totalReturnAmount, 140);
  assert.equal(bao.totalProfit, 20);
  assert.equal(huo.totalProfit, -120);
  assert.equal(huo.skunkCount, 1);

  const { awards, playerBadges } = computeFunBadges(standings);
  assert.equal(awards.find(a => a.key === 'zhanma').playerId, 'p_sudoubao');
  assert.equal(awards.find(a => a.key === 'atm').playerId, 'p_sudoubao');
  assert.equal(awards.find(a => a.key === 'maxw').playerId, 'p_sudoubao');
  assert.equal(awards.find(a => a.key === 'skunk').playerId, 'p_hengruihuo');
  assert.ok(playerBadges.p_sudoubao.includes('黑坑提款机'));
  assert.ok(playerBadges.p_hengruihuo.includes('空军总司令'));
});

test('10. 宿敌交手战绩（H2H 胜负、总重差与互斩次数）', () => {
  const sampleMatches = [
    {
      entries: [
        { playerId: 'p_wufuhu', weight: 50, preTier: 1 },
        { playerId: 'p_sudoubao', weight: 40, preTier: 0 }
      ]
    },
    {
      entries: [
        { playerId: 'p_wufuhu', weight: 30, preTier: 1 },
        { playerId: 'p_sudoubao', weight: 45, preTier: 0 }
      ]
    }
  ];
  const h2h = computeHeadToHead(sampleMatches, 'p_wufuhu', 'p_sudoubao');
  assert.equal(h2h.meetings, 2);
  assert.equal(h2h.aWins, 1);
  assert.equal(h2h.bWins, 1);
  assert.equal(h2h.weightDiff, -5);
  assert.equal(h2h.aZhanMaB, 0);
  assert.equal(h2h.bZhanMaA, 1);
});

test('11. 自定义赛制规则直接驱动算分、斩马叠加与段位晋级阈值', () => {
  const customRule = normalizeRule({
    id: 'rule_winter_double',
    name: '冬季爆护翻倍赛制',
    soloPoints: 2,
    rankBasePoints: 2,
    rankStepPoints: 2,
    shangAnBonus: 3,
    zhanMaBonus: 2,
    zhanMaStackable: true,
    pointsPerTier: 20,
    extraNote: '冬季标鱼额外加餐'
  });

  // 1) 单人赛按 soloPoints + shangAnBonus 计算
  const stateMap = {
    p_wufuhu: { name: '五福虎', currentTier: 1 },
    p_sudouwan: { name: '速斗万', currentTier: 1 },
    p_sudoubao: { name: '速斗豹', currentTier: 0 }
  };
  const solo = scoreMatch([{ playerId: 'p_wufuhu', weight: 30, isShangAn: true }], stateMap, customRule);
  assert.equal(solo[0].rankPoints, 2);
  assert.equal(solo[0].shangAnPoints, 3);
  assert.equal(solo[0].totalPoints, 5);

  // 2) 3人赛：末位2分，递增2分 -> 6/4/2；速斗豹斩两位高段位且开启叠加 -> 2*2=4；上岸+3 -> 6+3+4=13
  const multi = scoreMatch(
    [
      { playerId: 'p_sudoubao', weight: 60, isShangAn: true },
      { playerId: 'p_wufuhu', weight: 40, isShangAn: false },
      { playerId: 'p_sudouwan', weight: 20, isShangAn: false }
    ],
    stateMap,
    customRule
  );
  const byId = Object.fromEntries(multi.map(r => [r.playerId, r]));
  assert.equal(byId.p_sudoubao.rankPoints, 6);
  assert.equal(byId.p_sudoubao.shangAnPoints, 3);
  assert.equal(byId.p_sudoubao.zhanMaPoints, 4);
  assert.equal(byId.p_sudoubao.totalPoints, 13);
  assert.equal(byId.p_wufuhu.rankPoints, 4);
  assert.equal(byId.p_sudouwan.rankPoints, 2);

  // 3) replaySeason 按自定义 pointsPerTier=20 自动晋级（2场=26分 >= 20 -> 晋升三级大师）
  const { stats } = replaySeason({
    players: INITIAL_PLAYERS.slice(0, 4),
    startTiers: INITIAL_SEASON.startTiers,
    rule: customRule,
    matches: [
      {
        _id: 'cm1',
        matchDate: '2027-02-01',
        entries: [
          { playerId: 'p_sudoubao', weight: 60, isShangAn: true },
          { playerId: 'p_wufuhu', weight: 40, isShangAn: false },
          { playerId: 'p_sudouwan', weight: 20, isShangAn: false }
        ]
      },
      {
        _id: 'cm2',
        matchDate: '2027-02-02',
        entries: [
          { playerId: 'p_sudoubao', weight: 60, isShangAn: true },
          { playerId: 'p_wufuhu', weight: 40, isShangAn: false },
          { playerId: 'p_sudouwan', weight: 20, isShangAn: false }
        ]
      }
    ]
  });
  assert.equal(stats.p_sudoubao.seasonPoints, 26);
  assert.equal(stats.p_sudoubao.currentTier, 1);

  // 4) 动态规则条款生成同步反映参数与补充说明
  const clauses = buildRuleClauses(customRule);
  assert.equal(clauses.length, 6);
  assert.match(clauses[1].text, /最后一名拿 2 分起，每升一名递增 2 分；单人出勤不掐鱼记 2 分/);
  assert.match(clauses[3].text, /每击败 1 位高段位叠加 \+2 分/);
  assert.match(clauses[4].text, /每满 20 分自动晋升 1 级/);
  assert.equal(clauses[5].text, '冬季标鱼额外加餐');
});

test('12. 天天笑垂钓基地（保底斤数+上岸后1元/斤）与杭富钓场（分段累进回鱼）', () => {
  const ttx = INITIAL_PONDS.find(p => p._id === 'pond_tiantianxiao');
  const ttx3h = ttx.packages.find(k => k.id === 'ttx_3h'); // 128元3h，保底20斤，上岸(64斤)前2元/斤，上岸后1元/斤

  // 钓了10斤 < 保底20斤 -> 按20斤 * 2 = 40元，亏88元，未上岸
  const t1 = evaluateShangAn({ weight: 10, fee: 128, pkg: ttx3h });
  assert.equal(t1.returnAmount, 40);
  assert.equal(t1.profit, -88);
  assert.equal(t1.isShangAn, false);

  // 钓了64斤 -> 64 * 2 = 128元，刚好上岸
  const t2 = evaluateShangAn({ weight: 64, fee: 128, pkg: ttx3h });
  assert.equal(t2.returnAmount, 128);
  assert.equal(t2.isShangAn, true);
  assert.equal(calculateShangAnLine(128, ttx3h), 64);

  // 钓了80斤 -> 64*2 + 16*1 = 144元，盈16元
  const t3 = evaluateShangAn({ weight: 80, fee: 128, pkg: ttx3h });
  assert.equal(t3.returnAmount, 144);
  assert.equal(t3.profit, 16);
  assert.equal(t3.isShangAn, true);

  // 杭富钓场 88元5小时：小于30斤/2元 | 30-50斤/1元 | 大于50斤/0.5元（分段累进）
  const hf = INITIAL_PONDS.find(p => p._id === 'pond_hangfu');
  const hf5h = hf.packages.find(k => k.id === 'hf_88_5h');
  // 50斤 = 30*2 + 20*1 = 80元（未上岸）
  assert.equal(evaluateShangAn({ weight: 50, fee: 88, pkg: hf5h }).returnAmount, 80);
  assert.equal(evaluateShangAn({ weight: 50, fee: 88, pkg: hf5h }).isShangAn, false);
  // 66斤 = 30*2 + 20*1 + 16*0.5 = 88元（刚好上岸）
  assert.equal(evaluateShangAn({ weight: 66, fee: 88, pkg: hf5h }).returnAmount, 88);
  assert.equal(evaluateShangAn({ weight: 66, fee: 88, pkg: hf5h }).isShangAn, true);
  assert.equal(calculateShangAnLine(88, hf5h), 66);
});

test('13. 跨坑不同套餐时长（3h vs 4h）：按时均重量排名，且以下克上斩马分同步按时均重量判定', () => {
  const stateMap = {
    p_sudoubao: { name: '速斗豹', currentTier: 0 }, // 低段位：3h 钓 45斤 = 15.00斤/时
    p_wufuhu: { name: '五福虎', currentTier: 1 },   // 高段位：4h 钓 56斤 = 14.00斤/时（总重更高但时均更低）
    p_sudouwan: { name: '速斗万', currentTier: 1 }  // 高段位：5h 钓 70斤 = 14.00斤/时（与五福虎时均并列）
  };
  const res = scoreMatch(
    [
      { playerId: 'p_sudoubao', weight: 45, durationHours: 3, isShangAn: true, pondName: '杭州天天笑' },
      { playerId: 'p_wufuhu', weight: 56, durationHours: 4, isShangAn: false, pondName: '杭州坑冠' },
      { playerId: 'p_sudouwan', weight: 70, durationHours: 5, isShangAn: true, pondName: '杭州渔丰' }
    ],
    stateMap
  );
  const byId = Object.fromEntries(res.map(r => [r.playerId, r]));

  assert.equal(byId.p_sudoubao.rankedByHourly, true);
  assert.equal(byId.p_sudoubao.weightPerHour, 15);
  assert.equal(byId.p_wufuhu.weightPerHour, 14);
  assert.equal(byId.p_sudouwan.weightPerHour, 14);

  // 速斗豹 15斤/时排第1（3分）+ 上岸（2分）+ 斩马（击败两位14斤/时高段位，封顶+2分）= 7分
  assert.equal(byId.p_sudoubao.rank, 1);
  assert.equal(byId.p_sudoubao.rankPoints, 3);
  assert.equal(byId.p_sudoubao.zhanMaPoints, 2);
  assert.deepEqual(byId.p_sudoubao.zhanMaTargets.sort(), ['五福虎', '速斗万'].sort());
  assert.equal(byId.p_sudoubao.totalPoints, 7);

  // 五福虎与速斗万同为 14斤/时，并列第2名，各拿 2 分名次分
  assert.equal(byId.p_wufuhu.rank, 2);
  assert.equal(byId.p_sudouwan.rank, 2);
  assert.equal(byId.p_wufuhu.rankPoints, 2);
  assert.equal(byId.p_sudouwan.rankPoints, 2);

  // H2H 在混合时长场次中也按时均重判胜负与斩马
  const h2h = computeHeadToHead([{ isMixedDuration: true, entries: res }], 'p_sudoubao', 'p_wufuhu');
  assert.equal(h2h.aWins, 1);
  assert.equal(h2h.bWins, 0);
  assert.equal(h2h.aZhanMaB, 1);
});

test('14. 垂钓赛日凌晨 04:00 日切：晚上 23:00 开机与次日凌晨 02:00 结束归属同一赛日', () => {
  const start23 = new Date('2027-05-01T23:00:00+08:00').getTime();
  const end02 = new Date('2027-05-02T02:00:00+08:00').getTime();
  const beforeCut = new Date('2027-05-02T03:59:59+08:00').getTime();
  const afterCut = new Date('2027-05-02T04:00:00+08:00').getTime();
  const morning07 = new Date('2027-05-02T07:00:00+08:00').getTime();

  assert.equal(getFishingDateStr(start23), '2027-05-01');
  assert.equal(getFishingDateStr(end02), '2027-05-01');
  assert.equal(getFishingDateStr(beforeCut), '2027-05-01');
  assert.equal(getFishingDateStr(afterCut), '2027-05-02');
  assert.equal(getFishingDateStr(morning07), '2027-05-02');
});

test('15. 同日跨坑聚合 + 单人同日两场（取时均重最高参与排名，两场渔获与盈亏均计入账本）', () => {
  const fixedPkg = { returnMode: 'fixed', fixedRate: 2, tiers: [] };
  const agg = aggregateDailySessions([
    // 速斗豹上午场：3h 钓 30斤 (10斤/时)，钓费 100，回鱼 60（亏 40，未上岸）
    {
      _id: 's1',
      playerId: 'p_sudoubao',
      pondId: 'p1',
      pondName: '杭州天天笑',
      packageId: 'k1',
      packageName: '3小时正钓',
      plannedHours: 3,
      fee: 100,
      pkgSnapshot: fixedPkg,
      reportedWeight: 30,
      reportedFishCount: 15,
      startTime: 1000
    },
    // 速斗豹下午场：4h 钓 60斤 (15斤/时)，钓费 100，回鱼 120（赚 20，上岸）
    {
      _id: 's2',
      playerId: 'p_sudoubao',
      pondId: 'p2',
      pondName: '杭州坑冠',
      packageId: 'k2',
      packageName: '4小时正钓',
      plannedHours: 4,
      fee: 100,
      pkgSnapshot: fixedPkg,
      reportedWeight: 60,
      reportedFishCount: 25,
      startTime: 2000
    },
    // 五福虎夜场：3h 钓 36斤 (12斤/时)，钓费 100，回鱼 72（亏 28，未上岸）
    {
      _id: 's3',
      playerId: 'p_wufuhu',
      pondId: 'p1',
      pondName: '杭州天天笑',
      packageId: 'k1',
      packageName: '3小时正钓',
      plannedHours: 3,
      fee: 100,
      pkgSnapshot: fixedPkg,
      reportedWeight: 36,
      reportedFishCount: 18,
      startTime: 3000
    }
  ]);

  assert.equal(agg.entries.length, 2);
  assert.equal(agg.isCrossPond, true);
  assert.equal(agg.isMixedDuration, true);
  assert.match(agg.pondName, /跨坑赛/);

  const baoEntry = agg.entries.find(e => e.playerId === 'p_sudoubao');
  // 代表场次应取下午 4h 60斤 (15斤/时)，上午 3h 30斤挂入 extraSessions
  assert.equal(baoEntry.weight, 60);
  assert.equal(baoEntry.weightPerHour, 15);
  assert.equal(baoEntry.isShangAn, true);
  assert.equal(baoEntry.extraSessions.length, 1);
  assert.equal(baoEntry.extraSessions[0].weight, 30);

  // 跑 replaySeason 与 computeCareerStats，确认积分按1个席位算，但两场的渔获/出勤/盈亏都完整入账
  const { stats, computedMatches } = replaySeason({
    players: INITIAL_PLAYERS,
    startTiers: INITIAL_SEASON.startTiers,
    matches: [{ _id: 'm_day', matchDate: '2027-05-01', ...agg }]
  });
  // 速斗豹：第1名(2分) + 上岸(2分) + 斩马五福虎(2分) = 6分
  assert.equal(stats.p_sudoubao.seasonPoints, 6);
  // 账本完整累加两场：总重 60+30=90斤，尾数 25+15=40尾，钓费 200，回鱼 180，净盈亏 -20，出勤 2 次
  assert.equal(stats.p_sudoubao.matchCount, 2);
  assert.equal(stats.p_sudoubao.totalWeight, 90);
  assert.equal(stats.p_sudoubao.totalFishCount, 40);
  assert.equal(stats.p_sudoubao.totalFee, 200);
  assert.equal(stats.p_sudoubao.totalReturnAmount, 180);
  assert.equal(stats.p_sudoubao.totalProfit, -20);

  const career = computeCareerStats({ players: INITIAL_PLAYERS, allMatches: computedMatches });
  assert.equal(career.p_sudoubao.totalWeight, 90);
  assert.equal(career.p_sudoubao.totalProfit, -20);
  assert.equal(career.p_sudoubao.matchCount, 2);

  const report = buildMatchReport(computedMatches[0]);
  assert.match(report, /按时均重排名/);
  assert.match(report, /15斤\/时/);
});

test('16. 严格 GPS 电子围栏防作弊校验（围栏内放行、异地被窝拦截、未标定拦截）', () => {
  const pond = {
    name: '杭州天天笑垂钓基地',
    latitude: 30.1812,
    longitude: 120.0825,
    geofenceRadius: 800
  };

  const okRes = verifyPondGeofence({ pond, userLat: 30.1822, userLng: 120.0825 });
  assert.equal(okRes.ok, true);
  assert.ok(okRes.distanceMeters < 200);

  const farRes = verifyPondGeofence({ pond, userLat: 30.2812, userLng: 120.1525 });
  assert.equal(farRes.ok, false);
  assert.ok(farRes.distanceMeters > 10000);
  assert.match(farRes.message, /公里/);

  const unpinnedRes = verifyPondGeofence({ pond: { name: '新钓场' }, userLat: 30.18, userLng: 120.08 });
  assert.equal(unpinnedRes.ok, false);
  assert.equal(unpinnedRes.unpinned, true);

  const noLocRes = verifyPondGeofence({ pond, userLat: null, userLng: null });
  assert.equal(noLocRes.ok, false);
  assert.equal(calculateDistanceMeters(30.1812, 120.0825, 30.1812, 120.0825), 0);
});

test('17. 微信群公告自然文本智能导入（天天笑元旦活动：中文时长、不回鱼、上岸后1元/斤、取消保底与防误建钓场）', () => {
  const announcement = `@所有人\u2005                                              

               元旦无限回锅特价活动

30元三小时不回鱼
88元三小时回鱼2元一斤上岸后1元一斤
118元四小时回鱼2元一斤上岸后1元一斤
148元五小时回鱼2元一斤上岸后1元一斤
238元八小时回鱼2元一斤上岸后1元一斤

取消保底，限杆4.5米，在不影响他人的情况下4.5内都可以做钓`;

  // 1) 目标钓场模式：应精准解析为 5 个套餐 + 公告文本，且所有保底归零
  const res = parsePondImportText(announcement, { targetPondName: '杭州天天笑垂钓基地' });
  assert.equal(res.mode, 'target');
  assert.equal(res.packages.length, 5);
  assert.equal(res.cancelGuarantee, true);
  assert.match(res.noticeText, /元旦无限回锅特价活动/);
  assert.match(res.noticeText, /限杆4\.5米/);
  assert.ok(!res.noticeText.includes('@所有人'));

  // 套餐 1: 30元三小时不回鱼
  assert.equal(res.packages[0].fee, 30);
  assert.equal(res.packages[0].durationHours, 3);
  assert.equal(res.packages[0].returnMode, 'fixed');
  assert.equal(res.packages[0].fixedRate, 0);

  // 套餐 2: 88元三小时回鱼2元一斤上岸后1元一斤 -> 上岸线 44 斤，分段累进
  const p88 = res.packages[1];
  assert.equal(p88.fee, 88);
  assert.equal(p88.durationHours, 3);
  assert.equal(p88.returnMode, 'tiered');
  assert.equal(p88.tierCalcMode, 'progressive');
  assert.equal(p88.minGuaranteeWeight, 0);
  assert.equal(calculateShangAnLine(88, p88), 44);
  // 钓 54 斤 = 44*2 + 10*1 = 98元，上岸赚 10 元
  const eval88 = evaluateShangAn({ weight: 54, fee: 88, pkg: p88 });
  assert.equal(eval88.returnAmount, 98);
  assert.equal(eval88.profit, 10);
  assert.equal(eval88.isShangAn, true);

  // 套餐 3/4/5 时长与费用校验
  assert.deepEqual(
    res.packages.slice(2).map(p => [p.fee, p.durationHours, calculateShangAnLine(p.fee, p)]),
    [
      [118, 4, 59],
      [148, 5, 74],
      [238, 8, 119]
    ]
  );

  // 2) 未选目标钓场（批量模式）时，不带 "|" 的群公告不得被拆成多个误建钓场
  const batchRes = parsePondImportText(announcement);
  assert.equal(batchRes.mode, 'batch');
  assert.equal(batchRes.entries.length, 0);
  assert.equal(parsePondImportLine('88元三小时回鱼2元一斤上岸后1元一斤'), null);
});

test('18. 回归测试：红龙水 118元4h 钓获 111.08斤（即使历史套餐 tiers 为空也能从 tiersText 自动恢复回鱼、盈亏与上岸加分）', () => {
  // 模拟旧版 normalizePackage 导致的 tiers: [] 缺陷快照
  const brokenPkgSnapshot = {
    id: 'pkg_ttx_4h_118',
    name: '4小时 回鱼2元/斤',
    durationHours: 4,
    fee: 118,
    returnMode: 'tiered',
    tierCalcMode: 'progressive',
    fixedRate: 0,
    tiersText: '回鱼2元/斤，上岸(59斤)后1元/斤',
    tiers: []
  };

  // 1) parseTiersText 应直接解析该文案
  const recovered = parseTiersText(brokenPkgSnapshot.tiersText, 118);
  assert.deepEqual(recovered, [
    { min: 0, max: 59, rate: 2 },
    { min: 59, max: null, rate: 1 }
  ]);

  // 2) calculateShangAnLine 应为 59 斤
  assert.equal(calculateShangAnLine(118, brokenPkgSnapshot), 59);

  // 3) 111.08 斤回鱼 = 59*2 + (111.08 - 59)*1 = 170.08元，净盈亏 = +52.08元，自动判上岸
  const ev = evaluateShangAn({ weight: 111.08, fee: 118, pkg: brokenPkgSnapshot });
  assert.equal(ev.returnAmount, 170.08);
  assert.equal(ev.profit, 52.08);
  assert.equal(ev.isShangAn, true);

  // 4) 2人赛（红龙水 111.08斤 vs 恒瑞火 0斤）积分核算：红龙水 名次2分 + 上岸2分 = 4分
  const { standings } = replaySeason({
    players: INITIAL_PLAYERS,
    startTiers: INITIAL_SEASON.startTiers,
    matches: [
      {
        _id: 'm_honglongshui',
        matchDate: '2027-01-01',
        durationHours: 4,
        entries: [
          {
            playerId: 'p_honglongshui',
            weight: 111.08,
            fishCount: 63,
            durationHours: 4,
            fee: 118,
            returnAmount: ev.returnAmount,
            profit: ev.profit,
            isShangAn: ev.isShangAn
          },
          {
            playerId: 'p_hengruihuo',
            weight: 0,
            fishCount: 0,
            durationHours: 4,
            fee: 118,
            returnAmount: 0,
            profit: -118,
            isShangAn: false
          }
        ]
      }
    ]
  });

  const hong = standings.find(s => s.playerId === 'p_honglongshui');
  const huo = standings.find(s => s.playerId === 'p_hengruihuo');
  assert.equal(hong.seasonPoints, 4);
  assert.equal(hong.shangAnCount, 1);
  assert.equal(hong.totalReturnAmount, 170.08);
  assert.equal(hong.totalProfit, 52.08);
  assert.equal(huo.seasonPoints, 1);
  assert.equal(huo.totalProfit, -118);
});

test('19. 同日分两次补录不同套餐时长（红龙水4h + 速斗万4h + 五福虎3h）：自动合并为3人赛按时均重排名 5/4/1 分', () => {
  const batch1 = [
    { playerId: 'p_honglongshui', pondName: '杭州天天笑垂钓基地', packageName: '4小时 回鱼2元/斤', durationHours: 4, weight: 111.08, fishCount: 63, fee: 118, returnAmount: 170.08, profit: 52.08, isShangAn: true },
    { playerId: 'p_sudouwan', pondName: '杭州天天笑垂钓基地', packageName: '4小时 回鱼2元/斤', durationHours: 4, weight: 88.77, fishCount: 52, fee: 118, returnAmount: 147.77, profit: 29.77, isShangAn: true }
  ];
  const batch2 = [
    { playerId: 'p_wufuhu', pondName: '杭州天天笑垂钓基地', packageName: '3小时 回鱼2元/斤', durationHours: 3, weight: 29.11, fishCount: 17, fee: 88, returnAmount: 58.22, profit: -29.78, isShangAn: false }
  ];

  const merged = aggregateDailySessions([...batch1, ...batch2]);
  assert.equal(merged.entries.length, 3);
  assert.equal(merged.isMixedDuration, true);

  const { standings } = replaySeason({
    players: INITIAL_PLAYERS,
    startTiers: INITIAL_SEASON.startTiers,
    matches: [{ _id: 'm_20270101', matchDate: '2027-01-01', ...merged }]
  });

  const hong = standings.find(s => s.playerId === 'p_honglongshui');
  const wan = standings.find(s => s.playerId === 'p_sudouwan');
  const hu = standings.find(s => s.playerId === 'p_wufuhu');
  assert.equal(hong.seasonPoints, 5); // 3人第1(3) + 上岸(2) = 5
  assert.equal(wan.seasonPoints, 4);  // 3人第2(2) + 上岸(2) = 4
  assert.equal(hu.seasonPoints, 1);   // 3人第3(1) + 未上岸(0) = 1
});
