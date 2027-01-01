import type { HeroDefinition } from '../core/definitions';
import type { BattleContext, EffectCommand, UnitState } from '../core/types';
import { passivesEnabled } from '../core/passive-eligibility';
import type { ContentRegistry } from './registry';

const song='status.hero.605.song', resonance='status.hero.605.resonance', heard='status.hero.605.heard';
const harmony='status.hero.605.harmony', rhythm='status.hero.606.rhythm', performances='status.hero.606.performances';
const quiet='status.hero.606.quiet', protection='status.hero.606.protection';
const rank=(u: UnitState,id: number)=>u.skillLevels?.[String(id)] ?? u.skillLevel;
const source=(u: UnitState,id: number)=>({kind:'skill' as const,id:String(id),unitId:u.unitId});
const allies=(c: BattleContext,u: UnitState)=>c.getLivingUnits(u.side).filter(t=>t.unitKind!=='summon');
const all=(c: BattleContext)=>[...c.getLivingUnits('blue'),...c.getLivingUnits('red')];
const has=(t: UnitState,id: string,u=t)=>t.statuses.find(s=>s.statusId===id && s.source.unitId===u.unitId);
const remove=(t: UnitState,s: UnitState['statuses'][number]): EffectCommand=>({
  type:'remove-status-instances',targetId:t.unitId,source:s.source,instanceIds:[s.instanceId],reason:'expired',
});
function add(u: UnitState,t: UnitState,id: string,stacks=1): EffectCommand {
  const origin=source(u,id===song ? 6053 : id===rhythm ? 6062 : id.startsWith('status.hero.606') ? 6063:6052);
  return {type:'add-status',targetId:t.unitId,source:origin,instance:{
    source:origin,statusId:id,instanceId:id+':'+u.unitId+':'+t.unitId,stacks,
    duration:id===protection ? {kind:'count',remaining:2,owner:'target-turn'}:{kind:'permanent'},
    modifiers:id===harmony ? [{stat:'critDamage',operation:'flat',amount:.3}]
      :id===protection ? [{stat:'hurtReductionRate',operation:'flat',amount:.2}]:[],
  }};
}

export const clearMode=(u: UnitState)=>!!has(u,quiet);
export function beginSong(c: BattleContext,u: UnitState): EffectCommand[] {
  const out: EffectCommand[]=[];
  for (const t of allies(c,u)) {
    const old=has(t,song,u);
    if (old) out.push(remove(t,old));
  }
  out.push(add(u,u,song,8));
  return out;
}

export function play(c: BattleContext,u: UnitState,heal: boolean,inTurn: boolean): EffectCommand[] {
  const r=rank(u,6063);
  const count=Math.min(4,(has(u,performances)?.stacks ?? 0)+1);
  const src=source(u,heal?6064:6065);
  const out: EffectCommand[]=[add(u,u,performances,count)];
  const mode=has(u,quiet);
  if (inTurn && heal && !mode) out.push(add(u,u,quiet));
  if (inTurn && !heal && mode) out.push(remove(u,mode));
  const team=allies(c,u);
  if (heal) for (const t of team) {
    const bonus=(r>=2 && t.hp<t.stats.hp*.3) || (inTurn && r>=4);
    out.push({type:'heal',source:src,targetId:t.unitId,amount:u.stats.hp*(bonus?.12:.06)});
    if (count>=3 && t.unitId!==u.unitId) out.push(add(u,t,protection));
  }
  if (!heal) for (const t of c.getLivingUnits(u.side==='blue'?'red':'blue')) {
    out.push({type:'deal-damage',source:src,targetId:t.unitId,damageKind:'indirect',
      amount:Math.min(u.stats.hp*(count>=4?.15:.1),u.stats.attack*12)});
    if (count>=2) out.push({type:'change-action-gauge',source:src,targetId:t.unitId,amount:inTurn && r>=3 ? -25:-10});
  }
  if (count>=(heal?2:3)) {
    const options=team.flatMap(t=>t.statuses.filter(s=>c.isStatusDispellable(s.statusId)
      && ['control','debuff'].includes(c.getStatusCategory(s.statusId) ?? '')).map(s=>({t,s})));
    const limit=heal && count>=4 ? 4:2;
    for (let i=0;i<limit && options.length;i++) {
      const {t,s}=options.splice(Math.floor(c.random()*options.length),1)[0]!;
      out.push({type:'dispel-statuses',source:src,targetId:t.unitId,instanceIds:[s.instanceId],maxCount:1});
    }
  }
  return out;
}

