import { installTime, replenishTime, spendTime, climb, escorts, extendEscorts, installCatKing, installMountain, scorch } from './wiki-form-effects';
import { entrust, installEbisu } from './morning-ebisu';
import { beginSong, clearMode, installMusician, play } from './wiki-musicians';
import { companion, installMoon, installSpring, summonCompanion } from './wiki-summons';
import { installWikiMechanics, summonSword, herbs } from './wiki-mechanics';
import { battleSkillRow, skillNumber } from '../../../../../shared/game-skill-data';
import { attemptControl } from '../mechanics/control';
import { heroSkillsCatalog } from '../../../../../shared/hero-skills-data';
import type { HeroDefinition, SkillDefinition } from '../core/definitions';
import type { ActionIntent, BattleContext, EffectCommand, StatModifier, UnitState } from '../core/types';
import { createLineupDamageSkill, lineupIntent } from './lineup-damage-skill';
import type { ContentRegistry } from './registry';

// Card conditions from https://yys.huijiwiki.com/wiki/式神AI. These are partial
// implementations for heroes that otherwise have only a generic basic attack.
type Aim = 'self' | 'ally' | 'enemy' | 'team' | 'area';
const moves: Record<number, Record<number, Aim>> = {
  609: { 2: 'ally', 3: 'enemy' }, 606: { 4: 'team', 5: 'area' }, 605: { 3: 'team' },
  604: { 2: 'enemy', 3: 'area' }, 603: { 2: 'self', 3: 'enemy' },
  602: { 2: 'ally', 3: 'area', 4: 'area' }, 601: { 3: 'ally' }, 596: { 3: 'ally' },
  595: { 2: 'ally', 3: 'area', 4: 'area' }, 593: { 2: 'enemy', 3: 'enemy' }, 591: { 2: 'self', 3: 'enemy' },
  590: { 2: 'self', 3: 'enemy', 4: 'enemy' }, 586: { 2: 'self', 3: 'team' }, 584: { 2: 'self', 3: 'area' },
  583: { 2: 'ally', 3: 'area' }, 580: { 3: 'ally' }, 578: { 2: 'enemy', 3: 'self' },
  577: { 2: 'self', 3: 'area' }, 576: { 3: 'self' }, 574: { 3: 'self' },
  570: { 2: 'ally', 3: 'area' }, 569: { 3: 'self' }, 566: { 3: 'ally' },
  565: { 3: 'team' }, 564: { 2: 'self', 3: 'ally' }, 563: { 31: 'team', 33: 'self' },
  562: { 2: 'ally', 3: 'self' }, 561: { 2: 'self', 3: 'ally' },
  557: { 2: 'ally', 3: 'area' }, 554: { 2: 'ally', 3: 'ally' }, 551: { 3: 'enemy' },
  550: { 3: 'area' }, 500: { 3: 'ally' }, 398: { 2: 'enemy', 3: 'area' },
  394: { 2: 'self', 3: 'area' }, 393: { 2: 'ally', 3: 'team' }, 388: { 3: 'self' },
  386: { 3: 'enemy' }, 384: { 3: 'area' },
};

