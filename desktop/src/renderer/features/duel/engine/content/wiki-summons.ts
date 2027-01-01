import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { BattleContext, UnitState, EffectCommand } from '../core/types';
import { passivesEnabled } from '../core/passive-eligibility';
import { createLineupDamageSkill, lineupIntent } from './lineup-damage-skill';
import type { ContentRegistry } from './registry';

const planet = 'status.hero.394.wiki-3';
const aura = 'status.hero.569.spring';
const counter = 'status.hero.569.basics';
const level = (u: UnitState,id: number) => u.skillLevels?.[String(id)] ?? u.skillLevel;
const param = (u: UnitState,id: number,n: number,fallback: number) =>
  skillNumber(battleSkillRow(id,level(u,id),u.awakeFilter),'param'+n) ?? fallback;
const src = (u: UnitState,id: number) => ({ kind: 'skill' as const,id: String(id),unitId: u.unitId });
const enemies = (c: BattleContext,u: UnitState) => c.getLivingUnits(u.side === 'blue' ? 'red':'blue');
const people = (c: BattleContext,u: UnitState) => c.getLivingUnits(u.side).filter(t=>t.unitKind !== 'summon');
export const companion = (c: BattleContext,u: UnitState) => c.getLivingUnits(u.side).find(t =>
  t.unitKind === 'summon' && t.heroId === u.heroId && t.summonedByUnitId === u.unitId);
function add(u: UnitState,t: UnitState,statusId: string,stacks: number): EffectCommand {
  const source = src(u,statusId === planet ? 3942 : 5693);
  return { type:'add-status', source, targetId:t.unitId, instance:{
    source, statusId, stacks, instanceId:statusId+':'+u.unitId+':'+t.unitId, duration:{kind:'permanent'},
    ...(statusId === aura ? { modifiers:[{ stat:'damage',operation:'percent',amount:param(u,5693,8,.2),
      condition:{ actionKind:'basic' } }] } : {}),
  } };
}

function bathe(c: BattleContext,u: UnitState,t: UnitState): EffectCommand[] {
  if (!passivesEnabled(u)) return [];
  const source = src(u,5692);
  const ratio = u.unitId === t.unitId && level(u,5692)>=2 ? param(u,5692,4,1.96) : param(u,5692,3,.98);
  const commands: EffectCommand[] = [{ type:'restore-health',source,targetId:t.unitId,
    amount:(c.getEffectiveStats(u.unitId) ?? u.stats).attack * ratio }];
  const chance = param(u,5692,1,.4);
  if (chance >= 1 || c.random()<chance) commands.push({ type:'dispel-statuses',source,targetId:t.unitId,
    filter:'debuff-or-control',maxCount:1,preferCategories:['control'] });
  return commands;
}

export function summonCompanion(c: BattleContext,u: UnitState): EffectCommand[] {
  const moon = u.heroId === 394;
  const source = src(u,moon ? 3942:5693);
  const current = companion(c,u);
  if (current) return moon ? [] : [
    { type:'restore-health',source,targetId:current.unitId,amount:current.stats.hp },
    ...people(c,u).flatMap(t=>bathe(c,u,t)),
  ];
  // Entity templates aren't in the extracted HERO table. Keep inferred scalings
  // isolated here pending validation against the summon templates.
  const hp = Math.max(1,Math.round(moon ? u.stats.hp * param(u,3942,11,.7) : u.stats.attack * param(u,5693,13,5.5)));
  const unitId = u.unitId+':'+source.id+':'+c.state.sides[u.side].length;
  const unit: UnitState = { unitId,heroId:u.heroId,unitKind:'summon',summonedByUnitId:u.unitId,
    displayName:moon ? '虚假之月':'别馆私汤',side:u.side,skillLevel:u.skillLevel,
    stats:{...u.stats,hp,speed:0},hp,actionGauge:moon ? 0:100*param(u,5693,4,.7),shield:0,statuses:[],resources:{} };
  const commands: EffectCommand[] = [{ type:'summon-unit',source,unit }];
  if (!moon) for (const t of people(c,u)) commands.push(add(u,t,aura,1));
  if (moon && u.awakeFilter !== 0) for (const t of enemies(c,u)) commands.push(add(u,t,planet,2));
  return commands;
}

