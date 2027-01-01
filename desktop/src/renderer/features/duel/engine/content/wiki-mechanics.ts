import { attemptDebuff } from '../mechanics/control';
import { soulSuppressionStatusId } from '../core/soul-eligibility';
import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { BattleContext, EffectCommand, UnitState } from '../core/types';
import { passivesEnabled } from '../core/passive-eligibility';
import { calculateIndirectDamage } from '../mechanics/indirect-damage';
import { lineupIntent } from './lineup-damage-skill';

const rank = (u: UnitState, id: number) => u.skillLevels?.[String(id)] ?? u.skillLevel;
const source = (u: UnitState, id: number) => ({ kind: 'skill' as const, unitId: u.unitId, id: String(id) });
const key = (id: number) => 'status.hero.' + Math.floor(id / 10) + '.wiki-' + id % 10;
const find = (u: UnitState, id: number, owner = u.unitId) =>
  u.statuses.find(s => s.statusId === key(id) && s.source.unitId === owner);
const foes = (c: BattleContext, u: UnitState) => c.getLivingUnits(u.side === 'blue' ? 'red' : 'blue');
function mark(u: UnitState, target: UnitState, id: number, stacks: number, origin = id): EffectCommand {
  const statusId = key(id);
  return { type: 'add-status', source: source(u,origin), targetId: target.unitId, instance: {
    instanceId: statusId + ':' + u.unitId + ':' + target.unitId, statusId, source: source(u,origin), stacks,
    duration: id === 3843 ? { kind: 'count', remaining: 2, owner: 'target-turn' } : { kind: 'permanent' },
  } };
}
function consume(target: UnitState, s: UnitState['statuses'][number], count = 1): EffectCommand {
  return { type: 'change-status-stacks', targetId: target.unitId, source: s.source, instanceId: s.instanceId, amount: -count };
}
export const herbs = (u: UnitState, amount: number) => mark(u,u,5761,amount);
function refill(u: UnitState) {
  const deficit = 4 - (find(u,5761)?.stacks ?? 0);
  return deficit > 0 ? [herbs(u,deficit)] : [];
}
function healHerb(c: BattleContext, u: UnitState, target: UnitState): EffectCommand[] {
  const herb = find(u,5761);
  if (!herb) return [];
  const base = skillNumber(battleSkillRow(5761,rank(u,5761)), 'param2') ?? .4;
  const bonus = find(u,5763) ? [.12,.14,.16,.2,.2][rank(u,5763)-1] ?? .12 : 0;
  return [consume(u, herb), { type: 'heal', targetId: target.unitId, source: source(u,5761),
    amount: (c.getEffectiveStats(u.unitId) ?? u.stats).attack * (base + bonus) }];
}
export function summonSword(c: BattleContext, u: UnitState, level: number, actionGauge = 0): EffectCommand[] {
  if (c.getLivingUnits(u.side).some(t => t.summonedByUnitId === u.unitId && t.heroId === 591)) return [];
  const hp = Math.max(1, Math.round(u.stats.attack * (skillNumber(battleSkillRow(5912,level,u.awakeFilter),'param2') ?? 2.4)));
  const unitId = u.unitId + ':5912:' + c.state.sides[u.side].length;
  return [{ type: 'summon-unit', source: source(u,5912), unit: {
    unitId, heroId: 591, displayName: '龙胆蓝璃', unitKind: 'summon', summonedByUnitId: u.unitId,
    skillLevel: u.skillLevel, side: u.side, stats: { ...u.stats, hp }, hp,
    shield: 0, actionGauge, statuses: [], resources: {},
  } }];
}