const key = (id: number, slot: number) => 'status.hero.' + id + '.wiki-' + slot;
const ratio = (unit: UnitState) => unit.hp / Math.max(1, unit.stats.hp);
const mark = (unit: UnitState, id: number, slot: number) => unit.statuses.find(s => s.statusId === key(id, slot));
function highest(units: readonly UnitState[], score: (unit: UnitState) => number) {
  return units.reduce((a, b) => score(b) > score(a) ? b : a);
}
function choose(context: BattleContext, actor: UnitState, skills: SkillDefinition[]): ActionIntent | undefined {
  const id = actor.heroId;
  const actorId = actor.unitId;
  const enemies = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue');
  if (!enemies.length) return;
  const team = context.getLivingUnits(actor.side);
  const allies = team.filter(u => u.unitKind !== 'summon');
  const others = allies.filter(u => u.unitId !== actorId);
  const random = (units: readonly UnitState[]) => units.length < 2 ? units[0]! :
    units[Math.min(units.length - 1, Math.floor(context.random() * units.length))]!;
  const attack = (u: UnitState) => context.getEffectiveStats(u.unitId)?.attack ?? u.stats.attack;
  const fire = context.state.resources[actor.side]?.fire ?? 0;
  const skill = (slot: number) => skills.find(s => s.id === String(id) + slot)!;
  const ready = (slot: number) => {
    const s = skill(slot);
    const rank = actor.skillLevels?.[s.id] ?? actor.skillLevel;
    return fire >= (skillNumber(battleSkillRow(s.id, rank, actor.awakeFilter), 'consumeVal') ?? s.resourceCostsByLevel?.[Math.min(4, rank - 1)]?.amount ?? s.resourceCost?.amount ?? 0);
  };
  let slot = 3;
  let ally = highest(allies, attack);
  let enemy = highest(enemies, u => u.hp);
  const own = (n: number) => mark(actor, id, n);
  const onTeam = (n: number) => allies.find(u => mark(u, id, n));
  const basic = (): ActionIntent => id === 576
    ? { actorId, skillId: '5761', targetRelation: 'ally', shape: 'single',
      targetIds: [highest(allies, u => -u.hp / u.stats.hp).unitId] }
    : lineupIntent(actorId, skills[0]!.id, [enemies[0]!.unitId], 'single');
  switch (id) {
    case 609: if (!ready(3)) slot = 2; break;
    case 606: slot = clearMode(actor) ? 5 : 4; break;
    case 604:
      if (!enemies.some(u => mark(u, id, 2))) { slot = 2; enemy = highest(enemies, attack); }
      else enemy = random(enemies);
      break;
    case 603: case 590: case 586: case 584: slot = own(2) ? 3 : 2; break;
    case 591: slot = team.some(u => u.summonedByUnitId === actorId && u.heroId === id) ? 3 : 2; break;
    case 602: slot = others.length && (own(3)?.stacks ?? 0) < others.length ? 3 : 4;
      if (!ready(slot)) slot = 2; break;
    case 601: {
      const free = allies.filter(u => !mark(u, id, 3));
      if (free.length) ally = highest(free, attack);
      break;
    }
    case 596: if (allies.length <= 2) return basic(); break;
    case 595:
      if (others.length && !onTeam(2)) { slot = 2; ally = highest(others,attack); }
      else slot = team.some(u=>u.heroId===10 && u.unitKind==='onmyoji') ? 3:4;
      break;
    case 557: case 554:
      if (!others.length) return basic();
      slot = onTeam(2) ? 3 : 2;
      ally = (id === 554 && onTeam(2)) || highest(others, attack);
      break;
    case 593: if (!enemies.some(u => mark(u, id, 2))) { slot = 2; enemy = highest(enemies, u => -u.hp); } break;
    case 583: slot = onTeam(2) ? 3 : 2; break;
    case 580: if (!others.length) return basic(); ally = highest(others, attack); break;
    case 578: if (own(3)) slot = 2; break;
    case 577: if (!ready(3)) slot = 2; break;
    case 570: if ((own(2)?.stacks ?? 0) < 7) { slot = 2; ally = highest(allies, u => -u.hp); }
      else enemy = highest(enemies, u => -u.hp); break;
    case 388: if (own(3)) return lineupIntent(actorId, '3884', [enemy.unitId], 'single'); break;
    case 566:
      if (!others.length) return basic();
      ally=others.find(t=>mark(t,566,3)) ?? highest(others,attack);
      break;
    case 569: if (companion(context,actor)) return basic(); break;
    case 564: slot = allies.every(u => ratio(u) > .5) ? 2 : 3; ally = highest(allies, u => -ratio(u)); break;
    case 563: slot = !own(31) || fire >= 5 ? 31 : 33; if (!ready(slot)) slot = 31; break;
    case 562: if (!ready(3) && others.length) { slot = 2; ally = highest(others, attack); } break;
    case 561:
      if ((own(2)?.stacks ?? 0) < 3) slot = 2;
      else if (others.length) ally = random(others);
      else return basic();
      break;
    case 551: if (!own(1) || enemies.length === 1 && allies.every(u => mark(u, id, 3))) return basic(); break;
    case 500: {
      const free = allies.filter(u => !u.shield && !u.statuses.some(s => context.getStatusCategory(s.statusId) === 'shield'));
      ally = random(free.length ? free : allies); break;
    }
    case 398: {
      const valid = enemies.filter(u => u.unitKind !== 'summon');
      const feared = valid.find(u => mark(u, id, 2));
      if (!feared || (mark(feared, id, 2)?.stacks ?? 0) < 8) {
        slot = 2; enemy = feared ?? random(valid.length ? valid : enemies);
      }
      break;
    }
    case 394: if (!own(2) && !team.some(u => u.unitKind === 'summon')) slot = 2; break;
    case 393: if (!ready(3) || own(3)) {
      slot = 2;
      ally = highest(allies, u => u.statuses.filter(s => ['debuff', 'control'].includes(context.getStatusCategory(s.statusId) ?? '')).length);
    } break;
  }
  if (!ready(slot)) return basic();
  const action = skill(slot);
  const targetIds = action.target === 'self' ? [actorId] : action.target === 'all-allies' ? team.map(u => u.unitId)
    : action.target === 'all-enemies' ? enemies.map(u => u.unitId) : [action.targetRelation === 'ally' ? ally.unitId : enemy.unitId];
  return { actorId, skillId: action.id, shape: action.target, targetRelation: action.targetRelation, targetIds,
    ...([604, 584, 577, 570, 394].includes(id) && action.target === 'all-enemies' ? { selectedTargetId: enemy.unitId } : {}) };
}

