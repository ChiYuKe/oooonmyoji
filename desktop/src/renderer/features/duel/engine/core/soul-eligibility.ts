import type { BattleEvent, StatusInstance, UnitState } from './types';
import type { StatusDefinition } from './definitions';

/** Canonical marker used when a unit's equipped soul effects are sealed. */
export const soulSuppressionStatusId = 'core.soul-suppression';

export const soulSuppressionStatusDefinition: StatusDefinition = {
  id: soulSuppressionStatusId,
  mechanicsCoverage: 'verified',
  category: 'control',
  dispellable: true,
  sealable: false,
  durationOwner: 'target-turn',
  refreshPolicy: 'replace',
};

export function suppressesSouls(status: StatusInstance): boolean {
  return status.statusId === soulSuppressionStatusId || status.values?.sealSouls === true;
}

export function soulsEnabled(unit: Pick<UnitState, 'statuses'>): boolean {
  return !unit.statuses.some(suppressesSouls);
}

export function defensiveSoulTriggersAllowed(event: Extract<BattleEvent, { type: 'damage' }>): boolean {
  return !event.suppressSoulTriggers && !event.suppressTargetSoulTriggers;
}

export function isSoulProcTaunted(unit: Pick<UnitState, 'statuses'>): boolean {
  return unit.statuses.some(status => status.values?.controlType === '嘲讽');
}
