const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simulateBattle } = require('../dist-test-renderer/renderer/features/duel/engine/battle-engine.js');
const { predictionCoverageWarning } = require('../dist-test-renderer/renderer/features/duel/prediction/coverage-warning.js');
const { heroSkillsCatalog } = require('../dist-test-renderer/shared/hero-skills-data.js');
const { createSkullGeneralDefinition, skullGeneralIds } = require('../dist-test-renderer/renderer/features/duel/engine/content/skull-general.js');

const fighter = (heroId, panel, skillLevel = 5) => ({ heroId, fourSuit: '', skillLevel, panel });
const eventsOf = (battle, type) => battle.sampleResult.events.filter(e => e.type === type);
const added = (battle, status) => eventsOf(battle, 'status-added').filter(e => e.instance.statusId === 'status.hero.' + status);
const actionsOf = (battle, actor) => eventsOf(battle, 'action-declared')
  .filter(e => e.intent.actorId === actor).map(e => e.intent.skillId);

test('未迁移专属 AI 或机制时，胜率旁明确提示其不是实战概率', () => {
  const diagnostics = [
    { contentType: 'hero', contentId: '323', aspect: 'ai', status: 'unsupported' },
    { contentType: 'hero', contentId: '323', aspect: 'mechanics', status: 'unsupported' },
    { contentType: 'hero', contentId: '357', aspect: 'ai', status: 'unsupported' },
    { contentType: 'soul', contentId: 'soul:300007', status: 'partial' },
  ];
  assert.match(predictionCoverageWarning(diagnostics), /2 名式神/);
  assert.match(predictionCoverageWarning(diagnostics), /不是实战概率/);
  assert.match(predictionCoverageWarning(diagnostics), /可能与游戏胜负相反/);
  assert.equal(predictionCoverageWarning([{ contentType: 'hero', contentId: '295', status: 'verified' }]), undefined);
});

test('10点场截图阵容只剩荒骷髅机制部分覆盖时，胜率提示应准确反映未覆盖数量', () => {
  const panel = (attack, hp, defense, speed, crit, critDamage, hit, resist) =>
    ({ attack, hp, defense, speed, crit, critDamage: critDamage / 100, hit, resist });
  const state = {
    red: [fighter(552, panel(3413, 23984, 899, 212, 30, 150, 0, 125)),
      fighter(585, panel(3001, 28171, 545, 208, 3, 150, 0, 56)),
      fighter(295, panel(2791, 26935, 743, 181, 5, 150, 0, 64)),
      fighter(304, panel(4928, 15964, 648, 137, 105, 220, 60, 56)),
      fighter(330, panel(4773, 12666, 529, 135, 25, 185, 15, 48))],
    blue: [fighter(323, panel(2737, 23586, 799, 181, 20, 150, 0, 64)),
      fighter(357, panel(5661, 13446, 519, 152, 67, 178, 0, 0)),
      fighter(313, panel(5067, 16864, 744, 132, 95, 185, 0, 144)),
      fighter(324, panel(4520, 18145, 686, 129, 25, 227, 0, 63)),
      fighter(238, panel(5256, 14585, 668, 115, 80, 255, 0, 55))],
  };
  const fourSuits = { 552: '300090', 585: '300021', 295: '300021', 304: '300030', 330: '300034',
    323: '300007', 357: '300022', 313: '300036', 324: '300033', 238: '300080' };
  for (const unit of [...state.red, ...state.blue]) unit.fourSuit = fourSuits[unit.heroId];
  const outcome = simulateBattle(state, 1, 0);
  const warning = predictionCoverageWarning(outcome.diagnostics);
  assert.match(warning, /1 名式神/);
  assert.ok(warning.includes('荒骷髅'), '荒骷髅仍应作为部分覆盖机制显示');
  const flower = outcome.sampleResult.events.find(event => event.type === 'status-added'
    && event.instance.statusId === 'status.hero.585.blood-flower' && event.source.unitId === 'red:2:585');
  assert.equal(flower?.targetId, 'red:4:304', '模拟结果应记录荒骷髅被动把血色之花交给攻击最高的御馔津');
  const skullAction = outcome.sampleResult.events.find(event => event.type === 'action-declared'
    && event.intent.actorId === 'red:2:585');
  assert.equal(skullAction?.intent.skillId, '5853', '最高攻击友方持花时应施放黄泉战旗');
  assert.equal(skullAction?.intent.targetIds[0], 'blue:1:323', '黄泉战旗优先选择当前生命最高的天井下');
  assert.deepEqual(outcome.diagnostics.filter(item => item.status !== 'verified')
    .map(item => `${item.contentType}:${item.contentId}:${item.aspect}`).sort(),
  ['hero:585:mechanics'], '本阵容当前仅保留荒骷髅机制这一部分覆盖项');
});

test('图鉴中的每个式神都能进入模块化行动流程，未迁移规则会被标记', () => {
  const ids = Object.keys(heroSkillsCatalog.heroes).map(Number);
  const strongPanel = { hp: 10000, attack: 1000, defense: 1000, speed: 10000, crit: 0, critDamage: 1.5, hit: 0, resist: 0 };
  const weakPanel = { hp: 10000, attack: 1, defense: 1000, speed: 1, crit: 0, critDamage: 1.5, hit: 0, resist: 0 };
  for (const heroId of ids) {
    const battle = simulateBattle({
      blue: [fighter(heroId, strongPanel)],
      red: [fighter(251, weakPanel)],
    }, 1);
    assert.equal(battle.engine, 'modular');
    assert.ok(battle.sampleResult.events.some(event => event.type === 'action-declared'
      && event.intent.actorId === `blue:1:${heroId}`), `式神 ${heroId} 应进入自动行动流程`);
    if (battle.diagnostics.some(item => item.contentId === String(heroId) && item.status === 'unsupported'))
      assert.ok(battle.diagnostics.some(item => item.contentId === String(heroId) && item.message?.includes('通用基础攻击')));
  }
});

test('截图中的两队阵容完整走模块化战斗并报告部分覆盖项', () => {
  const stats = (attack, hp, defense, speed, crit, critDamage, hit, resist) =>
    ({ attack, hp, defense, speed, crit, critDamage, hit, resist });
  const state = {
    red: [
      fighter(247, stats(5741, 14728, 652, 205, 20, 150, 60, 64)),
      fighter(396, stats(4423, 19313, 710, 192, 35, 150, 60, 40)),
      fighter(600, stats(4667, 15286, 496, 166, 48, 206, 0, 15)),
      fighter(331, stats(3541, 14374, 541, 127, 10, 255, 0, 135)),
      fighter(395, stats(2710, 16858, 563, 111, 30, 220, 0, 0)),
    ],
    blue: [
      fighter(391, stats(6103, 14973, 764, 207, 110, 220, 30, 0)),
      fighter(306, stats(3014, 32882, 818, 199, 88, 164, 0, 56)),
      fighter(362, stats(4131, 15087, 884, 121, 38, 206, 0, 24)),
      fighter(356, stats(3434, 14585, 514, 121, 8, 248, 0, 31)),
      fighter(392, stats(5654, 15451, 602, 118, 0, 213, 0, 0)),
    ],
  };
  const souls = { 247: '300036', 396: '300010', 600: '300080', 331: '300049', 395: '300006',
    391: '300083', 306: '300003', 362: '300010', 356: '300049', 392: '300049' };
  for (const unit of [...state.red, ...state.blue]) unit.fourSuit = souls[unit.heroId];
  const result = simulateBattle(state, 1, 0);
  assert.equal(result.engine, 'modular');
  assert.equal(result.sampleReason, 'elimination', '截图阵容样例应正常以一方全灭结束');
  assert.ok(result.sampleResult.events.some(event => event.type === 'action-declared'));
  assert.ok(result.diagnostics.some(item => item.status === 'partial'));
  assert.equal(result.diagnostics.some(item => item.status === 'unsupported'), false);
});

test('修罗鬼童丸在无魂网时按AI规则随机选择敌方施放骨锁拥魂', () => {
  const panel = (speed, attack = 100) => ({ hp: 100000, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const fighter = (heroId, speed, attack = 100) => ({ heroId, fourSuit: '', skillLevel: 5, panel: panel(speed, attack) });
  const targets = [];
  for (let salt = 0; salt < 6; salt++) {
    const battle = simulateBattle({ blue: [fighter(396, 300, 100 + salt)],
      red: [fighter(251, 1), fighter(231, 2), fighter(252, 3)] }, 1);
    const action = battle.sampleResult.events.find(event => event.type === 'action-declared'
      && event.intent.actorId === 'blue:1:396');
    assert.equal(action?.intent.skillId, '3962');
    assert.ok(['red:1:251', 'red:2:231', 'red:3:252'].includes(action.intent.targetIds[0]));
    targets.push(action.intent.targetIds[0]);
  }
  assert.ok(new Set(targets).size > 1, '固定随机种子样本应覆盖多个敌方目标');
});

test('式神AI资料标注为无条件施放三技能的式神会按规则选技', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const alwaysThirdSkill = [
    262, 263, 264, 265, 268, 269, 271, 273, 274, 275, 276, 277, 278, 281,
    290, 292, 294, 296, 297, 305, 308, 309, 310, 311, 312, 313, 314, 318, 319,
    328, 332, 335, 336, 337, 339, 340, 342, 373, 375, 378, 384, 385, 386,
    387, 395, 397, 399, 559,
  ];
  for (const heroId of alwaysThirdSkill) {
    const catalogSkills = heroSkillsCatalog.heroes[heroId]?.skills ?? [];
    const thirdSkill = catalogSkills.find(skill => skill.type === 3 && skill.id % 10 === 3 && skill.cost > 0);
    if (!thirdSkill) continue;
    const battle = simulateBattle({
      blue: [{ ...fighter(heroId, panel(300)), awakeFilter: 1 }],
      red: [fighter(231, panel(1))],
    }, 1);
    const openingAction = battle.sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));
    assert.ok(openingAction?.includes(`使用技能「${thirdSkill.name}」`), `式神 ${heroId} 应优先施放三技能 ${thirdSkill.name}`);
  }
});

test('式神AI参考中的人数、增益与悬赏条件会改变自动技能选择', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const firstBlueAction = battle => battle.sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));
  const team = (heroId, allyCount) => [fighter(heroId, panel(300))
    , ...Array.from({ length: allyCount - 1 }, (_, index) => fighter(251, panel(index + 1)))];

  const kamutsukiCrowded = simulateBattle({ blue: team(596, 3), red: [fighter(231, panel(1))] }, 1);
  assert.ok(firstBlueAction(kamutsukiCrowded)?.includes('神无月使用技能'));
  const kamutsukiSoloPair = simulateBattle({ blue: team(596, 2), red: [fighter(231, panel(1))] }, 1);
  assert.ok(firstBlueAction(kamutsukiSoloPair)?.includes('神无月使用普攻'));

  const unbuffedDream = simulateBattle({
    blue: [fighter(595, panel(300), 4), fighter(251, panel(100)), fighter(251, panel(90))],
    red: [fighter(231, panel(1))],
  }, 1);
  assert.ok(firstBlueAction(unbuffedDream)?.includes('梦山白藏主使用技能「白狐咒」'));

  const bountyHunter = simulateBattle({
    blue: [fighter(593, panel(300), 4)], red: [fighter(231, panel(1))],
  }, 1);
  assert.ok(firstBlueAction(bountyHunter)?.includes('妖刀姬·绯夜猎刃使用技能「霞光小调」'));

  const zhuyeWithFire = simulateBattle({
    blue: [fighter(597, panel(300)), fighter(251, panel(100)), fighter(251, panel(90))],
    red: [fighter(231, panel(1))],
  }, 1);
  assert.ok(firstBlueAction(zhuyeWithFire)?.includes('葛叶使用技能「狐影阵」'));
});

test('式神AI参考中的追月神、金鱼姬与铃鹿御前条件按鬼火和队伍状态决策', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const firstBlueAction = battle => battle.sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));
  const solo = heroId => simulateBattle({
    blue: [fighter(heroId, panel(300))], red: [fighter(231, panel(1))],
  }, 1);
  const pair = heroId => simulateBattle({
    blue: [fighter(heroId, panel(300)), fighter(251, panel(100))], red: [fighter(231, panel(1))],
  }, 1);

  assert.ok(firstBlueAction(solo(295))?.includes('追月神使用普攻'), '追月神单独存活时普攻');
  assert.ok(firstBlueAction(pair(295))?.includes('追月神使用技能'), '追月神有至少2名存活友方时使用3技能');
  const goldfish = solo(282);
  assert.ok(added(goldfish, '282.goldfish').length, '开局已有金鱼');
  assert.equal(actionsOf(goldfish, 'blue:1:282')[0], '2821', '金鱼仍在时不能重复召唤');
  assert.ok(firstBlueAction(solo(351))?.includes('铃鹿御前使用技能'), '铃鹿御前优先使用可施放的3技能');
  for (const heroId of [403, 404, 405, 414, 415, 416, 417, 418, 420, 422, 423, 425, 426, 427, 428, 429, 430]) {
    assert.ok(firstBlueAction(solo(heroId))?.includes('使用技能'), `式神 ${heroId} 的 AI 固定选择2技能`);
  }
});

