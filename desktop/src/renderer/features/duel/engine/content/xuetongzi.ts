import { battleSkillRow,skillNumber } from '../../../../../shared/game-skill-data';
import type { HeroDefinition, SkillDefinition, StatusDefinition } from '../core/definitions';
import type { ActionIntent, BattleContext, BattleEvent, EffectCommand, SourceRef, StatusInstance, UnitState } from '../core/types';
import { suppressesSouls } from '../core/soul-eligibility';
import { passiveSuppressionStatusId, passivesEnabled } from '../core/passive-eligibility';
import { attemptControl, attemptDebuff } from '../mechanics/control';
import { effectiveDefenseIgnore } from '../mechanics/stats';
import type { ContentRegistry } from './registry';

export const xuetongziIds = { hero: 292, basic: '2921', passive: '2922', ultimate: '2923',
  ward:'status.hero.292.frost-ward', deepFreeze:'status.hero.292.deep-freeze', freeze: 'status.hero.292.freeze', shattered: 'status.hero.292.shattered', shield: 'status.hero.292.frost-shield',
  hitBonus: 'status.hero.292.hit-bonus', attackGrowth: 'status.hero.292.attack-growth', refundMarker: 'status.hero.292.refund-marker' } as const;

const basicRatios = [.8, .84, .88, .92, 1] as const;
const ultimateRatio = 1.4;

