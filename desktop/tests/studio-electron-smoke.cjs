// Run with Node. Only the throwaway test project is ever edited or executed.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const {spawnSync} = require('node:child_process');
  const {stageStudio} = require('../scripts/stage-studio.cjs');
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-window-')));
  const python = process.env.AUTOFLOW_PYTHON || path.resolve(__dirname, '../../.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  try {
    const appRoot = stageStudio(path.join(scratch, 'studio bundle'));
    assert.throws(() => stageStudio(appRoot), {code:'EEXIST'});
    const project = path.join(scratch, '独立 example');
    fs.mkdirSync(path.join(project, 'scripts'), {recursive:true});
    fs.writeFileSync(path.join(project, 'frames.json'), '[{}]');
    fs.writeFileSync(path.join(project, 'scripts', 'demo.py'), [
      'from autoflow import Game', 'def run(game: Game, count: int = 1):', '    game.check()', '    return 7 * count', '',
    ].join('\n'));
    const args = [__filename, '--project', project, '--disable-gpu'];
    // Electron-based developer shells can export Node-only mode to children.
    const env = {...process.env, AUTOFLOW_PYTHON:python, STUDIO_TEST_DIR:scratch};
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(require('electron'), args, {cwd:scratch, timeout:50000, windowsHide:true, stdio:'inherit', env});
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'Electron smoke exit');
    assert.ok(fs.existsSync(path.join(scratch, 'verified')), 'Renderer assertions did not finish');
    assert.match(fs.readFileSync(path.join(project, 'scripts', 'demo.py'), 'utf8'), /return 21 \* count/);
    console.log('PASS: staged Electron, sandbox preload, versioned save, check and SDK replay');
  } finally {
    assert.equal(path.dirname(scratch), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(scratch).startsWith('studio-window-'));
    fs.rmSync(scratch, {recursive:true, force:true, maxRetries:3});
  }
} else {
  const {app, dialog} = require('electron');
  const scratch = process.env.STUDIO_TEST_DIR;
  assert.equal(path.resolve(scratch), process.cwd());
  const project = path.join(scratch, '独立 example');
  assert.equal(process.argv[process.argv.indexOf('--project') + 1], project);
  const bundle = path.join(scratch, 'studio bundle');
  fs.mkdirSync(path.join(scratch, 'profile'));
  app.setPath('userData', path.join(scratch, 'profile'));
  app.disableHardwareAcceleration();
  let prompts = 0;
  dialog.showMessageBox = async (_win, options) => {
    const [directory, name] = options.detail.split('\n');
    assert.equal(fs.realpathSync.native(directory), fs.realpathSync.native(project));
    assert.equal(name, 'demo.py');
    assert.equal(options.defaultId, 0);
    return {response:prompts++ === 0 ? 0 : 1};
  };
  function fail(error) { console.error(error); app.exit(1); }
  process.on('unhandledRejection', fail);
  setTimeout(() => fail(Error('Electron smoke timed out')), 40000).unref();
  app.once('browser-window-created', (_event, win) => {
    win.hide();
    win.webContents.setBackgroundThrottling(false);
    const wc = win.webContents;
    wc.on('preload-error', (_e, _p, error) => fail(error));
    wc.once('did-finish-load', async () => {
      try {
        const result = await wc.executeJavaScript(`(async () => {
          const el = id => document.getElementById(id);
          async function ready(predicate) {
            const end = Date.now() + 8000;
            while (!predicate()) {
              if (Date.now() > end || el('status').classList.contains('error')) throw Error(el('status').textContent + ': ' + el('result').textContent);
              await new Promise(resolve => setTimeout(resolve, 30));
            }
          }
          await ready(() => el('source').value.includes('return 7 * count'));
          if (window.require || !window.studio || el('scripts').value !== 'demo.py') throw Error('Unexpected preload or catalog');
          el('source').value = el('source').value.replace('7 * count', '21 * count');
          el('source').dispatchEvent(new Event('input'));
          if (el('save').disabled || !el('replay').disabled || !el('check').disabled) throw Error('Draft not protected');
          el('save').click();
          await ready(() => el('status').textContent === '已保存');
          el('inputs').value = JSON.stringify({count:2});
          el('check').click();
          await ready(() => el('status').textContent === '检查完成');
          const checked = JSON.parse(el('result').textContent);
          el('replay').click();
          await ready(() => el('status').textContent === '已取消');
          el('replay').click();
          await ready(() => el('status').textContent === '回放完成');
          return {checked, replay:JSON.parse(el('result').textContent), root:el('root').textContent};
        })()`);
        assert.equal(fs.realpathSync.native(result.root), fs.realpathSync.native(project));
        assert.equal(result.checked.inputs.count, 2);
        assert.equal(result.replay.status, 'succeeded');
        assert.equal(result.replay.output, 42);
        assert.equal(prompts, 2);
        fs.writeFileSync(path.join(scratch, 'verified'), 'ok', {flag:'wx'});
        app.exit(0);
      } catch (error) { fail(error); }
    });
  });
  require(bundle);
}