test('实战帧序列：追月神先开清辉月华，巡音流歌随后开律动巡游', () => {
  const f = (heroId, hp, attack, defense, speed, crit, critDamage, hit, resist) => fighter(heroId, {
    hp, attack, defense, speed, crit, critDamage, hit, resist,
  });
  const blue = [
    f(295, 26935, 2791, 743, 181, .05, 1.5, 0, .64),
    f(576, 18573, 3434, 640, 159, .60, 1.78, 0, .78),
    f(251, 12535, 3878, 640, 154, .95, 2.90, 0, .64),
    f(231, 14870, 5246, 785, 132, .78, 3.04, 0, .56),
    f(588, 14870, 7079, 640, 115, 1.10, 2.06, 0, .40),
  ];
  const red = [
    f(582, 29396, 2815, 839, 181, .22, 1.5, .15, 1.05),
    f(554, 21711, 2844, 757, 156, .10, 1.5, .06, .80),
    f(559, 15127, 5946, 556, 151, .20, 1.5, 0, 0),
    f(376, 12229, 4831, 545, 144, .75, 1.64, 0, 0),
    f(341, 15212, 3675, 581, 109, .25, 2.62, 0, 1.12),
  ];
  // Both leads have 181 speed. The seed selects which acts first.
  const battle = simulateBattle({ blue, red }, 1);
  const opening = eventsOf(battle, 'action-declared').slice(0, 2);
  assert.deepEqual(opening.map(e => e.intent.skillId).sort(), ['2953', '5823']);
  // Disambiguate the tie to test the recorded order independently of the seed.
  blue[0].panel.speed += .01;
  const replay = simulateBattle({ blue, red }, 1);
  assert.deepEqual(eventsOf(replay, 'action-declared').slice(0, 2).map(e => e.intent.skillId), ['2953', '5823']);
});

test('铃彦姬AI越过50%血线后从五山火祭切换为铃焰灼心', () => {
  const panel = speed => ({ hp: 50000, attack: 5000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(300))],
    red: [fighter(251, panel(1))],
  }, 1);
  const actions = battle.sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·铃彦姬'));
  assert.ok(actions[0]?.includes('使用技能「五山火祭」'));
  assert.ok(actions[1]?.includes('使用技能「铃焰灼心」'), '五山火祭将生命压到50%后，按 AI 切到2技能');
});