export function registerXuetongzi(registry: ContentRegistry): void {
  registry.registerStatus({id:xuetongziIds.ward,mechanicsCoverage:'partial',category:'mark',dispellable:false,
    sealable:false,durationOwner:'permanent',refreshPolicy:'replace',
    blocksStatusOnce:s=>suppressesSouls(s) || s.statusId===passiveSuppressionStatusId || s.values?.sealPassives===true
      || s.values?.banished===true || isFreezeStatus(undefined,s) || ['压制','封印','放逐'].includes(String(s.values?.controlType))});
  registry.registerStatus({id:xuetongziIds.deepFreeze,mechanicsCoverage:'partial',category:'control',dispellable:false,
    sealable:true,durationOwner:'target-turn',refreshPolicy:'replace',preventsAction:true});
  registry.registerStatus({ id: xuetongziIds.freeze, mechanicsCoverage: 'partial', category: 'control', dispellable: true,
    sealable: true, durationOwner: 'target-turn', refreshPolicy: 'replace', preventsAction: true } satisfies StatusDefinition);
  registry.registerStatus({ id: xuetongziIds.shattered, mechanicsCoverage: 'partial', category: 'debuff', dispellable: true,
    sealable: true, durationOwner: 'target-turn', refreshPolicy: 'replace' });
  registry.registerStatus({ id: xuetongziIds.shield, mechanicsCoverage: 'partial', category: 'shield', dispellable: false,
    sealable: false, durationOwner: 'target-turn', refreshPolicy: 'replace' });
  registry.registerStatus({ id: xuetongziIds.hitBonus, mechanicsCoverage: 'partial', category: 'buff', dispellable: true,
    sealable: false, durationOwner: 'target-turn', refreshPolicy: 'replace' });
  registry.registerStatus({ id: xuetongziIds.attackGrowth, mechanicsCoverage: 'partial', category: 'buff', dispellable: false,
    sealable: false, durationOwner: 'permanent', refreshPolicy: 'add-stack', stackScope: 'source-unit' });
  registry.registerStatus({ id: xuetongziIds.refundMarker, mechanicsCoverage: 'partial', category: 'other', dispellable: false,
    sealable: false, durationOwner: 'permanent', refreshPolicy: 'replace' });

  const basic: SkillDefinition = { id: xuetongziIds.basic, actionKind: 'basic', target: 'single', targetRelation: 'enemy',
    useClientDamageData: true, levels: basicRatios.map(ratio => ({ ratio })),
    execute(context, intent, parameters) {
      const actor = context.getUnit(intent.actorId), target = context.getUnit(intent.targetIds[0] ?? '');
      if (!actor || actor.heroId !== xuetongziIds.hero || actor.hp <= 0 || !target || target.hp <= 0 || target.side === actor.side) return [];
      return makeHit(context, actor, target, Number(parameters.ratio ?? basicRatios[rank(actor, basic.id) - 1]), basic.id);
    } };
  const ultimate: SkillDefinition = { id: xuetongziIds.ultimate, actionKind: 'skill', resourceCost: { resourceId: 'fire', amount: 3 },
    target: 'single', targetRelation: 'enemy', levels: [1.4, 1.4, 1.4, 1.4, 1.4].map(ratio => ({ ratio, hits: 3 })),
    execute(context, intent, parameters) {
      const actor = context.getUnit(intent.actorId), target = context.getUnit(intent.targetIds[0] ?? '');
      if (!actor || actor.heroId !== xuetongziIds.hero || actor.hp <= 0 || !target || target.hp <= 0 || target.side === actor.side) return [];
      const source = xuetongziSource(ultimate.id, actor.unitId);
      const ratio = Number(parameters.ratio ?? ultimateRatio);
      const commands: EffectCommand[] = [];
      for (let hitIndex = 0; hitIndex < 3; hitIndex += 1)
        commands.push(...makeHit(context, actor, target, ratio, ultimate.id));
      commands.push({ type: 'add-status', source, targetId: actor.unitId, instance: { instanceId: `${xuetongziIds.hitBonus}:${actor.unitId}`,
        statusId: xuetongziIds.hitBonus, source, stacks: 1, duration: { kind: 'count', remaining: 1, owner: 'target-turn' },
        modifiers: [{ stat: 'hit', operation: 'flat', amount: 2 }] } });
      return commands;
    } };

  const definition: HeroDefinition = { id: xuetongziIds.hero, skills: [basic, ultimate], aiCoverage: 'partial', mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['按2922客户端行以25%基础概率冰冻1回合，再次命中冰冻目标时尝试深度冰冻并附加冰痕。成功施加控制后才给盾及返火。霜织庇护可抵挡一次冰冻、放逐或封印。多段攻击按攻击结束结算一次，庇护互消及2924特殊分支待核。'],
    beforeCalculateDamage(input, attacker, target) {
      if (attacker.heroId !== xuetongziIds.hero || !passivesEnabled(attacker) || !isFrozen(undefined, target)) return input;
      return { ...input, ratio: input.ratio * 3 };
    },
    initialize(c,id) { return frostWard(c.getUnit(id)); },
    handlers: {
      'turn-end': {priority:56,handle(c,e) {
        if (e.type==='turn-ended') return frostWard(c.getUnit(e.unitId));
      }},
      'effect-resolution': {priority:56,handle(c,e) {
        if (e.type!=='status-added' || ![xuetongziIds.freeze,xuetongziIds.deepFreeze].some(id=>id===e.instance.statusId) || !e.source.unitId) return;
        const owner=c.getUnit(e.source.unitId);
        if (!owner || owner.heroId!==292 || owner.hp<=0 || !passivesEnabled(owner)) return;
        const ref=e.source;
        const commands: EffectCommand[]=[{type:'add-status',source:ref,targetId:owner.unitId,instance:{
          instanceId:xuetongziIds.shield+':'+owner.unitId,statusId:xuetongziIds.shield,source:ref,stacks:1,
          duration:{kind:'count',remaining:2,owner:'target-turn'},values:{shieldRemaining:owner.stats.attack*1.5},
        }}];
        const attackId=e.instance.values?.refundAttackId;
        const marker=owner.statuses.find(s=>s.statusId===xuetongziIds.refundMarker);
        if (attackId && marker?.values?.attackId!==attackId) commands.push(
          {type:'change-resource',source:ref,side:owner.side,resourceId:'fire',amount:1},
          {type:'add-status',source:ref,targetId:owner.unitId,instance:{
            instanceId:xuetongziIds.refundMarker+':'+owner.unitId,statusId:xuetongziIds.refundMarker,
            source:ref,stacks:1,duration:{kind:'permanent'},values:{attackId},
          }});
        if (e.instance.statusId===xuetongziIds.deepFreeze) {
          const target=c.getUnit(e.targetId);
          const old=target?.statuses.filter(s=>s.statusId!==xuetongziIds.deepFreeze && isFreezeStatus(c,s)) ?? [];
          if (old.length) commands.unshift({type:'remove-status-instances',source:ref,targetId:e.targetId,
            instanceIds:old.map(s=>s.instanceId),reason:'consumed'});
        }
        return commands;
      }},
      'attack-end': { priority: 56, handle(context, event) { return triggerFrostWeave(context, event); } },
      'unit-defeated': { priority: 56, handle(context, event) { return gainAttackOnShikigamiDeath(context, event); } },
    },
    policy(context, unitId): ActionIntent | undefined {
      const actor = context.getUnit(unitId);
      if (!actor || actor.hp <= 0 || actor.unitKind === 'summon') return undefined;
      const enemies = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue');
      if (!enemies.length) return undefined;
      const frozen = enemies.find(target => isFrozen(context, target));
      if ((context.state.resources[actor.side]?.fire ?? 0) >= 3)
        return { actorId: actor.unitId, skillId: xuetongziIds.ultimate, targetIds: [(frozen ?? enemies[0]!).unitId], shape: 'single', targetRelation: 'enemy' };
      return { actorId: actor.unitId, skillId: xuetongziIds.basic, targetIds: [(frozen ?? enemies[0]!).unitId], shape: 'single', targetRelation: 'enemy' };
    },
  };
  registry.registerHero(definition);
}

