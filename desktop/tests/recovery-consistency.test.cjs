const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const {createScriptDrafts} = require('../dist-test-renderer/renderer/features/overview/script-drafts.js');
const original = Object.freeze({name: '测试.py', hash: 'a'.repeat(64), source: 'x = 1\r\n'});

function cache() {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  const warnings = [];
  const open = project => createScriptDrafts(project, storage, message => warnings.push(message));
  return {open, data, storage, warnings};
}

test('重启后按项目和文件恢复脚本草稿，保存后只清除当前文件', () => {
  const {open, warnings} = cache();
  const other = {...original, name: 'other.py'};
  open('one').remember(original.name);
  open('one').save(original, 'x = 2');
  open('one').save(other, '# other');
  assert.equal(open('one').last(), original.name);
  assert.equal(open('two').last(), null);
  assert.equal(open('two').restore(original), undefined);
  assert.deepEqual(open('one').restore(original), {source: 'x = 2', hash: original.hash, conflict: false});
  open('one').clear(original.name);
  assert.equal(open('one').restore(original), undefined);
  assert.equal(open('one').restore(other).source, '# other');
  assert.deepEqual(warnings, []);
});

test('外部改动与本地草稿冲突时保留基准哈希，避免覆盖磁盘版本', () => {
  const drafts = cache().open('project');
  drafts.save(original, 'x = 2\n');
  const file = Object.freeze({...original, source: 'x = 3\n', hash: 'b'.repeat(64)});
  assert.deepEqual(drafts.restore(file), {source: 'x = 2\n', hash: original.hash, conflict: true});
  assert.equal(drafts.restore({...file, source: 'x = 2\r\n'}), undefined);
  assert.equal(drafts.restore(original), undefined);
});

test('损坏的缓存或存储异常不会阻塞编辑器加载文件', () => {
  const {data, storage, open, warnings} = cache();
  const drafts = open('p');
  for (const raw of ['{', 'null', '{"source":"broken","hash":0}']) {
    data.set('python-draft:p:' + original.name, raw);
    assert.equal(drafts.restore(original), undefined);
  }
  storage.setItem = storage.getItem = () => { throw Error('storage unavailable'); };
  assert.equal(drafts.save(original, 'x'), false);
  assert.equal(drafts.last(), null);
  assert.equal(warnings.length, 5);
});

test('阶段 8：菜单与快捷键指向同一条命令', () => {
  const shortcuts = read('public/shortcuts/shortcuts.js');
  assert.match(shortcuts, /editor\.viewportBack[^\n]*alt\+arrowleft/);
  assert.match(shortcuts, /editor\.viewportForward[^\n]*alt\+arrowright/);
  assert.match(shortcuts, /editor\.nextIssue[^\n]*'f8'/);
  assert.match(shortcuts, /editor\.previousIssue[^\n]*'shift\+f8'/);
  const bridge = read('src/canvas/interactions/input-bridge.ts');
  assert.match(bridge, /matchesShortcut\(event, 'editor\.viewportBack'\)[^\n]*executeEditorCommand\('viewportBack'\)/);
  assert.match(bridge, /matchesShortcut\(event, 'editor\.viewportForward'\)[^\n]*executeEditorCommand\('viewportForward'\)/);
  // 空白处右键只负责加节点：这些命令各有唯一入口——快捷键经命令派发直达编辑器句柄
  // （视口工具条已精简为缩放显示，不再单设后退/前进按钮；右键菜单也不抄一遍）。
  const editor = read('src/canvas/editor.ts');
  assert.doesNotMatch(editor, /label: '画布后退/, '右键菜单不再重复视口导航');
  assert.doesNotMatch(editor, /label: '重建布局/, '右键菜单不再重复布局修复');
  assert.match(editor, /viewportBack: \(\) => viewportBack\(\)/, '视口后退命令在编辑器句柄里只有一条出口');
  assert.match(editor, /viewportForward: \(\) => viewportForward\(\)/, '视口前进命令在编辑器句柄里只有一条出口');
  const dispatch = read('src/canvas/state/editor-command-dispatch.ts');
  assert.match(dispatch, /command === 'viewportBack'\) viewportBack\(\);/, '快捷键与命令派发指向同一条视口后退');
  assert.match(dispatch, /command === 'viewportForward'\) viewportForward\(\);/, '快捷键与命令派发指向同一条视口前进');
  const toolbar = read('src/canvas/toolbar.ts');
  assert.match(toolbar, /label: '下一个问题 \(F8\)'/);
  assert.match(toolbar, /label: '上一个问题 \(Shift\+F8\)'/);
  assert.match(toolbar, /label: '重建布局（只动坐标）'/);
});
