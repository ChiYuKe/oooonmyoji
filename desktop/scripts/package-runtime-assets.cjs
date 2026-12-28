// 仅用于制作新 Release。发布并核对后再将清单固定到 scripts/runtime-v<版本>.json。
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const desktopRoot = path.resolve(__dirname, '..');
const releaseRoot = path.join(desktopRoot, 'release');
const cpuStage = path.join(releaseRoot, 'AutoFlowStudio-installer-stage', 'resources');
const gpuStage = path.join(releaseRoot, 'AutoFlowStudio-win-x64', 'resources');
const assetRoot = path.join(releaseRoot, 'runtime-assets');
const version = require(path.join(desktopRoot, 'package.json')).version;
// Keep asset names aligned with the already published runtime-v* Release.
const cpuAssetName = `AutoFlow-Studio-Runtime-win-x64-pure-cpu-${version}.zip`;
const gpuBaseAssetName = `AutoFlow-Studio-Runtime-win-x64-gpu-base-${version}.zip`;
const gpuCoreAssetName = `Onmyoji-Studio-Runtime-win-x64-gpu-cu12-core-${version}.zip`;
const gpuMathAssetName = `Onmyoji-Studio-Runtime-win-x64-gpu-cu12-math-${version}.zip`;
const manifestPath = path.join(assetRoot, 'runtime-manifest.json');
const releaseBaseUrl = process.env.ONMYOJI_RUNTIME_RELEASE_BASE_URL
  || `https://github.com/ChiYuKe/oooonmyoji/releases/download/runtime-v${version}`;

function run(command, args, cwd = desktopRoot) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function sha256(filename) {
  const hash = createHash('sha256');
  const descriptor = fs.openSync(filename, 'r');
  const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
  try {
    let count = 0;
    do {
      count = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (count > 0) hash.update(buffer.subarray(0, count));
    } while (count > 0);
  } finally { fs.closeSync(descriptor); }
  return hash.digest('hex');
}

fs.mkdirSync(assetRoot, { recursive: true });
const cpuAssetPath = path.join(assetRoot, cpuAssetName);
// Reuse an authenticated published base when only replacing the CPU backend.
if (process.argv[2] === '--cpu-from-base') {
  const [base, wheel] = process.argv.slice(3).map(file => path.resolve(file));
  const common = require(`./runtime-v${version}.json`).variants.find(v => v.id === 'gpu').artifacts[0];
  const paddle = require('./cpu-paddle-wheel.json');
  if (!paddle.url.endsWith('.whl') || sha256(base) !== common.sha256 || sha256(wheel) !== paddle.sha256)
    throw Error('基础包或 CPU wheel 校验失败');
  const work = fs.mkdtempSync(path.join(releaseRoot, 'cpu-stage-'));
  try {
    run('tar.exe', ['-xf', base, '--exclude=.venv/Lib/site-packages/paddle', '--exclude=.venv/Lib/site-packages/paddlepaddle_gpu-*'], work);
    const site = path.join(work, '.venv', 'Lib', 'site-packages');
    if (fs.existsSync(path.join(site, 'paddle')) || fs.readdirSync(site).some(n => n.startsWith('paddlepaddle_gpu-') || n === 'nvidia'))
      throw Error('基础包仍包含 GPU Paddle');
    run('tar.exe', ['-xf', wheel], site);
    run('tar.exe', ['-a', '-cf', cpuAssetPath, 'tools', '.venv', '.paddlex'], work);
    console.log(cpuAssetPath, sha256(cpuAssetPath), fs.statSync(cpuAssetPath).size);
  } finally {
    fs.rmSync(work, {recursive:true, force:true});
  }
  return;
}
run(process.execPath, [path.join(__dirname, 'package-windows-portable.cjs'), '--cpu-only']);
run('tar.exe', ['-a', '-cf', cpuAssetPath, 'tools', '.venv', '.paddlex'], cpuStage);
run(process.execPath, [path.join(__dirname, 'package-windows-portable.cjs')]);
const sitePackages = path.join(gpuStage, '.venv', 'Lib', 'site-packages');
const packageNames = fs.readdirSync(sitePackages);
const gpuBaseAssetPath = path.join(assetRoot, gpuBaseAssetName);
if (!packageNames.some(name => name.startsWith('paddlepaddle_gpu-'))) throw Error('缺少 GPU Paddle');
run('tar.exe', ['-a', '-cf', gpuBaseAssetPath, '--exclude=.venv/Lib/site-packages/nvidia*', 'tools', '.venv', '.paddlex'], gpuStage);
function gpuOverlayPaths(names) {
  return names.flatMap((name) => [
    `.venv/Lib/site-packages/nvidia/${name}`,
    ...packageNames.filter((entry) => entry.startsWith(`nvidia_${name}_`) && entry.endsWith('.dist-info'))
      .map((entry) => `.venv/Lib/site-packages/${entry}`),
  ]);
}
const gpuCoreAssetPath = path.join(assetRoot, gpuCoreAssetName);
const gpuMathAssetPath = path.join(assetRoot, gpuMathAssetName);
run('tar.exe', ['-a', '-cf', gpuCoreAssetPath, ...gpuOverlayPaths(['cublas', 'cudnn'])], gpuStage);
run('tar.exe', ['-a', '-cf', gpuMathAssetPath, ...gpuOverlayPaths(['cuda_runtime', 'cufft', 'curand', 'cusolver', 'cusparse', 'nvjitlink'])], gpuStage);
const manifest = {
  schemaVersion: 2,
  platform: 'win32-x64',
  variants: [
    {
      id: 'cpu', label: 'CPU 通用版', accelerator: 'cpu', version: version + '-cpu.1',
      description: '兼容所有 Windows 电脑，稳定且无需独立显卡。',
      artifacts: [{
        url: `${releaseBaseUrl}/${cpuAssetName}`,
        sha256: sha256(cpuAssetPath), size: fs.statSync(cpuAssetPath).size,
      }],
    },
    {
      id: 'gpu', label: 'NVIDIA GPU 加速版', accelerator: 'nvidia', version,
      description: '适合带有 NVIDIA 显卡的电脑，可提升 OCR 处理速度。',
      artifacts: [
        {
          url: `${releaseBaseUrl}/${gpuBaseAssetName}`,
          sha256: sha256(gpuBaseAssetPath), size: fs.statSync(gpuBaseAssetPath).size,
        },
        {
          url: `${releaseBaseUrl}/${gpuCoreAssetName}`,
          sha256: sha256(gpuCoreAssetPath), size: fs.statSync(gpuCoreAssetPath).size,
        },
        {
          url: `${releaseBaseUrl}/${gpuMathAssetName}`,
          sha256: sha256(gpuMathAssetPath), size: fs.statSync(gpuMathAssetPath).size,
        },
      ],
    },
  ],
};
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`CPU Release 资源：${cpuAssetPath} (${(fs.statSync(cpuAssetPath).size / 1024 / 1024 / 1024).toFixed(2)} GB)`);
console.log(`GPU Release 资源：${gpuBaseAssetPath} + ${gpuCoreAssetPath} + ${gpuMathAssetPath}`);
console.log(`资源清单：${manifestPath}`);
console.log(`运行时下载地址：${releaseBaseUrl}`);
