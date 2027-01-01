import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import { heroSkillsCatalog } from '../../../../../shared/hero-skills-data';
import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { EffectCommand } from '../core/types';
import { createLineupDamageSkill, lineupIntent } from './lineup-damage-skill';

// Enemy damage portions from local skill descriptions and upgrades, in percent.
// The final listed coefficient persists for subsequent ranks.
interface Attack {
  scope: 'single' | 'all' | 'others';
  hits: number;
  damage: number[];
  focus?: 'min' | 'max' | 'random';
  extraHits?: number;
  extra?: number[];
}

const attacks: Record<number, Attack> = {
  354: { scope: 'all', hits: 1, damage: [100,110,120,130], focus: 'max', extraHits: 3, extra: [62,66,70,74] }, // 待宵姑获鸟
  385: { scope: 'single', hits: 1, damage: [232,240,248,256] }, // 大夜摩天阎魔
  387: { scope: 'all', hits: 2, damage: [44,52,60,68,76] }, // 嘴平伊之助
  389: { scope: 'single', hits: 6, damage: [60,60,70,70,80] }, // 须佐之男
  397: { scope: 'all', hits: 3, damage: [62,67,67,72], focus: 'random' }, // 坂田银时
  399: { scope: 'all', hits: 1, damage: [210] }, // 言灵
  553: { scope: 'all', hits: 1, damage: [130,135,140,145,150], focus: 'random', extraHits: 1, extra: [130,135,140,145,150] }, // 闻人翊悬
  555: { scope: 'all', hits: 1, damage: [162,169,176,183] }, // 渺念萤草
  556: { scope: 'all', hits: 3, damage: [72,79,86,93,100], focus: 'max', extraHits: 3, extra: [72,79,86,93,100] }, // 天照
  558: { scope: 'single', hits: 4, damage: [40,44,48,52] }, // 盗人神
  567: { scope: 'all', hits: 3, damage: [46,48,50,52,55] }, // 申屠子夜
  568: { scope: 'all', hits: 3, damage: [60,70,70,80] }, // 龙吟铃鹿御前
  571: { scope: 'all', hits: 2, damage: [70,80,80,90] }, // 湍津姬
  572: { scope: 'all', hits: 2, damage: [51], focus: 'max', extraHits: 1, extra: [92,114,114,131] }, // 遥念烟烟罗
  573: { scope: 'all', hits: 1, damage: [520,555,555,588], focus: 'max', extraHits: 3, extra: [172,172,185,185,198] }, // 龙珏
  575: { scope: 'all', hits: 3, damage: [25] }, // 封阳君
  579: { scope: 'single', hits: 6, damage: [70,80,90,100] }, // 瑶音紧那罗
  587: { scope: 'all', hits: 2, damage: [105,115,125,145], focus: 'random' }, // 木之本樱
  588: { scope: 'single', hits: 1, damage: [289,302,302,315] }, // 李小狼
  592: { scope: 'all', hits: 3, damage: [64,68,72,76,80], focus: 'max' }, // 平将门
  597: { scope: 'all', hits: 1, damage: [180,195,210,225,240] }, // 葛叶
  599: { scope: 'single', hits: 3, damage: [75,80,90,100] }, // 蚀月吸血姬
  607: { scope: 'all', hits: 2, damage: [50,60,70,80], focus: 'random', extraHits: 1, extra: [160] }, // 百羽凤凰火
  608: { scope: 'others', hits: 1, damage: [218,218,238,238,268], focus: 'max', extraHits: 1, extra: [528,568,568,598] }, // 石长姬
  611: { scope: 'all', hits: 1, damage: [220], focus: 'min', extraHits: 4, extra: [40,50] }, // 大天狗·高天铁羽
};

function coefficient(values: number[], rank: number) {
  return values[Math.min(rank - 1, values.length - 1)]! / 100;
}