function resolve(context: BattleContext, intent: ActionIntent, slot: number, rank: number): EffectCommand[] {
  const actor = context.getUnit(intent.actorId);
  const target = context.getUnit(intent.selectedTargetId ?? intent.targetIds[0]!);
  if (!actor || !target) return [];
  const id = actor.heroId;
  const source = { kind: 'skill' as const, id: intent.skillId, unitId: actor.unitId };
  const commands: EffectCommand[] = [];
  const allies = context.getLivingUnits(actor.side).filter(u => u.unitKind !== 'summon');
  const enemies = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue');
  const power = context.getEffectiveStats(actor.unitId)?.attack ?? actor.stats.attack;
  const level = (...values: number[]) => values[Math.min(rank, values.length) - 1]!;
  const gauge = (u: UnitState, amount: number) => commands.push({ type: 'change-action-gauge', source, targetId: u.unitId, amount });
  const heal = (u: UnitState, amount: number) => commands.push({ type: 'heal', source, targetId: u.unitId, amount });
  const loss = (u: UnitState, amount: number) => commands.push({ type: 'lose-life', source, targetId: u.unitId, amount });
  const supply = (amount: number) => commands.push({ type: 'change-resource', source, side: actor.side, resourceId: 'fire', amount });
  function add(u: UnitState, turns: number, stacks = 1, modifiers: StatModifier[] = [], shield = 0, index = slot) {
    const statusId = key(id, index);
    commands.push({ type: 'add-status', source, targetId: u.unitId, instance: {
      instanceId: statusId + ':' + actor!.unitId + ':' + u.unitId, statusId, source, stacks, modifiers,
      duration: turns ? { kind: 'count', owner: 'target-turn', remaining: turns } : { kind: 'permanent' },
      ...(shield ? { values: { shieldRemaining: shield } } : {}),
    } });
  }
  function hit(units: readonly UnitState[], hits: number, percent: number) {
    const attack = createLineupDamageSkill(intent.skillId, [percent / 100]);
    commands.push(...attack.execute(context, { ...intent, targetIds: units.map(u => u.unitId) }, { hits, ratio: percent / 100 }));
  }
  const count = mark(actor, id, slot)?.stacks ?? 0;
  switch (Number(intent.skillId)) {
    case 6092: add(target, 1); break;
    case 6093: add(target, rank >= 2 ? 2 : 1); allies.forEach(u => gauge(u, level(10, 10, 15, 15, 20))); break;
    case 6064: case 6065:
      commands.push(...play(context,actor,slot===4,!context.state.activeActionScheduling));
      break;
    case 6053:
      commands.push(...beginSong(context,actor));
      allies.forEach(u => add(u, 1, 1, [{ stat: 'critDamage', operation: 'flat', amount: level(.15,.2,.25,.3) }]));
      break;
    case 6042: if (context.random() < .5) add(target, 2); break;
    case 6043:
      if (power * 6 > actor.hp) { hit(enemies, 1, 100); hit([target], 1, level(265,275,275,300)); }
      else {
        for (const u of enemies) commands.push({ type: 'deal-damage', source, targetId: u.unitId,
          amount: Math.min(actor.stats.hp * .1, actor.stats.attack * 16) });
        commands.push({ type: 'deal-damage', source, targetId: target.unitId,
          amount: Math.min(actor.stats.hp * .21, actor.stats.attack * 16) });
      }
      break;
    case 6032: add(actor, 3); break;
    case 6033: hit([target], 1, level(300,330,330,360)); break;
    case 6022: {
      const controls = target.statuses.filter(s => context.getStatusCategory(s.statusId) === 'control');
      if (controls.length) commands.push({ type: 'remove-status-instances', source, targetId: target.unitId,
        instanceIds: controls.map(s => s.instanceId), reason: 'consumed' });
      break;
    }
    case 6023: {
      const donor = allies.filter(u => u.unitId !== actor.unitId)[count];
      if (donor) gauge(donor, 20);
      add(actor, 0, count + 1); hit(enemies, 3, level(35,40,40,45,50)); break;
    }
    case 6024: hit(enemies, 3, 40); break;
    case 6013:
      loss(actor, actor.hp * .24);
      add(target, 0, 1, [{ stat: 'critDamage', operation: 'flat', amount: rank >= 3 ? .6 : .3 }]);
      if (rank >= 2) add(actor, 0, 1, [], actor.hp * .24, 20);
      if (rank >= 4) supply(3); break;
    case 5963: add(target, 2, 2, [{ stat: 'hurtReductionRate', operation: 'flat', amount: .4 }]); break;
    case 5952:
      heal(target,(target.stats.hp-target.hp)*.2);
      for (const ally of allies) {
        const previous = mark(ally,595,2);
        if (previous && ally.unitId!==target.unitId) commands.push({type:'remove-status-instances',source,
          targetId:ally.unitId,instanceIds:[previous.instanceId],reason:'replaced'});
        if (ally.unitKind==='onmyoji') gauge(ally,previous && rank>=3 ? 50:30);
      }
      add(target,2);
      break;
    case 5953: case 5954: {
      const full = slot===3;
      const r = actor.skillLevels?.['5953'] ?? actor.skillLevel;
      const ratio = skillNumber(battleSkillRow(intent.skillId,r,actor.awakeFilter),'param4') ?? (full?.2:.14);
      for (const u of enemies) {
        commands.push({type:'deal-damage',source,targetId:u.unitId,damageKind:'indirect',amount:actor.stats.hp*ratio});
        add(u,2,1,[{stat:'damage',operation:'percent',amount:-.3}],0,5);
        if (!full && r>=5) add(u,3,1,[{stat:'hurtReductionRate',operation:'flat',amount:-.3}],0,7);
      }
      for (const ally of allies) {
        if (full && r>=3) heal(ally,(ally.stats.hp-ally.hp)*.2);
        if (!full && r>=3) add(ally,3,1,[{stat:'hurtReductionRate',operation:'flat',amount:.3}],0,6);
      }
      break;
    }
    case 5932: add(target, 0); break;
    case 5933: hit([target], 6, level(50,55,55,60)); break;
    case 5912: commands.push(...summonSword(context, actor, rank)); break;
    case 5913: {
      const blade = mark(actor,591,1);
      const burst = (blade?.stacks ?? 0) >= 2;
      if (blade && burst) {
        commands.push({ type:'change-status-stacks',source,targetId:actor.unitId,instanceId:blade.instanceId,amount:-2 });
        const row = battleSkillRow(5913,rank,actor.awakeFilter);
        const ratio = skillNumber(row,'param2') ?? .88;
        hit(enemies.filter(t=>t.unitId!==target.unitId),1,ratio*100);
        hit([target],1,ratio*100*(1+(skillNumber(row,'param3') ?? 0)));
      }
      hit([target], burst ? 8:9, level(18,27));
      break;
    }
    case 5902:
      add(actor,4,1,[{stat:'hurtReductionRate',operation:'flat',amount:.4},
        {stat:'critDamage',operation:'flat',amount:Math.min(3,Math.max(0,context.getEffectiveStats(actor.unitId)?.resist ?? 0))}]);
      commands.push(...extendEscorts(actor));
      break;
    case 5904:
      hit([target],1+escorts(actor),(actor.skillLevels?.['5902'] ?? actor.skillLevel)>=4 ? 25+8*escorts(actor) : 25);
      return commands.map(e=>e.type==='deal-damage'?{...e,suppressSoulTriggers:true}:e);
    case 5903:
      hit([target],2,70);
      hit([target],1+escorts(actor),level(115,125,125,135));
      if (context.state.activeActionScheduling==='counter' && actor.statuses.some(s=>s.statusId==='status.hero.590.revenge' && s.stacks>=2))
        commands.push({type:'remove-statuses',source,targetId:actor.unitId,statusIds:['status.hero.590.escort','status.hero.590.swift'],reason:'consumed'});
      break;
    case 5862:
      add(actor,3);
      if (rank>=4) for (const t of enemies) commands.push(scorch(actor,t,3));
      break;
    case 5863: return climb(context,actor);
    case 5842: add(actor, 2); commands.push(...replenishTime(actor)); break;
    case 5843: {
      const inRift=!!mark(actor,584,2);
      const factor=inRift && rank>=3 ? 1.45:1;
      hit([target],3,82*factor);
      commands.push(...spendTime(actor,1));
      for (const rate of [12,24,level(136,161,161,186)]) hit(enemies,1,rate*factor);
      if (inRift && rank>=5) return commands.map(e=>e.type==='deal-damage'?{...e,suppressTargetSoulTriggers:true}:e);
      break;
    }
    case 5832: add(target, 2); break;
    case 5833: hit(enemies, 2, level(80,100,100,120)); break;
    case 5803: add(target, 1); break;
    case 5782: {
      for (const ally of allies) {
        const negative = ally.statuses.filter(s => context.isStatusDispellable(s.statusId)
          && ['control', 'debuff'].includes(context.getStatusCategory(s.statusId) ?? ''));
        const removed = negative.find(s => context.getStatusCategory(s.statusId) === 'control') ?? negative[0];
        if (removed) commands.push({ type: 'remove-status-instances', source, targetId: ally.unitId,
          instanceIds: [removed.instanceId], reason: 'consumed' });
      }
      const others = allies.filter(u => u.unitId !== actor.unitId);
      if (others.length) {
        const friend = highest(others, u => context.getEffectiveStats(u.unitId)?.attack ?? u.stats.attack);
        const assist = context.getUnit(friend.unitId);
        if (assist) commands.push(...createLineupDamageSkill(String(friend.heroId) + '1', [1]).execute(context,
          { ...intent, actorId: friend.unitId }, { ratio: 1 }));
      }
      break;
    }
    case 5783: add(actor, 2); break;
    case 5772:
      if (rank >= 4 && (context.state.resources[enemies[0]!.side]?.fire ?? 0) > 0) {
        commands.push({ type: 'change-resource', source, side: enemies[0]!.side, resourceId: 'fire', amount: -1 });
        supply(1);
      }
      break;
    case 5773:
      for (const u of enemies) {
        const mods: StatModifier[] = [{ stat: 'hit', operation: 'flat', amount: -.3 }];
        if (u.unitId === target.unitId && rank >= 3 && context.random() < level(.65,.7,.7,.75)) mods.push({ stat: 'defense', operation: 'flat', amount: -100 });
        add(u, 1, 1, mods);
      }
      break;
    case 5763: commands.push(herbs(actor, 2)); add(actor, 2); break;
    case 5743: {
      const weakest = highest(allies, u => -ratio(u));
      add(actor, 2, 1, [], power * 1.2);
      if (weakest.unitId !== actor.unitId) add(weakest, 2, 1, [], power * 1.2);
      break;
    }
    case 5702:
      add(actor, 0, Math.min(7, count + 2)); add(target, 2, 1, [], actor.stats.hp * .2, 20);
      if (count >= 5) heal(actor, actor.stats.hp * .25);
      break;
    case 5703:
      enemies.forEach(u => commands.push({ type: 'deal-damage', source, targetId: u.unitId, amount: actor.stats.hp * .14 }));
      add(target, 1); [...allies, ...enemies].forEach(u => loss(u, Math.min(u.stats.hp * .1, actor.stats.attack * 9))); break;
    case 5693: commands.push(...summonCompanion(context,actor)); break;
    case 5663: commands.push(...entrust(context,actor,target,rank)); break;
    case 5653: {
      const spent = Math.min(3, context.state.resources[actor.side]?.fire ?? 0);
      supply(-spent); allies.forEach(u => add(u, 1, u.unitId === actor.unitId ? Math.max(1, spent * 2) : 1)); break;
    }
    case 5642: loss(actor, actor.hp * .3); add(actor, 2, 1, [], actor.hp * .3); break;
    case 5643:
      heal(actor, (actor.stats.hp - actor.hp) * .3);
      if (actor.unitId !== target.unitId) heal(target, (target.stats.hp - target.hp) * .3);
      break;
    case 56331: allies.forEach(u => add(u, 2, 1, [{ stat: 'attack', operation: 'percent', amount: .3 }])); break;
    case 56333: supply(5); break;
    case 5622: add(target, 2); break;
    case 5623: add(actor, 2); break;
    case 5612: add(actor, 0, count + 1 + Math.floor(actor.stats.crit / (rank >= 3 ? .4 : .5))); break;
    case 5613:
      add(target, 2); enemies.forEach(u => commands.push({ type: 'deal-damage', source, targetId: u.unitId,
        damageKind: 'true', amount: actor.stats.defense * 1.5, suppressSoulTriggers: true })); break;
    case 5572: add(target, 0); break;
    case 5573: hit(enemies, 1, 120); break;
    case 5542: add(target, 0); break;
    case 5543: heal(target, target.stats.hp * .08); break;
    case 5513: hit([target], 1, 228); gauge(target, -40); break;
    case 5503: enemies.forEach(u => add(u, 2, 1, [{ stat: 'resist', operation: 'flat', amount: -.3 }])); break;
    case 5003:
      add(target, 3, 1, [], power * level(1.8,2,2.2)); gauge(actor, 30);
      if (actor.unitId !== target.unitId) gauge(target, 30); break;
    case 3982: add(target, 0, Math.min(8, (mark(target, id, 2)?.stacks ?? 0) + 4)); gauge(actor, 50); break;
    case 3983:
      for (const u of enemies) {
        const effect = attemptControl(context, { attemptId: intent.skillId + ':' + u.unitId, source, targetId: u.unitId,
          statusId: key(id, slot), controlType: '沉默', baseChance: level(.1,.11,.12,.13,.15) + (mark(u, id, 2)?.stacks ?? 0) * .1,
          duration: { kind: 'count', owner: 'target-turn', remaining: 1 } });
        if (effect) commands.push(effect);
      }
      break;
    case 3942: commands.push(...summonCompanion(context,actor)); break;
    case 3943: hit(enemies, 4, level(44,47,50,53,56)); add(target, 0, rank >= 5 ? 2 : 1); break;
    case 3932:
      for (const status of target.statuses) {
        if (!['control','debuff'].includes(context.getStatusCategory(status.statusId) ?? '') || status.duration.kind !== 'count') continue;
        commands.push({ type: 'remove-status-instances', source, targetId: target.unitId, instanceIds: [status.instanceId], reason: 'expired' });
        if (status.duration.remaining > 1) commands.push({ type: 'add-status', source: status.source, targetId: target.unitId,
          instance: { ...status, duration: { ...status.duration, remaining: status.duration.remaining - 1 } } });
      }
      break;
    case 3933: allies.forEach(u => { loss(u, u.hp * .5); add(u, 2, 1, [], u.stats.hp * .5); }); break;
    case 3883:
      add(actor, 0, 2);
      for (const ally of allies) add(ally,0,1,rank >= 3 ? [{stat:'defense', operation:'flat', amount:100}] : [],0,4);
      break;
    case 3863: hit([target], 1, 256); break;
    case 3843: enemies.forEach(u => add(u, 2, 3)); break;
  }
  return commands;
}

