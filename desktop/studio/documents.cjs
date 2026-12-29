// Both desktop entries use ScriptFiles for locks, path checks and versioned writes.
const {ScriptFiles, validateScriptName} = require('../dist-electron/main/scriptFiles.js');
const {randomUUID} = require('node:crypto');

function createDocuments(root) {
  const files = new ScriptFiles(root);
  // A new selection invalidates pending edits even if the same folder is reopened.
  const selection = randomUUID();
  function read(name) {
    validateScriptName(name);
    return {...files.read(name), selection};
  }
  function assertCurrent(document) {
    if (!document || document.selection !== selection) throw Error('项目已切换，请重新加载脚本');
    validateScriptName(document.name);
    if (typeof document.hash !== 'string' || !document.hash) throw Error('缺少脚本版本');
    if (files.read(document.name).hash !== document.hash) throw Error('磁盘脚本已更改，请保留草稿后重新载入');
  }
  function save(document, source) {
    assertCurrent(document);
    return {...files.save(document.name, source, document.hash), selection};
  }
  return {read, save, assertCurrent};
}
module.exports = {createDocuments};
