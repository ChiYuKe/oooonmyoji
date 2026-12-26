// Full renderer, production preload, real Python process and disposable project. No devices.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {copyDesktopBuild} = require('./desktop-package.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'python-startup-'));
const bundle = path.join(root, 'app');
copyDesktopBuild(path.resolve(__dirname, '..'), bundle);
const { RuntimeService } = require(path.join(bundle, 'dist-electron/main/runtimeService.js'));
const { ScriptFiles } = require(path.join(bundle, 'dist-electron/main/scriptFiles.js'));
const renderer = path.join(bundle, 'dist/renderer/index.html');
const scripts = new ScriptFiles(root);
const runtime = new RuntimeService({projectRoot: path.resolve(__dirname, '../..')});
Object.defineProperty(runtime, 'configPath', {value: path.join(root, 'settings.json')});
const errors = [];
ipcMain.on('appearance:read', event => {event.returnValue = 'dark';});
ipcMain.on('layout:read', event => {event.returnValue = null;});
setTimeout(()=>{console.error('startup timeout', errors.slice(0,3));app.exit(1);}, 60000).unref();
const handlers = {
  'souls:community-account': () => ({}),
  'souls:list-instances': () => [],
  'heroes:list-instances': () => [],
  'window:is-maximized': () => false,
  'project:bootstrap': () => ({projectRoot: root}),
  'runtime:list-instances': () => [{id:'device-a'}, {id:'device-b'}],
  'resources:status': () => ({variants: []}),
  'runtime:get-debug-settings': () => ({enabled: false}),
  'scripts:workspace': () => runtime.scriptWorkspace(),
  'scripts:read': name => scripts.read(name),
  'scripts:save': (...args) => scripts.save(...args),
  'scripts:inspect': (...args) => runtime.inspectScript(...args),
  'scripts:replay': (name, hash, inputs) => runtime.replayScript(name, hash, inputs, root),
};
for (const [channel, handler] of Object.entries(handlers)) {
  ipcMain.handle(channel, (_event, ...args) => handler(...args));
}
app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false, width:1200, height:780, webPreferences:{
    preload:path.join(bundle, 'dist-electron/preload/preload.js'), partition:'python-startup',
    contextIsolation:true, sandbox:false, backgroundThrottling:false,
  }});
  const page = win.webContents;
  page.on('console-message', (_event, ...args) => {
    const info = args[0];
    if (info?.level === 'error' || info === 3) errors.push(String(info?.message || args[1]).slice(0, 300));
  });
  const js = code => page.executeJavaScript(code);
  const wait = async (code, label) => {
    for (let i=0; i<100; i++) {
      if (await js(code)) return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error(label + ': ' + await js("document.body.innerText.slice(-500)"));
  };
  await win.loadFile(renderer);
  await wait("document.querySelector('.python-workspace [data-act=new]:enabled')?.offsetWidth > 0", 'editor');
  await js("document.querySelector('[data-python-command=new]').click()");
  await js("const nameInput=document.querySelector('.py-create input');nameInput.value='示例';nameInput.form.requestSubmit()");
  await wait("document.querySelector('.py-params input')?.value === '1'", 'new');
  fs.writeFileSync(path.join(root,'01.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAH0lEQVQYGZXBAQEAAABAIP6ftkHJJJNMMskkk0wyyRQKVgAKPTDDMAAAAABJRU5ErkJggg==','base64'));
  await js("document.querySelector('.py-params input').value='3';document.querySelector('.py-actions [data-act=replay]').click()");
  await wait("document.querySelector('.py-trace')?.innerText.includes('回放完成  3') || document.querySelector('.py-trace')?.innerText.includes('回放完成 3')", 'replay');
  assert.ok(!fs.existsSync(path.join(root, 'workflows')));
  assert.ok(!fs.existsSync(path.join(root, 'plugins')));
  assert.ok(await js("document.querySelector('.py-source .cm-editor').clientHeight > 200"));
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  assert.ok(await js("document.elementFromPoint(90,150)?.closest('.py-source') !== null"), 'editor is covered');
  if (process.env.WORKBENCH_SCREENSHOT) fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT,(await page.capturePage()).toPNG());
  for (const name of ['runWorkflow', 'saveWorkflow', 'openWorkflow', 'getAiSettings', 'stopWorkflow']) {
    assert.equal(await js('typeof window.onmyoji.' + name), 'undefined', name);
  }
  for (const name of ['runScript', 'saveScript', 'stopScripts', 'stopScriptInstance']) {
    assert.equal(await js('typeof window.onmyoji.' + name), 'function', name);
  }
  assert.equal(await js("document.querySelectorAll('iframe[src*=canvas], #module-palette, [data-editor-command]').length"), 0);
  await wait("document.querySelectorAll('.py-devices input').length === 2", 'discovery');
  const source = scripts.read('示例.py');
  const reload = async () => {
    await win.loadFile(renderer);
    await wait("document.querySelector('.python-workspace [data-act=new]:enabled')?.offsetWidth > 0", 'reopen');
  };
  await js("document.querySelector('.cm-content').focus();document.execCommand('insertText', false, '# local draft')");
  await wait("document.querySelector('.cm-content').innerText.includes('local draft')", 'edit');
  await reload();
  await wait("document.querySelector('.py-trace').innerText.includes('已恢复本地草稿')", 'restore');
  assert.equal(scripts.read('示例.py').hash, source.hash);
  const updated = scripts.save('示例.py', '# on disk\n' + source.source, source.hash);
  await reload();
  await wait("document.querySelector('.py-trace').innerText.includes('冲突')", 'conflict');
  assert.ok(await js("document.querySelector('[data-act=save]').disabled && document.querySelector('[data-act=replay]').disabled"));
  assert.ok(await js("document.querySelector('.cm-content').innerText.includes('local draft')"));
  assert.equal(scripts.read('示例.py').hash, updated.hash);
  await js("window.confirm=()=>true;document.querySelector('[data-act=reload]').click()");
  await wait("document.querySelector('.cm-content').innerText.includes('on disk') && document.querySelector('[data-act=save]:enabled') !== null", 'discard');
  await js("document.querySelector('[data-app-command=settings]').click()");
  await wait("document.querySelector('#module-settings')?.offsetWidth > 0", 'settings');
  await js("document.querySelector('[data-workbench-panel=settings]').click()");
  await js("document.querySelector('[data-workbench-panel=runtime]').click()");
  await wait("document.querySelector('#module-runtime')?.offsetWidth > 0", 'runtime panel');
  assert.deepEqual(errors, []);
  console.log('Python startup, replay, draft recovery, conflict, settings and runtime passed');
}).catch(e=>{console.error(e.message, errors.slice(0,4));process.exitCode=1;})
  .finally(()=>{fs.rmSync(root,{recursive:true,force:true});app.exit(process.exitCode||0);});
