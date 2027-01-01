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
  return !unit.statuses.some(s => suppressesSouls(s) || s.values?.timeStopped === true);
}

export function defensiveSoulTriggersAllowed(event: Extract<BattleEvent, { type: 'damage' }>): boolean {
  return !event.suppressSoulTriggers && !event.suppressTargetSoulTriggers;
}

export function isSoulProcTaunted(unit: Pick<UnitState, 'statuses'>): boolean {
  return unit.statuses.some(status => status.values?.controlType === '嘲讽');
}

/** A four-piece effect on loan never changes the original equipment or panel. */
export function borrowedSoul(unit: UnitState, state?: Pick<import('./types').BattleState,'units'>): string | undefined {
  const link = unit.statuses.find(s=>typeof s.values?.borrowedSoul === 'string');
  const id = link?.values?.borrowedSoul;
  // Removal events may still be queued when the next hit resolves.
  if (state && link) {
    const donor = link.source.unitId && state.units[link.source.unitId];
    if (!donor || donor.hp<=0 || donor.side!==unit.side || donor.soulId!==id ||
        !donor.statuses.some(s=>s.values?.loanRecipient===unit.unitId && s.values.sealSouls===true)) return undefined;
  }
  return typeof id==='string' && id!==unit.soulId && soulsEnabled(unit) ? id : undefined;
}

export function soulRuleState(state: import('./types').BattleState,id: string): import('./types').BattleState {
  const recipients=Object.values(state.units).filter(u=>borrowedSoul(u,state)===id);
  if (!recipients.length) return state;
  const units={...state.units};
  for (const u of recipients) units[u.unitId]={...u,soulId:id};
  return {...state,units};
}

export function soulRuleContext(c: import('./types').BattleContext,id: string): import('./types').BattleContext {
  const state=soulRuleState(c.state,id);
  if (state===c.state) return c;
  const units=state.units;
  return {...c,state,getUnit:k=>units[k],
    getLivingUnits:side=>c.getLivingUnits(side).map(u=>units[u.unitId]!)};
}
