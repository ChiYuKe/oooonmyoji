import type { ContentRegistry } from './registry';
import { soulSuppressionStatusId, soulsEnabled, suppressesSouls } from '../core/soul-eligibility';
import { isUnitBanished, type BattleContext, type BattleEvent, type EffectCommand, type SourceRef, type StatusInstance, type UnitState } from '../core/types';

export const oilChildIds = {
  soul: 'soul:300057',
  spiritOrigin: 'status.soul.300057.spirit-origin',
  defenseAura: 'status.soul.300057.defense-aura',
} as const;

/** 油赤子的唯一效果：开战获得2层灵元，为全体友方提供防御，并在鬼火不足时替代技能鬼火。 */
export function registerOilChild(registry: ContentRegistry): void {
  registry.registerStatus({ id: oilChildIds.spiritOrigin, mechanicsCoverage: 'partial', category: 'other',
    dispellable: false, sealable: false, durationOwner: 'permanent', refreshPolicy: 'replace', maxStacks: 2,
    mechanicsCoverageNotes: ['客户端御魂表记载灵元为油赤子的唯一资源；额外施加的驱散规则尚未逐帧核实'] });
  registry.registerStatus({ id: oilChildIds.defenseAura, mechanicsCoverage: 'partial', category: 'buff',
    dispellable: true, sealable: false, durationOwner: 'permanent', refreshPolicy: 'replace', maxStacks: 2,
    mechanicsCoverageNotes: ['每层灵元为友方全体提供8%防御；状态的实际驱散属性尚未逐帧核实'], });
  registry.registerSoul({
    id: oilChildIds.soul,
    mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['开战获得2层灵元，每层为友方提供8%防御并可抵扣1点缺少的鬼火。封印期间暂停现存灵元提供的防御，解封按剩余层数恢复；来源阵亡后清除其防御。封印、驱散与持有者更替仍需客户端核对。'],
    initialize(context, unitId) {
      const wearer = context.getUnit(unitId);
      if (!wearer || wearer.hp <= 0 || wearer.soulId !== oilChildIds.soul || !soulsEnabled(wearer)) return [];
      const carrier = context.getLivingUnits(wearer.side).find(unit => unit.soulId === oilChildIds.soul && soulsEnabled(unit));
      if (carrier?.unitId !== wearer.unitId) return [];
      const source = soulSource(wearer.unitId);
      const resource: StatusInstance = { instanceId: `${oilChildIds.spiritOrigin}:${wearer.unitId}`,
        statusId: oilChildIds.spiritOrigin, source, stacks: 2, duration: { kind: 'permanent' } };
      return [{ type: 'add-status', source, targetId: wearer.unitId, instance: resource },
        ...context.getLivingUnits(wearer.side).map(ally => auraCommand(ally.unitId, wearer.unitId, 2))];
    },
    handlers: {
      'effect-resolution': { priority: 20, handle(context, event) {
        if (event.type !== 'unit-summoned' && event.type !== 'unit-revived') return syncOilChildDefense(context, event);
        const target = context.getUnit(event.unitId);
        if (!target || target.hp <= 0) return;
        const carrier = context.getLivingUnits(target.side).find(unit => activeSpiritLayers(unit) > 0);
        if (!carrier) return;
        const stacks = activeSpiritLayers(carrier);
        return [auraCommand(target.unitId, carrier.unitId, stacks, event.eventId)];
      } },
      'status-expiration': { priority: 20, handle: syncOilChildDefense },
    },
    resolveActionAdjustment(state, actor, skill) {
      if (actor.hp <= 0 || skill.actionKind !== 'skill') return undefined;
      const carrier = [actor, ...state.sides[actor.side].map(unitId => state.units[unitId])
        .filter((unit): unit is NonNullable<typeof unit> => Boolean(unit && unit.unitId !== actor.unitId && unit.hp > 0))]
        .find(unit => activeSpiritLayers(unit) > 0);
      if (!carrier) return undefined;
      return { resourceCostSubstitutions: [{ resourceId: 'fire', statusId: oilChildIds.spiritOrigin,
        sourceUnitId: carrier.unitId, whenInsufficient: true, linkedStatusId: oilChildIds.defenseAura }] };
    },
  });
}

function activeSpiritLayers(carrier: UnitState): number {
  if (carrier.hp <= 0 || carrier.soulId !== oilChildIds.soul || isUnitBanished(carrier) || !soulsEnabled(carrier)) return 0;
  return carrier.statuses.find(status => status.statusId === oilChildIds.spiritOrigin
    && status.source.id === oilChildIds.soul && status.source.unitId === carrier.unitId)?.stacks ?? 0;
}

function syncOilChildDefense(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type === 'status-added') {
    if (!suppressesSouls(event.instance)) return;
  } else if (event.type === 'status-removed') {
    if (event.statusId !== soulSuppressionStatusId && event.removedValues?.sealSouls !== true
      && event.statusId !== oilChildIds.spiritOrigin) return;
  } else return;
  const carrier = context.getUnit(event.targetId);
  if (!carrier || carrier.soulId !== oilChildIds.soul) return;
  const stacks = activeSpiritLayers(carrier);
  const source = soulSource(carrier.unitId);
  const commands: EffectCommand[] = [];
  for (const unitId of context.state.sides[carrier.side]) {
    const ally = context.getUnit(unitId);
    const aura = ally?.statuses.find(status => status.statusId === oilChildIds.defenseAura
      && status.source.id === source.id && status.source.unitId === carrier.unitId);
    if (stacks <= 0 && aura) commands.push({ type: 'remove-status-instances', source, targetId: unitId,
      instanceIds: [aura.instanceId], parentEventId: event.eventId });
    else if (stacks > 0 && ally && ally.hp > 0 && aura?.stacks !== stacks)
      commands.push(auraCommand(unitId, carrier.unitId, stacks, event.eventId));
  }
  return commands;
}

function auraCommand(targetId: string, carrierId: string, stacks: number, parentEventId?: string) {
  const source = soulSource(carrierId);
  const instance: StatusInstance = { instanceId: `${oilChildIds.defenseAura}:${carrierId}:${targetId}`,
    statusId: oilChildIds.defenseAura, source, stacks, duration: { kind: 'permanent' },
    modifiers: [{ stat: 'defense', operation: 'percent', amount: .08, perStack: true }] };
  return { type: 'add-status' as const, source, targetId, instance, ...(parentEventId ? { parentEventId } : {}) };
}

function soulSource(unitId: string): SourceRef {
  return { kind: 'soul', id: oilChildIds.soul, unitId };
}
