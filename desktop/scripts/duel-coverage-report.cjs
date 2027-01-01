const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const catalogModule = require(path.join(root, 'dist-test-renderer', 'shared', 'soul-catalog-data.js'));
const registryModule = require(path.join(root, 'dist-test-renderer', 'renderer', 'features', 'duel', 'engine', 'content',
  'register-migrated-content.js'));
const catalog = catalogModule.soulCatalog;
const registry = registryModule.createMigratedContentRegistry();

function status(value) {
  return value === 'verified' || value === 'partial' ? value : 'unsupported';
}

function countStatuses(entries, key) {
  return entries.reduce((counts, entry) => {
    counts[entry[key]] += 1;
    return counts;
  }, { verified: 0, partial: 0, unsupported: 0 });
}

const heroes = catalog.heroes.map(hero => {
  const definition = registry.getHero(hero.id);
  return { id: hero.id, name: hero.name, ai: status(definition?.aiCoverage),
    mechanics: status(definition?.mechanicsCoverage),
    gaps: [
      definition?.aiCoverageNotes?.length ? `AI：${definition.aiCoverageNotes.join('；')}` : '',
      definition?.mechanicsCoverageNotes?.length ? `机制：${definition.mechanicsCoverageNotes.join('；')}` : '',
    ].filter(Boolean).join('；') };
});
const souls = catalog.suits.filter(soul => !soul.boss).map(soul => {
  const definition = registry.getSoul(`soul:${soul.id}`);
  return { id: soul.id, name: soul.name, mechanics: status(definition?.mechanicsCoverage),
    gaps: definition?.mechanicsCoverageNotes?.join('；') ?? '' };
});
const statuses = registry.statusDefinitions().map(definition => ({ id: definition.id,
  mechanics: status(definition.mechanicsCoverage) })).sort((left, right) => left.id.localeCompare(right.id));

const wiki = require('../tests/fixtures/duel-wiki-ai.json');
const wikiHeroes = wiki.map(card => {
  const hero = heroes.find(item => item.id === card.id && item.name === card.name);
  if (!hero) throw new Error('Wiki 式神编号或名称不匹配 ' + card.name);
  return hero;
});
const wikiAi = countStatuses(wikiHeroes, 'ai');

const { heroSkillsCatalog } = require('../dist-test-renderer/shared/hero-skills-data.js');
const { battleSkillRow, gameSkillRow } = require('../dist-test-renderer/shared/game-skill-data.js');
const partialCards = wikiHeroes.filter(hero => hero.ai === 'partial');
const commonRows = new Map(partialCards.map(hero => {
  const skills = heroSkillsCatalog.heroes[hero.id]?.skills ?? [];
  return [hero.id, skills.flatMap(s => [s,...s.extraSkills]).filter(s =>
    gameSkillRow(s.id,1,-1) && !gameSkillRow(s.id,1,0) && !gameSkillRow(s.id,1,1))];
}));
function clientAudit(hero) {
  const definition = registry.getHero(hero.id);
  const native = heroSkillsCatalog.heroes[hero.id]?.skills ?? [];
  const registered = new Set(definition.skills.map(s => s.id));
  const extra = native.flatMap(s => s.extraSkills);
  const label = s => s.name + ' (' + s.id + ')';
  const skills = [...native, ...extra];
  const noRow = skills.filter(s => ![undefined,0,1].some(awake => battleSkillRow(s.id,1,awake)));
  const flags = ['先机','召唤','形态','替换','回合开始','回合结束','击败','复活'].filter(flag =>
    skills.some(s => [s.description,...s.upgrades].some(text => text?.includes(flag))));
  const cells = [hero.id, hero.name, native.filter(s => s.type === 4).map(label).join('、'),
    extra.map(label).join('、'), commonRows.get(hero.id).map(s => s.id).join('、'), flags.join('、'), skills.filter(s => s.type !== 4 && !registered.has(String(s.id))).map(label).join('、'),
    noRow.map(label).join('、'), definition.mechanicsCoverageNotes?.join('。')];
  return '| ' + cells.map(cell => String(cell || '—').replaceAll('|','／').replace(/\s+/g,' ')).join(' | ') + ' |';
}