function defineMove(id: number, slot: number, aim: Aim): SkillDefinition {
  const skillId = String(id) + slot;
  const rows = heroSkillsCatalog.heroes[id]!.skills;
  const row = rows.flatMap(s => [s, ...s.extraSkills]).find(s => String(s.id) === skillId);
  if (!row) throw new Error('Missing client skill ' + skillId);
  const cost = (rank: number) => {
    if (id === 609 && slot === 2 && rank >= 2) return 2;
    if (id === 596 && rank >= 4) return 0;
    if ((id === 605 || id === 384) && rank >= 5) return row.cost - 1;
    return row.cost;
  };
  const ranks = [1,2,3,4,5];
  return { id: skillId, actionKind: 'skill',
    target: aim === 'self' ? 'self' : aim === 'area' ? 'all-enemies' : aim === 'team' ? 'all-allies' : 'single',
    targetRelation: aim === 'enemy' || aim === 'area' ? 'enemy' : 'ally',
    resourceCost: { resourceId: 'fire', amount: cost(1) },
    resourceCostsByLevel: ranks.map(rank => ({ resourceId: 'fire', amount: cost(rank) })),
    levels: ranks.map(rank => ({ rank })),
    execute(context, intent, parameters) { return resolve(context, intent, slot, Number(parameters.rank ?? 1)); },
  };
}

