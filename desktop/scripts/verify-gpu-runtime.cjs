// Verify the staged GPU runtime without requiring a GPU device or downloading models.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..', 'release', 'AutoFlowStudio-win-x64', 'resources');
const python = path.join(root, 'tools', 'python312-embed', 'python.exe');
if (!fs.existsSync(python)) throw Error(`缺少 GPU Python：${python}`);
function probe(module, expression) {
  const code = [
    'import src.oooonmyoji',
    'from autoflow.vision.paddle import _configure_windows_cuda_dlls',
    '_configure_windows_cuda_dlls()',
    `import ${module}`,
    `print(${expression})`,
  ].join('; ');
  return spawnSync(python, ['-c', code], {
    cwd: path.dirname(root),
    encoding: 'utf8',
    windowsHide: true,
    env: {...process.env, PYTHONUTF8: '1'},
  });
}
const paddle = probe('paddle', 'paddle.__version__');
const torch = probe('torch', 'torch.__version__ + " cuda=" + str(torch.cuda.is_available())');
for (const [name, result] of [['paddle', paddle], ['torch', torch]]) {
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`GPU ${name} probe failed (${result.status}):\n${result.stderr}`);
  console.log(`${name}: ${result.stdout.trim()}`);
}
/*
const result = spawnSync(python, ['-c', code], {
  cwd: path.dirname(root),
  encoding: 'utf8',
  windowsHide: true,
  env: {...process.env, PYTHONUTF8: '1'},
});*/
