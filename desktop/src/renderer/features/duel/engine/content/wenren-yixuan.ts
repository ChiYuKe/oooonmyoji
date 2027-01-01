import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { EffectCommand, UnitState } from '../core/types';
import { passivesEnabled } from '../core/passive-eligibility';
import { createLineupDamageSkill } from './lineup-damage-skill';
import type { ContentRegistry } from './registry';

const fire = 'status.hero.553.fire';
const transformed = 'status.hero.553.transformed';
const rank = (u: UnitState) => u.skillLevels?.['5532'] ?? u.skillLevel;
const stacks = (u: UnitState) => u.statuses.find(s => s.statusId === fire)?.stacks ?? 0;
const active = (u: UnitState) => u.statuses.some(s => s.statusId === transformed);
function gain(u: UnitState, amount: number): EffectCommand[] {
  if (active(u) || !passivesEnabled(u)) return [];
  const targetId = u.unitId;
  const source = { kind: 'skill' as const, id: '5532', unitId: targetId };
  const before = stacks(u);
  const after = Math.min(25,before + amount);
  const bonus = Math.min(4,rank(u)+1) / 100;
  const commands: EffectCommand[] = [{ type: 'add-status', source, targetId, instance: {
    statusId: fire, instanceId: fire + ':' + targetId, source, stacks: after, duration: { kind: 'permanent' },
    modifiers: (['attack','defense'] as const).map(stat => ({ stat, operation: 'percent', amount: bonus, perStack: true })),
  } }];
  const steps = Math.floor(after / 5) - Math.floor(before / 5);
  if (steps) commands.push({ type: 'change-action-gauge', source, targetId, amount: 20 * steps });
  if (after === 25) commands.push(
    { type: 'dispel-statuses', source, targetId, filter: 'debuff-or-control' },
    { type: 'restore-health', source, targetId, amount: u.stats.hp * .8 },
    { type: 'change-action-gauge', source, targetId, amount: 100 },
    { type: 'add-status', source, targetId, instance: {
      statusId: transformed, instanceId: transformed + ':' + targetId, source, stacks: 1, duration: { kind: 'permanent' },
    } });
  return commands;
}

export function installWenren(registry: ContentRegistry, hero: HeroDefinition) {
  for (const id of [fire,transformed]) registry.registerStatus({ id, category: 'mark', dispellable: false,
    mechanicsCoverage: 'partial', sealable: false, durationOwner: 'permanent', refreshPolicy: 'replace' });
  hero.requiresOwnerInRoster = true;
  const policy = hero.policy!;
  hero.policy = (c,id) => {
    const u = c.getUnit(id);
    const pick = policy(c,id);
    if (!u || !pick || !active(u)) return pick;
    return { ...pick, skillId: pick.skillId === '5533' ? '5536' : '5534' };
  };
  function upgraded(ultimate: boolean): SkillDefinition {
    const id = ultimate ? '5536' : '5534';
    const base = createLineupDamageSkill(id,[1],{ actionKind: ultimate ? 'skill' : 'basic',
      target: ultimate ? 'all-enemies' : 'single', cost: ultimate ? 3 : 0 });
    return { ...base, canUse: (_,u) => active(u), execute(c,intent) {
      const u = c.getUnit(intent.actorId);
      if (!u) return [];
      const level = u.skillLevels?.[ultimate ? '5533' : '5531'] ?? u.skillLevel;
      const row = battleSkillRow(id,level);
      const ratio = skillNumber(row,'addDmg') ?? 1;
      const effects = [...base.execute(c,intent,{ hits: ultimate ? 2 : 1, ratio })];
      if (ultimate && intent.targetIds.length) for (let i=0;i<3;i++) {
        const t = intent.targetIds[Math.floor(c.random() * intent.targetIds.length)] ?? intent.targetIds[0]!;
        effects.push(...base.execute(c,{ ...intent, targetIds: [t] },{ ratio: skillNumber(row,'param1') ?? 1 }));
      }
      return effects;
    } };
  }
  for (const skill of hero.skills) {
    const allowed=skill.canUse;
    skill.canUse=(state,u)=>!active(u) && (!allowed || allowed(state,u));
  }
  hero.skills = [...hero.skills, upgraded(false), upgraded(true)];
  hero.handlers = { hit: { priority: 39, handle(c,e) {
    if (e.type !== 'damage' || e.amount <= 0) return;
    const a = e.source.unitId && c.getUnit(e.source.unitId);
    const t = c.getUnit(e.targetId);
    const effects: EffectCommand[] = [];
    if (a && a.heroId === 553 && a.hp > 0 && !e.suppressSourcePassiveTriggers) effects.push(...gain(a,1));
    if (t?.heroId === 553 && t.hp > 0 && rank(t) >= 4 && !e.suppressTargetPassiveTriggers) effects.push(...gain(t,1));
    return effects;
  } } };
  hero.interceptIncomingDamage = (_,__,u,n) => {
    if (u.heroId !== 553 || rank(u) < 5 || active(u) || !passivesEnabled(u) || n < u.hp + u.shield) return;
    return { amount: 0, effects: gain(u,25) };
  };
}
