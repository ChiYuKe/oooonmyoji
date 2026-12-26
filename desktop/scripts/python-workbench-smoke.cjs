// Run after npm run build. No project scripts or emulators are accessed.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = path.resolve(__dirname, '../dist/renderer');
const file = path.join(dir, 'test-python-' + process.pid + '.html');
app.whenReady().then(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.vite/manifest.json'), 'utf8'));
  const scripts = manifest['features/overview/scripts.ts'];
  assert.ok(scripts, 'Build the renderer first');
  const js = path.basename(scripts.file);
  const links = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/<link rel="stylesheet"[^>]+>/g);
  for (const name of new Set(Object.values(manifest).flatMap(chunk => chunk.css || []))) {
    if (scripts.css?.includes(name) || fs.readFileSync(path.join(dir, name), 'utf8').includes('.python-workspace[hidden]')) {
      links.push('<link rel="stylesheet" href="./' + name + '">');
    }
  }
  const template = fs.readFileSync(path.resolve(__dirname, '../src/renderer/features/overview/template.html'), 'utf8');
  fs.writeFileSync(file, '<meta charset="utf-8">' + links.join('') + template);
  const win = new BrowserWindow({ show: false, width: 980, height: 680, webPreferences: { partition: 'test-python' } });
  await win.loadFile(file);
  const run = code => win.webContents.executeJavaScript(code);
  const result = await run(`(async () => {
    const { mountScripts } = await import('./assets/${js}');
    const panel = document.querySelector('.python-workspace');
    panel.parentElement.classList.add('python-active');
    panel.parentElement.style.height = '100vh';
    const get = s => panel.querySelector(s);
    const action = name => get('[data-act=' + name + ']').click();
    const tick = () => new Promise(resolve => setTimeout(resolve, 80));
    let saved, calls = 0;
    const meta = { name: '离线测试.py', defaults: { 次数: 3 }, hash: 'v1' };
    mountScripts(panel, {
      onRuntimeState() {}, onRunEvent() {},
      async scriptWorkspace() { return {scripts:[meta], api:{Game:{}, properties:{}}}; },
      async readScript() { return { ...meta, source: 'def run(game, 次数=3):\\n    return 次数' }; },
      async inspectScript() { return ++calls === 1 ? { error: '检查定位', line: 2 } : meta; },
      async saveScript(name, source, hash) { return saved = { name, source, hash }; },
      async replayScript() { return { steps: [], taps: [], elapsed: 1, output: 3 }; }
    }, () => [], () => '', 'test', async () => {});
    await tick();
    action('check');
    await tick();
    if (!get('button.py-entry')) throw Error(get('.py-trace').innerText + ' / ' + calls);
    get('button.py-entry').click();
    document.execCommand('insertText', false, '    # 备注');
    await tick();
    action('save');
    await tick();
    action('replay');
    await tick();
    return [get('.py-params input').value, saved?.source, get('.py-trace').innerText,
      get('.cm-editor').clientHeight, document.querySelectorAll('.overview-toolbar').length];
  })()`);
  assert.equal(result[0], '3');
  assert.match(result[1], /\n    # 备注/);
  assert.match(result[2], /回放完成/);
  assert.ok(result[3] > 200);
  assert.equal(result[4], 0);
  if (process.env.WORKBENCH_SCREENSHOT) fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  console.log('Python workbench smoke passed');
}).catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { fs.rmSync(file, { force: true }); app.exit(process.exitCode || 0); });
