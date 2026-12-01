import type { SoulDefinition } from '../core/definitions';
import type { BattleContext, BattleEvent, EffectCommand, UnitState } from '../core/types';
import { soulsEnabled } from '../core/soul-eligibility';
import type { ContentRegistry } from './registry';
import { reactionBasicIntent } from './common-skills';

export const echoingInsectIds = { soul: 'soul:300088' } as const;

/** 应声虫：友方普通攻击后，携带者有20%概率使用普攻协战。 */
export function registerEchoingInsect(registry: ContentRegistry): void {
  registry.registerSoul({
    id: echoingInsectIds.soul,
    mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['友方主动普攻后有20%概率使用佩戴者实际普攻协战；协战和反击不会再触发应声虫连锁。特殊普攻及协战期间的御魂联动仍需客户端核对。'],
    handlers: { 'action-end': { priority: 45, handle(context, event) { return echoAfterAllyBasic(registry, context, event); } } },
  });
}

function echoAfterAllyBasic(registry: ContentRegistry, context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'action-ended' || event.actionKind !== 'basic' || !event.soulTriggersAllowed
    || (event.scheduling !== undefined && event.scheduling !== 'extra-turn') || !event.intent) return;
  const attacker = context.getUnit(event.intent.actorId);
  if (!attacker || attacker.hp <= 0) return;
  const targets = event.intent.targetIds.map(id => context.getUnit(id))
    .filter((target): target is UnitState => Boolean(target && target.hp > 0 && target.side !== attacker.side));
  if (targets.length === 0) return;
  const target = targets[0]!;
  const commands: EffectCommand[] = [];
  for (const wearer of context.getLivingUnits(attacker.side).filter(unit => unit.soulId === echoingInsectIds.soul
    && unit.unitId !== attacker.unitId && soulsEnabled(unit))) {
    const intent = reactionBasicIntent(registry, context, wearer, target);
    if (!intent || context.random() >= .2) continue;
    const source = { kind: 'soul' as const, id: echoingInsectIds.soul, unitId: wearer.unitId };
    commands.push({ type: 'schedule-action', source, intent, scheduling: 'assist', freeCast: true, parentEventId: event.eventId });
  }
  return commands;
}
