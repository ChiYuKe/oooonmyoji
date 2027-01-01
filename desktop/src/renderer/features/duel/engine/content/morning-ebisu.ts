import type { HeroDefinition } from '../core/definitions';
import { passivesEnabled } from '../core/passive-eligibility';
import type { BattleContext, EffectCommand, UnitState } from '../core/types';
import type { ContentRegistry } from './registry';
import { battleSkillRow,skillNumber } from '../../../../../shared/game-skill-data';

const transfer='status.hero.566.wiki-3', donor='status.hero.566.donor', luck='status.hero.566.luck';
const release='status.hero.566.release', cast='status.hero.566.cast', first='status.hero.566.first', nap='status.hero.566.nap';
const rank=(u: UnitState)=>u.skillLevels?.['5662'] ?? u.skillLevel;
const source=(u: UnitState,id='5663')=>({kind:'skill' as const,id,unitId:u.unitId});
const marker=(t: UnitState,id: string)=>t.statuses.find(s=>s.statusId===id);
function add(u: UnitState,t: UnitState,id: string,stacks=1,recipient?: string): EffectCommand {
  const origin=source(u,id===nap || id===first?'5662':'5663');
  return {type:'add-status',targetId:t.unitId,source:origin,instance:{
    statusId:id,instanceId:id+':'+u.unitId+':'+t.unitId,source:origin,stacks,
    duration:id===nap ? {kind:'count',remaining:1,owner:'target-turn'}:{kind:'permanent'},
    ...(id===donor ? {values:{sealSouls:true,loanRecipient:recipient!}} : id===transfer && u.soulId ? {values:{borrowedSoul:u.soulId}} : {}),
  }};
}
function clear(t: UnitState,ids: string[]): EffectCommand {
  return {type:'remove-statuses',source:source(t),targetId:t.unitId,statusIds:ids,reason:'consumed'};
}
function sleep(u: UnitState): EffectCommand[] {
  const out=[add(u,u,nap)];
  if (rank(u)>=4) out.push({type:'change-resource',source:source(u,'5662'),side:u.side,resourceId:'fire',amount:1});
  return out;
}

export function entrust(c: BattleContext,u: UnitState,t: UnitState,level: number): EffectCommand[] {
  if (t.unitKind==='summon') return [];
  const row=battleSkillRow(5663,level,u.awakeFilter);
  const origin=source(u);
  const out: EffectCommand[]=[{type:'restore-health',targetId:t.unitId,source:origin,
    amount:t.stats.hp*(skillNumber(row,'param1') ?? .14)},add(u,u,cast)];
  if (t.unitId===u.unitId) return out;
  if (marker(t,transfer)) {
    const controls=t.statuses.filter(s=>c.getStatusCategory(s.statusId)==='control');
    if (controls.length) out.push({type:'remove-status-instances',targetId:t.unitId,source:origin,
      instanceIds:controls.map(s=>s.instanceId),reason:'consumed'});
    else {
      if (!marker(t,release)) out.push(add(u,t,release));
      out.push({type:'schedule-turn',source:origin,unitId:t.unitId,scheduling:'extra-turn',selection:'action-gauge'});
    }
    return out;
  }
  if (!u.soulId || marker(u,donor)) return out;
  const failures=marker(t,luck)?.stacks ?? 0;
  const chance=(skillNumber(row,'param3') ?? .5)+failures*.25;
  if (chance<1 && c.random()>=chance) return [...out,add(u,t,luck,Math.min(2,failures+1))];
  if (failures) out.push(clear(t,[luck]));
  out.push(add(u,u,donor,1,t.unitId),add(u,t,transfer));
  return out;
}