const lines = [
  '# 斗技引擎内容覆盖清单',
  '',
  `由 \`npm run coverage:duel\` 生成；图鉴数据版本：${catalog.updated}。状态只反映独立规则注册及声明的覆盖级别，不代表未实现机制已经补齐。`,
  '',
  '## 对弈竞猜 AI 对照',
  '',
  '参考[灰机阴阳师 Wiki《式神AI》](https://yys.huijiwiki.com/wiki/式神AI)社区整理（[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)）。[逐卡索引](../tests/fixtures/duel-wiki-ai.json)记录名称、编号与可直接比较的技能偏好。条件分支另见各式神策略。',
  '',
  '页面共 ' + wiki.length + ' 条。引擎将其中 ' + wikiAi.verified + ' 条标为已验证，' + wikiAi.partial + ' 条标为部分覆盖，' + wikiAi.unsupported + ' 条尚未支持。验证等级来自引擎登记，不能据此推算竞猜命中率。',
  '',
  '测试用两名友方对两名敌方，在 0 到 8 鬼火下分别校验选招和结算。还需用实战核对概率、开场先机、特殊形态和多回合状态变化。',
  '',
  '## 部分覆盖式神逐卡核对',
  '',
  '按本地技能图鉴列出被动、额外技能及描述关键词。未独立登记的技能可能已合并到基础技能或事件处理器。缺行表示默认、未觉醒和觉醒分支均未找到一级战斗参数。空白不代表已完整复现。',
  '',
  '选招测试对每张部分覆盖卡逐一检查技能等级 1 至 5、默认及两个觉醒分支、鬼火 0 至 8。测试使用固定阵容与随机数，单独检查选招能否结算。先机、受击及跨回合效果另设专项用例。',
  '',
  '按一级参数统计，' + [...commonRows.values()].filter(rows => rows.length).length + ' 名式神共有 ' +
    [...commonRows.values()].flat().length + ' 个技能条目仅提供通用行。指定觉醒状态后先查该分支，缺失时才使用通用行。',
  '',
  '多回合联战可通过设置环境变量 DUEL_WIKI_MATRIX=1 后运行 npm run test:duel 复查。每名式神按一级未觉醒、三级觉醒和五级觉醒各跑两场，搭配晨晖惠比寿，分别对阵月读或猫川与心狩鬼女红叶。每场最多 12 次行动，固定种子 13，检查无效行动、异常生命值和受测式神是否出手。',
  '',
  '按技能图鉴，鲤鱼旗继承惠比寿 140% 的速度，生命继承比例从 40% 在三级升至 60%。金鱼生命按技能等级依次继承 48%、54%、60%、66%、66%。',
  '',
  '晨晖惠比寿的御魂转移已用蝠翼、树妖、镇墓兽、叠叩和奉海图比较原佩戴、借用和无御魂三种结果。按 5663 说明，受托方普通回合结束归还，再次委任且无控制时延至追加回合结束。无刀取先结算永久增伤，尘冢的回合增益清除。任一端提前移除委任标记会同步归还，清理尘冢与待归还标记。开场效果不会重新触发。此顺序按客户端说明推演，两场录像未覆盖归还过程。',
  '',
  '云间不见岳归山满级攻击加成按升级说明取初始防御的 160%，上限为目标初始攻击的 25%。战斗描述为 100%，两份数据有冲突，待实战确认。',
  '',
  '14 点场第 675 帧可见市加美施放寂灭现前。固定样本检查先机垂悯、首次施放 6003 和没有额外速度。第 900 帧附近御怨般若施放积重难返，样本 6 招财触发后剩 2 火，使用普攻。样本 4 未触发招财，绮罗舞两次低火推进使红方得到 4 火，复现积重难返。录像未显示红方火量。详见[行动与鬼火校对](DUEL_14PM_ACTION_FIRE_AUDIT_20261012.md)。',
  '',
  '时寂期间停用青女房保护，保留不知火的被动转形。借用青女房时按共享一次机会处理，出借方已消耗则不能重新触发，出借标记解除后受托人残留的委任不能再借用御魂。再次委任给予新回合时按调度事件编号、授予者与技能来源核对归还时点。这是依据技能与套装描述组合的推断，实机顺序未证实。',
  '',
  '14 点场复查，季灵按每个回合末攻击后，512 组中连续匹配前 24 次行动者的有 468 组，前 25 次 108 组，前 27 次 9 组，前 33 次 5 组。28、394 均接出汐梦、菩提愿与永冬。第 17 次选招及伤害数字仍有偏差。详见[全帧核对](DUEL_14PM_FULL_FRAME_ACTION_BAR_20261012.md)。',
  '',
  '海原贝戟暂按普通召唤物承伤，保留 3563 的攻击 5.5 倍生命和二级起 30% 减伤。千姬被动封印时，在场贝戟继续按实际耗火积累潮声，并按第 1745 帧证据保留受击恢复。四组对照中仅这一组合能复现五个鬼火节点，实体分类仍待客户端直接确认。',
  '',
  '召唤物模板未完整导出。龙胆蓝璃生命按 5912 的 param2 取初始攻击的 240%、280%、320%、360%、360%，速度和防御暂继承主人。虚假之月生命参照 3942 的 param11，别馆私汤生命和行动条位置参照 5693 的 param13 和 param4，后三项参数含义仍需录像或实体模板确认。',
  '',
  '| 编号 | 式神 | 客户端被动 | 额外技能 | 仅通用行 ID | 描述关键词 | 未独立登记的非被动技能 | 战斗表缺行 | 机制备注 |',
  '|---|---|---|---|---|---|---|---|---|',
  ...partialCards.map(clientAudit),
  '',
  '## 汇总',
  '',
  '| 内容 | 总数 | 已实现并验证 | 部分实现 | 未实现／未注册 |',
  '|---|---:|---:|---:|---:|',
];