function triggerFrostWeave(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'attack-ended' || !event.source.unitId || !event.targetHealthChanges?.length
    || (event.actionKind !== 'basic' && event.actionKind !== 'skill')) return;
  const owner = context.getUnit(event.source.unitId);
  if (!owner || owner.heroId !== xuetongziIds.hero || owner.hp <= 0 || !passivesEnabled(owner)) return;
  const commands: EffectCommand[] = [];
  for (const change of event.targetHealthChanges) {
    const target = context.getUnit(change.targetId);
    if (!target || target.side === owner.side || target.hp <= 0 || change.hpLost <= 0) continue;
    const ref = xuetongziSource(xuetongziIds.passive, owner.unitId);
    const row=battleSkillRow(2922,rank(owner,xuetongziIds.passive),owner.awakeFilter);
    const deep=isFrozen(context,target);
    const statusId=deep ? xuetongziIds.deepFreeze : xuetongziIds.freeze;
    const freeze=attemptControl(context,{attemptId:statusId+':'+event.eventId+':'+target.unitId,
      source:ref,targetId:target.unitId,statusId,controlType:deep?'深度冰冻':'冰冻',
      baseChance:deep ? 1 : skillNumber(row,'addBuffRate') ?? .25,
      duration:{kind:'count',remaining:skillNumber(row,'buffDuration') ?? 1,owner:'target-turn'},
      ...(deep ? {modifiers:[{stat:'speed' as const,operation:'flat' as const,amount:-20}]}:{}),parentEventId:event.eventId});
    if (deep) {
      commands.push(...attemptDebuff(context,{source:ref,targetId:target.unitId,statusId:xuetongziIds.shattered,
        baseChance:skillNumber(row,'addBuffRate3') ?? 99,duration:{kind:'count',remaining:2,owner:'target-turn'},
        parentEventId:event.eventId,modifiers:[{stat:'speed',operation:'percent',amount:-.4}]}));
    }
    if (!freeze || freeze.type !== 'apply-control') {
      if (freeze) commands.push(freeze);
      continue;
    }
    commands.push({...freeze,instance:{...freeze.instance,values:{...freeze.instance.values,
      ...(event.source.id===xuetongziIds.ultimate ? {refundAttackId:String(event.attackId ?? event.eventId)}:{})}}});
  }
  return commands.length ? commands : undefined;
}

function gainAttackOnShikigamiDeath(context: BattleContext, event: BattleEvent): EffectCommand[] | undefined {
  if (event.type !== 'unit-defeated') return;
  const owner = context.getUnit(event.unitId);
  if (!owner || owner.unitKind !== 'shikigami') return;
  return context.getLivingUnits('blue').concat(context.getLivingUnits('red')).filter(unit => unit.heroId === xuetongziIds.hero
    && unit.unitKind !== 'summon' && passivesEnabled(unit)).map(shikigami => ({ type: 'add-status' as const,
    source: xuetongziSource(xuetongziIds.passive, shikigami.unitId), targetId: shikigami.unitId,
    instance: { instanceId: `${xuetongziIds.attackGrowth}:${shikigami.unitId}`, statusId: xuetongziIds.attackGrowth,
      source: xuetongziSource(xuetongziIds.passive, shikigami.unitId), stacks: 1, duration: { kind: 'permanent' as const },
      modifiers: [{ stat: 'damage' as const, operation: 'percent' as const, amount: .05, perStack: true }] } }));
}

function makeHit(context: BattleContext, owner: Readonly<UnitState>, target: Readonly<UnitState>, ratio: number, skillId: string): EffectCommand[] {
  const offense = context.getEffectiveStats(owner.unitId) ?? owner.stats;
  const defense = context.getEffectiveStats(target.unitId) ?? target.stats;
  const damage = context.calculateDamage({ attack: offense.attack, defense: defense.defense, ratio,
    defenseIgnore: effectiveDefenseIgnore(owner), dmgFluctuation: .01, critChance: offense.crit, critDamage: offense.critDamage },
  owner as UnitState, target as UnitState);
  return [{ type: 'deal-damage', source: xuetongziSource(skillId, owner.unitId), targetId: target.unitId,
    amount: damage.amount, ...(damage.damageOptions ? { damageOptions: damage.damageOptions } : {}), isCritical: damage.isCritical }];
}

function isFrozen(context: BattleContext | undefined, target: Readonly<UnitState>): boolean {
  return target.statuses.some(status => isFreezeStatus(context, status));
}
function isFreezeStatus(context: BattleContext | undefined, status: StatusInstance): boolean {
  const label = String(status.values?.controlType ?? '');
  return status.statusId === xuetongziIds.freeze || label.includes('冰冻') || label.includes('深度冰冻') || label.includes('霜冻')
    || context?.getStatusCategory(status.statusId) === 'control' && ['freeze', 'deep-freeze', 'frost'].includes(label.toLowerCase());
}
function rank(unit: Readonly<UnitState>, skillId: string): number { return Math.max(1, Math.min(6, unit.skillLevels?.[skillId] ?? unit.skillLevel)); }
function xuetongziSource(id: string, unitId: string): SourceRef { return { kind: 'skill', id, unitId }; }

function frostWard(u: UnitState|undefined): EffectCommand[] {
  if (!u || u.heroId!==292 || u.hp<=0 || u.awakeFilter===0 || u.unitKind==='summon' || !passivesEnabled(u)) return [];
  const source=xuetongziSource(xuetongziIds.passive,u.unitId);
  return [{type:'add-status',source,targetId:u.unitId,instance:{
    statusId:xuetongziIds.ward,instanceId:xuetongziIds.ward+':'+u.unitId,source,stacks:1,duration:{kind:'permanent'},
  }}];
}
