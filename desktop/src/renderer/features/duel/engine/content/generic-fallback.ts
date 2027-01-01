import { installWenren } from './wenren-yixuan';
import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import { createLineupDamageSkill } from './lineup-damage-skill';
import { createWikiStateHero } from './wiki-state-heroes';
import { createWikiAttackHero } from './wiki-attacks';
import { heroSkillsCatalog } from '../../../../../shared/hero-skills-data';
import type { HeroDefinition } from '../core/definitions';
import { createBasicAttackSkill } from './common-skills';
import type { BattleContext } from '../core/types';
import type { ContentRegistry } from './registry';

/** Keeps unsupported roster entries simulatable with a clearly diagnosed generic basic attack. */
export function registerGenericFallbackHeroes(registry: ContentRegistry): void {
  for (const heroId of Object.keys(heroSkillsCatalog.heroes).map(Number).sort((left, right) => left - right)) {
    const hero = registry.getHero(heroId);
    if (hero) {
      // Preserve migrated mechanics when only the automatic selection policy is missing.
      const basic = hero.skills.find(skill => skill.actionKind === 'basic')
        ?? hero.skills.find(skill => skill.id === String(heroSkillsCatalog.heroes[heroId]?.skills[0]?.id));
      if (!hero.policy && basic?.target === 'single' && basic.targetRelation !== 'ally') {
        hero.policy = basicPolicy(basic.id);
        hero.aiCoverage = 'unsupported';
        hero.aiCoverageNotes = ['未配置专属选招策略，使用通用基础攻击策略。'];
      }
      continue;
    }
    const definition = createGenericFallbackHero(registry, heroId);
    if (heroId === 553) installWenren(registry, definition);
    registry.registerHero(definition);
  }
}

function createGenericFallbackHero(registry: ContentRegistry, heroId: number): HeroDefinition {
  // Keep fallback basic actions on the client's stable skill ID so cross-content assists can resolve them.
  const basicId = String(heroSkillsCatalog.heroes[heroId]?.skills[0]?.id ?? `fallback.hero.${heroId}.basic`);
  const basic = fallbackBasic(heroId, basicId);
  if (heroId === 572) registry.registerStatus({ id: 'status.hero.572.smoke-shield', category: 'shield',
    mechanicsCoverage: 'partial', dispellable: true, sealable: false, durationOwner: 'target-turn', refreshPolicy: 'replace' });
  return createWikiAttackHero(heroId, basic) ?? createWikiStateHero(registry, heroId, basic) ?? { id: heroId, skills: [basic], aiCoverage: 'unsupported', mechanicsCoverage: 'unsupported',
    policy: basicPolicy(basicId),
  };
}

function basicPolicy(basicId: string): NonNullable<HeroDefinition['policy']> {
  return (context, unitId) => {
    const actor = context.getUnit(unitId); if (!actor || actor.hp <= 0) return undefined;
    const target = lowestHealthEnemy(context, actor); if (!target) return undefined;
    return { actorId: unitId, skillId: basicId, targetIds: [target.unitId], shape: 'single', targetRelation: 'enemy' };
  };
}

function lowestHealthEnemy(context: BattleContext, actor: NonNullable<ReturnType<BattleContext['getUnit']>>) {
  return context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue')
    .slice().sort((left, right) => left.hp / Math.max(1, left.stats.hp) - right.hp / Math.max(1, right.stats.hp))[0];
}

function fallbackBasic(hero: number, id: string) {
  const ratios = [1,2,3,4,5].map(level => skillNumber(battleSkillRow(id, level), 'addDmg')
    || (hero === 611 ? [1,1.05,1.1,1.15,1.25][level - 1]! : 1));
  const hits = [553,564,569,609].includes(hero) ? 2 : [573,608].includes(hero) ? 3 : 1;
  const basic = hits > 1 || hero === 586
    ? createLineupDamageSkill(id, ratios, { actionKind: 'basic', hits, stat: hero === 586 ? 'defense' : 'attack' })
    : createBasicAttackSkill(id, ratios);
  const execute = basic.execute;
  if ([500,599,607].includes(hero)) basic.execute = (context, intent, params) => {
    const actor = context.getUnit(intent.actorId);
    const effects = [...execute(context, intent, params)];
    if (!actor) return effects;
    const source = { kind: 'skill' as const, id, unitId: actor.unitId };
    if (hero === 599) return effects.map(e => e.type === 'deal-damage' ? { ...e, leechRate: 1 } : e);
    if (hero === 607) effects.push({ type: 'lose-life', targetId: actor.unitId, source, amount: actor.stats.hp * .1 });
    if (hero === 500) {
      const level = actor.skillLevels?.[id] ?? actor.skillLevel;
      effects.push(...execute(context, intent, { ...params, ratio: Number(params.param1 ??
        skillNumber(battleSkillRow(id, level), 'param1') ?? .7) }));
      if (level >= 5) for (const targetId of intent.targetIds)
        effects.push({ type: 'dispel-statuses', source, targetId, filter: 'buff', maxCount: 1 });
    }
    return effects;
  };
  return basic;
}
