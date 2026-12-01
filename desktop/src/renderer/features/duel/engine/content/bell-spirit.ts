import type { ContentRegistry } from './registry';
import { soulsEnabled } from '../core/soul-eligibility';
import { attemptControl } from '../mechanics/control';

export const bellSpiritIds = {
  soul: 'soul:300015',
  stun: 'status.soul.300015.stun',
} as const;

/** 钟灵's trigger is migrated; its stun aftermath remains partial with other content interactions. */
export function registerBellSpirit(registry: ContentRegistry): void {
  registry.registerStatus({ id: bellSpiritIds.stun, mechanicsCoverage: 'partial', category: 'control',
    dispellable: true, sealable: false, durationOwner: 'target-turn', refreshPolicy: 'replace', preventsAction: true });
  registry.registerSoul({
    id: bellSpiritIds.soul,
    mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['按存活敌方是否已有眩晕选择10%或20%基础概率。特殊伤害来源与控制免疫的客户端触发顺序仍需核对。'],
    handlers: {
      hit: { priority: 46, soulHitRole: 'source', handle(context, event) {
        if (event.type !== 'damage' || event.amount <= 0 || !event.source.unitId) return;
        const attacker = context.getUnit(event.source.unitId);
        const target = context.getUnit(event.targetId);
        if (!attacker || attacker.soulId !== bellSpiritIds.soul || !soulsEnabled(attacker) || !target || target.hp <= 0) return;
        const alreadyStunned = context.getLivingUnits(target.side).some(unit =>
          unit.statuses.some(status => status.values?.controlType === '眩晕'));
        const baseChance = alreadyStunned ? .1 : .2;
        const source = { kind: 'soul' as const, id: bellSpiritIds.soul, unitId: attacker.unitId };
        const command = attemptControl(context, { attemptId: `${bellSpiritIds.stun}:${event.eventId}`, source,
          targetId: target.unitId, statusId: bellSpiritIds.stun, controlType: '眩晕', baseChance,
          duration: { kind: 'count', remaining: 1, owner: 'target-turn' }, parentEventId: event.eventId,
          scopeId: `bell-spirit:${event.eventId}` });
        return command ? [command] : undefined;
      } },
    },
  });
}
