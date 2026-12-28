const { readExpandedHtml, readExpandedCss } = require('../scripts/renderer-templates.cjs');
// Run via npm test (builds the desktop output first).
// 停靠布局持久化：读写/清理走编译产物并做行为验证；「恢复时不再无条件补回关闭的面板」
// 是 docking.ts 的装配顺序，没有可实例化的 Dockview DOM 环境，按仓库既有做法做源码级断言。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = path.join(__dirname, '..');
const read = file => { const filename = path.join(base, file); if (file.startsWith('src/renderer/') && file.endsWith('.html')) return readExpandedHtml(filename); if (file === 'src/renderer/styles/workbench.css') return readExpandedCss(filename); return fs.readFileSync(filename, 'utf8'); };
const {
  LAYOUT_STORAGE_KEY,
  WORKBENCH_LAYOUT_STORAGE_KEY,
  clearPersistedLayout,
  persistLayout,
  readPersistedLayout,
} = require('../dist-test-renderer/renderer/shell/docking/layout.js');

/** 主进程存储 + localStorage 回退的最小桩。 */
function stubWindow() {
  const stored = new Map();
  const local = new Map();
  const writes = [];
  globalThis.window = {
    onmyoji: {
      readLayout: (key) => stored.get(key) ?? null,
      writeLayout: (key, value) => {
        writes.push([key, value]);
        if (value === null) stored.delete(key);
        else stored.set(key, value);
      },
    },
    localStorage: {
      getItem: (key) => local.get(key) ?? null,
      removeItem: (key) => { local.delete(key); },
    },
  };
  return {stored, local, writes};
}

test('布局读写优先主进程存储，localStorage 只作为回退', () => {
  const {stored, local, writes} = stubWindow();
  persistLayout(LAYOUT_STORAGE_KEY, '{"grid":1}');
  assert.deepEqual(writes, [[LAYOUT_STORAGE_KEY, '{"grid":1}']]);
  assert.equal(stored.get(LAYOUT_STORAGE_KEY), '{"grid":1}');
  assert.equal(readPersistedLayout(LAYOUT_STORAGE_KEY), '{"grid":1}');

  local.set(LAYOUT_STORAGE_KEY, '{"grid":2}');
  assert.equal(readPersistedLayout(LAYOUT_STORAGE_KEY), '{"grid":1}', '主进程存储优先');
  stored.clear();
  assert.equal(readPersistedLayout(LAYOUT_STORAGE_KEY), '{"grid":2}', '主进程没有时才用回退副本');
  assert.equal(readPersistedLayout('onmyoji-studio.unknown'), null);
});

test('清掉坏布局时两份存储一起删', () => {
  const {stored, local, writes} = stubWindow();
  stored.set(WORKBENCH_LAYOUT_STORAGE_KEY, 'broken');
  local.set(WORKBENCH_LAYOUT_STORAGE_KEY, 'broken');
  clearPersistedLayout(WORKBENCH_LAYOUT_STORAGE_KEY);
  assert.deepEqual(writes, [[WORKBENCH_LAYOUT_STORAGE_KEY, null]]);
  assert.equal(stored.has(WORKBENCH_LAYOUT_STORAGE_KEY), false);
  assert.equal(local.has(WORKBENCH_LAYOUT_STORAGE_KEY), false);
  assert.equal(readPersistedLayout(WORKBENCH_LAYOUT_STORAGE_KEY), null);
});

test('默认脚手架只出现在首次运行与恢复默认布局', () => {
  const docking = read('src/renderer/shell/docking/index.ts');
  assert.match(docking, /const restored = restoreLayout\(\);\s*if \(!restored\) resetLayout\(\);/);
  assert.match(docking, /return api\.totalPanels > 0/);
  const reset = docking.slice(docking.indexOf('const resetLayout'), docking.indexOf('const restoreLayout'));
  assert.match(reset, /DEFAULT_WORKBENCH_PANEL_ORDER\.forEach\(addPanel\)/);
  assert.equal((docking.match(/DEFAULT_WORKBENCH_PANEL_ORDER\.forEach\(addPanel\)/g) || []).length, 1);
  assert.match(docking, /clearPersistedLayout\(pythonLayoutKey\)/);
});

test('兜底根模块保留，其余面板关掉就是关掉', () => {
  const docking = read('src/renderer/shell/docking/index.ts');
  assert.match(docking, /else if \(!api\.getPanel\('overview'\)\) addPanel\('overview'\)/, 'Python 工作台必须始终存在');
  assert.match(docking, /DEFAULT_WORKBENCH_PANEL_ORDER: WorkbenchPanelId\[\] = \['overview', 'runConfig', 'runtime'\]/);
  assert.match(docking, /if \(pythonLayoutKey === editLayoutKey\) addPanel\('contentBrowser'\)/);
  assert.match(docking, /if \(restored && pythonLayoutKey === runLayoutKey && !readPersistedLayout\(runConfigMigrationKey\)\)/);
  assert.doesNotMatch(docking, /addPanel\('workflow'\)/);
  // 内容依赖本次会话的面板仍旧不恢复成空白面板。
  assert.match(docking, /const restoredReferenceViewer = api\.getPanel\('referenceViewer'\);\s*\n\s*if \(restoredReferenceViewer\) restoredReferenceViewer\.api\.close\(\);/);
  // 设置面板恢复用户自己停靠的位置：恢复流程不再把它挪回标签。
  assert.equal(/restoredSettings/.test(docking), false);
  assert.doesNotMatch(docking, /settingsTabbedWithWorkflow/);
});
