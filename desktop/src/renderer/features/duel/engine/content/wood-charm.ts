import type { ContentRegistry } from './registry';
import { defensiveSoulTriggersAllowed, isSoulProcTaunted, soulsEnabled } from '../core/soul-eligibility';

export const woodCharmIds = {
  soul: 'soul:300023',
  triggerStatus: 'status.soul.300023.trigger-limit',
} as const;

/** 木魅按每次攻击记录一次成功扣火，嘲讽时降低概率。 */
export function registerWoodCharm(registry: ContentRegistry): void {
  registry.registerStatus({ id: woodCharmIds.triggerStatus, mechanicsCoverage: 'verified', category: 'other',
    dispellable: false, sealable: false, durationOwner: 'permanent', refreshPolicy: 'replace' });
  registry.registerSoul({
    id: woodCharmIds.soul,
    mechanicsCoverage: 'verified',
    handlers: {
      hit: { priority: 40, handle(context, event) {
        if (event.type !== 'damage' || !defensiveSoulTriggersAllowed(event) || event.amount <= 0
          || event.actionId === undefined || !event.source.unitId) return;
        const attacker = context.getUnit(event.source.unitId);
        const target = context.getUnit(event.targetId);
        if (!attacker || !target || attacker.side === target.side || (context.state.resources[attacker.side]?.fire ?? 0) <= 0) return;
        const marker = attacker.statuses.find(status => status.statusId === woodCharmIds.triggerStatus);
        const scope = event.attackId === undefined ? 'action' : String(event.attackId);
        const triggered = marker?.values?.actionId === event.actionId
          ? String(marker.values.scopes ?? scope).split(',') : [];
        if (triggered.includes(scope)) return;

        const taunted = isSoulProcTaunted(target);
        for (const wearer of context.getLivingUnits(target.side)) {
          if (wearer.soulId !== woodCharmIds.soul || !soulsEnabled(wearer)) continue;
          if (context.random() >= (taunted ? .1 : .25)) continue;
          const source = { kind: 'soul' as const, id: woodCharmIds.soul, unitId: wearer.unitId };
          return [
            { type: 'change-resource' as const, source, side: attacker.side, resourceId: 'fire', amount: -1, parentEventId: event.eventId },
            { type: 'add-status' as const, source, targetId: attacker.unitId, parentEventId: event.eventId,
              instance: { instanceId: `${woodCharmIds.triggerStatus}:${attacker.unitId}:${event.actionId}`,
                statusId: woodCharmIds.triggerStatus,
                source: { kind: 'system' as const, id: woodCharmIds.triggerStatus, unitId: attacker.unitId },
                stacks: 1, duration: { kind: 'permanent' as const },
                values: { actionId: event.actionId, scopes: [...triggered, scope].join(',') } } },
          ];
        }
      } },
      'turn-end': { priority: 40, handle(_context, event) {
        if (event.type !== 'turn-ended') return;
        return [{ type: 'remove-statuses', source: { kind: 'system', id: 'wood-charm.action-cleanup' },
          targetId: event.unitId, statusIds: [woodCharmIds.triggerStatus], reason: 'consumed', parentEventId: event.eventId }];
      } },
    },
  });
}
