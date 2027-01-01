import type { HeroDefinition } from '../core/definitions';
import type { BattleContext, EffectCommand, UnitState,StatModifier } from '../core/types';
import { passivesEnabled } from '../core/passive-eligibility';
import { lineupIntent } from './lineup-damage-skill';
import type { ContentRegistry } from './registry';

const charge='status.hero.586.charge', scorched='status.hero.586.scorched', summit='status.hero.586.summit';
const support='status.hero.586.support', blessing='status.hero.586.blessing';
const escort='status.hero.590.escort', swift='status.hero.590.swift', used='status.hero.590.used';
const debuffs='status.hero.590.debuffs', revenge='status.hero.590.revenge', protection='status.hero.590.protection';
const source=(u:UnitState,id:string)=>({kind:'skill' as const,id,unitId:u.unitId});
const rank=(u:UnitState,id:string)=>u.skillLevels?.[id] ?? u.skillLevel;
const status=(u:UnitState,id:string,owner=u)=>u.statuses.find(s=>s.statusId===id && s.source.unitId===owner.unitId);
const team=(c:BattleContext,u:UnitState)=>c.getLivingUnits(u.side).filter(t=>t.unitKind!=='summon');
const all=(c:BattleContext)=>[...c.getLivingUnits('blue'),...c.getLivingUnits('red')];
function remove(u:UnitState,...ids:string[]):EffectCommand {
  return {type:'remove-statuses',source:source(u,String(u.heroId)+'2'),targetId:u.unitId,statusIds:ids,reason:'consumed'};
}
function put(u:UnitState,t:UnitState,id:string,n=1,turns=0,modifiers:StatModifier[]=[],skill=String(u.heroId)+'2'):EffectCommand {
  const ref=source(u,skill);
  return {type:'add-status',targetId:t.unitId,source:ref,instance:{
    instanceId:id+':'+u.unitId+':'+t.unitId,statusId:id,source:ref,stacks:n,modifiers,
    duration:turns ? {kind:'count',remaining:turns,owner:'target-turn'}:{kind:'permanent'},
  }};
}
export function scorch(u:UnitState,t:UnitState,n:number):EffectCommand {
  return put(u,t,scorched,Math.min(5,(status(t,scorched,u)?.stacks ?? 0)+n));
}
export function climb(c:BattleContext,u:UnitState):EffectCommand[] {
  const r=rank(u,'5863');
  const count=(status(u,charge)?.stacks ?? 0)+2;
  const out:EffectCommand[]=[];
  const allies=team(c,u);
  const lowest=allies.slice().sort((a,b)=>a.hp/a.stats.hp-b.hp/b.stats.hp)[0];
  const ref=source(u,'5863');
  const defense=u.stats.defense;
  if (lowest) out.push({type:'heal',source:ref,targetId:lowest.unitId,amount:defense*2});
  for (const t of allies) {
    out.push({type:'heal',source:ref,targetId:t.unitId,amount:defense*(r>=4?2.4:r>=2?2.2:2)});
    if (r>=3) {
      const modifiers:StatModifier[]=[{stat:'defense',operation:'flat',amount:defense*.25}];
      if (r>=5) modifiers.push({stat:'attack',operation:'flat',amount:Math.min(defense*1.6,t.stats.attack*.25)});
      out.push(put(u,t,support,1,2,modifiers,'5863'));
    }
  }
  if (count<8) out.push(put(u,u,charge,count,0,[],'5863'));
  else {
    out.push(remove(u,charge));
    const enemies=c.getLivingUnits(u.side==='blue'?'red':'blue');
    if (enemies.length) out.push({type:'schedule-action',scheduling:'extra-action',freeCast:true,source:ref,
      intent:lineupIntent(u.unitId,'5864',enemies.map(t=>t.unitId),'all-enemies')});
  }
  return out;
}