function opening(hero: HeroDefinition, skills: SkillDefinition[]) {
  const id = hero.id;
  const slot = [388,601].includes(id) ? 3 : 2;
  const code = id * 10 + slot;
  hero.initialize = (c, unitId) => {
    const u = c.getUnit(unitId);
    if (!u || u.unitKind === 'summon') return [];
    const level = rank(u,code);
    if (id === 576) return refill(u);
    if (id === 561) return level >= 4 ? [mark(u,u,5612,4)] : [];
    if (level < 5) return [];
    const move = skills.find(s => s.id === String(code));
    if (!move) return [];
    let target: UnitState | undefined = u;
    if ([593,595,601].includes(id)) {
      const stat = id === 593 ? 'speed' : 'attack';
      const value = (t: UnitState) => (c.getEffectiveStats(t.unitId) ?? t.stats)[stat];
      target = (id === 593 ? foes(c,u) : c.getLivingUnits(u.side))
        .filter(t => t.unitKind !== 'summon' && (id !== 595 || t.unitId !== unitId))
        .sort((a,b) => value(b)-value(a))[0];
    }
    return target ? move.execute(c, lineupIntent(unitId,move.id,[target.unitId],move.target), { rank: level }) : [];
  };
}

export function installWikiMechanics(hero: HeroDefinition, skills: SkillDefinition[]) {
  const id = hero.id;
  const basic = skills[0]!;
  if ([388,561,576,586,590,591,593,595,601,603].includes(id)) opening(hero,skills);
  if (id === 595) installDream(hero);
  if (id === 593) {
    hero.beforeCalculateDamage = (input,a,_,state) => {
      if (a.heroId!==593 || !passivesEnabled(a)) return input;
      const marked = state.sides[a.side==='blue'?'red':'blue'].some(k=>{
        const t=state.units[k];
        return t && t.hp>0 && find(t,5932,a.unitId);
      });
      return marked ? {...input,defenseIgnore:(input.defenseIgnore ?? 0)+input.defense*.5} : input;
    };
    hero.handlers = {
      'turn-start': {priority:37,handle(c,e) {
        if (e.type!=='turn-started') return;
        const u=c.getUnit(e.unitId);
        const used=u && find(u,5934);
        return u && used ? [consume(u,used)] : [];
      }},
      'turn-end': {priority:37,handle(c,e) {
        if (e.type!=='turn-ended') return;
        const t=c.getUnit(e.unitId);
        if (!t) return;
        const out: EffectCommand[]=[];
        for (const u of foes(c,t)) if (u.heroId===593 && find(t,5932,u.unitId) && !find(u,5934) && passivesEnabled(u))
          out.push(mark(u,u,5934,1,5932),{type:'change-action-gauge',source:source(u,5932),targetId:u.unitId,amount:30});
        return out;
      }},
    };
  }
  if (id === 606) hero.modifyIncomingDamage = (_,t,n) => t.heroId === 606 && passivesEnabled(t)
    ? n * (1 - (skillNumber(battleSkillRow(6062,rank(t,6062)),'passive_attr_value') ?? .2)) : n;
  if (id === 591) {
    hero.handlers = {
      'attack-end': {priority:38,handle(c,e) {
        if (e.type!=='attack-ended' || e.shape!=='single' || !e.source.unitId || e.suppressSourcePassiveTriggers) return;
        const u = c.getUnit(e.source.unitId);
        if (u?.heroId===591 && u.unitKind!=='summon' && u.hp>0 && passivesEnabled(u)) return [mark(u,u,5911,1)];
      }},
      'unit-defeated': {priority:38,handle(c,e) {
        if (e.type!=='unit-defeated' || !e.defeatedBy?.unitId) return;
        const u = c.getUnit(e.defeatedBy.unitId), t = c.getUnit(e.unitId);
        if (u?.heroId!==591 || u.unitKind==='summon' || !t || t.unitKind==='summon' || t.side===u.side
          || u.hp<=0 || !passivesEnabled(u)) return;
        return summonSword(c,u,rank(u,5912),t.actionGauge);
      }},
    };
    basic.canUse = (_,u) => u.unitKind !== 'summon';
    const policy = hero.policy!;
    hero.policy = (c,unitId) => {
      const u = c.getUnit(unitId);
      if (!u || u.unitKind !== 'summon') return policy(c,unitId);
      const t = foes(c,u).slice().sort((a,b) => a.hp-b.hp)[0];
      return t ? lineupIntent(unitId,'5914',[t.unitId],'single') : undefined;
    };
    skills.push({ id: '5914', actionKind: 'basic', target: 'single', targetRelation: 'enemy', levels: [{}],
      canUse: (_,u) => u.unitKind === 'summon',
      execute(c,intent) {
        const u = c.getUnit(intent.actorId);
        const t = c.getUnit(intent.targetIds[0]!);
        if (!u || !t) return [];
        const result = c.calculateDamage({ attack: (c.getEffectiveStats(u.unitId) ?? u.stats).hp, ratio: .5, defense: (c.getEffectiveStats(t.unitId) ?? t.stats).defense,
          critChance: u.stats.crit, critDamage: u.stats.critDamage },u,t);
        return [{ type: 'deal-damage', targetId: t.unitId, source: source(u,5914), amount: result.amount, isCritical: result.isCritical }];
      } });
    hero.interceptIncomingDamage = (state,_,t) => t.heroId === 591 && t.awakeFilter !== 0 && t.unitKind !== 'summon' && passivesEnabled(t)
      && state.sides[t.side].some(k => {
        const sword = state.units[k];
        return sword && sword.hp > 0 && sword.heroId === 591 && sword.summonedByUnitId === t.unitId;
      }) ? { amount: 0, effects: [] } : undefined;
  }
  if (id === 576) {
    basic.targetRelation = 'ally';
    basic.execute = (c,intent) => {
      const u = c.getUnit(intent.actorId), t = c.getUnit(intent.targetIds[0]!);
      return u && t ? healHerb(c,u,t) : [];
    };
    hero.handlers = {
      'turn-start': { priority: 38, handle(c,e) {
        if (e.type !== 'turn-started') return;
        const u = c.getUnit(e.unitId);
        return u?.heroId === 576 && u.hp > 0 ? refill(u) : [];
      } },
      'turn-end': { priority: 38, handle(c,e) {
        if (e.type !== 'turn-ended') return;
        return [...c.getLivingUnits('blue'),...c.getLivingUnits('red')].flatMap(u => {
          if (u.heroId !== 576 || !passivesEnabled(u)) return [];
          const t = c.getLivingUnits(u.side).filter(a => a.hp < a.stats.hp * .7)
            .sort((a,b) => a.hp/a.stats.hp - b.hp/b.stats.hp)[0];
          return t ? healHerb(c,u,t) : [];
        });
      } },
    };
  }
  if (id === 384 || id === 388) installMarks(hero,skills);
}

