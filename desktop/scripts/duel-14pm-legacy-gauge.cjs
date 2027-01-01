// Historical simulation assumption. For paired comparisons only.
const engine='../dist-test-renderer/renderer/features/duel/engine/';
const {passivesEnabled}=require(engine+'core/passive-eligibility.js');
const {chihimeIds}=require(engine+'content/chihime.js');
module.exports=registry=>Object.assign(registry.getHero(356).handlers,{
  'action-end': { priority: 85, handle(context, event) {
        if (event.type !== 'action-ended' || event.actionKind !== 'skill' || !event.source.unitId) return;
        const enemy = context.getUnit(event.source.unitId);
        if (!enemy) return;
        const allies = context.getLivingUnits(enemy.side === 'blue' ? 'red' : 'blue')
          .filter(unit => unit.heroId === chihimeIds.hero && passivesEnabled(unit) && context.getLivingUnits(unit.side).some(t=>t.summonedByUnitId===unit.unitId && t.heroId===356)
            && !unit.statuses.some(status => status.statusId === chihimeIds.enemySkillGaugeTriggered));
        return allies.flatMap(chihime => {
          const source = { kind: 'skill', id: chihimeIds.summon, unitId: chihime.unitId };
          return [
            { type: 'add-status', source, targetId: chihime.unitId, parentEventId: event.eventId,
              instance: { instanceId: `${chihimeIds.enemySkillGaugeTriggered}:${chihime.unitId}`,
                statusId: chihimeIds.enemySkillGaugeTriggered, source, stacks: 1, duration: { kind: 'permanent' } } },
            { type: 'change-action-gauge', source, targetId: chihime.unitId, amount: 30, parentEventId: event.eventId },
          ];
        });
      } }
});
