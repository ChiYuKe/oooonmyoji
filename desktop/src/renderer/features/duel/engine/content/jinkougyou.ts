import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { ActionIntent, BattleContext, BattleEvent, BattleState, UnitState, EffectCommand, SourceRef, StatusInstance } from '../core/types';
import { attemptDebuff } from '../mechanics/control';
import { effectiveDefenseIgnore, effectiveStats } from '../mechanics/stats';
import { passivesEnabled } from '../core/passive-eligibility';
import type { ContentRegistry } from './registry';

export const jinkougyouIds = {
  hero: 391, basic: '3911', fieldSkill: '3912', wishSkill: '3913', unique: 'status.hero.391.unique',
  fragranceField: 'status.hero.391.fragrance-field', heartFragrance: 'status.hero.391.heart-fragrance',
  soulBinder: 'status.hero.391.soul-binder', trance: 'status.hero.391.trance', defenseRuin: 'status.hero.391.defense-ruin',
} as const;

const basicRatios = [1, 1.05, 1.1, 1.15, 1.25] as const;
const wishRatios = [.8, .85, .9, .95, 1] as const;
function soulBinderModifiers(skillLevel: number): NonNullable<StatusInstance['modifiers']> {
  return [{ stat: 'defense', operation: 'percent', amount: skillLevel >= 3 ? -.1 : -.05, perStack: true }];
}

export function registerJinkougyou(registry: ContentRegistry): void {
  registry.registerStatus({ id: jinkougyouIds.unique, mechanicsCoverage: 'partial', category: 'other', dispellable: false,
    sealable: false, durationOwner: 'permanent', refreshPolicy: 'keep' });
  registry.registerStatus({ id: jinkougyouIds.fragranceField, mechanicsCoverage: 'partial', category: 'other', dispellable: false,
    // 3912四级减耗已体现在该技能consumeVal=2中；不能再给3913的3火费用减1。
    // 14点场五级菩提愿+海月火玉实机消耗4火。
    sealable: false, durationOwner: 'source-turn', refreshPolicy: 'replace' });
  registry.registerStatus({ id: jinkougyouIds.heartFragrance, mechanicsCoverage: 'partial', category: 'mark', dispellable: false,
    sealable: false, durationOwner: 'permanent', refreshPolicy: 'add-stack', maxStacks: 5 });
  registry.registerStatus({ id: jinkougyouIds.soulBinder, mechanicsCoverage: 'partial', category: 'debuff', dispellable: false,
    sealable: true, durationOwner: 'permanent', refreshPolicy: 'add-stack', stackScope: 'source-unit', maxStacks: 3,
    // 客户端 `[3913, 1]`（另有 `[3915, 1]`/`[3917, 1]` 同族）「缚魂香」：`indirectDmgType = 1`，
    // 家族行写「每次获得时…可叠加5层，累计3层时转化为失神」⇒ 层数贡献 = stacks（本状态上限 3）。
    indirectDamageLevel: 1 });
  registry.registerStatus({ id: jinkougyouIds.trance, mechanicsCoverage: 'partial', category: 'debuff', dispellable: false,
    sealable: true, durationOwner: 'permanent', refreshPolicy: 'replace', preventsAction: true,
    // 客户端 `[3914, 1]`「失神」：`indirectDmgType = 1` ⇒ 同样计入携带者的间接伤害层数。只有 lv1 + replace。
    indirectDamageLevel: 1 });
  registry.registerStatus({ id: jinkougyouIds.defenseRuin, mechanicsCoverage: 'partial', category: 'debuff', dispellable: false,
    sealable: false, durationOwner: 'permanent', refreshPolicy: 'add-stack', maxStacks: 5 });
  registry.registerHero(createJinkougyouDefinition());
}

