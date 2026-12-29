const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pythonTree, editField } = require('../dist-test-renderer/renderer/features/overview/python-tree.js');

function flatten(blocks) {
  return blocks.flatMap(b => [b, ...flatten(b.children)]);
}

for (const name of ['_party', '_souls', '_guild', '_navigation']) {
  test(`可视化解析功能模块 ${name}`, () => {
    const source = readFileSync(join(__dirname, '../../scripts', name + '.py'), 'utf8');
    const { blocks, errors } = pythonTree(source);
    assert.deepEqual(errors, []);
    assert.ok(blocks.some(b => b.label.startsWith('函数 ') && b.children.length));
  });
}

for (const name of ['御魂', '结界突破', '寮突破', '英杰试炼/源赖光/鬼兵演武']) {
  test(`解析内置任务 ${name}，只改 run 的次数参数`, () => {
    const source = readFileSync(join(__dirname, '../../scripts', `${name}.py`), 'utf8');
    const { blocks, errors } = pythonTree(source);
    assert.deepEqual(errors, []);
    const run = flatten(blocks).find(b => b.label === '函数 run');
    const param = ({'结界突破': '局数', '寮突破': '重试次数', '御魂': '轮数'})[name] ?? '挑战次数';
    const rounds = run.fields.find(f => f.label === param);
    assert.equal(rounds.kind, 'number');
    assert.equal(editField(source, rounds, '37'), source.replace(new RegExp(param + ': int = [0-9]+'), param + ': int = 37'));
    for (const b of flatten(blocks)) {
      assert.equal(b.line, source.slice(0, b.from).split('\n').length);
      assert.doesNotMatch(source.slice(b.from, b.to), /^\s|[\r\n]$/);
      for (const item of [...b.children, ...b.fields]) assert.ok(b.from <= item.from && item.from < item.to && item.to <= b.to);
    }
  });
}

test('步骤生成器的嵌套图片、关键字、坐标和布尔值保留 CRLF 与注释', () => {
  const source = [
    '# steps', 'for _ in range(轮数):', '    with game.step("1. 点击", timeout=300):',
    '        game.click(Image("模板.png", roi=(10, 20, 30, 40), threshold=0.85), timeout=10, page=True)  # 说明', '',
  ].join('\r\n');
  const { blocks, errors } = pythonTree(source);
  assert.deepEqual(errors, []);
  const loop = blocks[1];
  assert.equal(loop.fields[0].value, '轮数');
  const click = loop.children[0].children[0];
  assert.equal(source.slice(click.from, click.to), source.split('\r\n')[3].trim());
  assert.deepEqual(click.fields.map(f => f.value), ['模板.png', '10', '20', '30', '40', '0.85', '10', 'True']);
  assert.equal(editField(source, click.fields[3], '55'), source.replace('30, 40', '55, 40'));
  assert.equal(editField(source, click.fields[7], 'False'), source.replace('True', 'False'));
  assert.throws(() => editField(source, click.fields[7], 'false'));
});

test('手写点击随机参数按偏移、最短、最长独立编辑', () => {
  const src = 'game.tap(10, 20, random_offset=8, random_interval=(0.2, 0.6)) # 保留';
  const fields = pythonTree(src).blocks[0].fields;
  assert.deepEqual(fields.map(f => f.value), ['10','20','8','0.2','0.6']);
  assert.equal(editField(src, fields[4], '0.8'), src.replace('0.6','0.8'));
});

test('条件、分支、随机范围及手写未知语句', () => {
  const source = 'if ok:\n    game.sleep(uniform(-0.2, .3))\nelif b:\n    custom(x)\nelse:\n    pass\n';
  const [root] = pythonTree(source).blocks;
  assert.equal(source.slice(root.from, root.to), source.trimEnd());
  const [sleep, elif, otherwise] = root.children;
  assert.deepEqual(sleep.fields.map(f => f.value), ['-0.2', '.3']);
  assert.equal(elif.fields[0].value, 'b');
  assert.equal(source.slice(otherwise.from, otherwise.to), 'else:\n    pass');
  assert.equal(editField(source, sleep.fields[0], '-.1'), source.replace('-0.2', '-.1'));
  assert.throws(() => editField(source, sleep.fields[0], 'other()'));
  assert.equal(editField(source, root.fields[0], 'a and not b'), source.replace('ok', 'a and not b'));
  const offset = 'x, y = x + randint(-dx, dx), y + randint(-dy, dy)';
  const endpoints = pythonTree(offset).blocks[0].fields;
  assert.deepEqual(endpoints.map(f => f.value), ['-dx', 'dx', '-dy', 'dy']);
  assert.equal(editField(offset, endpoints[2], '-8'), offset.replace('-dy', '-8'));
});

test('解码 Python 字符串，编辑时引号、换行和反斜线不会溢出字面量', () => {
  const source = String.raw`game.log('a\n\t\x42\u4e2d\'\\') # 原注释`;
  const [field] = pythonTree(source).blocks[0].fields;
  assert.equal(field.value, "a\n\tB中'\\");
  const input = '" )\nprint(123) # \\';
  const changed = editField(source, field, input);
  assert.equal(changed, `game.log(${JSON.stringify(input)}) # 原注释`);
  assert.equal(pythonTree(changed).blocks[0].fields[0].value, input);
  assert.throws(() => editField(changed, field, '过期'));
});

test('拒绝追加参数、语句、注释和过期区间，报告错误行', () => {
  const source = 'game.tap(x, y) # 留下';
  const [field] = pythonTree(source).blocks[0].fields;
  for (const bad of ['', 'x, z', 'x); run(); f(x', 'x\nrun()', 'x #', 'x +', 'x; pass', 'x: pass']) {
    assert.throws(() => editField(source, field, bad), bad);
  }
  assert.equal(editField(source, field, 'offset(x, 2)'), 'game.tap(offset(x, 2), y) # 留下');
  assert.deepEqual(pythonTree('x = 1\ngame.click(').errors, [2]);
  const commented = 'x = (a +  # 内部注释\n     b)';
  assert.equal(pythonTree(commented).blocks[0].fields.length, 0);
});
