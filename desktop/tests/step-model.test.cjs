const {test} = require('node:test');
const assert = require('node:assert/strict');
const {compileSteps, parseSteps, validateSteps} = require('../src/renderer/features/overview/step-model.ts');

test('空白脚本、禁用步骤和缺图草稿都可以保存再打开', () => {
  for (const steps of [[], [{kind:'wait', disabled:true}], [{kind:'repeat', count:2, children:[]}]]) {
    assert.equal(validateSteps(steps), undefined);
    assert.deepEqual(parseSteps(compileSteps(steps)), steps);
  }
  const draft = [{kind:'if', path:'assets/test.png', otherwise:[{kind:'click'}]}];
  assert.match(validateSteps(draft), /否则.*请选择目标图片/);
  assert.deepEqual(parseSteps(compileSteps(draft)), draft);
  assert.doesNotMatch(compileSteps([{kind:'tap', disabled:true}]), /game\.tap/);
});

test('嵌套条件、循环和特殊字符按 SDK 生成代码并严格往返', () => {
  const text = '你好"\\\nprint("abc")';
  const steps = [{kind:'repeat', count:3, children:[
    {kind:'if', path:'assets/挑战.png', threshold:0.9, children:[
      {kind:'tap', x:0, y:17}, {kind:'sleep', seconds:0.2}, {kind:'log', text},
      {kind:'wait', path:'战斗.png', timeout:12}, {kind:'click', path:'奖励.png', threshold:0},
    ], otherwise:[{kind:'stop'}]},
  ]}];
  assert.equal(validateSteps(steps), undefined);
  const source = compileSteps(steps);
  assert.deepEqual(parseSteps(source.replaceAll('\n','\r\n')), steps);
  assert.ok(source.includes(`game.log(${JSON.stringify(text)})`));
  assert.match(source, /game\.visible\(Image\("assets\/挑战.png", threshold=0.9\)\)/);
  assert.match(source, /game\.wait\(Image\("战斗.png", threshold=0.85\), timeout=12\)/);
  assert.match(source, /game\.click\(Image\("奖励.png", threshold=0\)/);
  for (const edited of [source+'# 备注\n', source.replace('game.tap(0', 'game.tap(1'), source.replace('"x":0', '"x":1'), 'print(1)']) {
    assert.equal(parseSteps(edited), undefined);
  }
});

test('多实例分组按勾选顺序执行，模板区域可安全往返', () => {
  const steps = [{kind:'instance', slot:1, children:[{kind:'click', path:'assets/a.png', roi:[12,23,45,67]}]},
    {kind:'instance', slot:0, children:[{kind:'tap', x:20, y:30}]}];
  const source = compileSteps(steps);
  assert.deepEqual(parseSteps(source), steps);
  assert.match(source, /if game.index == 0:/);
  assert.match(source, /if game.index > 0:/);
  assert.match(source, /roi=\(12, 23, 45, 67\)/);
  assert.match(validateSteps([{kind:'instance', slot:-1}]), /实例/);
  assert.match(validateSteps([{kind:'wait',path:'a',roi:[1900,0,30,40]}]), /超出画面/);
  assert.throws(() => compileSteps([{kind:'click',path:'a',roi:['x',1,2,3]}]));
});

test('动作组合、文字点击、滑动、弹窗和同步可往返，组退出时关闭弹窗处理器', () => {
  const steps = [ {kind:'group',text:'开场',children:[
    {kind:'popup',count:2,path:'assets/关闭.png',children:[
      {kind:'ocr',text:' 点击「挑战」 ',timeout:8},
      {kind:'swipe',x:1900,y:12,endX:100,endY:12,durationMs:500},
    ]},
  ]}, {kind:'sync',text:'队伍就绪',timeout:30} ];
  assert.equal(validateSteps(steps), undefined);
  const source = compileSteps(steps);
  assert.deepEqual(parseSteps(source), steps);
  assert.ok(source.includes('game.click_text("点击「挑战」", timeout=8)'));
  assert.ok(source.includes('game.swipe(1900, 12, 100, 12, duration_ms=500)'));
  assert.match(source, /finally:\s+_remove_0\(\)/);
  assert.ok(source.includes('sync(game, "队伍就绪", timeout=30)'));
});

test('拒绝不能汇合的分支同步和无效操作', () => {
  const sync = {kind:'sync', text:'就绪', timeout:30};
  for (const step of [ {kind:'instance',slot:1,children:[sync]},
    {kind:'if',path:'a',otherwise:[{kind:'group',text:'组合',children:[sync]}]},
    {kind:'swipe',x:0,y:0,endX:1920,endY:8,durationMs:500}, {kind:'ocr',text:'  '},
    {kind:'popup',count:11,path:'a'}, {...sync,timeout:301} ]) {
    assert.ok(validateSteps([step]));
    assert.deepEqual(parseSteps(compileSteps([step])), [step]);
  }
});

test('变量、条件与有限重试往返，行号区分两侧分支', () => {
  const steps = [{kind:'add',variable:'次数',text:'1'}, {kind:'compare',variable:'次数',operator:'>=',text:'3',
    children:[{kind:'log',text:'已完成 {次数} 次'}],otherwise:[{kind:'ocr',text:'挑战',timeout:5,retries:2,delay:.2}]}];
  const lines = new Map(); const source = compileSteps(steps,lines);
  assert.deepEqual(parseSteps(source), steps);
  assert.equal(lines.get(source.split('\n').findIndex(line=>line.includes('game.click_text'))+1),'2b.1');
  assert.equal(lines.get(source.split('\n').findIndex(line=>line.includes('game.log('))+1),'2.1');
  assert.match(source,/except ScreenTimeout:/);
  assert.ok(validateSteps([{...steps[1],operator:'or True:'}]));
  assert.ok(validateSteps([{...steps[1],otherwise:[{kind:'sync',text:'汇合'}]}]));
  assert.ok(validateSteps([{kind:'click',path:'a',retries:11}]));
});

test('计划只取下一个未来时间，不补执行已错过的周期', () => {
  const {advance} = require('../src/renderer/features/overview/task-schedule.ts');
  const next = new Date(2026,1,1,9,30).getTime();
  assert.equal(advance({frequency:'once',next},next),0);
  assert.equal(advance({frequency:'interval',minutes:10,next},next+31*60000),next+40*60000);
  assert.equal(advance({frequency:'daily',next},next+1000),new Date(2026,1,2,9,30).getTime());
});

test('拒绝无效数值、越界路径、非法元数据', () => {
  for (const step of [{kind:'tap', x:1.2, y:0}, {kind:'repeat', count:0}, {kind:'sleep', seconds:-1},
    {kind:'click',path:'../outside.png'}, {kind:'wait',path:'a', threshold:85}, {kind:'wait',path:'a',timeout:-1},
    {kind:'log',text:42}, {kind:'unknown'}, {kind:'repeat',count:'1): pass'}]) {
    assert.ok(validateSteps([step]));
  }
  assert.equal(parseSteps('# AutoFlow Steps v1: [{"kind":"tap","x":"hello"}]\n'), undefined);
});
