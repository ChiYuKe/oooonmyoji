const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  Blocks,
  Box,
  Braces,
  Code2,
  Hash,
  KeyRound,
  SlidersHorizontal,
  SquareFunction,
  Type,
  Variable,
} = require('lucide');
const {
  completionKindMeta,
  completionOptionClass,
} = require('../dist-test-renderer/renderer/features/overview/python-autocomplete.js');

test('Python 补全项类型映射为定制 Lucide 图标与中文标签', () => {
  const cases = [
    ['method', 'method', '方法', Braces],
    ['function', 'function', '函数', SquareFunction],
    ['class', 'class', '类', Box],
    ['type', 'type', '类型', Type],
    ['keyword', 'keyword', '关键字', KeyRound],
    ['property', 'property', '属性', SlidersHorizontal],
    ['variable', 'variable', '变量', Variable],
    ['constant', 'constant', '常量', Hash],
    ['namespace', 'namespace', '模块', Blocks],
    [undefined, 'text', '补全', Code2],
  ];

  for (const [type, expectedKind, expectedLabel, expectedIcon] of cases) {
    const meta = completionKindMeta(type);
    assert.equal(meta.kind, expectedKind);
    assert.equal(meta.label, expectedLabel);
    assert.equal(meta.icon, expectedIcon);
  }

  assert.equal(completionOptionClass({ label: 'input', type: 'function' }), 'py-ac-option py-ac-kind-function');
  assert.equal(completionOptionClass({ label: 'click', type: 'method' }), 'py-ac-option py-ac-kind-method');
});

test('脚本编辑器禁用 CodeMirror 原生补全图标并应用定制弹窗样式', () => {
  const editorSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'script-editor.ts'),
    'utf8',
  );
  const cssSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'scripts.css'),
    'utf8',
  );

  assert.match(editorSource, /icons:\s*false/);
  assert.match(editorSource, /tooltipClass:\s*\(\)\s*=>\s*'py-autocomplete'/);
  assert.match(editorSource, /renderCompletionInfo/);
  assert.match(editorSource, /tooltips\(\{\s*tooltipSpace:/);

  assert.match(cssSource, /\.py-source \.cm-editor \.cm-tooltip\.py-autocomplete > ul > li\[aria-selected\]/);
  assert.match(cssSource, /\.cm-completionMatchedText[\s\S]*?text-decoration:\s*none/);
  assert.match(cssSource, /\.py-source \.cm-editor \.cm-tooltip\.cm-completionInfo/);
  assert.match(cssSource, /\.py-source \.cm-editor \.cm-diagnostic-error/);
});