export function installMusician(registry: ContentRegistry,h: HeroDefinition) {
  const singer=h.id===605;
  for (const id of singer ? [song,resonance,heard,harmony]:[rhythm,performances,quiet,protection])
    registry.registerStatus({id,category:id===protection?'buff':'mark',mechanicsCoverage:'partial',dispellable:id===protection,
      sealable:false,stackScope:'source-unit',durationOwner:id===protection?'target-turn':'permanent',refreshPolicy:'replace'});
  if (!singer) {
    h.initialize=(c,id)=>{
      const u=c.getUnit(id);
      return u && rank(u,6063)>=5 ? play(c,u,true,false):[];
    };
    h.handlers={'turn-end':{priority:42,handle(c,e) {
      if (e.type!=='turn-ended') return;
      const t=c.getUnit(e.unitId);
      if (!t) return;
      const out: EffectCommand[]=[];
      for (const u of all(c).filter(a=>a.heroId===606 && passivesEnabled(a))) {
        const r=rank(u,6062), old=has(u,rhythm);
        const count=(old?.stacks ?? 0)+(r>=2 && u.side!==t.side?2:1);
        if (count<(r>=4?8:10)) { out.push(add(u,u,rhythm,count)); continue; }
        if (old) out.push(remove(u,old));
        if (u.statuses.some(s=>c.getStatusCategory(s.statusId)==='control')) {
          if (r>=5) out.push({type:'change-action-gauge',source:source(u,6062),targetId:u.unitId,amount:50});
        } else out.push(...play(c,u,!clearMode(u),false));
      }
      return out;
    }}};
    return;
  }
  h.initialize=(c,id)=>{
    const u=c.getUnit(id);
    if (!u || allies(c,u).find(t=>t.heroId===605)?.unitId!==id) return [];
    const out: EffectCommand[]=[{type:'change-resource',source:source(u,6052),side:u.side,resourceId:'fire',amount:1},
      add(u,u,resonance,5)];
    if (rank(u,6052)>=5) for (const t of allies(c,u)) out.push(add(u,t,harmony));
    return out;
  };
  h.handlers={
    hit:{priority:44,handle(c,e) {
      if (e.type!=='damage' || e.suppressTargetPassiveTriggers) return;
      const t=c.getUnit(e.targetId);
      if (!t || t.unitKind==='summon' || t.hp<=0 || e.hpLost<=t.stats.hp*.1) return;
      const u=allies(c,t).find(a=>a.heroId===605 && passivesEnabled(a));
      if (!u || has(t,heard,u)) return;
      const stock=has(u,resonance);
      if (!stock) return;
      return [add(u,t,heard),{type:'change-status-stacks',targetId:u.unitId,source:stock.source,instanceId:stock.instanceId,amount:-1},
        {type:'restore-health',targetId:t.unitId,source:stock.source,amount:u.stats.hp*([.08,.10,.12,.15,.15][rank(u,6052)-1] ?? .08)}];
    }},
    'turn-start':{priority:35,handle(c,e) {
      if (e.type!=='turn-started') return;
      const out: EffectCommand[]=[];
      for (const t of all(c)) for (const s of t.statuses)
        if (s.statusId===heard || s.statusId===song && s.source.unitId===e.unitId) out.push(remove(t,s));
      const u=c.getUnit(e.unitId);
      if (u?.heroId===605 && passivesEnabled(u) && allies(c,u).find(a=>a.heroId===605)?.unitId===u.unitId)
        out.push(add(u,u,resonance,5));
      return out;
    }},
    'turn-end':{priority:43,handle(c,e) {
      if (e.type!=='turn-ended') return;
      const t=c.getUnit(e.unitId);
      if (!t) return;
      const out: EffectCommand[]=[];
      for (const s of t.statuses.filter(s=>s.statusId===song)) {
        const u=s.source.unitId && c.getUnit(s.source.unitId);
        out.push(remove(t,s));
        if (!u || u.hp<=0) continue;
        const next=allies(c,u).filter(a=>a.unitId!==t.unitId).sort((a,b)=>b.actionGauge-a.actionGauge)[0];
        if (!next) continue;
        if (s.stacks>1) out.push(add(u,next,song,s.stacks-1));
        out.push({type:'change-action-gauge',source:s.source,targetId:next.unitId,amount:25},
          {type:'restore-health',source:s.source,targetId:next.unitId,amount:u.stats.hp*.08});
      }
      return out;
    }},
    'unit-defeated':{priority:38,handle(c,e) {
      if (e.type!=='unit-defeated' || c.getUnit(e.unitId)?.heroId!==605) return;
      return all(c).flatMap(t=>t.statuses.filter(s=>s.source.unitId===e.unitId && [song,harmony].includes(s.statusId)).map(s=>remove(t,s)));
    }},
  };
}
