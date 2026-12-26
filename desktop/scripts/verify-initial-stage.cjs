// Verify the disposable initial installer stage without running the installer.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const desktopRoot = path.resolve(__dirname, '..');
const root = path.join(desktopRoot, 'release', 'AutoFlowStudio-initial-stage');
const required = [
  'AutoFlow Studio.exe',
  'resources/app/package.json',
  'resources/config/config.json',
  'resources/runtime-manifest.json',
  '使用说明.txt',
];
for (const relative of required) {
  if (!fs.existsSync(path.join(root, relative))) throw Error(`缺少初始安装资源：${relative}`);
}
const config = JSON.parse(fs.readFileSync(path.join(root, 'resources/config/config.json'), 'utf8'));
if (config.ocr?.use_gpu !== false) throw Error('初始安装配置必须默认关闭 GPU');
for (const key of ['workflow_dir', 'action_dir', 'tasks']) {
  if (key in config) throw Error(`初始安装配置不应包含旧字段：${key}`);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'resources/runtime-manifest.json'), 'utf8'));
if (manifest.schemaVersion !== 2 || manifest.platform !== 'win32-x64') throw Error('运行时清单版本或平台错误');
const runtimeRoot = path.join(desktopRoot, 'release', 'runtime-assets');
function awaitHash(file) {
  const hash = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
  try {
    let count = 0;
    do {
      count = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (count > 0) hash.update(buffer.subarray(0, count));
    } while (count > 0);
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
for (const variant of manifest.variants || []) {
  for (const artifact of variant.artifacts || []) {
    const name = artifact.url.split('/').pop();
    const file = path.join(runtimeRoot, name);
    if (!fs.existsSync(file)) throw Error(`清单资源不存在：${name}`);
    if (fs.statSync(file).size !== artifact.size) throw Error(`清单大小不匹配：${name}`);
    const hash = awaitHash(file);
    if (hash !== artifact.sha256) throw Error(`清单哈希不匹配：${name}`);
  }
}
console.log(`Initial stage verified: ${required.length} required files, ${manifest.variants.length} runtime variants`);