const limitations: Record<number, string> = {
  384: '粉妆同一来源多次触发的上限待核对。', // 粉婆婆
  386: '只结算末击，未模拟霹雳层数和随机前段。', // 我妻善逸
  388: '叶之护按每名携带者每回合触发一次，叶烬额外间接伤害等级待核对。', // 心狩鬼女红叶
  393: '扣血与护盾已接入，未实现到期生命翻转。', // 禅心云外镜
  394: '虚假之月生命暂按主人生命70%，防御继承和多层惑星引爆倍率待核。', // 月读
  398: '恐惧按同目标叠层，未模拟扩散。', // 天逆每
  500: '护盾初始倍率推定，未模拟反击。', // 神乐&定春
  550: '仅实现降抵抗，未模拟开屏姿态。', // 孔雀明王
  551: '普攻后以标记代替吸收森之灵，未实现溟种。', // 寻森小鹿男
  554: '保留缔结目标，未实现红蓝缘分效果。', // 纺愿缘结神
  557: '毁灭只驱动选技，未实现凋零、沉沦。', // 伊邪那美
  561: '护航减火待核对。', // 泷
  562: '幻境仅记状态，未结算减火和海凝。', // 鲸汐千姬
  563: '火量分界为推定，未模拟节奏代付及协奏。', // 初音未来
  564: '镜之旋律仅模拟护盾，未追加间接伤害。', // 镜音铃·连
  565: '未模拟福运守的结算与额外扭蛋。', // 福悦座敷童子
  566: '转移已接入事件、伤害、暴击、吸血、治疗、拦截。按受托方一回合归还，再次委任无控制时延至追加回合结束。清理借来的持续装备增益，已施加的独立状态按原时长保留。青女房借用期间共享出借方尚未消耗的保护，冰封后归还。归还时点及同类叠加待实测。', // 晨晖惠比寿
  569: '别馆私汤暂按初始攻击550%生命、70%行动条位置建模，实体模板待核。', // 猫川
  570: '按自身回合每次消耗两层推算解锁，未处理回合外反击。', // 祸津神
  574: '护盾持续时间推定，未实现先机与反击。', // 心友犬神
  576: '草药攻击光环及治疗暴击待核对。', // 夏目&猫老师
  577: '未模拟泛鬼火转换和长星锁后续效果。', // 鬼金羊
  578: '结界仅驱动选技，协战按基础伤害估计。', // 神酿星熊童子
  580: '只放置娃娃标记，未结算储能与后续效果。', // 晴思日和坊
  583: '时隙按标记近似，未模拟独立行动时序。', // 卑弥呼
  584: '已接入回溯、满层免控、累计失血消耗、每三层回满、减伤提速及三段单体后消耗再群攻。时之隙暂按两回合，时寂期间其他单位无法行动、造成伤害或使用御魂，回归覆盖压制青女房、保留不知火被动转形。时之隙回合外行动及致命保护顺序待实战核实。', // 时曜泷夜叉姬
  586: '已接入先机、炙烤叠层、归山治疗和八层崩山炙落。缺火系式神标签，减火、额外积层和炙烤追伤待核。', // 云间不见岳
  590: '护驾按总数与统一时长计算，四种阴阳师喵的附加效果待核。', // 妙主九命猫
  591: '剑继承主人速度与防御，雪爆按首段替换处理，叠层时点待核对。', // 雪御前
  593: '悬赏的孤立判定及速度阈值待核对。', // 妖刀姬·绯夜猎刃
  595: '梦山誓附加符咒暂按满级晴明参数，晴明冷却移除及拉条次数待核。', // 梦山白藏主
  596: '入梦和减伤仅处理主目标，未实现幻境全队效果。', // 神无月
  601: '启蒙的额外联动待核对。', // 思金神
  602: '以转移次数估算心火，未完整模拟解锁时机。', // 天火命铃彦姬
  603: '象鼓使用自身状态代替，未累计福威。', // 毗沙门天
  604: '骰子持续时间及高血量随机范围待核。', // 不相狐禅
  605: '韵转按持有者回合结束转移，共鸣以实际损失生命判断。', // 洛天依
  606: '沐清按主动奏乐交替，治疗基础倍率使用技能表 param1，文本显示8%待核。', // 言和
  609: '易碎、刹那仅记状态，未处理阵亡友方。', // 咲耶
};