export function createJinkougyouDefinition(): HeroDefinition {
  const basic: SkillDefinition = { id: jinkougyouIds.basic, actionKind: 'basic', target: 'single', targetRelation: 'enemy',
    levels: basicRatios.map(ratio => ({ ratio })), execute(context, intent, params) {
      return directHit(context, intent.actorId, intent.targetIds[0] ?? '', jinkougyouIds.basic, Number(params.ratio ?? 1));
    } };
  const field: SkillDefinition = { id: jinkougyouIds.fieldSkill, resourceCostsByLevel: [3, 3, 3, 2, 2].map(amount => ({ resourceId: 'fire', amount })),
    target: 'self', targetRelation: 'ally', levels: [1, 2, 3, 4, 5].map(level => ({ turns: level >= 2 ? 4 : 3, level })),
    execute(context, intent, params) {
      const actor = context.getUnit(intent.actorId); if (!actor) return [];
      if (!hasUnique(actor)) return [];
      const source = jinkouSource(jinkougyouIds.fieldSkill, actor.unitId);
      return [{ type: 'add-status', source, targetId: actor.unitId, instance: makeStatus(jinkougyouIds.fragranceField,
        actor.unitId, source, { kind: 'count', remaining: Number(params.turns ?? 3), owner: 'source-turn' },
        { skillLevel: Number(params.level ?? actor.skillLevel) }) }];
    } };
  const wish: SkillDefinition = { id: jinkougyouIds.wishSkill, resourceCost: { resourceId: 'fire', amount: 3 },
    target: 'all-enemies', targetRelation: 'enemy', levels: wishRatios.map((ratio, index) => ({ ratio, level: index + 1 })), execute(context, intent, params) {
      const actor = context.getUnit(intent.actorId); const stats = actor && context.getEffectiveStats(actor.unitId);
      if (!actor || !stats) return [];
      const wishRank = skillRank(actor, jinkougyouIds.wishSkill);
      const source = jinkouSource(jinkougyouIds.wishSkill, actor.unitId);
      const missingEnemies = Math.max(0, Math.min(5, context.state.sides[actor.side === 'blue' ? 'red' : 'blue'].length
        - context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue').length));
      const ratio = Number(params.ratio ?? .8) * (wishRank >= 5 ? 1 + .12 * missingEnemies : 1);
      const commands: EffectCommand[] = [];
      const currentField = fieldStatus(actor);
      if (currentField && wishRank >= 2) commands.push({ type: 'add-status', source, targetId: actor.unitId,
        instance: { ...currentField, duration: { kind: 'count', remaining: currentField.duration.kind === 'count'
          ? currentField.duration.remaining + 1 : 4, owner: 'source-turn' } } });
      for (const targetId of intent.targetIds) {
        const target = context.getUnit(targetId); if (!target || target.hp <= 0 || target.side === actor.side) continue;
        commands.push(fragranceDamage(context,actor,target,source,ratio,true));
        if (currentField && target.unitKind !== 'summon') commands.push(...attemptDebuff(context, { source, targetId: target.unitId, statusId: jinkougyouIds.soulBinder,
          baseChance: target.unitKind === 'monster' ? 1 : .4, duration: { kind: 'permanent' } }));
      }
      return commands;
    } };

  return { id: jinkougyouIds.hero, skills: [basic, field, wish], aiCoverage: 'verified',
    aiCoverageNotes: ['已按社区式神AI条目实现并用回归验证：未开启明香境时优先2技能，场地存在且鬼火足够时使用3技能；普攻优先选择生命比例低于20%或带有失神的敌人，否则按客户端自动目标函数从可选敌人中随机选择。'],
    mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['心香每次只新增一层，第五次友方回合末消耗并爆发；技能等级按各技能独立读取；二级明香境基础持续4回合，二级菩提愿额外延长1回合；3912四/五级技能自身费用为2火，3913菩提愿仍为3火；不把明香境旧等级描述作为全局减耗；缚魂香跨技能合层，三级明香境起每层降防由5%提升为10%，每次成功挂香永久降低基础防御，最多五层；每三层缚魂香转化为失神，降防保留；明香境内菩提愿对怪物必中缚魂香；封印时已存在明香境仍控制AI选招，攻击被动挂香停止，主动施加的第三层缚魂香仍触发状态转换；特殊目标及客户端封印结算窗口仍待实机核验'],
    initialize(context, unitId) {
      const actor = context.getUnit(unitId); if (!actor) return [];
      const sameSide = context.state.sides[actor.side].map(id => context.getUnit(id)).filter(unit => unit?.heroId === jinkougyouIds.hero);
      if (sameSide[0]?.unitId !== unitId) return [];
      const source = jinkouSource(jinkougyouIds.fieldSkill, actor.unitId);
      const commands: EffectCommand[] = [{ type: 'add-status', source, targetId: actor.unitId,
        instance: makeStatus(jinkougyouIds.unique, actor.unitId, source, { kind: 'permanent' }) }];
      const fieldRank = skillRank(actor, jinkougyouIds.fieldSkill);
      if (fieldRank >= 5) commands.push({ type: 'add-status', source, targetId: actor.unitId,
        instance: makeStatus(jinkougyouIds.fragranceField, actor.unitId, source, { kind: 'count', remaining: 3, owner: 'source-turn' },
          { skillLevel: fieldRank }) });
      return commands;
    },
    modifyOutgoingDamage(attacker, target, amount, _kind, state) {
      if (attacker.heroId !== jinkougyouIds.hero || !hasUnique(attacker) || !passivesEnabled(attacker) || !fieldStatus(attacker)) return amount;
      return amount * defenseGapMultiplier(attacker, target, state);
    },
    policy(context, unitId) {
      const actor = context.getUnit(unitId); if (!actor || actor.hp <= 0) return undefined;
      const enemies = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue'); if (!enemies.length) return undefined;
      const fire = context.state.resources[actor.side]?.fire ?? 0;
      const fieldRank = skillRank(actor, jinkougyouIds.fieldSkill);
      const activeField = hasUnique(actor) && Boolean(fieldStatus(actor));
      if (hasUnique(actor) && !activeField && fire >= (fieldRank >= 4 ? 2 : 3))
        return intent(unitId, jinkougyouIds.fieldSkill, [unitId], 'self', 'ally');
      const wishCost = 3;
      if (activeField && fire >= wishCost) return intent(unitId, jinkougyouIds.wishSkill, enemies.map(enemy => enemy.unitId), 'all-enemies', 'enemy');
      const preferred = enemies.filter(enemy => enemy.hp / Math.max(1, enemy.stats.hp) < .2
        || enemy.statuses.some(status => status.statusId === jinkougyouIds.trance));
      const target = preferred.length > 0
        ? preferred.slice().sort((a, b) => a.hp / Math.max(1, a.stats.hp) - b.hp / Math.max(1, b.stats.hp)
          || a.unitId.localeCompare(b.unitId))[0]!
        : enemies[Math.min(enemies.length - 1, Math.floor(context.random() * enemies.length))]!;
      return intent(unitId, jinkougyouIds.basic, [target.unitId], 'single', 'enemy');
    },
    handlers: {
      hit: { priority: 90, handle: (context, event) => applySoulBinder(context, event) },
      'effect-resolution': { priority: 90, handle: (context, event) => convertSoulBinder(context, event) },
      'turn-end': { priority: 90, handle: (context, event) => gainHeartFragrance(context, event) },
      'action-validation': { priority: 90, handle: (context, event) => removeTranceAfterSkip(context, event) },
    } };
}

function fragranceDamage(context: BattleContext, actor: Readonly<UnitState>, target: Readonly<UnitState>,
  source: SourceRef, ratio: number, area: boolean): EffectCommand {
  const stats=context.getEffectiveStats(actor.unitId) ?? actor.stats;
  const hit=context.calculateDamage({attack:stats.attack,defense:(context.getEffectiveStats(target.unitId) ?? target.stats).defense,
    defenseIgnore:effectiveDefenseIgnore(actor),ratio, // 明香境的防御差只在 modifyOutgoingDamage 中结算一次。
    isRangeSkill:area,isIndirectDamage:true,critChance:stats.crit,critDamage:stats.critDamage},actor,target);
  // The cast rolls soul binder separately. Indirect hits must not roll a second time.
  return {type:'deal-damage',source,targetId:target.unitId,amount:hit.amount,isCritical:hit.isCritical,
    damageKind:'indirect',suppressSoulTriggers:true,suppressTargetPassiveTriggers:true,suppressSourcePassiveTriggers:true,
    ...(hit.damageOptions?{damageOptions:hit.damageOptions}:{})};
}

function directHit(context: BattleContext, actorId: string, targetId: string, skillId: string, ratio: number): EffectCommand[] {
  const actor = context.getUnit(actorId); const target = context.getUnit(targetId);
  const attack = actor && context.getEffectiveStats(actor.unitId); const defense = target && context.getEffectiveStats(target.unitId);
  if (!actor || !target || !attack || !defense) return [];
  const hit = context.calculateDamage({ attack: attack.attack, defense: defense.defense, defenseIgnore: effectiveDefenseIgnore(actor),
    ratio, critChance: attack.crit, critDamage: attack.critDamage }, actor, target);
  return [{ type: 'deal-damage', source: jinkouSource(skillId, actorId), targetId, amount: hit.amount, ...(hit.damageOptions ? { damageOptions: hit.damageOptions } : {}), isCritical: hit.isCritical }];
}

function applySoulBinder(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'damage' || event.suppressSourcePassiveTriggers || event.damageKind==='indirect' || !event.source.unitId) return;
  const actor = context.getUnit(event.source.unitId); const target = context.getUnit(event.targetId);
  if (!actor || actor.heroId !== jinkougyouIds.hero || !hasUnique(actor) || !passivesEnabled(actor)
    || !target || target.hp <= 0 || target.side === actor.side || !fieldStatus(actor)) return;
  const source = jinkouSource(event.source.id, actor.unitId);
  return attemptDebuff(context, { source, targetId: target.unitId, statusId: jinkougyouIds.soulBinder, baseChance: .4,
    duration: { kind: 'permanent' }, parentEventId: event.eventId });
}

function convertSoulBinder(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type === 'status-removed' && event.statusId === jinkougyouIds.soulBinder && event.reason === 'consumed') {
    // Resolve after the third reduction, even if the target resists trance.
    const owner = event.source.unitId && context.getUnit(event.source.unitId);
    const target = context.getUnit(event.targetId);
    if (owner && owner.heroId===jinkougyouIds.hero && target && target.hp>0)
      return [fragranceDamage(context,owner,target,event.source,2.31,false)];
    return;
  }
  if (event.type !== 'status-added' || event.instance.statusId !== jinkougyouIds.soulBinder) return;
  const target = context.getUnit(event.targetId); const ownerId = event.instance.source.unitId;
  const owner = ownerId && context.getUnit(ownerId);
  if (!target || !owner || !hasUnique(owner) || target.hp <= 0) return;
  const source = jinkouSource(event.instance.source.id, owner.unitId);
  // DATA_BUFF 3913/3917: permanent defense loss and the three-hit counter have separate caps.
  const field = fieldStatus(owner);
  const rank = field ? fieldLevel(owner, field) : owner.skillLevels?.['3912'] ?? owner.skillLevel;
  const ruin: EffectCommand = { type: 'add-status', source, targetId: target.unitId,
    instance: makeStatus(jinkougyouIds.defenseRuin, target.unitId, source, { kind: 'permanent' },
      {}, 1, soulBinderModifiers(rank)) };
  if (event.instance.stacks < 3) return [ruin];
  const commands: EffectCommand[] = [
    ruin,
    { type: 'remove-statuses', source, targetId: target.unitId, statusIds: [jinkougyouIds.soulBinder], reason: 'consumed' },
    { type: 'add-status', source, targetId: target.unitId,
      instance: makeStatus(jinkougyouIds.trance, `${owner.unitId}:${target.unitId}`, source, { kind: 'permanent' }) },
  ];
  return commands;
}