test('式神AI参考中的新状态能驱动猫川、祸津神、卑弥呼、时曜泷夜叉姬和荒骷髅决策', () => {
  const panel = speed => ({ hp: 50000, attack: 5000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const firstBlueAction = heroId => simulateBattle({
    blue: [fighter(heroId, panel(300)), fighter(251, panel(200))],
    red: [fighter(231, panel(1))],
  }, 1).sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  assert.ok(firstBlueAction(569)?.includes('普攻「探温」'), '满级猫川先机召出别馆私汤后使用探温');
  assert.ok(firstBlueAction(570)?.includes('技能「祷言」'), '祸津神先消耗咒纱');
  assert.ok(firstBlueAction(583)?.includes('技能「溯回时隙」'), '卑弥呼先给友方施加溯回时隙');
  assert.ok(firstBlueAction(584)?.includes('技能「曜时之旅」'), '时曜泷夜叉姬先进入时之隙');
  assert.ok(firstBlueAction(585)?.includes('技能「黄泉战旗」'), '荒骷髅的战斗开始被动已把血色之花交给最高攻击友方');
});

test('荒骷髅 AI：最高攻击友方无花时转花，有花时攻击当前生命最高敌方，缺火回退普攻', () => {
  const definition = createSkullGeneralDefinition();
  const skull = { unitId: 'blue:1:585', heroId: 585, side: 'blue', hp: 1000, stats: { hp: 1000, attack: 100 },
    skillLevel: 5, statuses: [] };
  const bearer = { unitId: 'blue:2:251', heroId: 251, side: 'blue', hp: 1000, stats: { hp: 1000, attack: 300 },
    skillLevel: 5, statuses: [] };
  const ally = { unitId: 'blue:3:251', heroId: 251, side: 'blue', hp: 1000, stats: { hp: 1000, attack: 200 },
    skillLevel: 5, statuses: [] };
  const lowerRatio = { unitId: 'red:1:231', heroId: 231, side: 'red', hp: 700, stats: { hp: 800, attack: 100 },
    skillLevel: 5, statuses: [] };
  const higherHp = { unitId: 'red:2:231', heroId: 231, side: 'red', hp: 900, stats: { hp: 5000, attack: 100 },
    skillLevel: 5, statuses: [] };
  const units = [skull, bearer, ally, lowerRatio, higherHp];
  const context = { state: { resources: { blue: { fire: 2 } }, sides: { blue: units.slice(0, 3).map(unit => unit.unitId),
    red: units.slice(3).map(unit => unit.unitId) } },
    getUnit: unitId => units.find(unit => unit.unitId === unitId),
    getLivingUnits: side => units.filter(unit => unit.side === side && unit.hp > 0),
    getEffectiveStats: () => undefined };

  const transfer = definition.policy(context, skull.unitId);
  assert.equal(transfer.skillId, skullGeneralIds.transfer);
  assert.deepEqual(transfer.targetIds, [bearer.unitId], '最高攻击友方未持花时，二技能应把花转给该友方');

  ally.statuses = [{ statusId: skullGeneralIds.flower }];
  const transferFromLowerAttackBearer = definition.policy(context, skull.unitId);
  assert.equal(transferFromLowerAttackBearer.skillId, skullGeneralIds.transfer,
    '低攻击友方持花不应覆盖“攻击最高友方是否持花”的AI条件');
  assert.deepEqual(transferFromLowerAttackBearer.targetIds, [bearer.unitId],
    '最高攻击友方无花时，二技能仍应把花转给该友方');

  bearer.statuses = [{ statusId: skullGeneralIds.flower }];
  const banner = definition.policy(context, skull.unitId);
  assert.equal(banner.skillId, skullGeneralIds.banner);
  assert.deepEqual(banner.targetIds, [higherHp.unitId], '三技能按当前生命值绝对值选最高的敌方，不按生命比例');

  context.state.resources.blue.fire = 1;
  const basic = definition.policy(context, skull.unitId);
  assert.equal(basic.skillId, skullGeneralIds.basic, '鬼火不足时应回退普攻');
});

test('式神AI会在状态建立后切换后续技能', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const run = heroId => simulateBattle({
    blue: [fighter(heroId, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  const catRiver = run(569);
  assert.ok(catRiver[0]?.includes('探温'));
  assert.ok(catRiver.some(line => line.includes('普攻「探温」')), '别馆私汤在场时猫川改用普攻');

  const curseGod = run(570);
  assert.equal(curseGod.filter(line => line.includes('祷言')).length, 4, '自身回合每次祷言消耗两层咒纱，四次耗尽七层');
  assert.ok(curseGod.some(line => line.includes('祸咒')), '消耗完7层咒纱后解锁并选择3技能');

  const himiko = run(583);
  assert.ok(himiko.some(line => line.includes('溯回时隙')));
  assert.ok(himiko.some(line => line.includes('日耀时辉')), '友方获得溯回状态后改用群攻');

  const timeYasha = run(584);
  assert.ok(timeYasha.some(line => line.includes('曜时之旅')));
  assert.ok(timeYasha.some(line => line.includes('烬时之斩')), '进入时之隙后切换3技能');
});

test('式神AI依照幻境状态、梦忍法层数与治疗阈值选技能', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const run = heroId => simulateBattle({
    blue: [fighter(heroId, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  const kaguya = run(280);
  const kaguyaBattle = simulateBattle({
    blue: [fighter(280, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1);
  assert.ok(added(kaguyaBattle, '280.realm')[0]?.targetId === 'blue:1:280',
    '辉夜姬开局先机建立幻境，不占用首次行动');
  assert.ok(kaguya[0]?.includes('普攻「蓬莱玉枝」'), '开局幻境持续时首次行动普攻');
  const inabaBattle = simulateBattle({
    blue: [fighter(372, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1);
  assert.ok(added(inabaBattle, '372.moon-realm')[0]?.targetId === 'blue:1:372',
    '满级因幡辉夜姬开局先机建立幻境，不占用首次行动');
  assert.ok(inabaBattle.sampleLog.some(line => line.includes('寂光映月')), '鬼火充足且幻境生效时施放3技能');

  // 让敌方多次越过行动条中线引爆地雷，座敷童子供火。
  const dreamBattle = simulateBattle({
    blue: [fighter(377, panel(100000, 100, 300)), fighter(205, panel(100000, 100, 285))],
    red: [fighter(251, panel(100000, 1, 240)), fighter(231, panel(100000, 1, 211)), fighter(262, panel(100000, 1, 200))],
  }, 1);
  const dreamMountain = dreamBattle.sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·梦寻山兔'));
  assert.ok(added(dreamBattle, '377.ninja-law').some(event => event.instance.stacks === 9));
  assert.ok(dreamMountain[0]?.includes('梦心迷兔阵！'));
  assert.ok(dreamMountain.some(line => line.includes('狩梦之乱舞！')), '累计9篇梦忍法后切换3技能');
  assert.ok(run(382)[0]?.includes('普攻「波缀」'), '队友血线均高于75%时灵海蝶普攻');
});

test('式神AI处理狐影结界、灾厄花和海怒条件', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const run = heroId => simulateBattle({
    blue: [fighter(heroId, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  const shiro = run(316);
  assert.ok(shiro[0]?.includes('梦山狐影'));
  assert.ok(shiro[1]?.includes('普攻「炎影」'), '狐影结界仍在场时使用普攻');

  const tree = run(317);
  assert.ok(tree[0]?.includes('祸根'));
  assert.ok(tree.slice(1).some(line => line.includes('普攻「神木」')), '敌方长出灾厄花后改用普攻');

  const arakawa = run(334);
  assert.ok(arakawa.slice(0, 3).every(line => line.includes('川怒')), '零鬼火主动技能2累积海怒');
  assert.ok(arakawa.some(line => line.includes('骁浪海作斩')), '海怒达到3层后切换3技能');
});

test('御馔津依灵符数量决策，神启荒依星辰之力层数切换技能', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const miko = simulateBattle({
    blue: [fighter(304, panel(100000, 100, 300)), fighter(304, panel(100000, 100, 200))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 3).sampleLog;
  assert.ok(miko.some(line => line.includes('蓝方·御馔津获得status.hero.304.fox-hunt-field')),
    '每个御馔津开局先机开启狐狩界');
  assert.ok(miko.some(line => line.startsWith('行动 ') && line.includes('御馔津使用技能「燃爆·破魔箭」')),
    '多名御馔津持符时按参考AI规则使用破魔箭');

  const oracleBattle = simulateBattle({
    blue: [fighter(390, panel(100000, 100, 90))],
    red: [fighter(251, panel(100000, 1, 300))],
  }, 1);
  const oracle = oracleBattle.sampleLog;
  assert.ok(oracleBattle.sampleResult.events.some(event => event.type === 'life-lost' && event.source.id === '3902'
    && event.lifeLossKind === 'indirect'), '敌方未消耗鬼火时命运星河触发间接星爆');
  assert.ok(oracleBattle.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.hero.390.star-power'), '星爆后获得星辰之力');
  assert.ok(oracle.some(line => line.startsWith('行动 ') && line.includes('神启荒使用技能「星流霆击」')),
    '星辰之力达到3层后使用3技能');
});

test('御馔津开局先机狐狩界不占行动，首个选招按持符AI规则走妖术分支', () => {
  const panel = speed => ({ hp: 100000, attack: 100, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const log = simulateBattle({
    blue: [fighter(304, panel(300))],
    red: [fighter(251, panel(1))],
  }, 1).sampleLog;
  assert.ok(log.some(line => line.includes('蓝方·御馔津获得status.hero.304.fox-hunt-field')),
    '开场立即建立狐狩界并获得灵符');
  const firstMikoAction = log.find(line => line.startsWith('行动 ') && line.includes('御馔津使用'));
  assert.ok(firstMikoAction?.includes('「狐狩界」') || firstMikoAction?.includes('「燃爆·破魔箭」'),
    '当前参考AI规则在持符时选择狐狩界或破魔箭；被动箭画面不作为行动选择证据');
});

test('紧那罗按律音优先级完成一回目，川猿按固定次序变幻三种形态', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const run = heroId => simulateBattle({
    blue: [fighter(heroId, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1).sampleLog;
  const kinnara = run(353);
  const melodyOrder = ['宫·赤之霞', '商·山吹', '角·神宫华辉', '徵·薰风', '羽·澈'];
  const melodyIndices = melodyOrder.map(name => kinnara.findIndex(line => line.startsWith('行动 ') && line.includes(name)));
  assert.ok(melodyIndices.every(index => index >= 0));
  assert.ok(melodyIndices.every((index, i) => i === 0 || index > melodyIndices[i - 1]), '未弹律音按 Wiki 顺序弹奏');
  assert.ok(kinnara.some(line => line.startsWith('行动 ') && line.includes('紧那罗使用技能「急」')), '本回目律音齐全后使用3技能');

  const kawazaru = run(371);
  const formIndices = ['你是坏人', '别再追我啦', '快躲起来'].map(name => kawazaru.findIndex(line => line.startsWith('行动 ') && line.includes(name)));
  assert.ok(formIndices.every(index => index >= 0));
  assert.ok(formIndices.every((index, i) => i === 0 || index > formIndices[i - 1]), '川猿依次变幻三种形态');
});

test('季先施放四时一隅·秋，累计四层四季流转后施放四季大葬', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(392, panel(100000, 100, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1);
  const actions = battle.sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));
  assert.ok(actions.filter(line => line.includes('四时一隅·秋')).length >= 4);
  assert.ok(actions.some(line => line.includes('四季大葬')));

  for (const heroId of [353, 392]) {
    const lowLevel = simulateBattle({
      blue: [fighter(heroId, panel(100000, 100, 300), 1)],
      red: [fighter(251, panel(100000, 1, 1))],
    }, 1).sampleLog;
    assert.ok(!lowLevel.some(line => /鬼火 \d+→-\d+/.test(line)), `式神${heroId}鬼火不足时不可施放高费技能`);
  }
});

test('巡音流歌满级技能少耗鬼火，且共鸣之墙吸收暴击伤害', () => {
  const battle = simulateBattle({
    blue: [fighter(582, { hp: 20000, attack: 1000, defense: 500, speed: 110, crit: 0, critDamage: 1.5, hit: 0, resist: 0.4 })],
    red: [fighter(251, { hp: 20000, attack: 1000, defense: 300, speed: 100, crit: 1, critDamage: 1.5, hit: 0, resist: 0 })],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('巡音流歌') && line.includes('使用技能「律动巡游」') && line.includes('鬼火 4→2')));
  assert.ok(eventsOf(battle, 'damage').some(e => e.targetId === 'blue:1:582' && e.criticalAbsorbed > 0));
});

test('共鸣之墙吸收暴击额外伤害，但保留普通伤害部分', () => {
  const panel = (hp, attack, defense, speed, crit, critDamage, resist = 0) => ({
    hp, attack, defense, speed, crit, critDamage, hit: 0, resist,
  });
  const battle = simulateBattle({
    blue: [fighter(251, panel(20000, 1000, 0, 200, 1, 2))],
    red: [fighter(582, panel(20000, 1000, 0, 300, 0, 1.5, .8))],
  }, 1);
  const judgeHit = eventsOf(battle, 'damage').find(e => e.source.unitId === 'blue:1:251' && e.targetId === 'red:1:582');
  assert.ok(judgeHit?.criticalAbsorbed > 0 && judgeHit.hpLost > 0, '共鸣之墙只吸收暴击加成');

});

test('巡音流歌脱离控制后依技能等级提升速度', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const outcomes = Array.from({ length: 24 }, (_, index) => simulateBattle({
    blue: [fighter(582, panel(50000, 500, 90))],
    red: [{ ...fighter(251, panel(50000, 2500, 180 + index)), fourSuit: '300015' }],
  }, 1));

  assert.ok(outcomes.some(battle => added(battle, '582.control-speed').some(e =>
    e.instance.modifiers?.some(m => m.stat === 'speed' && m.amount === 60))));
});

test('和音回响累积三次减益后会自动消耗印记并清除死亡裁决', () => {
  const battle = simulateBattle({
    blue: [fighter(582, { hp: 20000, attack: 1000, defense: 500, speed: 90, crit: 0, critDamage: 1.5, hit: 0, resist: 0 }),
      fighter(231, { hp: 20000, attack: 500, defense: 500, speed: 80, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
    red: [fighter(251, { hp: 50000, attack: 1000, defense: 300, speed: 100, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
  }, 1);

  assert.ok(eventsOf(battle, 'status-removed').some(e => e.statusId === 'status.hero.251.death-sentence'
    && e.source.unitId === 'blue:1:582'));
});

test('李小狼雷帝招来消耗道符并降低目标生命上限', () => {
  const battle = simulateBattle({
    blue: [fighter(588, { hp: 20000, attack: 1000, defense: 400, speed: 110, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
    red: [fighter(251, { hp: 50000, attack: 1000, defense: 1000, speed: 100, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('雷帝招来')));
  assert.ok(battle.sampleLog.some(line => line.includes('消耗1张道符')));
  assert.ok(battle.sampleLog.some(line => line.includes('李小狼使用技能「雷帝招来」（鬼火 4→2）')),
    '初始1张道符应使3火技能降为2火');
  assert.ok(battle.sampleLog.some(line => line.includes('生命上限额外降低')));
  assert.ok(!battle.sampleLog.some(line => line.includes('攻击-11%')));
});

test('李小狼按式神 AI 优先攻击绝对生命值最高的敌方', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(588, panel(30000, 1000, 220))],
    red: [fighter(251, panel(30000, 500, 80)), fighter(231, panel(80000, 500, 70))],
  }, 1);

  const firstHpCapTarget = battle.sampleLog.find(line => line.includes('生命上限额外降低'));
  assert.ok(firstHpCapTarget?.includes('鬼女红叶'), '优先瞄准绝对生命值最高的鬼女红叶');
});

test('判官按式神 AI：无死亡裁决时施放3技能，已有死亡裁决时改用普攻', () => {
  const panel = (hp, speed) => ({ hp, attack: 100, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(50000, 300))],
    red: [fighter(231, panel(500000, 1)), fighter(588, panel(500000, 1))],
  }, 1);

  assert.deepEqual(actionsOf(battle, 'blue:1:251').slice(0, 2), ['2513', '2511']);

});

test('镜音铃·连按式神 AI 根据友方血线在2、3技能间切换', () => {
  const panel = (hp, speed) => ({ hp, attack: 100, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const simulate = (allyHp) => simulateBattle({
    blue: [fighter(564, panel(50000, 200)), fighter(251, panel(allyHp, 90))],
    red: [fighter(231, panel(50000, 100))],
  }, 1);

  const healthy = simulate(30000);
  assert.ok(healthy.sampleLog.some(line => line.includes('镜音铃·连') && line.includes('羁绊二重奏')));
  const injured = simulate(20000);
  assert.ok(injured.sampleLog.some(line => line.includes('镜音铃·连') && line.includes('守护定格')));
});

test('泷先累积戒备，达到3层后按式神 AI 施放决荡', () => {
  const battle = simulateBattle({
    blue: [fighter(561, { hp: 100000, attack: 100, defense: 1000, speed: 200, crit: .5, critDamage: 1.5, hit: 0, resist: 0 })],
    red: [fighter(231, { hp: 100000, attack: 100, defense: 1000, speed: 1, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('泷') && line.includes('涛泷之佑')));
  assert.ok(battle.sampleLog.some(line => line.includes('戒备累积至3层')));
  assert.ok(battle.sampleLog.some(line => line.includes('泷之决荡')));
});

test('玉藻前面对单个敌方时改用2技能', () => {
  const battle = simulateBattle({
    blue: [fighter(300, { hp: 100000, attack: 100, defense: 1000, speed: 200, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
    red: [fighter(251, { hp: 100000, attack: 1, defense: 1000, speed: 1, crit: 0, critDamage: 1.5, hit: 0, resist: 0 })],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('玉藻前') && line.includes('狐火')));
});

test('天剑韧心鬼切先结缘，再按式神 AI 使用3技能', () => {
  const panel = speed => ({ hp: 100000, attack: 100, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(343, panel(200)), fighter(251, panel(190))],
    red: [fighter(231, panel(1))],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('天剑韧心鬼切') && line.includes('真剑·韧心')));
  assert.ok(battle.sampleLog.some(line => line.includes('天剑韧心鬼切') && line.includes('天剑·断恶斩')));
});

test('蚌精开局护盾会吸收伤害，地藏像只在暴击后触发护盾', () => {
  const panel = speed => ({ hp: 20000, attack: 1000, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0.5 });
  const judgePanel = speed => ({ ...panel(speed), crit: 1, resist: 0 });
  const simulate = fourSuit => simulateBattle({
    blue: [{ heroId: 582, fourSuit, skillLevel: 5, panel: panel(90) }],
    red: [{ heroId: 251, fourSuit: '', skillLevel: 5, panel: judgePanel(120) }],
  }, 1);

  const shell = simulate('蚌精');
  assert.ok(shell.sampleResult.events.some(event => event.type === 'status-added' && event.instance.source.id === 'soul:300034'));
  assert.ok(shell.sampleResult.events.some(event => event.type === 'damage' && event.shieldConsumed > 0));
  const amulet = simulate('300003');
  const shield = amulet.sampleResult.events.find(event => event.type === 'status-added' && event.instance.source.id === 'soul:300003');
  assert.ok(shield);
  const hit = amulet.sampleResult.events.find(event => event.eventId === shield.parentEventId);
  assert.equal(hit?.type, 'damage');
  assert.equal(hit.isCritical, true);
});

test('般若嫉恨之心封印已施放龙首之玉的辉夜姬及其镜姬', () => {
  const panel = (hp, attack, speed, crit = 0) => ({ hp, attack, defense: 300, speed, crit, critDamage: 1.5, hit: 0, resist: 0 });
  const state = {
    blue: [{ ...fighter(271, { ...panel(100000, 1000, 250), hit: 5 }), awakeFilter: 1 }],
    red: [{ ...fighter(280, panel(100000, 100, 300)), fourSuit: '300014' }],
  };
  const { events } = simulateBattle(state, 1).sampleResult;
  const realm = events.findIndex(event => event.type === 'status-added' && event.instance.statusId === 'status.hero.280.realm');
  const mask = events.findIndex(event => event.type === 'status-added' && event.instance.statusId === 'status.hero.271.seal'
    && event.targetId === 'red:1:280' && event.instance.values.sealSouls && event.instance.values.sealPassives);
  assert.ok(realm >= 0 && mask > realm);
  const later = events.slice(mask + 1);
  const expiry = later.findIndex(event => event.type === 'status-removed' && event.statusId === 'status.hero.271.seal');
  const sealed = later.slice(0, expiry < 0 ? undefined : expiry);
  assert.ok(sealed.some(event => event.type === 'damage' && event.targetId === 'red:1:280'));
  assert.ok(sealed.every(event => event.source.id !== 'soul:300014'));
  assert.ok(sealed.every(event => event.type !== 'resource-changed' || event.source.id !== '2802'));
});

test('饭笥先机储备粮计入攻击并解锁胃口大开，攻击后消耗4层', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(370, panel(100000, 1000, 300))],
    red: [fighter(251, panel(100000, 1, 1))],
  }, 1);
  const reserve = added(battle, '370.reserve-food')[0].instance;
  assert.equal(reserve.stacks, 7);
  assert.ok(reserve.modifiers.some(m => m.stat === 'attack' && m.perStack && m.amount === .1));
  assert.equal(actionsOf(battle, 'blue:1:370')[0], '3703');
  assert.ok(eventsOf(battle, 'status-stacks-changed').some(e =>
    e.statusId === reserve.statusId && e.before === 7 && e.after === 3));
});

test('聆海金鱼姬开局获得凝神，敌方回合结束叠层并生成灵鱼盾', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(346, panel(100000, 1000, 200))],
    red: [fighter(251, panel(100000, 1, 100))],
  }, 2);

  const concentration = added(battle, '346.concentration');
  assert.equal(concentration[0].instance.stacks, 4);
  assert.equal(concentration[1].instance.stacks, 5);
  assert.equal(added(battle, '346.spirit-fish-shield')[0].instance.values.shieldRemaining, 800);
});

test('本真三尾狐在实战属性阵容中获得灵狐守护并施加狐印', () => {
  const member = (heroId, hp, attack, defense, speed, crit, critDamage, hit, resist) => ({
    heroId, fourSuit: '', skillLevel: 5,
    panel: { hp, attack, defense, speed, crit: crit / 100, critDamage: critDamage / 100, hit: hit / 100, resist: resist / 100 },
  });
  const battle = simulateBattle({
    blue: [
      member(295, 26935, 2791, 743, 181, 5, 150, 0, 64),
      member(576, 18573, 3434, 640, 159, 60, 178, 0, 78),
      member(251, 12535, 3878, 640, 154, 95, 290, 0, 64),
      member(231, 14870, 5246, 785, 132, 78, 304, 0, 56),
      member(588, 14870, 7079, 640, 115, 110, 206, 0, 40),
    ],
    red: [
      member(582, 29396, 2815, 839, 181, 22, 150, 15, 105),
      member(554, 21711, 2844, 757, 156, 10, 150, 6, 80),
      member(559, 15127, 5946, 556, 151, 20, 150, 0, 0),
      member(376, 12229, 4831, 545, 144, 75, 164, 0, 55),
      member(341, 15212, 3675, 581, 109, 25, 262, 0, 112),
    ],
  }, 1);

  const openingActions = battle.sampleLog.filter(line => line.startsWith('行动 ')).slice(0, 5);
  assert.deepEqual(openingActions.map(line => line.match(/(?:蓝方|红方)·(.+?)使用/)[1]), [
    '追月神', '巡音流歌', '夏目&猫老师', '李小狼', '判官',
  ], '按真实视频帧 31、61、151、211、251 的顺序行动');
  assert.deepEqual(openingActions.map(line => /使用技能「(.+?)」/.exec(line)?.[1]), [
    '清辉月华', '律动巡游', '疗愈的药草', '雷帝招来', '死亡宣告',
  ]);
  assert.ok(openingActions[4].includes('判官使用技能「死亡宣告」（鬼火 3→0）'),
    '第251帧判官施放死亡宣告前为3火，技能后为0火');
  assert.ok(battle.sampleLog.some(line => line.includes('灵合：红方·本真三尾狐') && line.includes('灵狐守护')));
  assert.ok(battle.sampleLog.some(line => line.includes('被附加狐印')));
  const talismanGains = battle.sampleLog.map(line => /蓝方·李小狼获得1张道符（共(\d+)张）/.exec(line)).filter(Boolean);
  assert.ok(talismanGains.length > 0);
  assert.ok(talismanGains.every(([, count]) => Number(count) <= 3), '道符最多积累3张');
  assert.ok(openingActions[3].includes('李小狼使用技能「雷帝招来」（鬼火 3→3）'),
    '3张道符使雷帝招来免消耗鬼火，和视频第211帧的3/8一致');
  assert.ok(battle.sampleLog.some(line => line.includes('蓝方·李小狼消耗3张道符，恢复')),
    '消耗满层道符时按被动恢复生命');
  const natsumeAction = battle.sampleLog.findIndex(line => line.startsWith('行动 ') && line.includes('夏目&猫老师使用技能「疗愈的药草」'));
  const talismanAdvance = battle.sampleLog.findIndex((line, index) => index > natsumeAction
    && line.includes('蓝方·李小狼获得1张道符（共3张），行动条推进15%'));
  const nextAction = battle.sampleLog.find((line, index) => index > talismanAdvance && line.startsWith('行动 '));
  assert.ok(talismanAdvance > natsumeAction, '第151帧对应：夏目放技能后，李小狼获得道符并推进15%行动条');
  assert.ok(nextAction?.includes('李小狼'), '行动条推进后，李小狼是下一位行动者');
  assert.ok(battle.sampleLog.some(line => line.includes('样例对局结束') && line.includes('蓝方生命比例合计')),
    '真实战斗以蓝方胜利结束');
  assert.ok(!battle.sampleLog.some(line => line.includes('攻击-145%')));
  assert.ok(!battle.sampleLog.some(line => line.includes('尚未建模')));
});

test('本真三尾狐在敌方掉血达到阈值后消耗心焰施放汲魄', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(30000, 1000, 80, 1000))],
    red: [fighter(559, panel(100000, 3000, 90)), fighter(251, panel(100000, 60000, 200))],
  }, 1);

  assert.ok(eventsOf(battle, 'damage').some(e => e.source.id === '55921' && e.hpLost > 0));
});

test('本真三尾狐自动技能优先攻击绝对生命值最低的敌方', () => {
  const panel = (hp, attack, speed, defense = 1000) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(559, panel(100000, 100, 300))],
    red: [fighter(251, panel(12000, 100, 1)), fighter(251, panel(15000, 100, 1))],
  }, 1);

  assert.equal(eventsOf(battle, 'damage').find(e => e.source.unitId === 'blue:1:559')?.targetId, 'red:1:251');

});

test('夏目草药被动只在友方回合结束时治疗，猫老师受击后会变身攻击', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(576, panel(100000, 1000, 90))],
    red: [fighter(251, panel(100000, 1000, 200))],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('猫老师变身为斑')));
  assert.ok(battle.sampleLog.some(line => line.includes('斑第1段攻击')));
  assert.ok(!battle.sampleLog.some(line => line.includes('使用普攻「疗愈」')));
  assert.ok(!battle.sampleLog.some(line => line.includes('技能「疗愈」含有尚未建模')));
  assert.ok(battle.sampleLog.some(line => line.includes('草药不少于4株') && line.includes('攻击提高24%')));
});

test('鬼女红叶给敌方附加红枫娃娃，带标记目标阵亡时引爆标记', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(100000, 1000, 220)), fighter(251, panel(100000, 80000, 180))],
    red: [fighter(251, panel(30000, 1000, 100)), fighter(251, panel(30000, 1000, 90))],
  }, 1);

  assert.equal(added(battle, '231.red-maple-doll')[0].instance.duration.remaining, 2);
  const deaths = new Set(eventsOf(battle, 'unit-defeated').map(e => e.eventId));
  assert.ok(eventsOf(battle, 'damage').some(e => e.source.id === '2312' && e.damageKind === 'true'
    && deaths.has(e.parentEventId) && e.hpLost > 0));
});

test('鬼女红叶只剩一个敌人且鬼火不多时改用普攻', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(100000, 100, 220))],
    red: [fighter(251, panel(100000, 100, 1))],
  }, 1);

  assert.equal(actionsOf(battle, 'blue:1:231')[0], '2311');

});

test('追月神仅剩自己时普攻，仍有其他存活队友时使用清辉月华', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const solo = simulateBattle({
    blue: [fighter(295, panel(100000, 100, 220))],
    red: [fighter(251, panel(100000, 100, 1))],
  }, 1);
  const paired = simulateBattle({
    blue: [fighter(295, panel(100000, 100, 220)), fighter(251, panel(100000, 100, 1000))],
    red: [fighter(251, panel(100000, 100, 1))],
  }, 1);

  assert.equal(actionsOf(solo, 'blue:1:295')[0], '2951');
  assert.ok(!actionsOf(solo, 'blue:1:295').includes('2953'));
  assert.ok(eventsOf(paired, 'action-declared').some(e => e.intent.skillId === '2953'));

});

test('式神AI按阵容状态选择技能并选中正确友方目标', () => {
  const panel = (speed, critDamage = 1.5) => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage, hit: 0, resist: 0 });
  const enemy = fighter(251, panel(1));
  const soloFoodSpirit = simulateBattle({
    blue: [fighter(369, panel(300))], red: [enemy],
  }, 1);
  assert.equal(actionsOf(soloFoodSpirit, 'blue:1:369')[0], '3691');

  const foodSpiritWithAllies = simulateBattle({
    blue: [fighter(369, panel(300)), fighter(251, panel(200, 2.4)), fighter(251, panel(190, 1.8))],
    red: [enemy],
  }, 1);
  const meal = eventsOf(foodSpiritWithAllies, 'action-declared').find(e => e.intent.skillId === '3693');
  assert.deepEqual(meal?.intent.targetIds, ['blue:2:251'], '食灵优先选择暴击伤害最高的友方');

  const feaster = simulateBattle({
    blue: [fighter(370, panel(300))], red: [enemy],
  }, 1);
  assert.ok(actionsOf(feaster, 'blue:1:370').includes('3702'), '饭笥储备粮不足时应补充储备');
});

