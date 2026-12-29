// Verify the disposable initial installer stage without running the installer.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const desktopRoot = path.resolve(__dirname, '..');
const root = path.join(desktopRoot, 'release', 'AutoFlowStudio-initial-stage');
const required = [
  'AutoFlow Studio.exe',
  'resources/app/package.json',
  'resources/scripts/_souls.py',
  'resources/scripts/_party.py',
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
const version = require('../package.json').version;
assert.deepEqual(manifest, require(`./runtime-v${version}.json`), '安装清单必须匹配已发布版本');
assert.ok(manifest.variants.length);
for (const variant of manifest.variants) {
  assert.ok(variant.artifacts.length);
  for (const artifact of variant.artifacts) {
    assert.ok(artifact.url.startsWith(`https://github.com/ChiYuKe/oooonmyoji/releases/download/runtime-v${version}/`));
    assert.ok(Number.isSafeInteger(artifact.size) && artifact.size > 0 && artifact.size < 2 ** 31);
    assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
  }
}
console.log(`Initial stage verified: ${required.length} required files, ${manifest.variants.length} runtime variants`);