function gainHeartFragrance(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'turn-ended') return;
  const actor = context.getUnit(event.unitId); if (!actor || actor.hp <= 0 || actor.unitKind === 'summon') return;
  // This is the active Fragrance Field skill effect (3912), not Jinkougyou's
  // attack passive; passive suppression must not turn off this field callback.
  const owner = context.getLivingUnits(actor.side).find(unit => unit.heroId === jinkougyouIds.hero && hasUnique(unit)
    && fieldStatus(unit)
    && unit.unitId !== actor.unitId);
  if (!owner) return;
  const current = owner.statuses.find(status => status.statusId === jinkougyouIds.heartFragrance);
  const stacks = Math.min(5, (current?.stacks ?? 0) + 1);
  const source = jinkouSource(jinkougyouIds.fieldSkill, owner.unitId);
  const commands: EffectCommand[] = stacks < 5 ? [{ type: 'add-status', source, targetId: owner.unitId,
    instance: makeStatus(jinkougyouIds.heartFragrance, owner.unitId, source, { kind: 'permanent' }, {}, 1) }]
    : [{ type: 'remove-statuses', source, targetId: owner.unitId, statusIds: [jinkougyouIds.heartFragrance], reason: 'consumed' },
      ...context.getLivingUnits(owner.side === 'blue' ? 'red' : 'blue').map(target=>fragranceDamage(context,owner,target,source,.43,true))];
  return commands;
}