test('补全更多式神AI条件并覆盖友方人数与技能可用性', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const first = heroId => simulateBattle({
    blue: [fighter(heroId, panel(300))], red: [fighter(251, panel(1))],
  }, 1).sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  assert.ok(first(323)?.includes('天井下使用普攻'), '天井下只剩自身时普攻');
  assert.ok(first(329)?.includes('海忍使用技能「潜影」'), '海忍没有潜影时按AI选择3技能潜影');
  assert.ok(first(321)?.includes('入殓师使用技能'), '入殓师优先使用可用的3技能');
  assert.ok(first(393)?.includes('禅心云外镜使用技能'), '禅心云外镜优先使用可用的3技能');
  assert.ok(first(604)?.includes('不相狐禅使用技能「时也运也」'), '无增益的高攻击敌方目标使不相狐禅选择2技能');
});

test('继续补齐式神AI中的敌我人数、状态与目标优先级规则', () => {
  const panel = (speed, hp = 100000, attack = 1000) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const first = (blue, red) => simulateBattle({ blue, red }, 1).sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  assert.ok(first([fighter(286, panel(300))], [fighter(251, panel(1))])?.includes('以津真天使用普攻'));
  assert.ok(first([fighter(286, panel(300))], [fighter(251, panel(2)), fighter(231, panel(1))])?.includes('以津真天使用技能「千羽风之舞」'));
  assert.ok(first([fighter(287, panel(300)), fighter(251, panel(100))], [fighter(231, panel(1))])?.includes('匣中少女使用技能「回梦」'));
  assert.ok(first([fighter(289, panel(300)), fighter(251, panel(100))], [fighter(231, panel(1))])?.includes('兔丸使用普攻「萌动」'));
  assert.ok(first([fighter(366, panel(300))], [fighter(251, panel(1))])?.includes('空相面灵气使用普攻「存湮」'));
  assert.ok(first([fighter(366, panel(300)), fighter(251, panel(100))], [fighter(231, panel(1))])?.includes('空相面灵气使用技能「梦虚空境」'));
  assert.ok(first([fighter(306, panel(300))], [fighter(251, panel(1))])?.includes('虫师使用普攻「虫之舞」'));
  assert.ok(first([fighter(307, panel(300))], [fighter(251, panel(2)), fighter(231, panel(1))])?.includes('猫掌柜使用技能「猫合战」'));
  assert.ok(first([fighter(330, panel(300))], [fighter(251, panel(1))])?.includes('不知火使用普攻「初舞」'));
  assert.ok(first([fighter(355, panel(300))], [fighter(251, panel(1))])?.includes('麓铭大岳丸使用技能「断末无铭」'));
  assert.ok(first([fighter(360, panel(300))], [fighter(251, panel(1))])?.includes('灶门祢豆子使用技能「鬼化」'));
  assert.ok(first([fighter(361, panel(300))], [fighter(251, panel(1))])?.includes('垢尝使用普攻「脏兮兮」'));
  assert.ok(first([fighter(324, panel(300)), fighter(251, panel(200))], [fighter(231, panel(1))])?.includes('化鲸使用普攻「水袭」'),
    '开场先机已建立齿甲、体甲，化鲸首次行动应普攻，避免重复施加先机状态');
  assert.ok(first([fighter(320, panel(300))], [fighter(251, panel(1))])?.includes('一反木绵使用技能「雪织」'));
  assert.ok(first([fighter(348, panel(300))], [fighter(251, panel(1))])?.includes('浮世青行灯使用技能「告死暝灯」'));
  assert.ok(first([fighter(394, panel(300))], [fighter(251, panel(1))])?.includes('月读使用技能「虚诞月落」'));
  const moon = simulateBattle({
    blue: [fighter(394, panel(400))],
    red: [fighter(231, panel(2)), fighter(251, panel(1, 200000))],
  }, 2);
  const planets = added(moon, '394.wiki-3');
  assert.equal(planets.filter(e=>e.source.id==='3942').length >= 2,true,'召唤虚假之月时给全体敌方添加惑星');
  const planet = planets.find(e=>e.source.id==='3943');
  assert.equal(planet?.targetId, 'red:2:251');
  assert.ok(planet?.instance.stacks >= 2,
    '月读群攻后只给AI选中的绝对生命值最高目标附加惑星');
  assert.ok(first([fighter(398, panel(300))], [fighter(251, panel(1))])?.includes('天逆每使用技能「惧影随」'));
});

test('灶门炭治郎按敌方人数切换技能形态，解锁后优先使用火之神神乐', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const first = (count, level) => simulateBattle({
    blue: [fighter(359, panel(300), level)], red: Array.from({ length: count }, (_, index) => fighter(251, panel(index + 1))),
  }, 1).sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·'));
  assert.ok(first(4, 4)?.includes('灶门炭治郎使用技能「叁之型·流流舞」'));
  assert.ok(first(3, 4)?.includes('灶门炭治郎使用技能「捌之型·滝壶」'));
  assert.ok(first(1, 4)?.includes('灶门炭治郎使用技能「拾之型·生生流转」'));
  assert.ok(first(1, 5)?.includes('灶门炭治郎使用技能「火之神神乐」'));
});

test('绘世花鸟卷先施放绘梦，画影存在时使用繁花坠露', () => {
  const panel = (hp, speed) => ({ hp, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(367, panel(100000, 300)), fighter(251, panel(50000, 1))],
    red: [fighter(251, panel(60000, 1)), fighter(231, panel(50000, 2))],
  }, 1);
  const opening = battle.sampleLog.findIndex(line => line.includes('蓝方·绘世花鸟卷') && line.includes('绘梦浮生'));
  const followup = battle.sampleLog.findIndex((line, index) => index > opening && line.includes('蓝方·绘世花鸟卷') && line.includes('繁花坠露'));
  assert.ok(opening >= 0);
  assert.ok(followup > opening);
  assert.equal(added(battle, '367.ink')[0]?.targetId, 'red:1:251',
    '绘梦浮生优先给绝对生命值更高的敌方施加逐墨');
});

test('护盾和糖渍类式神优先选择尚未获得对应状态的友方', () => {
  const panel = (speed, critDamage = 1.5) => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage, hit: 0, resist: 0 });
  const candy = simulateBattle({
    blue: [fighter(368, panel(300)), fighter(251, panel(200, 2.4)), fighter(231, panel(190, 1.8))],
    red: [fighter(251, panel(1))],
  }, 1);
  assert.ok(candy.sampleLog.some(line => line.includes('饴细工优先把糖渍交给未拥有糖渍的友方：蓝方·判官')));

  const umbrella = simulateBattle({
    blue: [fighter(500, panel(300)), fighter(251, panel(200)), fighter(231, panel(190))],
    red: [fighter(251, panel(1))],
  }, 1);
  assert.ok(umbrella.sampleLog.some(line => line.includes('神乐与定春优先为尚无伞之盾的友方施加护盾：蓝方·神乐&定春')),
    '队伍没有已有伞盾的目标时，可以选择自己');
});

test('追月神月之祝福将攻击加成施加给全队且庇护仅满级获得', () => {
  const panel = speed => ({ hp: 50000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const fight = skillLevel => simulateBattle({
    blue: [fighter(295, panel(220), skillLevel), fighter(251, panel(100), skillLevel)],
    red: [fighter(251, panel(80))],
  }, 1);

  const maxed = fight(5);
  const blessings = maxed.sampleLog.filter(line => line.startsWith('  月之祝福：')).slice(0, 2);
  assert.equal(blessings.length, 2, '追月神与队友都获得祝福');
  assert.ok(blessings.every(line => line.includes('攻击提升20%')));
  assert.ok(blessings.some(line => line.includes('蓝方·判官') && line.includes('速度提升20点')));
  assert.ok(maxed.sampleLog.some(line => line.includes('追月神') && line.includes('获得可抵挡控制的庇护')));

  const unmaxed = fight(1);
  assert.ok(!unmaxed.sampleLog.some(line => line.includes('追月神') && line.includes('获得可抵挡控制的庇护')));
});

test('判官已有死亡裁决时自动改用普攻', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(100000, 100, 220))],
    red: [fighter(251, panel(1000000, 100, 1)), fighter(231, panel(1000000, 100, 2))],
  }, 1);

  assert.deepEqual(actionsOf(battle, 'blue:1:251').slice(0, 2), ['2513', '2511']);

});

test('妖琴师面对单个敌人且鬼火不多时按自动逻辑施放余音', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(256, panel(100000, 100, 220))],
    red: [fighter(251, panel(100000, 100, 1))],
  }, 1);

  const action = battle.sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·妖琴师'));
  assert.ok(action?.includes('使用技能「余音」'));
  assert.ok(eventsOf(battle, 'turn-started').some(e => e.unitId === 'blue:1:256' && e.scheduling === 'extra-turn'));
});

test('红枫娃娃按技能等级在敌方普攻后触发当前生命诅咒', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const outcomes = Array.from({ length: 16 }, (_, index) => simulateBattle({
    blue: [fighter(231, panel(100000, 1000, 220)), fighter(251, panel(100000, 100, 150 + index))],
    red: [fighter(251, panel(100000, 100, 120))],
  }, 1));

  for (const battle of outcomes) {
    const attacks = new Set(eventsOf(battle, 'attack-ended').map(e => e.eventId));
    assert.ok(eventsOf(battle, 'damage').some(e => e.source.id === '2312' && e.damageKind === 'true'
      && attacks.has(e.parentEventId) && e.hpLost > 0));
  }
});

