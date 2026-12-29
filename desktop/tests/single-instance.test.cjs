const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const entry = path.join(__dirname, '../dist-electron/main/main.js');
const source = fs.readFileSync(entry, 'utf8');

// Run the compiled entry point without loading Electron, runtime services or a real profile.
function fixture({ primary = true, setup = false } = {}) {
  const calls = [], windows = [];
  const app = Object.assign(new EventEmitter(), {
    getAppPath: () => __dirname, getPath: () => __dirname, getVersion: () => 'test',
    setAppUserModelId() {}, requestSingleInstanceLock() { calls.push('lock'); return primary; },
    quit() { calls.push('quit'); },
    whenReady() { calls.push('ready'); return { then(fn) { app.start = fn; } }; },
  });
  class BrowserWindow extends EventEmitter {
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
    constructor(options) {
      super(); windows.push(this); this.title = options.title; this.events = [];
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    }
    loadURL() {}
    isDestroyed() { return !!this.destroyed; }
    isMinimized() { return !!this.minimized; }
    restore() { this.events.push('restore'); this.minimized = false; }
    show() { this.events.push('show'); }
    focus() { this.events.push('focus'); }
    close() { this.destroyed = true; this.emit('closed'); }
  }
  const modules = {
    electron: { app, BrowserWindow, nativeTheme: {}, protocol: { registerSchemesAsPrivileged() {} },
      screen: { getAllDisplays: () => [] } },
    'node:path': path,
    '../shared/appearance': { isAppearanceTheme: () => false, themeColorScheme: () => 'dark', themeBackground: () => '#000' },
    './core/layoutStore': { createLayoutStore: () => ({ readLayoutStore: () => ({}) }) },
    './windowState': { parseWindowState() {}, resolveWindowGeometry: () => ({}) },
    './runtimeResources': { resolveRuntimeManifest: () => setup ? 'test' : undefined,
      RuntimeResourceManager: class { status() { return { ready: false, variants: [] }; } } },
  };
  const context = vm.createContext({ exports: {}, __dirname, URL, require: id => modules[id] ?? {},
    process: { platform: 'win32', env: { ONMYOJI_DESKTOP_DEV_URL: 'http://localhost/' } } });
  vm.runInContext(source, context);
  vm.runInContext('registerShellIpc = registerResourceIpc = () => {}; localRuntimeResourceStatus = () => ({ variants: [] }); initializeRuntimeServices = async () => { runtimeInitialized = true; };', context);
  return { app, calls, windows, again: () => app.emit('second-instance', {}, ['ignored'], 'ignored') };
}

test('重复进程退出，不注册启动或主进程清理流程', () => {
  const h = fixture({ primary: false });
  assert.deepEqual(h.calls, ['lock', 'quit']);
  assert.equal(h.app.listenerCount('before-quit'), 0);
  assert.equal(h.app.listenerCount('second-instance'), 0);
});

for (const setup of [false, true]) {
  test(`重复启动恢复并聚焦${setup ? '初始化窗口' : '主窗口'}，不重复创建`, async () => {
    const h = fixture({ setup });
    assert.deepEqual(h.calls, ['lock', 'ready']);
    await h.app.start();
    const w = h.windows[0];
    assert.equal(w.title, setup ? 'AutoFlow Studio 初始化' : 'AutoFlow Studio');
    w.emit('ready-to-show');
    w.minimized = true;
    h.again();
    assert.deepEqual(w.events, ['show', 'restore', 'show', 'focus']);
    h.again();
    assert.equal(h.windows.length, 1);
    assert.deepEqual(w.events.slice(4), ['show', 'focus']);
  });
}

test('启动中多次请求合并，窗口准备好之前不提前显示', async () => {
  const h = fixture();
  h.again(); h.again();
  await h.app.start();
  h.again();
  assert.equal(h.windows.length, 1);
  assert.deepEqual(h.windows[0].events, []);
  h.windows[0].emit('ready-to-show');
  assert.deepEqual(h.windows[0].events, ['show', 'focus']);
});

test('主窗口已关闭时重复启动只重建一个主窗口', async () => {
  const h = fixture();
  await h.app.start();
  h.windows[0].close();
  h.again(); h.again();
  assert.equal(h.windows.length, 2);
  h.windows[1].emit('ready-to-show');
  assert.deepEqual(h.windows[1].events, ['show', 'focus']);
});

test('退出清理期间忽略重复启动，不重新创建窗口', async () => {
  const h = fixture();
  await h.app.start();
  h.windows[0].close();
  h.app.emit('before-quit', { preventDefault() {} });
  h.again();
  assert.equal(h.windows.length, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.calls, ['lock', 'ready', 'quit']);
});
