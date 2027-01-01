// After npm run build:renderer-tests. These are direct seeds, not facade sample indices.
const fs = require('node:fs');
const path = require('node:path');
const root = '../dist-test-renderer/renderer/features/duel/engine/';
const { createBattleState } = require(root+'simulation/input-adapter.js');
const { createMigratedContentRegistry } = require(root+'content/register-migrated-content.js');
const { runBattle } = require(root+'simulation/run-battle.js');
const input = require('../tests/fixtures/duel-14pm-lineup.json');
const registry = createMigratedContentRegistry();
// Visible actors from DUEL_14PM_FULL_FRAME_ACTION_BAR_20261012.md.
const expected = [391,247,306,396,600,356,331,362,396,392,395,391,247,306,356,600,331,396,247,391,306,356,362,392,600,396,247,391,306,356,396,391,362];
const count = Number(process.argv[2] ?? 64);
if (!Number.isInteger(count) || count<1 || count>1000) throw Error('Expected 1–1000 seeds');
const legacy=process.argv.includes('--legacy-push');
if(legacy) require('./duel-14pm-legacy-gauge.cjs')(registry);
const normalSummon=!process.argv.includes('--shield');
const sealedTide=process.argv.includes('--seal-tide');
const chihime=registry.getHero(356);
// Diagnostic only. Keep payment and actual team fire unchanged.
const barrierBasic=process.argv.includes('--barrier-basic');
if(barrierBasic){
  const hero=registry.getHero(331), policy=hero.policy;
  hero.policy=(c,id)=>{
    const actor=c.getUnit(id);
    if(!actor?.statuses.some(s=>s.statusId==='status.hero.331.seal-barrier')) return policy(c,id);
    const resources=c.state.resources, side=actor.side;
    return policy({...c,state:{...c.state,resources:{...resources,[side]:{...resources[side],fire:0}}}},id);
  };
}
const speedTrial=process.argv.includes('--no-field-speed');
if(speedTrial){
  const skill=registry.getHero(331).skills.find(k=>k.id==='3312');
  const execute=skill.execute;
  skill.execute=(...args)=>execute(...args).map(c=>c.instance?.statusId==='status.hero.331.seal-barrier'
    ? {...c,instance:{...c.instance,modifiers:[]}}:c);
}
const ignoreIndirect=process.argv.includes('--ignore-indirect-crits');
if(ignoreIndirect){
  const rule=registry.getHero(331).handlers.hit;
  const original=rule.handle;
  rule.handle=(c,e)=>original(c,e.type==='damage' && e.damageKind==='indirect' && e.suppressTargetPassiveTriggers
    ? {...e,isCritical:false}:e);
}
// Isolate whether the deployed 3563 recovery follows its owner's passive seal.
const sealedRecovery=process.argv.includes('--seal-recovery');
if(sealedRecovery){
  const rule=registry.getStatus('status.hero.356.halberd').handlers.hit;
  const original=rule.handle;
  const {passivesEnabled}=require(root+'core/passive-eligibility.js');
  rule.handle=(c,e)=>(original(c,e)??[]).filter(cmd=>passivesEnabled(c.getUnit(cmd.source.unitId)));
}
if(!normalSummon) {
  const skill=chihime.skills.find(k=>k.id==='3563');
  const execute=skill.execute;
  skill.execute=(...args)=>execute(...args).map(e=>e.type==='summon-unit'
    ? {...e,unit:{...e.unit,shieldEntity:true}} : e);
}
if(sealedTide) {
  const rule=chihime.handlers['resource-payment'];
  const original=rule.handle;
  const {passivesEnabled}=require(root+'core/passive-eligibility.js');
  rule.handle=(c,e)=>c.getLivingUnits('blue').some(u=>u.heroId===356 && u.unitKind!=='summon' && passivesEnabled(u))
    ? original(c,e) : [];
}
// Counterfactual only. Delay the third defense loss through both raw damage
// and the outgoing defense-gap hook, without changing permanent stacks.
const earlyBurst=process.argv.includes('--burst-first');
const pendingRuin=new Map();
if(earlyBurst){
  const rule=registry.getHero(391).handlers['effect-resolution'];
  const original=rule.handle;
  rule.handle=(c,e)=>{
    const commands=original(c,e);
    if(e.type==='status-added' && e.instance.statusId==='status.hero.391.soul-binder' && e.instance.stacks>=3
      && commands?.[0]?.instance?.statusId==='status.hero.391.defense-ruin'){
      pendingRuin.set(e.targetId,commands[0]);
      return commands.slice(1);
    }
    if(e.type==='status-removed' && e.statusId==='status.hero.391.soul-binder' && e.reason==='consumed'
      && pendingRuin.has(e.targetId)){
      const ruin=pendingRuin.get(e.targetId);
      pendingRuin.delete(e.targetId);
      return [...(commands??[]),ruin];
    }
    return commands;
  };
}
const rows=[];
const first=Number(process.argv.find(a=>a.startsWith('--first='))?.slice(8)??1);
if(!Number.isSafeInteger(first)||first<1||!Number.isSafeInteger(first+count)) throw Error('Invalid first seed');
for (let seed=first; seed<first+count; seed++) {
  pendingRuin.clear();
  const result=runBattle(createBattleState(input),registry,{seed,actionLimit:40,captureEvents:true});
  const turns=[];
  let fire=4, red=4;
  const gauge={};
  for(const e of result.events) {
    if(e.type==='resource-changed' && e.side==='blue') fire=e.after;
    if(e.type==='resource-changed' && e.side==='red') red=e.after;
    if(e.type==='action-gauge-changed') gauge[e.unitId]=e.after;
    if(e.type==='turn-started') turns.push({actor:result.state.units[e.unitId]?.heroId,fire,red,skills:[],returns:[],
      ...(turns.length===31?{cityGauge:gauge['red:3:600'],incenseGauge:gauge['blue:1:391']}: {})});
    const t=turns.at(-1);
    if(!t) continue;
    if(e.type==='action-declared') {
      t.skills.push(e.intent.skillId);
      if(e.intent.skillId==='3562') t.dreamTarget=e.intent.targetIds[0];
    }
    if(e.type==='resource-changed' && e.side==='red') (t.redChanges??=[]).push([e.source.id,e.before,e.after]);
    if(e.type==='status-added' && e.instance.statusId==='status.hero.331.hate-mark') t.hate=e.instance.stacks;
    if(e.type==='action-skipped') t.skipped=e.reason;
    if(e.type==='damage' && e.targetId.startsWith('summon:chihime:'))
      (t.halberdHits??=[]).push([e.source.id,Math.round(e.hpLost),Math.round(e.hpAfter)]);
    if(e.type==='damage' && ['red:5:395','red:1:247','red:4:331','red:3:600'].includes(e.targetId))
      (t.damageLedger??=[]).push({target:e.targetId,source:e.source.id,before:e.hpBefore,after:e.hpAfter,lost:e.hpLost});
    if(['health-restored','healing'].includes(e.type) && (e.targetId.startsWith('summon:chihime:') || e.targetId.startsWith('red:')))
      (t.recovery??=[]).push({target:e.targetId,source:e.source.id,kind:e.type,amount:e.amount,gained:e.hpGained});
    if(e.type==='damage' && e.targetId==='red:5:395') t.moonAfterHit=Math.round(e.hpAfter);
    if(e.type==='status-added' && e.instance.statusId==='status.hero.356.tide-sound') t.tide=e.instance.stacks;
    if(e.type==='unit-defeated') (t.defeated??=[]).push([e.unitId,e.source.id]);
    if(e.type==='resource-changed' && e.side==='blue' && e.after>e.before)
      t.returns.push([e.source.id,e.before,e.after]);
    t.after=fire;
  }
  let prefix=0;
  while(prefix<expected.length && turns[prefix]?.actor===expected[prefix]) prefix++;
  const used=(n,id)=>turns[n-1]?.skills.includes(String(id));
  rows.push({seed,prefix,summon:used(6,3563),barrier:used(7,3312),ultimate:used(7,3313),dream:used(22,3562),city:used(25,6003),turns:turns.slice(0,33)});
}
const aliveAt=(r,n,id)=>r.turns.length>=n && !r.turns.slice(0,n).some(t=>t.defeated?.some(d=>d[0]===id));
const fireMatch=r=>[3,0,4,2,3].every((v,i)=>r.turns[[14,19,20,21,23][i]]?.after===v);
const field17=rows.filter(r=>r.prefix>=17 && r.barrier);
const lateSkills=['3562','3962','3913','3623'];
const summary={count,first,barrierBasic,ignoreIndirect,fieldSpeed:!speedTrial,
  field17:field17.length,
  basic17:field17.filter(r=>r.turns[16].skills.includes('3311')).length,
  moonStartFire17:field17.filter(r=>r.turns[16].redChanges?.some(([id])=>id==='3952')).length,
  doubleDefeat24:rows.filter(r=>r.prefix>=24 && ['red:4:331','red:5:395'].every(id=>
    r.turns[23].defeated?.some(([unit])=>unit===id))).map(r=>r.seed),
  skills30to33:rows.filter(r=>r.prefix>=33 && lateSkills.every((id,i)=>r.turns[29+i].skills.includes(id))).map(r=>r.seed),
  firstMismatch:Object.fromEntries(expected.map((_,i)=>[i+1,rows.filter(r=>r.prefix===i).length]).filter(([,n])=>n)),
  barrier7:rows.filter(r=>r.turns[6]?.skills.includes("3312")).length,sealedRecovery,normalSummon,sealedTide,earlyBurst,
  actors27:rows.filter(r=>r.prefix>=27).length,
  monkActs27:rows.filter(r=>r.prefix>=27 && r.turns[26].skills.some(id=>id.startsWith('247'))).map(r=>r.seed),
  fireAndMonk:rows.filter(r=>r.prefix>=27 && r.dream && fireMatch(r) && r.turns[26].skills.some(id=>id.startsWith("247"))).map(r=>r.seed),
  cityFireAndMonk:rows.filter(r=>r.prefix>=27 && r.city && r.dream && fireMatch(r) && r.turns[26].skills.some(id=>id.startsWith('247'))).map(r=>r.seed),
  hannyaActs29:rows.filter(r=>r.prefix===28 && r.turns[28]?.actor===331 && r.turns[28].skills.length).map(r=>r.seed),
  actors29:rows.filter(r=>r.prefix>=29).length,
  actors31:rows.filter(r=>r.prefix>=31).length,
  actors32:rows.filter(r=>r.prefix>=32).length,
  dream30:rows.filter(r=>r.prefix>=30 && r.turns[29].skills.includes('3562')).map(r=>r.seed),
  wish32:rows.filter(r=>r.prefix>=32 && r.turns[31].skills.includes('3913')).map(r=>r.seed),
  // Count later skills separately from uninterrupted actor prefixes.
  dreamWishAfterCity:rows.filter(r=>r.prefix>=25 && r.city && r.dream && fireMatch(r)
    && r.turns[29]?.skills.includes('3562') && r.turns[31]?.skills.includes('3913')).map(r=>r.seed),
  actors30:rows.filter(r=>r.prefix>=30).length,
  actors33:rows.filter(r=>r.prefix>=33).length,
  cityAndFire:rows.filter(r=>r.prefix>=25 && r.city && r.dream && fireMatch(r)).length,
  visibleSurvival:rows.filter(r=>r.prefix>=25 && aliveAt(r,23,'red:5:395') && aliveAt(r,23,'red:4:331')).length,
  firstTide:rows.filter(r=>r.turns[14]?.returns.some(a=>['3561','3563'].includes(a[0]))).length,
  bothTides:rows.filter(r=>[14,23].every(i=>r.turns[i]?.returns.some(a=>['3561','3563'].includes(a[0])))).length,
  firePath:rows.filter(fireMatch).length,
  noPolicy:rows.filter(r=>r.turns.some(t=>t.skipped==='no-policy')).length,
  firstHalberdSurvives:rows.filter(r=>r.summon && !r.turns.slice(0,22).some(t=>t.defeated?.some(d=>d[0].startsWith('summon:chihime:')))).length,
  moonAlive24:rows.filter(r=>aliveAt(r,24,'red:5:395')).length,
  actors24:rows.filter(r=>r.prefix>=24).length,actors25:rows.filter(r=>r.prefix>=25).length,
  same24WithOpening:rows.filter(r=>r.prefix>=24 && r.summon && r.barrier).length,
  openingSkills:rows.filter(r=>r.summon && r.barrier).length,
  allFourSkills:rows.filter(r=>r.summon && r.barrier && r.dream && r.city).length,
  bestPrefix:Math.max(...rows.map(r=>r.prefix))};
const out=path.resolve(__dirname,'../out/fourteen-match');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'branch-audit'+(barrierBasic?'-basic':'')+(speedTrial?'-no-speed':'')+(ignoreIndirect?'-ignore-indirect':'')+(first===1?'':'-from'+first)+(sealedRecovery?'-sealed-recovery':'')+(earlyBurst?'-burst-first':'')+(legacy?'-legacy':'')+(normalSummon?'':'-shield')+(sealedTide?'-sealed':'')+(count===64?'':'-'+count)+'.json'),JSON.stringify({summary,expected,rows},null,2));
console.log(summary);