test('鬼王酒吞进入姿态后使用烈焰焚天并在姿态结束时治疗队友', () => {
  const panel = (hp, attack, speed, defense = 500) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(200000, 500, 90)), fighter(251, panel(200000, 500, 80))],
    red: [fighter(341, panel(200000, 2000, 200)), fighter(251, panel(200000, 500, 70))],
  }, 1);

  assert.ok(added(battle, '341.ghost-king-stance').length);
  const hits = eventsOf(battle, 'damage').filter(e => e.source.id === '34141');
  assert.ok(new Set(hits.map(e => e.actionId)).size >= 2);
  assert.ok(eventsOf(battle, 'status-removed').some(e => e.statusId === 'status.hero.341.ghost-king-stance'));
  assert.ok(eventsOf(battle, 'healing').some(e => e.source.unitId === 'red:1:341' && e.hpGained > 0));
});

test('鬼王酒吞按式神AI将焚天与烈焰焚天优先对准绝对生命值最高的敌方', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(150000, 1, 1)), fighter(576, panel(200000, 1, 1))],
    red: [fighter(341, panel(100000, 1, 300))],
  }, 1);

  const primaryHit = eventsOf(battle, 'damage').find(e => e.source.id === '34141');
  assert.equal(primaryHit?.targetId, 'blue:2:576', '主目标应为当前绝对生命值更高的敌方');
});

test('瑶音紧那罗技能3按当前生命值选目标，普攻按低生命比例选目标', () => {
  const panel = (hp, speed, attack = 1) => ({ hp, attack, defense: 0, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(579, panel(1_000_000, 300, 200_000))],
    red: [fighter(250, panel(1_000_000, 1)), fighter(251, panel(900_000, 1))],
  }, 1);
  const actions = battle.sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·瑶音紧那罗'));
  const basicHit = battle.sampleLog.slice(battle.sampleLog.indexOf(actions[1]) + 1)
    .find(line => line.includes('攻击 红方·'));

  assert.ok(actions[0]?.includes('使用技能「世间之曲」'));
  assert.ok(actions[1]?.includes('使用普攻「浴音而生」'));
  assert.ok(basicHit?.includes('红方·青蛙瓷器'), '技能3先攻击高绝对生命目标后，普攻转而追击低血线目标');
});

test('式神 AI 的新目标优先级区分当前生命、生命上限与攻击', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const targetOf = (heroId, red) => {
    const battle = simulateBattle({
      blue: [fighter(heroId, panel(200000, 100000, 300)), ...(heroId === 366 ? [fighter(576, panel(100000, 1, 1))] : [])],
      red,
    }, 1);
    const action = battle.sampleLog.findIndex(line => line.startsWith('行动 ') && line.includes('蓝方·'));
    return battle.sampleLog.slice(action + 1).find(line => line.includes('攻击 红方·') && line.includes('点生命伤害'));
  };

  assert.ok(targetOf(315, [fighter(251, panel(50000, 100, 1)), fighter(251, panel(80000, 1, 1))])?.includes('红方·判官'),
    '少羽大天狗优先当前生命更高的敌方');
  assert.ok(targetOf(366, [fighter(251, panel(50000, 100, 1)), fighter(251, panel(80000, 1, 1))])?.includes('红方·判官'),
    '空相面灵气3技能优先当前生命更高的敌方');
  assert.ok(targetOf(364, [fighter(251, panel(100000, 100, 1)), fighter(251, panel(200000, 1, 1))])?.includes('红方·判官'),
    '阿修罗3技能优先最大生命值更高的敌方');
  assert.ok(targetOf(362, [fighter(251, panel(100000, 1, 1)), fighter(251, panel(200000, 100, 1))])?.includes('红方·判官'),
    '蝉冰雪女3技能优先攻击更高的敌方');
});

test('寻香行与帝释天按状态切换自动技能', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const run = heroId => simulateBattle({
    blue: [fighter(heroId, panel(100000, 1000, 300))],
    red: [fighter(251, panel(100000, 100, 1)), fighter(576, panel(100000, 100, 1))],
  }, 1).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  const incense = run(391);
  assert.ok(incense[0]?.includes('缚梦明香'), '寻香行先开启明香境');
  assert.ok(incense.some(line => line.includes('菩提愿')), '明香境生效后转用群攻');

  const lotus = run(363);
  assert.ok(lotus[0]?.includes('无垢莲华'), '帝释天先给最高生命目标施加金莲');
  assert.ok(lotus.some(line => line.includes('刹那莲华绽放')), '目标已有金莲后转用群攻');
});

test('荒、鸩、千姬、不见岳和神堕八岐大蛇按已建模状态切换 AI 技能', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const blueActions = (heroId, enemies, rounds = 3, allies = []) => simulateBattle({
    // 低技能等级保留主动开场分支，满级不见岳与大蛇已有先机。
    blue: [{ ...fighter(heroId, panel(100000, 1000, 500), heroId === 283 ? 1 : [379,383].includes(heroId) ? 3 : 5),
      ...(heroId === 283 ? { awakeFilter: 1 } : {}) }, ...allies],
    red: enemies,
  }, rounds).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));

  const onmyoji = blueActions(283, [fighter(251, panel(100000, 1, 1)), fighter(251, panel(100000, 1, 1))]);
  assert.ok(onmyoji[0]?.includes('星辰之境'), '荒先开启幻境');
  assert.ok(onmyoji.some(line => line.includes('天罚·月')), '幻境建立后使用额外技能天罚·月');

  const poison = blueActions(285, [fighter(251, panel(100000, 1, 1))]);
  assert.ok(poison[0]?.includes('毒蚀'), '仅剩一个敌方时鸩按 AI 使用3技能');

  const seaSpirit = blueActions(356, [fighter(251, panel(100000, 1, 1))], 6,
    [fighter(576, panel(100000, 1000, 450))]);
  assert.ok(seaSpirit[0]?.includes('海潮入梦'), '千姬先召唤海原贝戟');
  assert.ok(seaSpirit.some(line => line.includes('汐梦')), '海原贝戟在场、潮声未满时使用2技能');
  assert.ok(seaSpirit.some(line => line.includes('永生之汐')), '友方式神消耗鬼火叠满潮声后拔出海原贝戟');

  const mountain = blueActions(379, [fighter(251, panel(100000, 1, 1))]);
  assert.ok(mountain[0]?.includes('水宿山行'), '不见岳先开启山行结界');
  assert.ok(mountain[1]?.includes('普攻'), '结界存在时按 AI 改用普攻');

  const serpent = blueActions(383, [fighter(251, panel(100000, 1, 1))]);
  assert.ok(serpent[0]?.includes('神堕之力'), '神堕八岐大蛇先变为蛇神');
  assert.ok(serpent.some(line => line.includes('审判仪式')), '进入蛇神状态后使用审判仪式');
});

test('低阶式神与呱太按人数、鬼火和友方增益条件决策', () => {
  const panel = (hp, speed, attack = 100) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const firstAction = (heroId, red, blue = [], rounds = 3) => simulateBattle({
    blue: [fighter(heroId, panel(10000, 1000)), ...blue], red,
  }, rounds).sampleLog.filter(line => line.startsWith('行动 ') && line.includes(`蓝方·`))[0];

  const noEnemies = [fighter(251, panel(10000, 1))];
  for (const [heroId, skillName] of [[406, '锵锵锵'], [407, '低吟'], [409, '坚壁']]) {
    assert.ok(firstAction(heroId, noEnemies)?.includes(`使用技能「${skillName}」`), `${heroId}友方无增益时施放群体增益`);
  }
  const injuredSupport = simulateBattle({
    blue: [fighter(424, panel(10000, 500)), fighter(251, panel(10000, 450))],
    red: [fighter(296, panel(10000, 3000, 3000))],
  }, 8).sampleLog.find(line => line.startsWith('行动 ') && line.includes('蓝方·花鸟卷呱'));
  assert.ok(injuredSupport?.includes('呱·花鸟相闻'),
    '花鸟卷呱在友方低于70%时治疗');
  assert.ok(firstAction(421, [1, 2, 3].map(() => fighter(251, panel(10000, 1))))?.includes('呱·吸魂灯'),
    '青行灯呱在敌方超过2名时群攻');
  assert.ok(firstAction(408, [1, 2, 3, 4].map(() => fighter(251, panel(10000, 1))))?.includes('大扫除'),
    '帚神在敌方超过3名时群攻');
});

test('初翎山风在自动战斗中按鬼火施放岚并在低迅风时使用猎目', () => {
  const panel = (hp, speed, attack = 100) => ({ hp, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(357, panel(100000, 500, 1000))],
    red: [fighter(251, panel(100000, 1, 1)), fighter(251, panel(100000, 1, 1))],
  }, 8);
  const log = battle.sampleLog;
  assert.ok(log.some(line => line.startsWith('行动 ') && line.includes('初翎山风使用技能「岚」')),
    '鬼火充足且有多个敌人时使用岚');
  assert.ok(log.some(line => line.startsWith('行动 ') && line.includes('初翎山风使用技能「迅·猎目」')),
    '迅风未达80时使用猎目');
});

test('珍珠和树妖按基础治疗量生成护盾并提高治疗', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const pearlBattle = simulateBattle({
    blue: [{ ...fighter(247, panel(20000, 2000, 100)), fourSuit: '300032' }],
    red: [fighter(251, panel(20000, 2000, 150))],
  }, 1);
  const treeBattle = simulateBattle({
    blue: [{ ...fighter(247, panel(20000, 2000, 100)), fourSuit: '300024' }],
    red: [fighter(251, panel(20000, 2000, 150))],
  }, 1);

  assert.ok(pearlBattle.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.source.id === 'soul:300032' && event.instance.duration.remaining === 2));
  assert.ok(treeBattle.sampleResult.events.some(event => event.type === 'healing' && event.source.unitId === 'blue:1:247'
    && event.amount > event.requestedAmount));
});

test('钓瓶火回合结束额外推进鬼火行动条并按防御治疗', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 100, 250, 500)), fourSuit: '300090' }],
    red: [fighter(559, panel(100000, 1, 1))],
  }, 1);

  const { events } = battle.sampleResult;
  const step = events.find(event => event.type === 'resource-meter-advanced' && event.source.id === 'soul:300090');
  assert.ok(step);
  assert.equal(step.progressAfter - step.progressBefore, 1);
  assert.equal(events.find(event => event.eventId === step.parentEventId)?.type, 'turn-ended');
  const heal = events.find(event => event.type === 'healing' && event.source.id === 'soul:300090');
  assert.equal(heal?.requestedAmount, 500 * 7);
});

test('10点场阵容的部分覆盖和未迁移机制都保留在结果诊断中', () => {
  const panel = (attack, hp, defense, speed, crit, critDamage, hit, resist) => ({
    attack, hp, defense, speed, crit: crit / 100, critDamage: critDamage / 100,
    hit: hit / 100, resist: resist / 100,
  });
  const recordedFighter = (heroId, fourSuit, stats) => ({ heroId, fourSuit, skillLevel: 5, panel: stats });
  const battle = simulateBattle({
    blue: [
      recordedFighter(323, '300007', panel(2737, 23586, 799, 181, 20, 150, 0, 64)), // 天井下·三味
      recordedFighter(357, '300022', panel(5661, 13446, 519, 152, 67, 178, 0, 0)), // 初翎山风·心眼
      recordedFighter(313, '300036', panel(5067, 16864, 744, 132, 95, 185, 0, 144)), // 犬夜叉·针女
      recordedFighter(324, '300033', panel(4520, 18145, 686, 129, 25, 227, 0, 63)), // 化鲸·骰子鬼
      recordedFighter(238, '300080', panel(5256, 14585, 668, 115, 80, 255, 0, 55)), // 萤草·共潜
    ],
    red: [
      recordedFighter(552, '300090', panel(3413, 23984, 899, 212, 30, 150, 0, 125)), // 慧明灯·钓瓶火
      recordedFighter(585, '300021', panel(3001, 28171, 545, 208, 3, 150, 0, 56)), // 荒骷髅·薙魂
      recordedFighter(295, '300021', panel(2791, 26935, 743, 181, 5, 150, 0, 64)), // 追月神·薙魂
      recordedFighter(304, '300030', panel(4928, 15964, 648, 137, 105, 220, 60, 56)), // 御馔津·破势
      recordedFighter(330, '300034', panel(4773, 12666, 529, 135, 25, 185, 15, 48)), // 不知火·蚌精
    ],
  }, 1, 0);
  assert.equal(battle.engine, 'modular');
  const flowerApplied = battle.sampleResult.events.find(event => event.type === 'status-added'
    && event.instance.statusId === 'status.hero.585.blood-flower'
    && event.source.unitId === 'red:2:585');
  assert.equal(flowerApplied?.targetId, 'red:4:304', '模拟事件应记录荒骷髅开局被动触发，并把血色之花交给攻击最高的御馔津');
  const skullAction = battle.sampleResult.events.find(event => event.type === 'action-declared'
    && event.intent.actorId === 'red:2:585');
  assert.equal(skullAction?.intent.skillId, '5853', '最高攻击友方已持有血色之花时，荒骷髅应使用3技能');
  assert.equal(skullAction?.intent.targetIds[0], 'blue:1:323', '3技能应选当前生命值最高的敌方天井下');
  const lineupHeroes = ['585'];
  for (const heroId of lineupHeroes) {
    assert.ok(battle.diagnostics.some(item => item.contentType === 'hero' && item.contentId === heroId
      && item.aspect === 'mechanics' && item.status !== 'verified'), `${heroId} 的未验证机制应披露在诊断中`);
  }
  assert.ok(battle.diagnostics.some(item => item.contentType === 'hero' && item.contentId === '304'
    && item.aspect === 'ai' && item.status === 'verified'), '御馔津选招已逐分支匹配用户提供的社区AI参考');
  const uncovered = battle.diagnostics.filter(item => item.status !== 'verified');
  assert.equal(uncovered.length, 1, '当前仅保留荒骷髅机制这一部分覆盖');
  assert.ok(battle.diagnostics.some(item => item.contentType === 'soul' && item.contentId === 'soul:300080'
    && item.status === 'verified'), '共潜按用户确认的等概率可驱散负面候选规则标记为已验证');
});

