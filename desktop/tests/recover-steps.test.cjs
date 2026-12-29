const {test} = require('node:test');
const assert = require('node:assert/strict');
const {compileSteps, parseSteps, clickDefaults, validateSteps} = require('../dist-test-renderer/renderer/features/overview/step-model.js');
const {recoverSteps} = require('../dist-test-renderer/renderer/features/overview/recover-steps.js');

test('新步骤直接使用公共库，旧版导入可恢复但不吞掉手写代码', () => {
  const steps = [{kind:'ocr', text:'确认', retries:1}, {kind:'sync', text:'组队'}, {kind:'sleep', seconds:2}];
  const source = compileSteps(steps);
  for (const names of ['Game, Image', 'ScreenTimeout', 'sync']) assert.ok(source.includes(`from autoflow import ${names}`));
  assert.doesNotMatch(source, /oooonmyoji/);
  const old = source.replace('from autoflow import sync', 'from src.oooonmyoji.sdk.barrier import sync')
    .replaceAll('from autoflow import ', 'from src.oooonmyoji.sdk import ').replaceAll('\n', '\r\n');
  assert.deepEqual(parseSteps(old), steps);
  assert.deepEqual(recoverSteps(old.replace('sleep(2)', 'sleep(3)')), [...steps.slice(0, 2), {kind:'sleep', seconds:3}]);
  assert.equal(recoverSteps(old + 'print(42)\n'), undefined);
  assert.equal(parseSteps(old.replace('import sync', 'import sync as other')), undefined);
});

function checkEdit(before, after) {
  const source = compileSteps(before).split('\n')[0] + '\n' + compileSteps(after).split('\n').slice(1).join('\n');
  assert.equal(parseSteps(source), undefined);
  const recovered = recoverSteps(source.replaceAll('\n', '\r\n'));
  assert.deepEqual(recovered, after);
  assert.equal(compileSteps(recovered), compileSteps(after));
}

test('三种点击随机参数可增删、修改、关闭，旧任务不引入随机行为', () => {
  const old = [{kind:'click',path:'a.png'}, {kind:'tap',x:0,y:10}, {kind:'ocr',text:'挑战'}];
  assert.doesNotMatch(compileSteps(old), /random_/);
  const steps = old.map(s => ({...s,...clickDefaults}));
  assert.equal(compileSteps(steps).split('random_offset=8, random_interval=(0.2, 0.6)').length, 4);
  assert.deepEqual(parseSteps(compileSteps(steps)), steps);
  checkEdit(old, steps); checkEdit(steps, old);
  checkEdit(steps, steps.map(s => ({...s, randomOffset:0, randomMin:0, randomMax:0})));
  for (const bad of [{randomOffset:1.1},{randomOffset:-1},{randomMin:1},{randomMax:61},{randomMin:-1}]) {
    assert.match(validateSteps([{...steps[0],...bad}]), /随机/);
  }
  assert.throws(() => compileSteps([{...steps[0],randomOffset:'f()'}]));
});

test('恢复嵌套循环和条件两侧的参数，保留禁用草稿和未改动的默认字段', () => {
  const before = [{kind:'repeat', count:2, children:[
    {kind:'tap', disabled:true, x:9},
    {kind:'if', path:'a.png', children:[
      {kind:'click', path:'b.png'}, {kind:'sleep', seconds:1},
    ], otherwise:[{kind:'tap', x:1, y:2}, {kind:'wait', path:'c.png'}]},
  ]}];
  const after = structuredClone(before);
  after[0].count = 7;
  const branch = after[0].children[1];
  branch.threshold = 0.95;
  Object.assign(branch.children[0], {path:'素材/"确认".png', roi:[10,20,30,40], timeout:3});
  branch.children[1].seconds = 0.25;
  branch.otherwise[0].x = 84;
  branch.otherwise[1].timeout = 8;
  checkEdit(before, after);
});

test('恢复变量条件、重试等待及由参数决定的超时', () => {
  const before = [{kind:'compare', variable:'分数', operator:'>=', text:'2', children:[
    {kind:'ocr', text:' 确定 ', retries:1, timeout:150},
  ]}];
  const after = structuredClone(before);
  Object.assign(after[0], {operator:'<', text:'10'});
  Object.assign(after[0].children[0], {retries:2, delay:0.5, timeout:120});
  checkEdit(before, after);
});

test('不能重编译为相同正文时拒绝恢复，不执行表达式或信任异常元数据', () => {
  const source = compileSteps([{kind:'sleep', seconds:2}]);
  for (const edited of [source.replace('sleep(2)', 'sleep(301)'), source.replace('sleep(2)', 'sleep(f())'),
    source.replace('game.check()', 'pass'), source + '# extra\n', source.trimEnd(),
    source.replace('"seconds":2', '"seconds":"2"'), source.slice(source.indexOf('\n') + 1)]) {
    assert.equal(recoverSteps(edited), undefined);
  }
});
