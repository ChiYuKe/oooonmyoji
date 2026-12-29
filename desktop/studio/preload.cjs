const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('studio', {
  current: () => ipcRenderer.invoke('studio:current'),
  open: () => ipcRenderer.invoke('studio:open'),
  read: name => ipcRenderer.invoke('studio:read', name),
  save: (doc, source) => ipcRenderer.invoke('studio:save', doc, source),
  check: (script, inputs) => ipcRenderer.invoke('studio:check', script, inputs),
  replay: (script, inputs, frames) => ipcRenderer.invoke('studio:replay', script, inputs, frames),
});