const heroAi = countStatuses(heroes, 'ai');
const heroMechanics = countStatuses(heroes, 'mechanics');
const soulMechanics = countStatuses(souls, 'mechanics');
const statusMechanics = countStatuses(statuses, 'mechanics');
lines.push(`| 式神 AI | ${heroes.length} | ${heroAi.verified} | ${heroAi.partial} | ${heroAi.unsupported} |`);
lines.push(`| 式神机制 | ${heroes.length} | ${heroMechanics.verified} | ${heroMechanics.partial} | ${heroMechanics.unsupported} |`);
lines.push(`| 御魂机制 | ${souls.length} | ${soulMechanics.verified} | ${soulMechanics.partial} | ${soulMechanics.unsupported} |`);
lines.push(`| 已注册状态 | ${statuses.length} | ${statusMechanics.verified} | ${statusMechanics.partial} | ${statusMechanics.unsupported} |`);
lines.push('', '## 式神', '', '| ID | 名称 | AI | 机制 | 未覆盖规则 |', '|---:|---|---|---|---|');
for (const hero of heroes) lines.push(`| ${hero.id} | ${hero.name} | ${hero.ai} | ${hero.mechanics} | ${hero.gaps || '—'} |`);
lines.push('', '## 御魂', '',
  '此处统计斗技可选的普通四件套与助势六件套。助势属性取录入的阵容总面板。首领御魂的怪物战斗规则在斗技范围之外。',
  '', '| ID | 名称 | 机制 | 规则与待核对项 |', '|---:|---|---|---|');
for (const soul of souls) lines.push(`| ${soul.id} | ${soul.name} | ${soul.mechanics} | ${soul.gaps || '—'} |`);
lines.push('', '## 已注册状态', '', '| 状态 ID | 机制 |', '|---|---|');
for (const item of statuses) lines.push(`| \`${item.id}\` | ${item.mechanics} |`);
lines.push('');

const report = lines.join('\n');
if (process.argv.includes('--write')) {
  const output = path.join(root, 'docs', 'DUEL_ENGINE_COVERAGE.md');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, report, 'utf8');
}
process.stdout.write(`${heroes.length} heroes, ${souls.length} souls, ${statuses.length} registered statuses\n`);
process.stdout.write(`Hero mechanics: ${JSON.stringify(heroMechanics)}\n`);
process.stdout.write(`Soul mechanics: ${JSON.stringify(soulMechanics)}\n`);
if (!process.argv.includes('--write')) process.stdout.write(report);