export function installMountain(registry:ContentRegistry,h:HeroDefinition) {
  for (const id of [charge,scorched,summit,support,blessing]) registry.registerStatus({id,
    category:id===scorched?'debuff':id===charge?'mark':'buff',mechanicsCoverage:'partial',dispellable:false,
    sealable:false,stackScope:'source-unit',durationOwner:id===support || id===blessing?'target-turn':'permanent',refreshPolicy:'replace'});
  h.skills=[...h.skills,{id:'5864',actionKind:'skill',target:'all-enemies',targetRelation:'enemy',levels:[{}],
    execute(c,i) {
      const u=c.getUnit(i.actorId);
      if (!u) return [];
      const ref=source(u,'5864');
      const stats=c.getEffectiveStats(i.actorId) ?? u.stats;
      const out:EffectCommand[]=[];
      for (let j=0;j<3;j++) for (const targetId of i.targetIds) {
        const t=c.getUnit(targetId);
        if (!t || t.hp<=0) continue;
        const dmg=c.calculateDamage({attack:stats.defense,defense:(c.getEffectiveStats(targetId)??t.stats).defense,
          ratio:6,critChance:stats.crit,critDamage:stats.critDamage},u,t);
        out.push({type:'deal-damage',source:ref,targetId,amount:Math.min(dmg.amount,u.stats.attack*20),isCritical:dmg.isCritical});
      }
      for (const targetId of i.targetIds) {
        const t=c.getUnit(targetId);
        if (t) out.push(scorch(u,t,5));
      }
      if (!status(u,summit)) for (const t of team(c,u))
        out.push(put(u,t,summit,1,0,[{stat:'damage',operation:'percent',amount:.3}],'5864'));
      return out;
    }}];
  h.handlers={
    'action-selection':{priority:33,handle(c,e) {
      if (e.type!=='action-declared') return;
      const t=c.getUnit(e.intent.actorId);
      if (!t || t.unitKind==='summon') return;
      const u=team(c,t).find(a=>a.heroId===586 && status(a,'status.hero.586.wiki-2'));
      const skill=registry.getHero(t.heroId)?.skills.find(s=>s.id===e.intent.skillId);
      if (u && (e.intent.kind ?? skill?.actionKind)==='skill') return [put(u,t,blessing,1,1,
        [{stat:'damage',operation:'percent',amount:rank(u,'5862')>=2?.25:.15,condition:{actionKind:'skill'}}])];
    }},
    'action-end':{priority:45,handle(c,e) {
      if (e.type!=='action-ended' || !e.source.unitId) return;
      const t=c.getUnit(e.source.unitId);
      if (!t || t.hp<=0 || t.unitKind==='summon') return;
      const u=all(c).find(a=>a.heroId===586 && status(a,'status.hero.586.wiki-2'));
      if (u) return [scorch(u,t,1)];
    }},
  };
}

export const escorts=(u:UnitState)=>status(u,escort)?.stacks ?? 0;
export function extendEscorts(u:UnitState):EffectCommand[] {
  const s=status(u,escort);
  if (!s || s.duration.kind!=='count') return [];
  return [put(u,u,escort,s.stacks,s.duration.remaining+1)];
}

export function installCatKing(registry:ContentRegistry,h:HeroDefinition) {
  for (const id of [escort,swift,used,debuffs,revenge,protection]) registry.registerStatus({id,category:'mark',
    mechanicsCoverage:'partial',dispellable:false,sealable:false,refreshPolicy:'replace',
    durationOwner:id===escort?'target-turn':'permanent',preventsActionGaugeDecrease:id===swift});
  h.interceptIncomingDamage=(state,a,t,n,_,ctx)=>{
    if (t.heroId!==590 || t.unitKind==='summon' || !passivesEnabled(t)) return;
    const r=rank(t,'5903');
    const old=status(t,revenge)?.stacks ?? 0;
    const prior=status(t,protection);
    if (prior && ctx && prior.stacks===ctx.attackId) return {amount:0,effects:[]};
    if (n<t.hp+t.shield || r<3 || old>=2 || old===1 && (r<5 || escorts(t)<3)) return;
    const ref=source(t,'5903');
    const out:EffectCommand[]=[put(t,t,revenge,old+1,0,[],'5903')];
    if (ctx?.attackId) out.push(put(t,t,protection,ctx.attackId,0,[],'5903'));
    const controls=t.statuses.filter(s=>registry.getStatus(s.statusId)?.category==='control');
    if (controls.length) out.push(remove(t,...controls.map(s=>s.statusId)));
    if (t.hp<t.stats.hp*.5) out.push({type:'restore-health',source:ref,targetId:t.unitId,amount:t.stats.hp*.5-t.hp});
    if (a && a.side!==t.side && a.hp>0) out.push({type:'schedule-action',scheduling:'counter',source:ref,
      freeCast:true,intent:lineupIntent(t.unitId,'5903',[a.unitId],'single')});
    else if (old) out.push(remove(t,escort,swift));
    return {amount:0,effects:out};
  };
  h.handlers={
    'turn-start':{priority:33,handle(c,e) {
      if (e.type!=='turn-started') return;
      return all(c).filter(u=>u.heroId===590 && status(u,used)).map(u=>remove(u,used));
    }},
    'status-expiration':{priority:35,handle(c,e) {
      if (e.type!=='status-removed' || e.statusId!==escort || e.reason==='replaced') return;
      const u=c.getUnit(e.targetId);
      if (u && status(u,swift)) return [remove(u,swift)];
    }},
    'effect-resolution':{priority:43,handle(c,e) {
      if (e.type!=='status-added' || !e.source.unitId) return;
      const t=c.getUnit(e.targetId),a=c.getUnit(e.source.unitId);
      if (!t || !a || a.side===t.side || t.unitKind==='summon') return;
      const category=c.getStatusCategory(e.instance.statusId);
      if (category!=='debuff' && category!=='control') return;
      const u=team(c,t).find(x=>x.heroId===590 && status(x,'status.hero.590.wiki-2') && passivesEnabled(x));
      if (!u) return;
      const r=rank(u,'5902');
      if (category==='control' && u.unitId===t.unitId) {
        if (escorts(u)<2) return;
        const out=[remove(u,swift,...u.statuses.filter(s=>c.getStatusCategory(s.statusId)==='control').map(s=>s.statusId))];
        out.push(escorts(u)===2?remove(u,escort):put(u,u,escort,escorts(u)-2,1));
        return out;
      }
      const out:EffectCommand[]=[];
      if (category==='debuff') {
        if (r<3) return;
        const n=(status(u,debuffs)?.stacks ?? 0)+1;
        if (n<4) return [put(u,u,debuffs,n)];
        out.push(remove(u,debuffs));
      } else {
        if (status(u,used)) return;
        out.push(put(u,u,used));
      }
      const count=Math.min(4,escorts(u)+1);
      out.push(put(u,u,escort,count,1));
      if (count===4 && r>=2) out.push(put(u,u,swift,1,0,[{stat:'speed',operation:'flat',amount:150}]));
      if (a.hp>0) out.push({type:'schedule-action',source:source(u,'5902'),scheduling:'counter',freeCast:true,
        intent:lineupIntent(u.unitId,'5904',[a.unitId],'single')});
      return out;
    }},
  };
}