test('不知火星火结界按技能等级追加完整普攻并跳过目标御魂触发', () => {
  const panel = (speed, defense = 1000) => ({ hp: 100000, attack: 1000, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(330, panel(300), 5)],
    red: [{ ...fighter(251, panel(1), 5), fourSuit: '返魂香' }],
  }, 1);
  const extraAttack = battle.sampleResult.events.find(event => event.type === 'action-scheduled'
    && event.scheduling === 'assist' && event.intent.actorId === 'blue:1:330' && event.intent.skillId === '3301');
  assert.ok(extraAttack, '满级不知火先机结界应保证追加普攻');
  const extraAttackId = extraAttack.attackId;
  const extraHits = battle.sampleResult.events.filter(event => event.type === 'damage' && event.attackId === extraAttackId);
  assert.equal(extraHits.length, 2, '追加普攻应复刻初舞的两段攻击');
  assert.ok(extraHits.every(event => event.suppressTargetSoulTriggers && event.suppressTargetPassiveTriggers),
    '追加普攻不触发目标御魂或被动');
  assert.ok(extraHits.every(event => event.leechDamage > 0), '追加普攻应附带30%吸血');
  assert.ok(extraHits.every(event => event.amount > 180), '追加攻击伤害应体现无视200点防御');
});

test('日女巳时击退行动条，轮入道有机会追加回合', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 2000, 200)), fourSuit: '300013' }],
    red: [{ ...fighter(295, panel(100000, 1000, 90)), fourSuit: '300012' }],
  }, 1);

  assert.ok(battle.sampleResult.events.some(event => event.type === 'action-gauge-changed'
    && event.source.id === 'soul:300013' && event.requestedAmount === -30));
  assert.ok(battle.sampleResult.events.some(event => event.type === 'turn-scheduled' && event.source.id === 'soul:300012'));
});

test('纺愿缘结神施加尘缘与庇护，守缘刃缔结缘分并推进双方行动条', () => {
  const panel = (hp, attack, speed, defense = 1000) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(554, panel(100000, 1000, 220)), fighter(588, panel(100000, 2000, 110)), fighter(251, panel(50000, 500, 100))],
    red: [fighter(251, panel(100000, 100, 150))],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('尘缘·') && line.includes('神力')));
  assert.ok(battle.sampleLog.some(line => line.includes('施加庇护')));
  assert.ok(battle.sampleLog.some(line => line.includes('缔结胜天之缘')));
  assert.ok(battle.sampleLog.some(line => line.includes('缔结胜天之缘') && line.includes('李小狼')),
    '2技能应连接攻击最高的友方');
  assert.ok(battle.sampleLog.some(line => line.includes('缔结胜天之缘·赤') && line.includes('李小狼')),
    '式神 AI 应固定选择胜天之缘·赤');
  assert.ok(!battle.sampleLog.some(line => line.includes('缔结胜天之缘·青')),
    '胜天之缘·青不是自动战斗的初始选择');
  assert.ok(battle.sampleLog.some(line => line.includes('治疗 蓝方·李小狼')),
    '后续3技能应固定治疗2技能连接的友方');
  assert.ok(battle.sampleLog.findIndex(line => line.includes('纺愿缘结神') && line.includes('使用技能「守缘刃」'))
    < battle.sampleLog.findIndex(line => line.includes('纺愿缘结神') && line.includes('使用技能「与世结缘」')));
  assert.ok(battle.sampleLog.some(line => line.includes('胜天之缘：') && line.includes('推进30%行动条')));
  assert.ok(!battle.sampleLog.some(line => line.includes('尚未建模')));
});

test('木魅受击扣火；阴摩罗击杀回火并触发伤魂鸟治疗和增伤', () => {
  const panel = (hp, attack, speed, defense = 300) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const wood = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 100, 60, 1000)), fourSuit: '300023' }],
    red: [fighter(251, panel(100000, 100, 100, 1000))],
  }, 1);
  const kills = simulateBattle({
    blue: [
      { ...fighter(251, panel(100000, 20000, 220)), fourSuit: '300027' },
      { ...fighter(251, panel(100000, 100, 50)), fourSuit: '300029' },
    ],
    red: [fighter(251, panel(1000, 100, 30)), fighter(251, panel(100000, 100, 20))],
  }, 1);

  const lostFire = wood.sampleResult.events.find(event => event.type === 'resource-changed' && event.source.id === 'soul:300023');
  assert.equal(lostFire?.side, 'red');
  assert.equal(lostFire.before - lostFire.after, 1);
  assert.ok(kills.sampleResult.events.some(event => event.type === 'resource-changed' && event.source.id === 'soul:300027'
    && event.after > event.before));
  assert.ok(kills.sampleResult.events.some(event => event.type === 'healing' && event.source.id === 'soul:300029'));
  const damageStacks = event => event.type === 'status-added' && event.instance.statusId === 'status.soul.300029.damage-stacks';
  assert.equal(kills.sampleResult.events.find(damageStacks)?.instance.stacks, 1);

  const deadWearer = simulateBattle({
    blue: [fighter(251, panel(100000, 20000, 220))],
    red: [
      { ...fighter(251, panel(1000, 100, 30)), fourSuit: '300029' },
      { ...fighter(559, panel(100000, 100, 20)), fourSuit: '300029' },
    ],
  }, 1);
  const birdProcs = deadWearer.sampleResult.events.filter(damageStacks);
  assert.deepEqual(birdProcs.map(event => event.targetId), ['red:2:559'], '死亡的伤魂鸟佩戴者不能触发自身被动');
});

test('骰子鬼抵抗反击并推条，幽谷响可将抵抗的控制反弹', () => {
  const panel = (hp, attack, speed, resist, hit = 0) => ({ hp, attack, defense: 5000, speed, crit: 0, critDamage: 1.5, hit, resist });
  const dice = simulateBattle({
    blue: [{ ...fighter(251, panel(1000000, 1000, 70, .99)), fourSuit: '300033' }],
    red: [{ ...fighter(251, panel(1000000, 1000, 120, 0)), fourSuit: '300035' }],
  }, 1);
  const valley = simulateBattle({
    blue: [{ ...fighter(251, panel(1000000, 1000, 70, .99)), fourSuit: '300049' }],
    red: [{ ...fighter(251, panel(1000000, 1000, 120, 0)), fourSuit: '300035' }],
  }, 1);

  const counter = dice.sampleResult.events.find(event => event.type === 'action-scheduled' && event.source.id === 'soul:300033');
  assert.equal(counter?.scheduling, 'counter');
  assert.equal(counter.intent.skillId, '2511');
  assert.equal(counter.damageMultiplier, 1.5);
  assert.ok(dice.sampleResult.events.some(event => event.type === 'action-gauge-changed'
    && event.source.id === 'soul:300033' && event.requestedAmount === 25));
  const reflected = valley.sampleResult.events.find(event => event.type === 'control-applied' && event.source.id === 'soul:300049');
  assert.equal(reflected?.targetId, 'red:1:251');
  assert.equal(valley.sampleResult.events.find(event => event.eventId === reflected.parentEventId)?.type, 'control-resisted');
});

test('返魂香可以在完整对弈中眩晕造成伤害的单位', () => {
  const panel = speed => ({ hp: 15000, attack: 1000, defense: 300, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(200))],
    red: [{ ...fighter(251, { ...panel(100), hit: 3 }), fourSuit: '300039' }],
  }, 1);
  const stun = battle.sampleResult.events.find(event => event.type === 'control-applied' && event.source.id === 'soul:300039');
  assert.equal(stun?.targetId, 'blue:1:251');
  assert.equal(stun.controlType, '眩晕');
});

test('涂佛在普攻或未能行动的回合结束时强化全队', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 1000, 150)), fourSuit: '300076' }, fighter(295, panel(100000, 1000, 90))],
    red: [fighter(251, panel(100000, 100, 30))],
  }, 1);

  const effects = battle.sampleResult.events.filter(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300076.blessing');
  for (const [targetId, bonus] of [['blue:1:251', .3], ['blue:2:295', .15]]) {
    assert.ok(effects.some(event => event.targetId === targetId
      && event.instance.modifiers.some(modifier => modifier.stat === 'damage' && modifier.amount === bonus)));
  }
});

test('薙魂对单体多段攻击只判定一次并分担整次攻击伤害', () => {
  const panel = (hp, attack, speed, defense = 500) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  let battle;
  for (let attack = 5000; attack < 5050 && !battle; attack++) {
    const sample = simulateBattle({
      blue: [fighter(251, panel(100000, 500, 60)), { ...fighter(251, panel(100000, 500, 55)), fourSuit: '300021' }],
      red: [fighter(559, panel(100000, attack, 150))],
    }, 1);
    if (sample.sampleResult.events.some(event => event.type === 'damage' && event.source.id === 'soul:300021')) battle = sample;
  }

  assert.ok(battle, '至少一个确定性种子应触发薙魂守护');
  assert.ok(battle.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300021.attack-guard'));
});

test('尘冢按存活人数加伤，隐念连击增伤，兵主部与无刀取随回合成长', () => {
  const panel = (hp, attack, speed, defense = 500) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const mound = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 1000, 200)), fourSuit: '300056' }, fighter(295, panel(100000, 1000, 80))],
    red: [fighter(251, panel(100000, 100, 30))],
  }, 1);
  const hidden = simulateBattle({
    blue: [{ ...fighter(559, panel(100000, 20000, 200)), fourSuit: '300086' }],
    red: [fighter(251, panel(100000, 100, 30))],
  }, 1);
  const stacks = simulateBattle({
    blue: [{ ...fighter(251, panel(100000, 1000, 150)), fourSuit: '300074' }, { ...fighter(251, panel(100000, 1000, 90)), fourSuit: '300092' }],
    red: [fighter(251, panel(100000, 100, 30))],
  }, 1);

  assert.ok(mound.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300056.damage' && event.instance.modifiers[0].amount === .29));
  assert.ok(hidden.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300086.counter' && event.instance.values.completedHits === 2));
  assert.ok(stacks.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300074.blade-stacks' && event.instance.stacks === 1));
  assert.ok(stacks.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.soul.300092.damage' && event.instance.modifiers[0].amount === .15));
});

test('铃彦姬满级五山火祭累计攻击后会逐层无视防御', () => {
  const panel = (hp, attack, speed, defense = 100000) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(100000, 1000, 200))],
    red: Array.from({ length: 5 }, () => fighter(251, panel(1000000, 100, 20))),
  }, 1);

  const attacks = added(battle, '376.five-mountain-stacks').map(e => e.instance);
  for (const count of [5, 10]) {
    assert.equal(attacks.find(i => i.values.attackCount === count)?.stacks, count / 5);
  }

});

test('五山火祭结束后仍会触发夏目的回合结束自动治疗', () => {
  const panel = (hp, attack, speed, defense = 0) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(576, panel(3000, 1000, 40))],
    red: [fighter(376, panel(100000, 1000, 200))],
  }, 1);

  const bellAction = battle.sampleLog.findIndex(line => line.includes('红方·铃彦姬使用技能「五山火祭」'));
  const natsumeHeal = battle.sampleLog.findIndex((line, index) => index > bellAction
    && line.includes('自动治疗（疗愈）') && line.includes('蓝方·夏目&猫老师'));
  assert.ok(bellAction >= 0, '铃彦姬先施放五山火祭');
  assert.ok(natsumeHeal > bellAction, '技能动作结束后，夏目仍响应任一目标回合结束的治疗条件');
});

test('铃彦姬低血量进入神火并无视敌方御魂效果', () => {
  const panel = (hp, attack, speed, defense) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(10000, 100, 200, 500))],
    red: [
      fighter(251, panel(100000, 10000, 120, 500)),
      { ...fighter(251, panel(100000, 100, 20, 500)), fourSuit: '300009' },
    ],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('铃彦姬生命低于75%，永久进入神火状态')));
  assert.ok(battle.sampleLog.some(line => line.includes('神火攻击无视红方·判官的御魂效果')));
});

test('铃彦姬神火状态下回满生命会自动追加五山火祭', () => {
  const panel = (hp, attack, speed, defense) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(100000, 100, 50, 0))],
    red: [
      fighter(376, panel(10000, 100, 200, 5000)),
      fighter(576, panel(10000, 12000, 100, 5000)),
    ],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('铃彦姬神火自动施放「五山火祭」')));
});

test('铃彦姬神火状态下友方回合结束会恢复8%生命上限', () => {
  const panel = (hp, attack, speed, defense) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(5000, 500, 40, 10000), 3), fighter(251, panel(100000, 500, 90, 500))],
    red: [fighter(251, panel(100000, 2500, 180, 500))],
  }, 1);

  assert.ok(battle.sampleLog.some(line => line.includes('神火：友方') && line.includes('恢复400点生命（生命上限8%）')));
});

test('铃彦姬满级受到致命伤害后进入心火永明并跳过自身行动', () => {
  const panel = (hp, attack, speed, defense = 0) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(1000, 10000, 200)), fighter(251, panel(50000, 100, 100))],
    red: [fighter(251, panel(1000000, 10000, 201, 10000))],
  }, 1);

  const flame = added(battle, '376.eternal-flame')[0];
  assert.ok(flame);
  assert.ok(eventsOf(battle, 'action-skipped').some(e => e.actorId === flame.targetId && e.actionId > flame.actionId));

});

