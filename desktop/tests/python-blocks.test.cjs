const test = require('node:test');
const assert = require('node:assert/strict');
const { pythonTree } = require('../dist-test-renderer/renderer/features/overview/python-tree.js');
const { editFields, changeBlock, swapBlocks, wholeStatement } = require('../dist-test-renderer/renderer/features/overview/python-blocks.js');

const sample = 'def run(game):\n    game.tap(1, 2) # 点击\n    custom()\n    return 0';
const [tap, custom, ret] = pythonTree(sample).blocks[0].children;
test('多参数同时编辑不偏移，未知代码与注释不变', () => {
  const edits = tap.fields.map((f, i) => [f, String(1000+i)]);
  assert.equal(editFields(sample, edits), sample.replace('(1, 2)', '(1000, 1001)'));
  assert.throws(() => editFields(sample, [edits[0], edits[0]]));
  assert.equal(editFields(sample, []), sample);
});
test('插入嵌套分支、交换、删除、整块编辑只动指定范围', () => {
  const conditional = 'if ok:\n    game.sleep(1)';
  const inserted = changeBlock(sample, tap, 'after', conditional);
  assert.equal(inserted, sample.replace('    custom()', '    if ok:\n        game.sleep(1)\n    custom()'));
  assert.equal(changeBlock(sample, custom, 'before', conditional), inserted);
  assert.equal(changeBlock(sample, ret, 'after', 'pass'), sample+'\n    pass');
  assert.equal(changeBlock(sample, ret, 'delete'), sample.replace('    return 0',''));
  assert.equal(changeBlock(sample, custom, 'replace', 'use(x)'), sample.replace('custom()', 'use(x)'));
  assert.equal(swapBlocks(sample, tap, custom), sample.replace('game.tap(1, 2) # 点击\n    custom()', 'custom()\n    game.tap(1, 2) # 点击'));
  assert.throws(() => swapBlocks(sample, tap, ret));
});
test('不将分支头、同一行的多条语句当作完整步骤移动', () => {
  const s = 'if x:\n    a(); b()\nelse:\n    c()';
  const [a,b,branch] = pythonTree(s).blocks[0].children;
  for (const block of [a,b,branch]) {
    assert.equal(wholeStatement(s, block), false);
    assert.throws(() => changeBlock(s, block, 'delete'));
  }
});