function removeTranceAfterSkip(_context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'action-skipped' || event.reason !== 'interrupted') return;
  const actorId = event.actorId;
  return [{ type: 'remove-statuses', source: { kind: 'status', id: jinkougyouIds.trance, unitId: actorId },
    targetId: actorId, statusIds: [jinkougyouIds.trance], reason: 'consumed', parentEventId: event.eventId }];
}

function fieldStatus(unit: { statuses: readonly StatusInstance[] }): StatusInstance | undefined {
  return unit.statuses.find(status => status.statusId === jinkougyouIds.fragranceField);
}
function fieldLevel(unit: { skillLevel: number; skillLevels?: Readonly<Record<string, number>> }, field: StatusInstance): number {
  return Number(field.values?.skillLevel ?? skillRank(unit, jinkougyouIds.fieldSkill));
}
function skillRank(unit: { skillLevel: number; skillLevels?: Readonly<Record<string, number>> }, skillId: string): number {
  const rank = unit.skillLevels?.[skillId];
  return Number.isInteger(rank) ? Math.max(1, Math.min(6, rank!)) : Math.max(1, Math.min(6, unit.skillLevel));
}
function hasUnique(unit: { statuses: readonly StatusInstance[] }): boolean {
  return unit.statuses.some(status => status.statusId === jinkougyouIds.unique);
}
function defenseGapMultiplier(attacker: { unitId: string }, target: { unitId: string }, state: Readonly<BattleState>): number {
  const own = state.units[attacker.unitId]; const targetUnit = state.units[target.unitId];
  const ownDefense = Math.max(1, own ? effectiveStats(own).defense : 1);
  const targetDefense = targetUnit ? effectiveStats(targetUnit).defense : ownDefense;
  return targetDefense < ownDefense ? 1 + (ownDefense - targetDefense) / ownDefense : 1;
}
function makeStatus(statusId: string, key: string, source: SourceRef, duration: StatusInstance['duration'],
  values: StatusInstance['values'] = {}, stacks = 1, modifiers?: StatusInstance['modifiers']): StatusInstance {
  return { instanceId: `${statusId}:${key}`, statusId, source, duration, stacks, values, ...(modifiers ? { modifiers } : {}) };
}
function intent(actorId: string, skillId: string, targetIds: readonly string[], shape: ActionIntent['shape'],
  targetRelation: ActionIntent['targetRelation']): ActionIntent { return { actorId, skillId, targetIds, shape, targetRelation }; }
function jinkouSource(id: string, unitId: string): SourceRef { return { kind: 'skill', id, unitId }; }