test('进入心火永明后免疫后续红枫娃娃减益', () => {
  const panel = (hp, attack, speed, defense = 0) => ({ hp, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(376, panel(1000, 300, 50)), fighter(251, panel(100000, 300, 60, 100000))],
    red: [fighter(231, panel(200000, 10000, 220, 300)), fighter(588, panel(200000, 100, 210, 300))],
  }, 1);
  assert.ok(added(battle, '376.eternal-flame').length);
  assert.ok(added(battle, '231.red-maple-doll').length);
  const events = battle.sampleResult.events;
  const start = events.indexOf(added(battle, '376.eternal-flame')[0]);
  const end = events.findIndex((e, index) => index > start && e.type === 'status-removed'
    && e.statusId === 'status.hero.376.eternal-flame');
  const protectedEvents = events.slice(start + 1, end < 0 ? undefined : end);
  assert.ok(protectedEvents.some(e => e.type === 'damage' && e.targetId === 'blue:1:376'));
  assert.ok(!protectedEvents.some(e => e.type === 'status-added' && e.targetId === 'blue:1:376'
    && e.instance.statusId === 'status.hero.231.red-maple-doll'));
});

test('慧明灯正念只给己方全队加防，并在其下回合开始收回明识灯', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(1))],
    red: [fighter(552, panel(300)), fighter(251, panel(100)), fighter(252, panel(90))],
  }, 1);
  const light = added(battle, '552.light-summoned')[0];
  assert.ok(light);
  const buffs = added(battle, '552.light-defense').filter(e => e.actionId === light.actionId);
  assert.equal(new Set(buffs.map(e => e.targetId)).size, 3);
  assert.ok(buffs.every(e => e.targetId.startsWith('red:') && e.instance.modifiers.some(m =>
    m.stat === 'defense' && m.amount === .4)));
  assert.ok(eventsOf(battle, 'status-removed').some(e => e.statusId === light.instance.statusId
    && e.actionId > light.actionId));

});

test('慧明灯业回最多叠3层并削弱攻击，正念回合返还鬼火', () => {
  const panel = (speed, attack = 1000) => ({ hp: 100000, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(1000))],
    red: [fighter(552, panel(1, 100)), fighter(252, panel(1, 100))],
  }, 1);
  const karma = battle.sampleLog.filter(line => line.includes('「业回」为伤害来源'));
  const refundBattle = simulateBattle({
    blue: [fighter(231, panel(1, 1))],
    red: [fighter(552, panel(300, 100)), fighter(252, panel(1, 100))],
  }, 1);

  assert.ok(karma.some(line => line.includes('（3/3，攻击降低15%）')));
  assert.ok(!karma.some(line => line.includes('（4/3')));
  assert.ok(refundBattle.sampleLog.some(line => line.includes('返还2点鬼火')));
});

test('荒骷髅黄泉战旗按损失生命造成两段真实伤害并将自损转为铁壁', () => {
  const panel = (speed, attack) => ({ hp: 100000, attack, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(1, 1))],
    red: [fighter(585, panel(300, 1000)), fighter(251, panel(1, 100))],
  }, 1);
  const events = battle.sampleResult.events;
  const cast = events.find(event => event.type === 'action-declared' && event.intent.actorId === 'red:1:585'
    && event.intent.skillId === '5853');
  const baseHp = events.find(event => event.type === 'status-added' && event.targetId === 'red:1:585'
    && event.instance.statusId === 'status.hero.585.max-hp-growth')?.instance.values.baseMaxHp;
  const selfLoss = events.find(event => event.type === 'life-lost' && event.eventId === `${cast?.eventId}-effect-1-1`);
  const hits = events.filter(event => event.type === 'damage' && event.source.unitId === 'red:1:585'
    && event.source.id === '5853' && event.parentEventId?.startsWith(`${cast?.eventId}-attack-`));
  const ironWall = events.find(event => event.type === 'status-added' && event.targetId === 'red:1:585'
    && event.instance.statusId === 'status.hero.585.ping-iron-wall' && event.parentEventId === cast?.eventId);

  assert.ok(cast, '模拟应声明黄泉战旗');
  assert.ok(baseHp > 0);
  assert.ok(Math.abs(selfLoss?.hpLost - baseHp * .3) < 1e-6, '自损应为荒骷髅开战生命上限的30%');
  assert.equal(hits.length, 2, '黄泉战旗应产生两段伤害事件');
  assert.equal(ironWall?.instance.values.totalLost, selfLoss.hpLost, '平氏铁壁应记录本次自损');
  assert.equal(ironWall?.instance.values.shieldRemaining, selfLoss.hpLost, '铁壁护盾应等于累计自损且不超过初始生命上限50%');
});

test('荒骷髅血色之花把携带者一半单体伤害转为自身生命流失', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(300, 500))],
    red: [fighter(585, panel(1, 100)), fighter(251, panel(1, 2000, 10000))],
  }, 1);
  const events = battle.sampleResult.events;
  const flower = events.find(event => event.type === 'status-added'
    && event.instance.statusId === 'status.hero.585.blood-flower' && event.targetId === 'red:2:251');
  const sharedLoss = events.find(event => event.type === 'life-lost'
    && event.source.id === 'status.hero.585.blood-flower' && event.source.unitId === 'red:1:585'
    && event.targetId === 'red:1:585' && event.hpLost > 0);
  const matchingHit = events.find(event => event.type === 'damage' && event.targetId === 'red:2:251'
    && event.parentEventId === sharedLoss?.parentEventId);
  const ironWall = events.find(event => event.type === 'status-added' && event.targetId === 'red:1:585'
    && event.instance.statusId === 'status.hero.585.ping-iron-wall' && event.parentEventId === sharedLoss?.eventId);

  assert.ok(flower, '开局应将血色之花授予攻击最高的友方');
  assert.ok(sharedLoss, '血色之花应把携带者受到的单体伤害转为荒骷髅生命流失');
  assert.ok(matchingHit, '分担生命流失应关联到携花友方实际受到的伤害事件');
  assert.equal(ironWall?.instance.values.totalLost, sharedLoss.hpLost, '荒骷髅的平氏铁壁应记录分担生命流失');
});

test('血色之花携带者回合结束会触发荒骷髅的时之隙行动', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(231, panel(1, 1))],
    red: [fighter(585, panel(1, 100)), fighter(251, panel(300, 2000))],
  }, 1);
  const events = battle.sampleResult.events;
  const bearerTurnEnd = events.find(event => event.type === 'turn-ended' && event.unitId === 'red:2:251');
  const extraTurn = events.find(event => event.type === 'action-scheduled' && event.source.unitId === 'red:1:585'
    && event.intent.skillId === '5853' && event.scheduling === 'extra-turn'
    && event.parentEventId === bearerTurnEnd?.eventId);
  const extraCast = events.find(event => event.type === 'action-declared' && event.intent.actorId === 'red:1:585'
    && event.intent.skillId === '5853' && event.scheduling === 'extra-turn'
    && event.parentEventId === extraTurn?.eventId);

  assert.ok(bearerTurnEnd, '模拟应结束血色之花携带者的回合');
  assert.ok(extraTurn, '五级荒骷髅应在携花友方回合结束时排入时之隙额外行动');
  assert.ok(extraCast, '调度器应实际执行荒骷髅的额外回合黄泉战旗');
});

test('敌方式神阵亡时满级荒骷髅提高生命上限并回复生命', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 100, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(300, 100000)), fighter(585, panel(1, 1))],
    red: [fighter(231, panel(1, 1, 1))],
  }, 1);
  const defeat = battle.sampleResult.events.find(event => event.type === 'unit-defeated' && event.unitId === 'red:1:231');
  const growth = battle.sampleResult.events.find(event => event.type === 'max-health-changed'
    && event.targetId === 'blue:2:585' && event.source.id === 'status.hero.585.max-hp-growth'
    && event.parentEventId === defeat?.eventId);
  const healing = battle.sampleResult.events.find(event => event.type === 'health-restored'
    && event.targetId === 'blue:2:585' && event.source.id === 'status.hero.585.max-hp-growth'
    && event.parentEventId === defeat?.eventId);

  assert.ok(defeat, '模拟应记录敌方式神阵亡');
  assert.ok(growth, '满级荒骷髅应在敌方式神阵亡后增加生命上限');
  assert.equal(growth.after - growth.before, 242000 * .35, '每次成长按荒骷髅开战生命上限的35%');
  assert.equal(healing?.hpGained, 242000 * .35, '生命上限成长时同时恢复等量生命');
});

test('天井下再会之音获得欢愉并提升友方伤害', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(323, panel(300)), fighter(251, panel(200))],
    red: [fighter(231, panel(1))],
  }, 1);

  assert.equal(added(battle, '323.joyful-mark')[0]?.instance.stacks, 3);
  assert.ok(added(battle, '323.awake-damage').some(e => e.targetId === 'blue:2:251'
    && e.instance.modifiers.some(m => m.stat === 'damage' && m.amount === .2)));

});

test('雪女回合结束为暴伤最高友方施加冰甲盾，受击时减速攻击者', () => {
  const panel = (speed, critDamage = 1.5, attack = 1000) => ({ hp: 100000, attack, defense: 500, speed, crit: 0, critDamage, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(201, panel(300)), fighter(251, panel(100, 3))],
    red: [fighter(251, panel(200, 1.5, 3000))],
  }, 1);

  assert.ok(added(battle, '201.ice-armor').some(e => e.targetId === 'blue:2:251'));
  assert.ok(added(battle, '201.slow').some(e => e.targetId === 'red:1:251'
    && e.instance.modifiers.some(m => m.stat === 'speed' && m.amount === -10)));

});

test('因幡辉夜姬满级先机开幻境，队友施法获得愿佑', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(372, panel(100)), fighter(201, panel(300))],
    red: [fighter(251, panel(1))],
  }, 1);

  assert.equal(added(battle, '372.moon-realm')[0]?.parentEventId, 'battle-start');
  assert.equal(added(battle, '372.wish')[0]?.instance.stacks, 3);
  assert.ok(added(battle, '372.wish-blessing').some(e => e.targetId === 'blue:2:201'));

});

test('云外镜按初始阴阳形态施放对应三技能', () => {
  const panel = (speed, attack, defense = 500) => ({ hp: 100000, attack, defense, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const yin = simulateBattle({ blue: [fighter(344, panel(300, 3000))], red: [fighter(251, panel(1, 1))] }, 1);
  const yang = simulateBattle({ blue: [fighter(344, panel(300, 1000))], red: [fighter(251, panel(1, 1)), fighter(231, panel(2, 1))] }, 1);

  assert.ok(yin.sampleLog.some(line => line.includes('云外镜使用技能「云岸净空」')));
  assert.ok(yin.sampleLog.some(line => line.includes('「镜怒」使')));
  assert.ok(yang.sampleLog.some(line => line.includes('云外镜使用技能「苦海浮生」')));
  assert.ok(yang.sampleLog.some(line => line.includes('友方全体行动条增加20%')));
});

test('青蛙瓷器阵亡后转运会向每名敌人投骰并按点数连续攻击', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(251, panel(300, 100000))],
    red: [fighter(250, panel(1, 1, 1000))],
  }, 1);

  const events = battle.sampleResult.events;
  const death = events.findIndex(e => e.type === 'unit-defeated' && e.unitId.endsWith(':250'));
  assert.ok(death >= 0);
  assert.ok(events.slice(death + 1).filter(e => e.type === 'damage' && e.source.id === '2503').length >= 2);
});

test('梦山白藏主先机守护、白狐咒和符咒·破均结算', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 500, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(595, panel(300, 1000)), fighter(251, panel(100, 2000, 50000))],
    red: [fighter(231, panel(200, 100000, 50000)), fighter(251, panel(1, 1000))],
  }, 1);
  assert.ok(battle.sampleLog.some(line => line.includes('先机｜') && line.includes('施加守护之印')));
  assert.ok(battle.sampleLog.some(line => line.includes('守护之印触发') && line.includes('免疫伤害')));
  assert.ok(battle.sampleLog.some(line => line.includes('白狐咒') && line.includes('恢复') && line.includes('守护之印')));
  assert.ok(battle.sampleLog.some(line => line.includes('符咒·破') && line.includes('造成伤害降低30%')));
});

test('不知火受到致命伤害后保留1点生命进入离殇并切换姿态技能', () => {
  const panel = (speed, attack, hp = 100000) => ({ hp, attack, defense: 0, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(330, panel(200, 1, 1000))],
    red: [fighter(266, panel(300, 100000, 100000)), fighter(231, panel(1, 1, 100000))],
  }, 1);
  assert.ok(battle.sampleLog.some(line => line.includes('免疫致命伤害')));
  assert.ok(battle.sampleLog.some(line => line.includes('不知火') && /离歌|烬染不夜|终舞/.test(line)));
});

