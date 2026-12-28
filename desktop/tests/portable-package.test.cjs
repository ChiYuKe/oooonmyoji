const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'package-windows-portable.cjs'), 'utf8');
const initialScript = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'package-initial-installer.cjs'), 'utf8');

test('便携版与安装版携带主进程 AJV 依赖及其传递依赖', () => {
  assert.match(script, /copyRuntimePackage\('ajv', appRoot\)/);
  assert.match(script, /metadata\.dependencies/);
  assert.match(script, /appRoot, 'node_modules'/);
});

test('初始安装包引用已发布的 CPU 和 GPU 分片，不能重打同名资源', () => {
  assert.doesNotMatch(initialScript, /tar\.exe|package-runtime-assets/);
  assert.match(initialScript, /verify-initial-stage/);
  assert.match(script, /runtime-v\$\{/);
  const manifest = require(`../scripts/runtime-v${require('../package.json').version}.json`);
  const cpu = manifest.variants.find(item => item.id === 'cpu');
  const gpu = manifest.variants.find(item => item.id === 'gpu');
  assert.equal(cpu.artifacts.length, 1);
  assert.equal(cpu.artifacts[0].size, 399794412);
  assert.equal(cpu.artifacts[0].sha256, '5883bd7b5ba3ed90647af93ec41bd4c8a7d03e57c8cc2abedac09e272427abe2');
  assert.ok(gpu.artifacts.every(part => part.sha256 !== cpu.artifacts[0].sha256));
  assert.equal(gpu.artifacts.length, 3);
  if (gpu.version === '0.1.0') assert.deepEqual(gpu.artifacts.map(item => item.size), [1111872229, 1320096979, 990749440]);
});