const limitations: Record<number, string> = {
  385: '未模拟变形与封印。', // 大夜摩天阎魔
  387: '未模拟感知追加攻击。', // 嘴平伊之助
  389: '仅模拟六段基础伤害，未计生命上限差增伤。', // 须佐之男
  397: '未应用挑衅和嘲讽。', // 坂田银时
  399: '未模拟义火及其沉默。', // 言灵
  553: '昭神附加灼烧与多名同式神的唯一效果待核对。', // 闻人翊悬
  555: '未计蒲公英之力分摊。', // 渺念萤草
  556: '已模拟群攻和主目标各三段，未模拟队友联动。', // 天照
  558: '未模拟属性偷取与遁离。', // 盗人神
  567: '未模拟附加冰冻。', // 申屠子夜
  568: '未模拟麓魂与技能临时暴伤。', // 龙吟铃鹿御前
  571: '按最高攻击推条，未模拟暗鲨和冰冻。', // 湍津姬
  572: '模拟群攻、末击和缺火护盾，未模拟烟雾与控制。', // 遥念烟烟罗
  573: '只模拟群攻与单体追击。', // 龙珏
  575: '仅使用常态三段伤害，未模拟流派切换。', // 封阳君
  579: '未模拟律鸟及额外效果。', // 瑶音紧那罗
  587: '未模拟幻影牌和魔力。', // 木之本樱
  588: '未计道符消耗与生命上限削减。', // 李小狼
  592: '未计算群攻后的固定伤害和缴械替代技能。', // 平将门
  597: '已模拟推条与群攻，未模拟幻化和大妖姿态。', // 葛叶
  599: '未模拟飞缘魔和回合外选敌。', // 蚀月吸血姬
  607: '已扣除生命，未模拟余烬姿态与致命保护。', // 百羽凤凰火
  608: '未模拟磐长花、磐根之佑及二技能属性还原，缺火时回退普攻。', // 石长姬
  611: '未模拟心羽、击败转火及二技能减伤。', // 大天狗·高天铁羽
};