function installMarks(hero: HeroDefinition, skills: SkillDefinition[]) {
  const powder = hero.id === 384;
  const code = powder ? 3843 : 3882;
  if (!powder) hero.beforeCalculateDamage = (input,a,t) => {
    if (a.heroId === 388 && find(a,3883) && rank(a,3883)>=2)
      return {...input,defenseIgnore:(input.defenseIgnore ?? 0)+200};
    if (t.heroId!==388 || !passivesEnabled(t) || rank(t,3882)<5) return input;
    return {...input,critChance:Math.max(0,input.critChance-.2*(find(a,3882,t.unitId)?.stacks ?? 0))};
  };
  const basic = skills[0]!;
  const execute = basic.execute;
  basic.execute = (c,intent,p) => {
    const u = c.getUnit(intent.actorId), t = c.getUnit(intent.targetIds[0]!);
    const effects = [...execute(c,intent,p)];
    if (u && t && (powder ? rank(u,3841) >= 5 : passivesEnabled(u))) effects.push(...(powder ? [mark(u,t,code,1,3841)] : applyLeaves(c,u,t)));
    return effects;
  };
  if (!powder) basic.canUse = (_,u) => !find(u,3883);
  if (!powder) skills.push({ id: '3884', actionKind: 'basic', target: 'single', targetRelation: 'enemy',
    levels: [{}], canUse: (_,u) => !!find(u,3883),
    execute(c,intent) {
      const u = c.getUnit(intent.actorId);
      if (!u) return [];
      const form = find(u,3883);
      if (!form) return [];
      const row = battleSkillRow(3884,rank(u,3881));
      const effects: EffectCommand[] = [];
      let t = c.getUnit(intent.targetIds[0]!);
      const stacks = (a: UnitState) => find(a,3882,u.unitId)?.stacks ?? 0;
      for (let i=0; t && i <= (skillNumber(row,'param1') ?? 1); i++) {
        effects.push(...execute(c,{ ...intent, targetIds: [t.unitId] },{ ratio: skillNumber(row,'addDmg') ?? .75 })
          .map(e => e.type === 'deal-damage' ? { ...e, source: source(u,3884) } : e));
        if (passivesEnabled(u)) effects.push(...applyLeaves(c,u,t));
        const last = t.unitId;
        t = foes(c,u).filter(a => a.unitId !== last).sort((a,b) => stacks(b)-stacks(a))[0];
      }
      if (c.state.activeTurnUnitId === u.unitId || c.state.activeTurnUnitId == null && !c.state.activeActionScheduling) {
        effects.push(consume(u,form));
        if (form.stacks===1) effects.push(...removeGuard(c,u));
      }
      return effects;
    } });
  hero.modifyIncomingDamage = (a,t,n,kind) => {
    if (t.heroId !== hero.id) return n;
    if (powder) return passivesEnabled(t) ? n * (1 - .05 * (find(a,3843,t.unitId)?.stacks ?? 0)) : n;
    if (!find(t,3883)) return n;
    const upgraded = rank(t,3883) >= 4;
    return n * (kind === 'indirect' ? upgraded ? 1.1 : 1.2 : upgraded ? .7 : .8);
  };
  hero.handlers = {
    'unit-defeated': {priority:34,handle(c,e) {
      if (powder || e.type!=='unit-defeated') return;
      const u=c.getUnit(e.unitId);
      if (u?.heroId===388) return removeGuard(c,u);
    }},
    hit: {priority:34,handle(c,e) {
      if (powder || e.type!=='damage' || e.amount<=0 || e.suppressTargetPassiveTriggers || !e.source.unitId) return;
      const a=c.getUnit(e.source.unitId), t=c.getUnit(e.targetId);
      if (!a || !t || t.side===a.side || t.hp<=0 || a.hp<=0) return;
      const out: EffectCommand[]=[];
      for (const u of c.getLivingUnits(t.side)) {
        if (u.heroId!==388 || !find(t,3884,u.unitId) || find(t,3885,u.unitId) || !find(u,3883)) continue;
        out.push(mark(u,t,3885,1,3883),...applyLeaves(c,u,a));
      }
      return out;
    }},
    'turn-start': { priority: 34, handle(c,e) {
      if (e.type !== 'turn-started') return;
      const t = c.getUnit(e.unitId);
      if (!t || t.hp <= 0) return;
      const effects: EffectCommand[] = [];
      if (!powder) for (const a of [...c.getLivingUnits('blue'),...c.getLivingUnits('red')])
        for (const s of a.statuses) if ([key(3885),key(3886)].includes(s.statusId)) effects.push(consume(a,s));
      for (const s of t.statuses) {
        if (s.statusId !== key(code) || !s.source.unitId) continue;
        const u = c.getUnit(s.source.unitId);
        if (!u) continue;
        const stats = c.getEffectiveStats(u.unitId) ?? u.stats;
        const result = calculateIndirectDamage({ attack: stats.attack, defense: (c.getEffectiveStats(t.unitId) ?? t.stats).defense,
          ratio: (powder ? .45 : .1) * s.stacks, critDamage: stats.critDamage,
          defenseIgnore: powder && s.stacks >= 4 && rank(u,3843) >= 3 ? s.stacks * 30 : 0 }, c.random);
        effects.push({ type: 'deal-damage', source: s.source, targetId: t.unitId, damageKind: 'indirect',
          amount: result.amount, isCritical: result.isCritical });
      }
      return effects;
    } },
    'turn-end': { priority: 34, handle(c,e) {
      if (e.type !== 'turn-ended') return;
      const t = c.getUnit(e.unitId);
      if (!t) return;
      const effects: EffectCommand[] = [];
      for (const s of t.statuses) {
        if (s.statusId !== key(code) || (powder && s.stacks < 7)) continue;
        effects.push(consume(t,s,powder ? 5 : 1));
        const u = s.source.unitId && c.getUnit(s.source.unitId);
        if (powder && u) effects.push(...attemptDebuff(c,{ source: s.source, targetId: t.unitId,
          statusId: soulSuppressionStatusId, baseChance: 1, duration: { kind: 'count', remaining: 1, owner: 'target-turn' } }));
        if (powder && u && u.hp > 0 && rank(u,3843) >= 4)
          effects.push({ type: 'heal', source: s.source, targetId: u.unitId, amount: u.stats.hp * .08 });
      }
      return effects;
    } },
    'effect-resolution': { priority: 35, handle(c,e) {
      if (e.source?.id === 'turn-motion') return;
      if (!powder) {
        const effects: EffectCommand[]=[];
        if (e.type==='action-gauge-changed' && e.source.id!=='3882' && e.after-e.before>=30) {
          const t=c.getUnit(e.unitId);
          if (t) for (const u of foes(c,t)) if (u.heroId===388 && rank(u,3882)>=4 && passivesEnabled(u))
            effects.push(...applyLeaves(c,u,t));
        }
        if (e.type==='status-added' && e.source.unitId && c.getStatusCategory(e.instance.statusId)==='debuff'
          && ![key(3882),key(3887)].includes(e.instance.statusId)) {
          const a=c.getUnit(e.source.unitId), t=c.getUnit(e.targetId);
          if (a && t && t.side!==a.side) for (const u of c.getLivingUnits(t.side))
            if (u.heroId===388 && rank(u,3882)>=3 && passivesEnabled(u) && !find(u,3886))
              effects.push(mark(u,u,3886,1,3882),...applyLeaves(c,u,a));
        }
        return effects;
      }
      const targetId = e.type === 'action-gauge-changed' && e.after > e.before ? e.unitId
        : (e.type === 'healing' || e.type === 'health-restored') && e.hpGained > 0 ? e.targetId : undefined;
      const t = targetId && c.getUnit(targetId);
      if (!t) return;
      return foes(c,t).flatMap(u => {
        const s = find(t,3843,u.unitId);
        return u.heroId === 384 && passivesEnabled(u) && s && s.stacks < 7 ? [mark(u,t,3843,1)] : [];
      });
    } },
    'attack-end': { priority: 35, handle(c,e) {
      if (e.type !== 'attack-ended') return;
      if (!powder) {
        const u=e.source.unitId && c.getUnit(e.source.unitId);
        if (!u || u.heroId!==388 || !passivesEnabled(u)) return;
        const stats=c.getEffectiveStats(u.unitId) ?? u.stats;
        const out: EffectCommand[]=[];
        for (const hit of e.targetHealthChanges ?? []) {
          const t=c.getUnit(hit.targetId);
          if (!t || t.hp<=0 || !find(t,3887,u.unitId)) continue;
          const damage=calculateIndirectDamage({attack:stats.attack,ratio:.8,critDamage:stats.critDamage,
            defense:(c.getEffectiveStats(t.unitId) ?? t.stats).defense},c.random);
          out.push({type:'deal-damage',source:source(u,3882),targetId:t.unitId,amount:damage.amount,
            damageKind:'indirect',isCritical:damage.isCritical,countsAsHit:false});
        }
        return out;
      }
      if (e.actionKind !== 'basic') return;
      const effects: EffectCommand[] = [];
      for (const targetId of new Set(e.targetHealthChanges?.map(h => h.targetId) ?? e.selectedTargetIds ?? [])) {
        const u = c.getUnit(targetId);
        if (u?.heroId !== 384 || rank(u,3843) < 2) continue;
        for (const t of foes(c,u)) {
          const s = find(t,3843,u.unitId);
          if (s) effects.push(consume(t,s));
        }
      }
      return effects;
    } },
  };
}