export function createWikiStateHero(registry: ContentRegistry, id: number, basic: SkillDefinition): HeroDefinition | undefined {
  const spec = moves[id];
  if (!spec) return;
  const skills = [basic, ...Object.entries(spec).map(([slot, aim]) => defineMove(id, Number(slot), aim))];
  if (id === 591) {
    const slashes = skills.find(s => s.id === '5913')!;
    slashes.redirectAfterDefeat = (context,intent,rank) => {
      const actor = context.getUnit(intent.actorId);
      if (!actor || actor.hp <= 0 || rank < 5) return;
      const enemy = context.getLivingUnits(actor.side === 'blue' ? 'red' : 'blue').slice().sort((a,b) => a.hp-b.hp)[0];
      if (!enemy) return;
      const damage = createLineupDamageSkill('5913',[.27]);
      return damage.execute(context,{ ...intent, targetIds: [enemy.unitId] },{ ratio: .27 })
        .find(e => e.type === 'deal-damage');
    };
  }
  for (const slot of [...Object.keys(spec).map(Number), ...([570,601].includes(id) ? [20] : [551,576,591].includes(id) ? [1] : id === 388 ? [2,4,5,6,7] : id === 593 ? [4] : id === 595 ? [5,6,7] : [])]) {
    const code = Number(String(id) + slot);
    const category = [60120,5743,57020,5642,5003,3933].includes(code) ? 'shield'
      : code === 3983 ? 'control' : [6093,6042,5932,5773,5703,5503,3982,3943,5955,5957,3882,3887,3843].includes(code) ? 'debuff'
      : [5702,5612,6023,5511,3885,3886,5934].includes(code) ? 'mark' : 'buff';
    registry.registerStatus({ id: key(id, slot), category, mechanicsCoverage: 'partial',
      dispellable: category === 'control', sealable: false, durationOwner: 'target-turn',
      ...([3843,3882,5761,3943,5911].includes(code) ? { refreshPolicy: 'add-stack' as const, stackScope: 'source-unit' as const,
        maxStacks: code === 5911 ? 3 : code === 3843 ? 7 : [3882,3943].includes(code) ? 5 : 99 } : { refreshPolicy: 'replace' as const }) });
  }
  if (id === 551) {
    const execute = basic.execute;
    basic.execute = (context, intent, params) => {
      const source = { kind: 'skill' as const, unitId: intent.actorId, id: basic.id };
      return [...execute(context, intent, params), { type: 'add-status', source, targetId: intent.actorId,
        instance: { instanceId: key(id, 1) + ':' + intent.actorId, statusId: key(id, 1), source, stacks: 1,
          duration: { kind: 'count', remaining: 2, owner: 'target-turn' } } }];
    };
  }
  const hero: HeroDefinition = { id, skills, requiresOwnerInRoster: true, aiCoverage: 'partial', mechanicsCoverage: 'partial',
    aiCoverageNotes: ['灰机式神AI条件选招。未指明的目标、层数及特殊形态采用近似规则。'],
    mechanicsCoverageNotes: [limitations[id] ?? '仅模拟基础技能效果。'],
    policy(context, actorId) {
      const actor = context.getUnit(actorId);
      if (!actor || actor.hp <= 0 || actor.unitKind === 'summon') return;
      return choose(context, actor, skills);
    },
  };
  installWikiMechanics(hero, skills);
  if (id===605 || id===606) installMusician(registry,hero);
  if (id === 584) installTime(registry,hero);
  if (id === 586) installMountain(registry,hero);
  if (id === 590) installCatKing(registry,hero);
  if (id === 566) installEbisu(registry,hero);
  if (id === 394) installMoon(hero,basic);
  if (id === 569) installSpring(registry,hero,skills);
  if ([394,569,591].includes(id)) {
    for (const skill of hero.skills) {
      if (skill.id==='5914') continue;
      const available=skill.canUse;
      skill.canUse=(state,u)=>u.unitKind!=='summon' && (!available || available(state,u));
    }
  }
  return hero;
}