export function installMoon(hero: HeroDefinition, basic: SkillDefinition) {
  hero.interceptDirectCast = (state,moon,random) => {
    const u = moon.summonedByUnitId && state.units[moon.summonedByUnitId];
    if (!u || u.hp <= 0 || u.heroId !== 394 || !passivesEnabled(u)) return false;
    const step = param(u,3942,4,.3);
    const bonus = level(u,3942)>=4 && step>0
      ? Math.floor(moon.hp / (Math.max(1,moon.stats.hp)*step)) * param(u,3942,3,.1) : 0;
    const chance = param(u,3942,1,.4)+bonus;
    return chance>=1 || random()<chance;
  };
  const execute = basic.execute;
  basic.execute = (c,i,p) => {
    const commands = [...execute(c,i,p)];
    const u = c.getUnit(i.actorId);
    const moon = u && companion(c,u);
    if (moon && u && level(u,3941)>=5) commands.push({type:'restore-health',source:src(u,3941),
      targetId:moon.unitId,amount:moon.stats.hp*.1});
    return commands;
  };
  hero.handlers = {
    'turn-end': {priority:39,handle(c,e) {
      if (e.type !== 'turn-ended') return;
      const t = c.getUnit(e.unitId);
      if (!t || t.unitKind === 'summon') return;
      const u = enemies(c,t).find(a=>a.heroId===394 && a.unitKind!=='summon' && level(a,3942)>=5 && passivesEnabled(a));
      if (!u || c.state.sides[u.side].some(k=>c.state.units[k]?.summonedByUnitId===u.unitId)) return;
      return [{type:'change-action-gauge',source:src(u,3942),targetId:u.unitId,amount:10}];
    }},
    'attack-end': {priority:42,handle(c,e) {
      if (e.type !== 'attack-ended' || e.source.kind !== 'skill' || !e.source.unitId) return;
      const a = c.getUnit(e.source.unitId);
      if (!a) return;
      const effects: EffectCommand[] = [];
      for (const hit of e.targetHealthChanges ?? []) {
        const t = c.getUnit(hit.targetId);
        if (!t || t.hp<=0 || t.side===a.side) continue;
        for (const s of t.statuses) {
          if (s.statusId!==planet || !s.source.unitId) continue;
          const u = c.getUnit(s.source.unitId);
          if (!u || u.hp<=0 || u.side!==a.side) continue;
          const n = Math.min(s.stacks,u.unitId===a.unitId ? 3:1);
          const source = src(u,3942);
          const stats = c.getEffectiveStats(u.unitId) ?? u.stats;
          const result = c.calculateDamage({attack:stats.attack,ratio:n*(t.unitKind==='monster'?.85:.55),
            defense:(c.getEffectiveStats(t.unitId) ?? t.stats).defense,critChance:stats.crit,critDamage:stats.critDamage},u,t);
          effects.push({type:'change-status-stacks',source,targetId:t.unitId,instanceId:s.instanceId,amount:-n},
            {type:'deal-damage',source,targetId:t.unitId,amount:result.amount,isCritical:result.isCritical,
              suppressTargetSoulTriggers:true,countsAsHit:false});
          const moon = companion(c,u);
          if (moon) effects.push({type:'restore-health',source,targetId:moon.unitId,amount:moon.stats.hp*.05*n});
        }
      }
      return effects;
    }},
  };
}