function removeGuard(c: BattleContext,u: UnitState): EffectCommand[] {
  const out: EffectCommand[]=[];
  for (const ally of c.getLivingUnits(u.side)) {
    const guard=find(ally,3884,u.unitId);
    if (guard) out.push(consume(ally,guard));
  }
  return out;
}

function applyLeaves(c: BattleContext,u: UnitState,t: UnitState): EffectCommand[] {
  if ((find(t,3882,u.unitId)?.stacks ?? 0)>=5) {
    const sourceRef=source(u,3882);
    const out: EffectCommand[]=[{type:'add-status',source:sourceRef,targetId:t.unitId,instance:{
      statusId:key(3887),instanceId:key(3887)+':'+u.unitId+':'+t.unitId,source:sourceRef,stacks:1,
      duration:{kind:'count',remaining:2,owner:'target-turn'},values:{actionAdvanceRate:.5},
    }}];
    if (c.state.activeTurnUnitId && c.state.activeTurnUnitId!==u.unitId)
      out.push({type:'change-action-gauge',targetId:u.unitId,source:sourceRef,amount:40});
    return out;
  }
  const effect=mark(u,t,3882,1);
  if (effect.type!=='add-status' || rank(u,3882)<5) return [effect];
  return [{...effect,instance:{...effect.instance,modifiers:[
    {stat:'attack',operation:'percent',amount:-.1,perStack:true},
    {stat:'defense',operation:'percent',amount:-.1,perStack:true},
  ]}}];
}