export function createWikiAttackHero(id: number, basic: SkillDefinition): HeroDefinition | undefined {
  const spec = attacks[id];
  const row = heroSkillsCatalog.heroes[id]?.skills.find(item => Number(item.id) === id * 10 + 3);
  if (!spec || !row) return undefined;
  const skillId = String(row.id);
  const cost = (rank: number) => row.cost - (id === 568 && rank >= 3 || id === 575 && rank >= 5 ? 1 : 0);
  const ranks = [1, 2, 3, 4, 5];
  const shape = spec.scope === 'single' ? 'single' : 'all-enemies';
  const damage = createLineupDamageSkill(skillId, [1], { target: shape });
  const attack: SkillDefinition = {
    ...damage, useClientDamageData: false,
    resourceCost: { resourceId: 'fire', amount: cost(1) },
    resourceCostsByLevel: ranks.map(rank => ({ resourceId: 'fire', amount: cost(rank) })),
    levels: ranks.map(rank => ({ rank })),
    execute(context, intent, parameters) {
      const rank = Number(parameters.rank ?? 1);
      const selected = intent.selectedTargetId ?? intent.targetIds[0];
      const targets = spec.scope === 'others' ? intent.targetIds.filter(key => key !== selected) : intent.targetIds;
      const main = () => damage.execute(context, { ...intent, targetIds: targets },
        { hits: spec.hits, ratio: coefficient(spec.damage, rank) });
      const extra = () => selected && spec.extra ? damage.execute(context, { ...intent, targetIds: [selected] },
        { hits: spec.extraHits ?? 1, ratio: coefficient(spec.extra, rank) }) : [];
      const commands: EffectCommand[] = id === 607 || spec.scope === 'others' ? [...extra(), ...main()] : [...main(), ...extra()];
      const actor = context.getUnit(intent.actorId);
      if (!actor) return commands;
      const source = { kind: 'skill' as const, id: skillId, unitId: actor.unitId };
      if (id === 599) return commands.map(e => e.type === 'deal-damage' ? { ...e, leechRate: 1 } : e);
      if (id === 607) {
        commands.push({ type: 'lose-life', source, targetId: actor.unitId, amount: actor.stats.hp * .5 });
        return commands.map(e=>e.type==='deal-damage'?{...e,suppressTargetSoulTriggers:true}:e);
      }
      if (id === 611 && rank >= 3) commands.push({ type: 'change-action-gauge', source, targetId: actor.unitId, amount: 15 });
      if (id === 571) {
        const ally = context.getLivingUnits(actor.side).filter(unit => unit.unitKind !== 'summon')
          .sort((a, b) => (context.getEffectiveStats(b.unitId)?.attack ?? 0) - (context.getEffectiveStats(a.unitId)?.attack ?? 0))[0];
        if (ally) commands.unshift({ type: 'change-action-gauge', source, targetId: ally.unitId, amount: rank >= 3 ? 30 : 20 });
      }
      return commands;
    },
  };
  const skills = [basic, attack];
  if (id === 572) {
    skills.push({ id: '5722', actionKind: 'skill', target: 'all-allies', targetRelation: 'ally',
      levels: [.19, .22, .22, .25, .25].map(shield => ({ shield })),
      execute(context, intent, parameters) {
        const source = { kind: 'skill' as const, id: intent.skillId, unitId: intent.actorId };
        return intent.targetIds.flatMap(targetId => {
          const unit = context.getUnit(targetId);
          if (!unit || unit.unitKind === 'summon') return [];
          const statusId = 'status.hero.572.smoke-shield';
          return [{ type: 'add-status' as const, source, targetId, instance: {
            instanceId: statusId + ':' + intent.actorId + ':' + targetId, statusId, source, stacks: 1,
            duration: { kind: 'count' as const, remaining: 2, owner: 'target-turn' as const },
            values: { shieldRemaining: unit.stats.hp * Number(parameters.shield) },
          } }];
        });
      },
    });
  }
  if ([611, 597, 607].includes(id)) {
    const self = id !== 597;
    skills.push({ id: String(id * 10 + 2), target: self ? 'self' : 'single', targetRelation: 'ally',
      actionKind: 'skill', levels: [{}],
      execute(context, intent) {
        const owner = context.getUnit(intent.actorId);
        const targetId = intent.targetIds[0];
        if (!owner || !targetId) return [];
        const source = { kind: 'skill' as const, id: intent.skillId, unitId: owner.unitId };
        if (id === 607) return [{ type: 'lose-life', source, targetId, amount: owner.stats.hp * .25 }];
        const effects: EffectCommand[] = [{ type: 'change-action-gauge', source, targetId, amount: self ? 30 : 40 }];
        if (self) effects.push({ type: 'restore-health', source, targetId, amount: Math.max(0, owner.stats.hp - owner.hp) * .3 });
        return effects;
      },
    });
  }
  return { id, skills, aiCoverage: 'partial', mechanicsCoverage: 'partial',
    aiCoverageNotes: ['灰机式神AI常态选招，未实现的替代技或特殊形态仍回退普攻。'],
    mechanicsCoverageNotes: [limitations[id] ?? '仅模拟基础技能效果。'],
    policy(context, actorId) {
      const actor = context.getUnit(actorId);
      if (!actor || actor.hp <= 0 || actor.unitKind === 'summon') return;
      const enemies = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue');
      if (!enemies.length) return;
      const rank = actor.skillLevels?.[skillId] ?? actor.skillLevel;
      const randomIndex = (length: number) => length <= 1 ? 0 : Math.min(length - 1, Math.floor(context.random() * length));
      if ((context.state.resources[actor.side]?.fire ?? 0) < (skillNumber(battleSkillRow(skillId, rank, actor.awakeFilter), 'consumeVal') ?? cost(rank))) {
        if (id === 572) return { actorId, skillId: '5722', targetRelation: 'ally',
          targetIds: context.getLivingUnits(actor.side).map(u => u.unitId), shape: 'all-allies' };
        if (id === 611 || id === 607) return lineupIntent(actorId, String(id * 10 + 2), [actorId], 'self');
        if (id === 597) {
          const allies = context.getLivingUnits(actor.side).filter(unit => unit.unitKind !== 'summon');
          return { ...lineupIntent(actorId, '5972', [allies[randomIndex(allies.length)]!.unitId], 'single'), targetRelation: 'ally' };
        }
        return lineupIntent(actorId, basic.id, [enemies[0]!.unitId], 'single');
      }
      if (shape === 'single') return lineupIntent(actorId, skillId, [enemies[0]!.unitId], shape);
      const action = lineupIntent(actorId, skillId, enemies.map(unit => unit.unitId), shape);
      if (!spec.focus) return action;
      const selected = spec.focus === 'random' ? enemies[randomIndex(enemies.length)]!
        : enemies.reduce((a, b) => (spec.focus === 'min' ? b.hp < a.hp : b.hp > a.hp) ? b : a);
      return { ...action, selectedTargetId: selected.unitId };
    },
  };
}
