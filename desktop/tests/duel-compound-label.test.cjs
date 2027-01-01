const { test } = require('node:test');
const assert = require('node:assert/strict');
const { presentBattleEvent } = require('../dist-test-renderer/renderer/features/duel/engine/presentation/events.js');
function show(label, skillId) {
  return presentBattleEvent({ type: 'action-declared', actionId: 1, intent: { actorId: 'unit', skillId } }, () => label);
}
test('行动日志保留式神名称内部的间隔号并解析专属技能', () => {
  for (const label of ['蓝方·镜音铃·连', '红方·镜音铃·连', '镜音铃·连']) {
    assert.equal(show(label, '5641'), `行动 1｜${label}使用普攻「音符纷飞」。`);
    assert.equal(show(label, '5642'), `行动 1｜${label}使用技能「羁绊二重奏」。`);
  }
});
test('行动日志保留普通名称、未知编号与通用回退说明', () => {
  assert.equal(show('蓝方·判官', '2511'), '行动 1｜蓝方·判官使用普攻「墨笔夺魂」。');
  assert.equal(show('红方·镜音铃·连', 'unknown'), '行动 1｜红方·镜音铃·连使用技能「unknown」。');
  assert.match(show('蓝方·判官', 'fallback.hero.251.basic'), /使用通用普攻（判官的技能规则尚未迁移）/);
});
