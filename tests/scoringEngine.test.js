const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseTiersText,
  parsePondImportLine,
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
  const pkg2 = yufeng.packages.find(k => k.id === 'yf_20'); // 小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元, 钓费120

  // 35斤 (<40斤): 35 * 1 = 35元，未上岸
  const r1 = evaluateShangAn({ weight: 35, fee: 120, pkg: pkg2 });
  assert.equal(r1.returnAmount, 35);
  assert.equal(r1.isShangAn, false);

  // 60斤 (40-100斤): 60 * 2 = 120元，刚好上岸
  const r2 = evaluateShangAn({ weight: 60, fee: 120, pkg: pkg2 });
  assert.equal(r2.returnAmount, 120);
  assert.equal(r2.isShangAn, true);

  // 120斤 (>100斤封顶0元): 按100斤封顶 * 2 = 200元
  const r3 = calculateReturnAmount(120, pkg2);
  assert.equal(r3.amount, 200);
  assert.equal(r3.capped, true);

  // 反算上岸线应为 60 斤
  assert.equal(calculateShangAnLine(120, pkg2), 60);

  // 手动覆写（例如钓到标鱼）
  const r4 = evaluateShangAn({ weight: 10, fee: 120, pkg: pkg2, manualShangAn: true });
  assert.equal(r4.isShangAn, true);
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