export function installSpring(registry: ContentRegistry,hero: HeroDefinition,skills: SkillDefinition[]) {
  for (const id of [aura,counter]) registry.registerStatus({id,category:'mark',mechanicsCoverage:'partial',
    dispellable:false,sealable:false,refreshPolicy:'replace',stackScope:'source-unit',durationOwner:'permanent'});
  hero.initialize = (c,id) => {
    const u = c.getUnit(id);
    return u && u.unitKind!=='summon' && level(u,5693)>=5 ? summonCompanion(c,u):[];
  };
  const basic = skills[0]!;
  const execute = basic.execute;
  basic.execute = (c,i,p) => {
    const u = c.getUnit(i.actorId);
    return execute(c,i,u && u.awakeFilter!==0 && companion(c,u) ? {...p,ratio:Number(p.ratio)*2}:p);
  };
  const cat = createLineupDamageSkill('5694',[1.25]);
  skills.push({...cat,actionKind:'skill',execute(c,i) {
    const u = c.getUnit(i.actorId);
    if (!u) return [];
    const pool = enemies(c,u);
    if (!pool.length) return [];
    const out: EffectCommand[] = [];
    for (let j=0;j<4;j++) {
      const t = pool[Math.floor(c.random()*pool.length)] ?? pool[0]!;
      for (const hit of cat.execute(c,{...i,targetIds:[t.unitId]},{ratio:1.25})) {
        if (hit.type==='deal-damage') out.push({...hit,suppressTargetSoulTriggers:true});
      }
    }
    return out;
  }});
  hero.handlers = {
    'effect-resolution': {priority:37,handle(c,e) {
      if (e.type!=='action-gauge-changed' || e.after<=e.before) return;
      const t = c.getUnit(e.unitId);
      if (!t || t.hp<=0 || t.unitKind==='summon') return;
      const out: EffectCommand[] = [];
      for (const u of people(c,t).filter(a=>a.heroId===569 && passivesEnabled(a))) {
        const spring = companion(c,u);
        if (!spring || e.before>=spring.actionGauge || e.after<spring.actionGauge) continue;
        out.push(...bathe(c,u,t));
        if (u.unitId===t.unitId && level(u,5693)>=3 && e.after<100)
          out.push({type:'change-action-gauge',source:src(u,5693),targetId:u.unitId,amount:100-e.after});
      }
      return out;
    }},
    'action-end': {priority:39,handle(c,e) {
      if (e.type!=='action-ended' || e.actionKind!=='basic' || !e.source.unitId) return;
      const a = c.getUnit(e.source.unitId);
      if (!a) return;
      const out: EffectCommand[] = [];
      for (const u of people(c,a).filter(t=>t.heroId===569 && passivesEnabled(t))) {
        const spring = companion(c,u);
        if (!spring) continue;
        const count = (spring.statuses.find(s=>s.statusId===counter)?.stacks ?? 0)+1;
        if (count<param(u,5693,2,6)) out.push(add(u,spring,counter,count));
        else {
          out.push({type:'remove-statuses',source:src(u,5694),targetId:spring.unitId,statusIds:[counter],reason:'consumed'});
          const enemy = enemies(c,u)[0];
          if (enemy) out.push({type:'schedule-action',source:src(u,5694),scheduling:'extra-action',freeCast:true,
            intent:lineupIntent(u.unitId,'5694',[enemy.unitId],'single')});
        }
      }
      return out;
    }},
    'unit-defeated': {priority:37,handle(c,e) {
      if (e.type!=='unit-defeated') return;
      const spring = c.getUnit(e.unitId);
      if (spring?.heroId!==569 || !spring.summonedByUnitId) return;
      const u = c.getUnit(spring.summonedByUnitId);
      if (!u) return;
      return people(c,u).flatMap(t=>t.statuses.filter(s=>s.statusId===aura && s.source.unitId===u.unitId)
        .map(s=>({type:'remove-status-instances' as const,source:s.source,targetId:t.unitId,instanceIds:[s.instanceId],reason:'expired' as const})));
    }},
  };
}
