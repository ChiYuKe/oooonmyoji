import { borrowedSoul } from './soul-eligibility';
import { applyEffectCommands, type CriticalDamageModifier, type DamageInterceptor, type DamageModifier, type HealingModifier } from './effects';
import { createBattleContext } from './context';
import type { EventDispatcher } from './event-dispatcher';
import type { BattleEvent, BattleState, EffectCommand } from './types';
import type { StatusDefinition } from './definitions';
import { TriggerBudget, type TriggerBudgetDiagnostic } from './trigger-budget';
import { removeStatusesOnDeath } from './status-lifecycle';

export interface SettlementResult {
  state: BattleState;
  events: readonly BattleEvent[];
  triggerBudget?: TriggerBudgetDiagnostic;
}

export function settleEvents(
  initialState: BattleState,
  initialEvents: readonly BattleEvent[],
  dispatcher: EventDispatcher,
  random: () => number,
  budget = new TriggerBudget(),
  resolveStatus?: (statusId: string) => StatusDefinition | undefined,
  modifyDamage?: DamageModifier,
  interceptDamage?: DamageInterceptor,
  modifyHealing?: HealingModifier,
  modifyCriticalDamage?: CriticalDamageModifier,
): SettlementResult {
  let state = initialState;
  const queue = [...initialEvents];
  const events: BattleEvent[] = [];
  let queueIndex = 0;
  while (queueIndex < queue.length) {
    const event = queue[queueIndex++];
    if (!event) continue;
    // Damage callbacks have already run. Keep this snapshot for death passives that need
    // stacks/seals, and do not erase statuses newly created by a defeat callback.
    const dyingStatuses = event.type === 'unit-defeated' ? state.units[event.unitId]?.statuses : undefined;
    if (event.type === 'unit-defeated' && state.units[event.unitId]?.deathCleanupPending) {
      const unit = state.units[event.unitId]!;
      state = { ...state, units: { ...state.units,
        [event.unitId]: { ...unit, deathCleanupSnapshot: dyingStatuses } } };
    }
    events.push(event);
    for (const handler of dispatcher.handlersFor(event.phase)) {
      if (event.type === 'damage' && event.suppressSoulTriggers && handler.id.startsWith('soul:')) continue;
      if (event.type === 'damage' && event.suppressTargetSoulTriggers && !handler.soulHitRole && handler.id.startsWith('soul:')) {
        const target = state.units[event.targetId];
        if (target && [target.soulId, borrowedSoul(target,state)].some(id => id && handler.id.startsWith('soul:' + id + ':'))) continue;
      }
      if ('suppressTargetPassiveTriggers' in event && event.suppressTargetPassiveTriggers && handler.id.startsWith('hero:')) {
        const targetHeroIds = event.type === 'damage'
          ? [state.units[event.targetId]?.heroId]
          : event.type === 'life-lost'
            ? [state.units[event.targetId]?.heroId]
          : event.type === 'attack-ended'
            ? (event.targetHealthChanges ?? []).map(change => state.units[change.targetId]?.heroId)
            : [];
        const observesCrit = handler.observesEnemyCritical && event.type === 'damage' && event.isCritical
          && event.damageKind === 'indirect' && event.source.unitId
          && state.units[event.source.unitId]?.side !== state.units[event.targetId]?.side;
        if (!observesCrit && targetHeroIds.some(heroId => heroId !== undefined && handler.id.startsWith(`hero:${heroId}:`))) continue;
      }
        if ('suppressSourcePassiveTriggers' in event && event.suppressSourcePassiveTriggers && handler.id.startsWith('hero:')) {
          const sourceHeroId = event.source.unitId ? state.units[event.source.unitId]?.heroId : undefined;
          if (sourceHeroId !== undefined && handler.id.startsWith(`hero:${sourceHeroId}:`)) continue;
        }
      const scope = event.attackId !== undefined ? 'attack' : event.actionId !== undefined ? 'action' : 'round';
      const scopeId = scope === 'attack' ? String(event.attackId)
        : scope === 'action' ? String(event.actionId) : String(state.counters.round);
      const limit = budget.consume(scope, scopeId, handler.id);
      if (limit.exceeded) return { state, events, triggerBudget: limit };
      const context = createBattleContext(state, random, statusId => resolveStatus?.(statusId)?.category,
        statusId => resolveStatus?.(statusId)?.dispellable === true,
        unitId => Boolean(state.units[unitId]?.statuses.some(status => resolveStatus?.(status.statusId)?.preventsAction)), modifyDamage);
      const returned = handler.handle(context, event) ?? [];
      const commands: EffectCommand[] = [...context.drainCommands(), ...returned].map(command => ({
        ...command,
        parentEventId: command.parentEventId ?? event.eventId,
      }));
      if (commands.length === 0) continue;
      // Turn-start reactions run before executeAction advances the counter. Propagate
      // the new action through descendants without inheriting the previous hit.
      const beforeAction = event.actionId !== undefined && event.actionId > state.counters.action;
      const previousAttack = state.activeAttackId ?? state.counters.attack;
      const resolution = applyEffectCommands(state, commands, 'effect-resolution', `${event.eventId}-${handler.id}`,
        resolveStatus, modifyDamage, interceptDamage, modifyHealing, modifyCriticalDamage, random);
      state = resolution.state;
      queue.push(...resolution.events.map(child => ({ ...child,
        ...(event.actionId !== undefined && (beforeAction || child.actionId === undefined) ? { actionId: event.actionId } : {}),
        ...(beforeAction && child.attackId === previousAttack
          ? {attackId:event.attackId,hitIndex:event.hitIndex} : {}),
        ...(event.attackId !== undefined && child.attackId === undefined ? { attackId: event.attackId } : {}),
      })));
    }
    if (event.type === 'unit-defeated') {
      const cleanup = removeStatusesOnDeath(state, event.unitId, resolveStatus,
        `${event.eventId}-death-cleanup`, event.eventId, dyingStatuses);
      state = cleanup.state;
      queue.push(...cleanup.events.map(child => ({ ...child,
        ...(event.actionId !== undefined ? { actionId: event.actionId } : {}),
        ...(event.attackId !== undefined ? { attackId: event.attackId } : {}),
      })));
    }
  }
  return { state, events };
}
