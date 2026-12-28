const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  Blocks,
  Castle,
  Compass,
  Crosshair,
  FilePlay,
  Flame,
  FlaskConical,
  Gem,
  Ghost,
  Orbit,
  RefreshCw,
  Repeat,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wrench,
} = require('lucide');
const { scriptIcon } = require('../dist-test-renderer/renderer/features/overview/script-icons.js');

test('内置脚本按不同功能分配互不相同的图标', () => {
  const cases = [
    ['活动循环.py', 'activity', Repeat],
    ['结界突破.py', 'realm', Swords],
    ['觉醒.py', 'awakening', Flame],
    ['寮突破.py', 'guild', Castle],
    ['御魂.py', 'souls', Gem],
    ['测试/新建脚本.py', 'test', FlaskConical],
    ['新建脚本.py', 'script', FilePlay],
    ['百鬼夜行.py', 'hyakki', Ghost],
    ['鬼兵演武.py', 'duel', Trophy],
    ['探索狗粮.py', 'explore', Compass],
  ];

  const seenIcons = new Set();
  for (const [name, expectedTone, expectedIcon] of cases) {
    const spec = scriptIcon(name);
    assert.equal(spec.kind, 'script', `${name} 应识别为任务脚本`);
    assert.equal(spec.tone, expectedTone, `${name} 的功能色系应为 ${expectedTone}`);
    assert.equal(spec.icon, expectedIcon, `${name} 应使用预期图标`);
    assert.equal(spec.kindLabel, '任务脚本');
    seenIcons.add(spec.icon);
  }
  assert.equal(seenIcons.size, cases.length, '不同功能任务脚本应使用互不相同的图标');
});

test('功能模块与任务脚本在类型与图标上明确区分', () => {
  const modules = [
    ['_guild.py', 'guild', Shield],
    ['_party.py', 'party', Users],
    ['_souls.py', 'souls', Orbit],
    ['_awakening.py', 'awakening', Sparkles],
    ['_realm.py', 'realm', Crosshair],
    ['_loop.py', 'activity', RefreshCw],
    ['_debug.py', 'test', Wrench],
    ['_新建模块.py', 'module', Blocks],
    ['测试/_辅助.py', 'test', Wrench],
  ];

  for (const [name, expectedTone, expectedIcon] of modules) {
    const spec = scriptIcon(name);
    assert.equal(spec.kind, 'module', `${name} 应识别为功能模块`);
    assert.equal(spec.tone, expectedTone, `${name} 的功能色系应为 ${expectedTone}`);
    assert.equal(spec.icon, expectedIcon, `${name} 应使用预期模块图标`);
    assert.equal(spec.kindLabel, '功能模块');
  }

  // 同领域任务脚本与功能模块图标区分
  assert.notEqual(scriptIcon('寮突破.py').icon, scriptIcon('_guild.py').icon);
  assert.notEqual(scriptIcon('御魂.py').icon, scriptIcon('_souls.py').icon);
  assert.notEqual(scriptIcon('觉醒.py').icon, scriptIcon('_awakening.py').icon);
  assert.notEqual(scriptIcon('结界突破.py').icon, scriptIcon('_realm.py').icon);
  assert.notEqual(scriptIcon('活动循环.py').icon, scriptIcon('_loop.py').icon);
  assert.notEqual(scriptIcon('新建脚本.py').icon, scriptIcon('_新建模块.py').icon);

  // 当前 scripts 根目录下的所有脚本和模块图标全部互不重复
  const rootFiles = ['_guild.py', '_party.py', '_souls.py', '活动循环.py', '结界突破.py', '觉醒.py', '寮突破.py', '御魂.py'];
  const rootIcons = new Set(rootFiles.map(name => scriptIcon(name).icon));
  assert.equal(rootIcons.size, rootFiles.length);
});

test('子目录内具名脚本优先按文件名匹配，通用名回退到目录功能', () => {
  assert.equal(scriptIcon('测试/御魂.py').icon, Gem);
  assert.equal(scriptIcon('测试/御魂.py').tone, 'souls');
  assert.equal(scriptIcon('测试/新建脚本.py').icon, FlaskConical);
  assert.equal(scriptIcon('测试/新建脚本.py').tone, 'test');
  assert.equal(scriptIcon('测试/_helper.py').icon, Wrench);
  assert.equal(scriptIcon('测试/_helper.py').kind, 'module');
});

test('资源管理器与样式为脚本和模块提供差异化标记与分组', () => {
  const explorerPath = path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'script-explorer.ts');
  const cssPath = path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'scripts.css');
  const explorerSource = fs.readFileSync(explorerPath, 'utf8');
  const cssSource = fs.readFileSync(cssPath, 'utf8');

  assert.match(explorerSource, /scriptIcon\(name\)/);
  assert.match(explorerSource, /dataset\.kind = spec\.kind/);
  assert.match(explorerSource, /dataset\.tone = spec\.tone/);
  assert.match(explorerSource, /py-explorer-group/);
  assert.match(explorerSource, /py-file-kind/);

  assert.match(cssSource, /button\[data-kind="script"\] \.py-file-icon/);
  assert.match(cssSource, /button\[data-kind="module"\] \.py-file-icon/);
  assert.match(cssSource, /border: 1px dashed/);
  assert.match(cssSource, /:root\[data-theme="light"\] :is\(\.python-workspace, \.script-browser\)/);
});
