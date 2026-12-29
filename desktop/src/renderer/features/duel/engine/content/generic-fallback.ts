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
    registry.registerHero(createGenericFallbackHero(heroId));
  }
}

function createGenericFallbackHero(heroId: number): HeroDefinition {
  // Keep fallback basic actions on the client's stable skill ID so cross-content assists can resolve them.
  const basicId = String(heroSkillsCatalog.heroes[heroId]?.skills[0]?.id ?? `fallback.hero.${heroId}.basic`);
  return { id: heroId, skills: [createBasicAttackSkill(basicId, [1])], aiCoverage: 'unsupported', mechanicsCoverage: 'unsupported',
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