function installDream(hero: HeroDefinition) {
  hero.interceptIncomingDamage=(state,_,t) => {
    if (state.activeTurnUnitId!==t.unitId) return;
    const guard=t.statuses.find(s=>s.statusId===key(5952));
    const u=guard?.source.unitId && state.units[guard.source.unitId];
    if (u && u.hp>0 && rank(u,5952)>=2 && passivesEnabled(u)) return {amount:0,effects:[]};
  };
  hero.handlers={
    'attack-end':{priority:43,handle(c,e) {
      if (e.type!=='attack-ended' || !e.source.unitId || e.suppressTargetPassiveTriggers) return;
      const a=c.getUnit(e.source.unitId);
      if (!a || a.hp<=0) return;
      const out: EffectCommand[]=[];
      for (const hit of e.targetHealthChanges ?? []) {
        const t=c.getUnit(hit.targetId);
        const guard=t?.statuses.find(s=>s.statusId===key(5952));
        const u=guard?.source.unitId && c.getUnit(guard.source.unitId);
        if (!u || u.side===a.side || u.hp<=0 || rank(u,5952)<4 || !passivesEnabled(u)) continue;
        const origin=source(u,5952);
        out.push({type:'add-status',source:origin,targetId:a.unitId,instance:{
          statusId:key(5955),instanceId:key(5955)+':'+u.unitId+':'+a.unitId,source:origin,stacks:1,
          modifiers:[{stat:'damage',operation:'percent',amount:-.3}],duration:{kind:'count',remaining:2,owner:'target-turn'},
        }});
      }
      return out;
    }},
    'turn-start':{priority:34,handle(c,e) {
      if (e.type!=='turn-started') return;
      const t=c.getUnit(e.unitId);
      const curse=t?.statuses.find(s=>s.statusId===key(5955));
      const u=curse?.source.unitId && c.getUnit(curse.source.unitId);
      if (t && curse && u) return [{type:'deal-damage',source:curse.source,targetId:t.unitId,
        damageKind:'indirect',amount:u.stats.hp*.08}];
    }},
    'action-end':{priority:43,handle(c,e) {
      if (e.type!=='action-ended' || e.actionKind!=='skill' || !e.source.unitId) return;
      const a=c.getUnit(e.source.unitId);
      if (a?.unitKind!=='onmyoji') return;
      const team=c.getLivingUnits(a.side);
      const out: EffectCommand[]=[];
      for (const u of team.filter(x=>x.heroId===595 && passivesEnabled(x))) {
        const t=team.find(x=>find(x,5952,u.unitId));
        if (t) {
          out.push({type:'restore-health',source:source(u,5952),targetId:t.unitId,amount:(t.stats.hp-t.hp)*.2});
          if (a.heroId===10) out.push({type:'change-action-gauge',source:source(u,5952),targetId:t.unitId,amount:40});
        }
        if (a.heroId===10 && rank(u,5953)>=5) out.push({type:'schedule-action',source:source(u,5953),
          scheduling:'extra-action',freeCast:true,intent:lineupIntent(u.unitId,'5953',foes(c,u).map(x=>x.unitId),'all-enemies')});
      }
      return out;
    }},
  };
}