const rewind='status.hero.584.rewind', elapsed='status.hero.584.elapsed', lost='status.hero.584.lost';
const immunity='status.hero.584.immunity', haste='status.hero.584.haste';
export function replenishTime(u:UnitState):EffectCommand[] {
  const out=[put(u,u,rewind,3)];
  if (rank(u,'5842')>=4) out.push(put(u,u,immunity));
  return out;
}

// Client buffs 5842, 5845–5847. The counter spans casts, while the
// one-turn modifiers only count stacks spent during their current duration.
export function spendTime(u:UnitState,requested:number):EffectCommand[] {
  const available=status(u,rewind)?.stacks ?? 0;
  const n=Math.min(requested,available);
  if (!n) return [];
  const out=[n===available?remove(u,rewind):put(u,u,rewind,available-n)];
  if (status(u,immunity)) out.push(remove(u,immunity));
  const r=rank(u,'5842');
  const stacks=Math.min(3,n+(status(u,haste)?.stacks ?? 0));
  out.push(put(u,u,haste,stacks,1,[
    {stat:'speed',operation:'flat',amount:stacks*(r>=3?25:15)},
    {stat:'damageTaken',operation:'percent',amount:-stacks*(r>=2?.25:.15)},
  ]));
  const total=n+(status(u,elapsed)?.stacks ?? 0);
  if (total>=3) out.push({type:'restore-health',targetId:u.unitId,source:source(u,'5842'),amount:u.stats.hp});
  out.push(total%3 ? put(u,u,elapsed,total%3):remove(u,elapsed));
  return out;
}

export function installTime(registry:ContentRegistry,h:HeroDefinition) {
  const stop='status.hero.584.stasis';
  registry.registerStatus({id:stop,mechanicsCoverage:'partial',category:'mark',dispellable:false,
    sealable:false,durationOwner:'permanent',refreshPolicy:'replace',preventsAction:true,preventsAssist:true});
  h.skills.find(s=>s.id==='5843')!.timeStopStatus=(actor,level)=>
    level>=5 && status(actor,'status.hero.584.wiki-2') ? stop:undefined;
  for (const id of [rewind,elapsed,lost,immunity,haste]) registry.registerStatus({
    id,mechanicsCoverage:'partial',category:'mark',dispellable:false,sealable:false,refreshPolicy:'replace',
    durationOwner:id===haste?'target-turn':'permanent',...(id===immunity?{controlProtection:'immune' as const}:{}),
  });
  h.initialize=(c,id)=>{
    const u=c.getUnit(id);
    return u && u.unitKind!=='summon' && rank(u,'5842')>=5 ? replenishTime(u):[];
  };
  const onLoss=(c:BattleContext,e:import('../core/types').BattleEvent)=>{
    if ((e.type!=='damage' && e.type!=='life-lost') || e.hpLost<=0 || e.suppressTargetPassiveTriggers) return;
    const u=c.getUnit(e.targetId);
    if (!u || u.heroId!==584 || u.hp<=0 || !status(u,rewind) || !passivesEnabled(u)) return;
    const amount=(status(u,lost)?.stacks ?? 0)+4*e.hpLost;
    const spend=Math.floor(amount/u.stats.hp);
    const remainder=amount%u.stats.hp;
    const remaining=status(u,rewind)!.stacks-spend;
    return [remaining>0 && remainder ? put(u,u,lost,remainder):remove(u,lost),...spendTime(u,spend)];
  };
  h.handlers={hit:{priority:42,handle:onLoss},'effect-resolution':{priority:42,handle:onLoss}};
}
