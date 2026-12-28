const test = require('node:test');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');
const { CompletionContext } = require('@codemirror/autocomplete');
const { python } = require('@codemirror/lang-python');
const { pythonAssist } = require('../dist-test-renderer/renderer/features/overview/python-assist.js');

function fixture() {
  let reads = 0;
  const assist = pythonAssist({
    current: () => '任务.py', names: () => ['任务.py', '_party.py'],
    async read() { reads++; return 'def 队长(game):\r\n    pass'; },
  });
  const context = doc => new CompletionContext(EditorState.create({doc, extensions: [python()]}), doc.length, false);
  return { assist, context, reads: () => reads };
}

test('中文补全和自动导入一次生效，保留模块说明、future 与多行导入', async () => {
  const { assist, context, reads } = fixture();
  const header = '# coding: utf-8\n"""说明"""\nfrom __future__ import annotations\nfrom x import (\n    y,\n)\n';
  const ctx = context(header + '\ndef run(game):\n    队');
  const { from, options } = await assist.complete(ctx, []);
  const item = options.find(o => o.label === '队长');
  let next;
  item.apply({state: ctx.state, dispatch(spec) { next = ctx.state.update(spec).state; }}, item, from, ctx.pos);
  assert.equal(next.doc.toString(), header + 'from scripts._party import 队长\n\ndef run(game):\n    队长');
  assert.equal(next.selection.main.head, next.doc.length);
  const { result } = await assist.lookup('任务.py', next.doc.toString(), next.doc.length);
  assert.equal(result.definition.file, '_party.py');
  assert.equal(reads(), 1);
});

test('SDK 点号补全不读其他文件，注释和字符串不干扰输入', async () => {
  const { assist, context, reads } = fixture();
  const sdk = [{label:'click'}];
  assert.deepEqual((await assist.complete(context('game.cl'), sdk)).options, sdk);
  assert.equal(await assist.complete(context('# game.'), sdk), null);
  assert.equal(await assist.complete(context('"队'), sdk), null);
  assert.equal(reads(), 0);
  assert.ok((await assist.complete(context('pri'), sdk)).options.some(o => o.label === 'print'));
});