export function installEbisu(registry: ContentRegistry,hero: HeroDefinition) {
  for (const id of [donor,luck,release,cast,first,nap]) registry.registerStatus({id,
    mechanicsCoverage:'partial',category:id===nap?'control':'mark',dispellable:id===nap,sealable:false,
    durationOwner:id===nap?'target-turn':'permanent',refreshPolicy:'replace',...(id===nap?{preventsAction:true}:{})});
  const skill=hero.skills.find(s=>s.id==='5663')!;
  skill.excludeSummonTargets=true;
  // Only continuous equipment bonuses end with the loan. Independent effects
  // such as shields and controls keep their own duration and source.
  function removeEquipmentBonus(t: UnitState,id:unknown): EffectCommand[] {
    const out:EffectCommand[]=[];
    if (typeof id!=='string' || id===t.soulId) return out;
    const owned=t.statuses.filter(s=>s.source.kind==='soul' && s.source.id===id && s.source.unitId===t.unitId
      && registry.getStatus(s.statusId)?.removedOnSoulSuppression===id);
    if (owned.length) out.push({type:'remove-status-instances',source:source(t),targetId:t.unitId,
      instanceIds:owned.map(s=>s.instanceId),reason:'consumed'});
    return out;
  }
  function returnLoan(t: UnitState): EffectCommand[] {
    return [clear(t,[transfer,release]),...removeEquipmentBonus(t,marker(t,transfer)?.values?.borrowedSoul)];
  }
  function unlink(c: BattleContext,e:import('../core/types').BattleEvent) {
    if (e.type==='turn-scheduled' && e.source.id==='5663') {
      const target=c.getUnit(e.unitId);
      const pending=target && marker(target,release);
      if (!pending || pending.values?.grantId || pending.source.unitId!==e.source.unitId) return;
      // Bind to the first grant. A second recast cannot postpone the original return.
      return [{type:'add-status' as const,source:e.source,targetId:e.unitId,
        instance:{...pending,values:{...pending.values,grantId:e.eventId}}}];
    }
    if (e.type!=='status-removed' || e.reason==='replaced') return;
    const target=c.getUnit(e.targetId);
    if (!target) return;
    if (e.statusId===donor && !marker(target,donor)) {
      return c.getLivingUnits(target.side).filter(t=>marker(t,transfer)?.source.unitId===target.unitId).flatMap(returnLoan);
    }
    if (e.statusId!==transfer || marker(target,transfer)) return;
    const out=removeEquipmentBonus(target,e.removedValues?.borrowedSoul);
    if (marker(target,release)) out.push(clear(target,[release]));
    const owner=e.removedSource?.unitId && c.getUnit(e.removedSource.unitId);
    if (owner && marker(owner,donor) && !c.getLivingUnits(owner.side).some(t=>marker(t,transfer)?.source.unitId===owner.unitId))
      out.push(clear(owner,[donor]));
    return out;
  }
  hero.handlers={
    hit:{priority:45,handle(c,e) {
      if (e.type!=='damage' || e.hpLost<=0 || e.suppressTargetPassiveTriggers) return;
      const u=c.getUnit(e.targetId);
      if (u?.heroId===566 && u.hp>0 && rank(u)>=5 && passivesEnabled(u) && !marker(u,first))
        return [add(u,u,first),...sleep(u)];
    }},
    // Resolve turn-end equipment (including 300092 at 145) before returning the loan.
    'turn-end':{priority:150,handle(c,e) {
      if (e.type!=='turn-ended') return;
      const u=c.getUnit(e.unitId);
      if (!u) return;
      const out: EffectCommand[]=[];
      const borrowed=marker(u,transfer);
      const pending=marker(u,release);
      // 5663 specifies the turn granted by the recast, not an intervening extra turn.
      const granted=e.scheduling==='extra-turn' && pending && e.scheduledBy?.id===pending.source.id
        && e.scheduledBy.unitId===pending.source.unitId
        && (!pending.values?.grantId || pending.values.grantId===e.parentEventId);
      if (borrowed && (!pending || granted)) {
        const owner=borrowed.source.unitId && c.getUnit(borrowed.source.unitId);
        out.push(...returnLoan(u));
        if (owner) out.push(clear(owner,[donor]));
      }
      if (u.heroId!==566 || u.hp<=0) return out;
      const used=marker(u,cast);
      if (used) out.push(clear(u,[cast]));
      if (!passivesEnabled(u)) return out;
      const origin=source(u,'5662');
      for (const t of c.getLivingUnits(u.side==='blue'?'red':'blue')) out.push({
        type:'change-action-gauge',source:origin,targetId:t.unitId,amount:rank(u)>=2?-15:-10});
      if (rank(u)>=3) out.push({type:'change-resource',source:origin,side:u.side,resourceId:'fire',amount:2});
      if (used) out.push(...sleep(u));
      return out;
    }},
    'effect-resolution':{priority:45,handle:unlink},
    'status-expiration':{priority:45,handle:unlink},
    'unit-defeated':{priority:35,handle(c,e) {
      if (e.type!=='unit-defeated') return;
      const dead=c.getUnit(e.unitId);
      if (!dead) return;
      const out: EffectCommand[]=[];
      for (const t of c.getLivingUnits(dead.side)) {
        if (marker(t,transfer)?.source.unitId===dead.unitId) out.push(...returnLoan(t));
        if (marker(dead,transfer)?.source.unitId===t.unitId) out.push(clear(t,[donor]));
      }
      return out;
    }},
  };
}
