// Copied only to a disposable packaged app. Bootstrap the real Electron main process.
const {app, ipcMain, dialog} = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.dirname(process.resourcesPath);
assert.match(path.basename(root), /^verify-/);
const profile = path.join(root, 'profile');
fs.mkdirSync(profile, {recursive:true});
app.setPath('userData', profile);
app.setPath('sessionData', profile);
function finish(report) {
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(report));
  app.exit(report.ok ? 0 : 1);
}
const fail = error => finish({ok:false, error:String(error?.stack || error)});
dialog.showErrorBox = (title, message) => fail(title + ' ' + message);
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
setTimeout(() => fail('Timed out opening Python workspace'), 60000).unref();
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel,
  channel.endsWith(':list-instances') ? () => [] : listener);
app.on('browser-window-created', (_event, win) => {
  win.show = () => {};
  const page = win.webContents;
  page.once('did-finish-load', async () => {
    try {
      assert.ok(app.isPackaged);
      assert.ok(page.getURL().includes('index.html'), page.getURL());
      const result = await page.executeJavaScript('(' + probeRenderer.toString() + ')()');
      assert.equal(path.resolve(result.projectRoot), path.resolve(process.resourcesPath));
      assert.ok(result.saved && result.hasSdk && result.open);
      finish({ok:true, editor:result.open, saved:result.saved, sdk:result.hasSdk});
    } catch (error) { fail(error); }
  });
});
async function probeRenderer() {
  const api = window.onmyoji;
  const {projectRoot} = await api.bootstrap();
  const name = '离线验收.py';
  const source = 'def run(game, 次数=3):\n    return 次数\n';
  const script = await api.saveScript(name, source, null);
  const checked = await api.inspectScript(name, source);
  const workspace = await api.scriptWorkspace();
  const read = await api.readScript(name);
  for (let i=0; i<100 && !document.querySelector('.python-workspace [data-act=new]:enabled'); i++) {
    await new Promise(resolve => setTimeout(resolve,100));
  }
  return {
    projectRoot,
    saved: read.source === source && read.hash === script.hash && checked.defaults?.次数 === 3,
    hasSdk: !!workspace.api?.Game && workspace.scripts.some(item => item.name === name),
    open: !!document.querySelector('.python-workspace .cm-editor'),
  };
}
require('./dist-electron/main/main.js');