test('初音未来鬼火不足时回退音弦动普攻，不把音之舞曲被动当普攻', () => {
  const panel = speed => ({ hp: 100000, attack: 1000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const battle = simulateBattle({
    blue: [fighter(563, panel(300))],
    red: [fighter(231, panel(1))],
  }, 1);
  assert.ok(battle.sampleLog.some(line => line.includes('初音未来使用技能「音之舞曲·序幕」')));
  assert.ok(battle.sampleLog.some(line => line.includes('初音未来使用普攻「音弦动」')));
  assert.ok(!battle.sampleLog.some(line => line.includes('技能「音之舞曲」含有尚未建模')));
});

test('指定截图十人阵容的御魂进入模块化对局，并保留部分覆盖诊断', () => {
  const panel = (attack, hp, defense, speed, crit, critDamage, hit, resist) => ({
    attack, hp, defense, speed, crit: crit / 100, critDamage: critDamage / 100,
    hit: hit / 100, resist: resist / 100,
  });
  const unit = (heroId, fourSuit, stats) => ({ heroId, fourSuit, skillLevel: 5, panel: stats });
  const lineup = {
    red: [
      unit(247, '300036', panel(5741, 14728, 652, 205, 20, 150, 60, 64)),
      unit(396, '300010', panel(4423, 19313, 710, 192, 35, 150, 60, 40)),
      unit(600, '300080', panel(4667, 15286, 496, 166, 48, 206, 0, 15)),
      unit(331, '300049', panel(3541, 14374, 541, 127, 10, 255, 0, 135)),
      unit(395, '300006', panel(2710, 16858, 563, 111, 30, 220, 0, 0)),
    ],
    blue: [
      unit(391, '300083', panel(6103, 14973, 764, 207, 110, 220, 30, 0)),
      unit(306, '300003', panel(3014, 32882, 818, 199, 88, 164, 0, 56)),
      unit(362, '300010', panel(4131, 15087, 884, 121, 38, 206, 0, 24)),
      unit(356, '300049', panel(3434, 14585, 514, 121, 8, 248, 0, 31)),
      unit(392, '300049', panel(5654, 15451, 602, 118, 0, 213, 0, 0)),
    ],
  };
  // Season Spirit attacks changed the RNG stream. Samples 0 and 6 both
  // summon on turn 6 and exercise opposite Lucky Cat outcomes on turn 7.
  const battle = simulateBattle(lineup, 1, 0);
  function openingHannya(result) {
    const events=result.sampleResult.events;
    const i=events.findIndex(e=>e.type==='action-declared' && e.intent.actorId==='red:4:331');
    assert.ok(i>=0);
    const before=events.slice(0,i).filter(e=>e.side==='red' && e.resourceId==='fire');
    return {
      skill:events[i].intent.skillId,
      fire:before.filter(e=>e.type==='resource-changed').at(-1).after,
      lucky:before.some(e=>e.source.id==='soul:300010'),
      lowFireSteps:before.filter(e=>e.type==='resource-meter-advanced' && e.source.id==='3952' && e.progressBefore>0)
        .map(e=>[e.progressBefore,e.progressAfter,e.supplied]),
    };
  }
  assert.deepEqual(openingHannya(battle),{skill:'3312',fire:2,lucky:true,lowFireSteps:[[3,4,0]]});
  const secondBattle=simulateBattle(lineup,7,6);
  assert.deepEqual(openingHannya(secondBattle),{skill:'3312',fire:4,lucky:false,lowFireSteps:[[2,3,0],[4,0,4]]});
  assert.equal(battle.engine, 'modular');
  const equippedSouls = new Set(Object.values(battle.sampleResult.state.units).map(unit => unit.soulId));
  for (const soulId of ['soul:300036', 'soul:300010', 'soul:300080', 'soul:300049', 'soul:300006', 'soul:300083', 'soul:300003'])
    assert.ok(equippedSouls.has(soulId), `${soulId}应从截图输入装载到战斗状态`);
  for (const heroId of [247, 396, 600, 331, 395, 391, 306, 362, 356, 392])
    assert.ok(Object.values(battle.sampleResult.state.units).some(unit => unit.heroId === heroId), `式神 ${heroId} 应进入战斗状态`);
  assert.equal(battle.sampleResult.events.filter(event => event.type === 'action-declared')
    .some(event => event.intent.skillId.startsWith('fallback.hero.')), false,
  '指定阵容实际发起的行动应使用对应式神的模块化技能定义');
  const invalidIntentSkips = battle.sampleResult.events.filter(event => event.type === 'action-skipped'
    && event.reason === 'invalid-intent');
  assert.deepEqual(invalidIntentSkips.map(event => [event.actorId, event.source.id, event.parentEventId]), [],
    '固定阵容模拟不应产生目标非法、技能不可用或火量不足导致的跳过行动');
  assert.deepEqual(battle.sampleResult.events.filter(event => event.type === 'action-declared').slice(0, 10)
    .map(event => [event.intent.actorId, event.intent.skillId]), [
    ['blue:1:391', '3913'], ['red:1:247', '2473'], ['blue:2:306', '3061'], ['red:2:396', '3962'],
    ['red:3:600', '6003'], ['blue:4:356', '3563'], ['red:4:331', '3312'], ['blue:3:362', '3621'],
    ['red:2:396', '3963'], ['blue:5:392', '3921'],
  ], '首轮行动应按模拟器策略使用对应专属技能');
  const firstJi=battle.sampleResult.events.findIndex(e=>e.type==='action-declared'&&e.intent.actorId==='blue:5:392');
  assert.ok(battle.sampleResult.events.slice(0,firstJi).filter(e=>e.type==='resource-changed'&&e.side==='blue').at(-1).after<2,
    '季首轮不足两火才回退普攻');
  const heartFragrance = battle.sampleResult.events.find(event => event.type === 'status-added'
    && event.targetId === 'blue:1:391' && event.instance.statusId === 'status.hero.391.heart-fragrance');
  assert.ok(heartFragrance, '14点阵容实际事件流应记录寻香行明香境为友方非召唤物回合末叠心香');
  const heartTrigger = battle.sampleResult.events.find(event => event.eventId === heartFragrance.parentEventId);
  assert.equal(heartTrigger?.type, 'turn-ended', '心香增加应挂在真实友方回合结束事件上');
  assert.notEqual(heartTrigger?.unitId, 'blue:1:391', '寻香行自身回合结束不叠心香');
  assert.notEqual(battle.sampleResult.state.units[heartTrigger.unitId]?.unitKind, 'summon', '召唤物回合结束不叠心香');
  const shuraPursuit = battle.sampleResult.events.find(event => event.type === 'action-scheduled'
    && event.intent.actorId === 'red:2:396' && event.intent.skillId === '3963'
    && event.scheduling === 'extra-action' && event.preResolved);
  assert.ok(shuraPursuit, '固定阵容模拟事件应记录修罗鬼童丸五级追猎绝击被动触发');
  const shuraPursuitHits = battle.sampleResult.events.filter(event => event.type === 'damage'
    && event.attackId === shuraPursuit.attackId && event.source.id === '3963');
  assert.equal(shuraPursuitHits.length, shuraPursuit.intent.targetIds.length * 2,
    '追猎绝击应对当时选中的每个敌方单位各造成两段伤害');
  assert.deepEqual(shuraPursuitHits.reduce((counts, event) => ({
    ...counts, [event.targetId]: (counts[event.targetId] ?? 0) + 1,
  }), {}), Object.fromEntries(shuraPursuit.intent.targetIds.map(targetId => [targetId, 2])),
  '追猎绝击的模拟伤害事件应覆盖当时全体敌方（含召唤物）且每个目标两段');
  const cityActorId = 'red:3:600';
  // 14 点场第 675 帧为寂灭现前。样本中的 3311、39223 只锁定本次种子结果。
  const cityOpening = battle.sampleResult.events.findIndex(e => e.type === 'action-declared'
    && e.intent.actorId === cityActorId);
  assert.equal(battle.sampleResult.events[cityOpening].intent.skillId, '6003');
  const beforeCity = battle.sampleResult.events.slice(0, cityOpening);
  assert.ok(beforeCity.some(e => e.type === 'status-added' && e.targetId === cityActorId
    && e.instance.statusId === 'status.hero.600.mercy-blade'), '市加美首次行动前已获得垂悯');
  assert.ok(!beforeCity.some(e => e.type === 'status-added' && e.targetId === cityActorId
    && e.instance.statusId === 'status.hero.600.speed'), '先机垂悯不应附赠主动施放的速度');
  assert.ok(battle.sampleResult.events.some(event => event.type === 'damage'
    && event.source.id === '3624'), '固定阵容的模拟结果应记录蝉冰雪女被动触发的极寒之气伤害');
  const seaMonkPassiveHealing = battle.sampleResult.events.filter(event => event.type === 'healing'
    && event.source.id === '2472' && event.source.unitId === 'red:1:247');
  assert.ok(seaMonkPassiveHealing.length > 0, '固定阵容模拟结果应记录海坊主祝福之水被动治疗事件');
  assert.ok(seaMonkPassiveHealing.every(healing => {
    const damage = battle.sampleResult.events.find(event => event.eventId === healing.parentEventId);
    return damage?.type === 'damage' && damage.source.unitId === 'red:1:247'
      && ['2471', '2473'].includes(damage.source.id) && (damage.hpLost > 0 || (damage.shieldConsumed ?? 0) > 0);
  }), '海坊主被动治疗事件应能追溯到自身技能造成生命损失或被护盾吸收的伤害');
  let needleHits=0;
  for(const replay of [battle,secondBattle]){
    const events=replay.sampleResult.events;
    const needles=events.filter(e=>e.type==='damage' && e.source.kind==='soul'
      && e.source.id==='soul:300036' && e.source.unitId==='red:1:247');
    needleHits+=needles.filter(e=>e.hpLost>0).length;
    assert.ok(needles.every(d=>!events.some(e=>e.type==='healing' && e.source.id==='2472'
      && e.parentEventId===d.eventId)),'正式模拟事件应确认针女追加伤害不触发海坊主祝福之水');
  }
  assert.ok(needleHits>0,'两个固定样本应覆盖海坊主针女追加伤害');
  const gatheredConsumed = battle.sampleResult.events.find(event => event.type === 'status-removed'
    && event.statusId === 'status.hero.395.gathered-light' && event.reason === 'consumed');
  assert.ok(gatheredConsumed, '14点场完整模拟中应出现集落光响应友方实际扣火');
  const firePayment = battle.sampleResult.events.find(event => event.type === 'resource-changed'
    && event.eventId === gatheredConsumed.parentEventId && event.phase === 'resource-payment');
  assert.ok(firePayment, '集落光消费应挂在正式技能扣火事件上');
  assert.ok(battle.sampleResult.events.some(event => event.type === 'status-added'
    && event.instance.statusId === 'status.hero.395.lost-radiance' && event.parentEventId === firePayment.eventId),
  '正常扣火后应将失彩施加给行动条最前敌方');
  assert.equal(battle.diagnostics.some(item => item.status === 'unsupported'), false,
    '截图中的十名式神和七种御魂均应有专属规则注册');
  assert.deepEqual(battle.diagnostics.filter(item => item.status !== 'verified')
    .map(item => `${item.contentType}:${item.contentId}:${item.aspect}`).sort(), [
    'hero:247:mechanics', 'hero:306:mechanics', 'hero:331:mechanics', 'hero:356:ai', 'hero:356:mechanics',
    'hero:362:ai', 'hero:362:mechanics', 'hero:391:mechanics', 'hero:392:mechanics', 'hero:395:mechanics', 'hero:396:mechanics',
    'hero:600:ai', 'hero:600:mechanics',
  ], '14点阵容的13条剩余诊断需逐条列出，不能仅以“存在部分覆盖”带过');
  const lineupHeroAi = battle.diagnostics.filter(item => item.contentType === 'hero' && item.aspect === 'ai')
    .map(item => [item.contentId, item.status]).sort((left, right) => Number(left[0]) - Number(right[0]));
  assert.deepEqual(lineupHeroAi, ['247', '306', '331'].map(heroId => [heroId, 'verified'])
    .concat([['356', 'partial'], ['362', 'partial']], ['391', '392', '395', '396'].map(heroId => [heroId, 'verified']), [['600', 'partial']]),
  '7条式神AI规则已验证，千姬、蝉冰雪女和市加美仍为部分覆盖');
  const lineupSouls = battle.diagnostics.filter(item => item.contentType === 'soul')
    .map(item => [item.contentId, item.status]).sort((left, right) => left[0].localeCompare(right[0]));
  assert.deepEqual(lineupSouls, ['soul:300003', 'soul:300006', 'soul:300010', 'soul:300036', 'soul:300049',
    'soul:300080', 'soul:300083'].map(soulId => [soulId, 'verified']),
  '截图中的7种不同御魂需逐个保留诊断；当前共潜等规则均为已验证');
});

test('海月火玉在资源足够时追加消耗1点并提高本次技能伤害40%', () => {
  const panel = speed => ({ hp: 1000000, attack: 10000, defense: 1000, speed, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const noSoul = simulateBattle({ blue: [fighter(247, panel(300))], red: [fighter(231, panel(1))] }, 1, 0);
  const withSoul = simulateBattle({
    blue: [{ ...fighter(247, panel(300)), fourSuit: '300083' }],
    red: [fighter(231, panel(1))],
  }, 1, 0);
  assert.ok(withSoul.sampleResult.events.some(event => event.type === 'content-triggered'
    && event.contentId === 'soul:300083' && event.phase === 'resource-payment'));
  const paidResource = withSoul.sampleResult.events.find(event => event.type === 'resource-changed' && event.phase === 'resource-payment');
  assert.equal(paidResource.before - paidResource.after, 4);
  const firstActionDamage = battle => battle.sampleResult.events.filter(event => event.type === 'damage'
    && event.attackId === 1).reduce((sum, event) => sum + event.amount, 0);
  assert.ok(firstActionDamage(withSoul) > firstActionDamage(noSoul) * 1.1, '本次多段技能伤害应体现40%提升');
});

test('心狩鬼女红叶先机进入林隐，两次叶刃后再施放枫起之舞', () => {
  const panel = (hp, attack, speed) => ({ hp, attack, speed, defense: 1000, crit: 0, critDamage: 1.5, hit: 0, resist: 0 });
  const maple = simulateBattle({
    blue: [fighter(388,panel(100000,1000,500))], red: [fighter(251,panel(100000,1,1))],
  },1).sampleLog.filter(line => line.startsWith('行动 ') && line.includes('蓝方·'));
  assert.ok(maple[0]?.includes('叶刃'), '满级先机进入林隐');
  assert.ok(maple[1]?.includes('叶刃'), '第二次叶刃消耗最后一层林隐');
  assert.ok(maple[2]?.includes('枫起之舞'), '重新进入林隐');

});
