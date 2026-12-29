const {app, BrowserWindow, dialog, ipcMain} = require('electron');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {openProject} = require('./project.cjs');
const {createDocuments} = require('./documents.cjs');
const page = pathToFileURL(path.join(__dirname, 'index.html')).href;
const python = process.env.AUTOFLOW_PYTHON || path.join(__dirname, '..', '..', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const arg = process.argv.indexOf('--project');
const initial = arg >= 0 && process.argv[arg + 1] ? path.resolve(process.argv[arg + 1]) : undefined;
let win, project, busy = false;

function handle(name, work) {
  ipcMain.handle(`studio:${name}`, async (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== page) throw Error('无效窗口');
    if (busy) throw Error('请等当前操作完成');
    busy = true;
    try { return await work(...args); } finally { busy = false; }
  });
}
async function select(directory) {
  const candidate = await openProject(directory, python);
  const info = await candidate.catalog();
  project = {...candidate, docs: createDocuments(info.root)};
  return info;
}
app.whenReady().then(async () => {
  win = new BrowserWindow({width: 1000, height: 720, minWidth: 680, minHeight: 520, autoHideMenuBar: true,
    webPreferences: {preload: path.join(__dirname, 'preload.cjs'), sandbox: true, nodeIntegration: false, contextIsolation: true}});
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  win.webContents.on('will-navigate', event => event.preventDefault());
  handle('current', () => project ? project.catalog() : initial ? select(initial) : null);
  handle('open', async () => {
    const result = await dialog.showOpenDialog(win, {title: '选择 AutoFlow 项目', properties: ['openDirectory']});
    return result.canceled ? null : select(result.filePaths[0]);
  });
  win.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, {type:'warning', buttons:['继续编辑', '放弃修改'],
      defaultId:0, cancelId:0, message:'脚本尚未保存，确定放弃修改吗？'});
    if (choice === 1) event.preventDefault();
  });
  handle('read', name => project.docs.read(name));
  handle('save', (doc, source) => project.docs.save(doc, source));
  handle('check', (doc, inputs) => {
    project.docs.assertCurrent(doc);
    return project.run('check', doc.name, inputs);
  });
  handle('replay', async (doc, inputs, frames) => {
    project.docs.assertCurrent(doc);
    const script = doc.name;
    const {root, scripts} = await project.catalog();
    if (!scripts.includes(script)) throw Error('请选择公开脚本');
    const {response} = await dialog.showMessageBox(win, {type: 'warning', buttons: ['取消', '信任并回放'], defaultId: 0, cancelId: 0,
      message: '回放会执行本地 Python 代码', detail: `${root}\n${script}\n仅运行可信项目。模拟画面并不限制脚本访问文件、网络或设备。`});
    if (response !== 1) return null;
    project.docs.assertCurrent(doc);
    return project.run('replay', script, inputs, frames);
  });
  await win.loadURL(page);
});
app.on('window-all-closed', () => app.quit());
