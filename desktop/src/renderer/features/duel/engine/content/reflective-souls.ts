import type { ContentRegistry } from './registry';
import type { SourceRef } from '../core/types';
import { defensiveSoulTriggersAllowed, isSoulProcTaunted, soulsEnabled } from '../core/soul-eligibility';
import { reactionBasicIntent } from './common-skills';

export const reflectiveSoulIds = { mirrorLady: 'soul:300014', scar: 'soul:300018' } as const;

/** 受击反伤和普攻反击分别使用失血命令和引擎反击队列。 */
export function registerReflectiveSouls(registry: ContentRegistry): void {
  registry.registerSoul({ id: reflectiveSoulIds.mirrorLady, mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['已实现受伤反弹与嘲讽降率。反伤是否基于护盾前伤害及额外生命的处理仍需客户端核对。'],
    handlers: {
      hit: { priority: 170, handle(context, event) {
        if (event.type !== 'damage' || !defensiveSoulTriggersAllowed(event) || event.amount <= 0 || !event.source.unitId) return;
        const attacker = context.getUnit(event.source.unitId);
        const wearer = context.getUnit(event.targetId);
        if (!attacker || attacker.hp <= 0 || !wearer || attacker.unitId === wearer.unitId
          || wearer.soulId !== reflectiveSoulIds.mirrorLady || !soulsEnabled(wearer)) return;
        if (context.random() >= (isSoulProcTaunted(wearer) ? .12 : .3)) return;
        const source: SourceRef = { kind: 'soul', id: reflectiveSoulIds.mirrorLady, unitId: wearer.unitId };
        return [{ type: 'lose-life', source, targetId: attacker.unitId, amount: Math.min(attacker.hp, event.amount),
          parentEventId: event.eventId }];
      } },
  } });

  registry.registerSoul({ id: reflectiveSoulIds.scar, mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['从真实受伤事件按35%安排佩戴者普攻反击，被嘲讽时改为14%。反击链和特殊伤害来源待客户端核对。'],
    handlers: {
      hit: { priority: 175, handle(context, event) {
        if (event.type !== 'damage' || !defensiveSoulTriggersAllowed(event) || event.amount <= 0 || !event.source.unitId) return;
        const attacker = context.getUnit(event.source.unitId);
        const wearer = context.getUnit(event.targetId);
        if (!attacker || attacker.hp <= 0 || !wearer || wearer.hp <= 0 || wearer.soulId !== reflectiveSoulIds.scar
          || attacker.side === wearer.side || !soulsEnabled(wearer)) return;
        const intent = reactionBasicIntent(registry, context, wearer, attacker);
        if (!intent || context.random() >= (isSoulProcTaunted(wearer) ? .14 : .35)) return;
        const source: SourceRef = { kind: 'soul', id: reflectiveSoulIds.scar, unitId: wearer.unitId };
        return [{ type: 'schedule-action', source, intent, scheduling: 'counter', freeCast: true, parentEventId: event.eventId }];
      } },
  } });
}
