const { includePythonSource } = require('./python-package.cjs');
// 生成无需安装 Node/Python 的 Windows 解压即用目录。
// 保留仓库目录层级，让嵌入式 Python 的 _pth 同时找到 src 与运行依赖。
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { isSecretFile } = require('./secret-guard.cjs');
const { folders: iconFolders, archive: iconArchive } = require('./build-icon-resources.cjs');

const desktopRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopRoot, '..');
const releaseRoot = path.join(desktopRoot, 'release');
const cpuOnly = process.argv.includes('--cpu-only');
const thin = process.argv.includes('--thin');
const outputName = thin ? 'AutoFlowStudio-initial-stage' : cpuOnly ? 'AutoFlowStudio-installer-stage' : 'AutoFlowStudio-win-x64';
const verify = process.argv.includes('--verify');
if (verify && thin) throw Error('Use a bundled runtime when verifying the portable app');
fs.mkdirSync(releaseRoot, {recursive: true});
const outputRoot = verify ? fs.mkdtempSync(path.join(releaseRoot, 'verify-')) : path.join(releaseRoot, outputName);
const resourcesRoot = path.join(outputRoot, 'resources');

function requirePath(target, label) {
  if (!fs.existsSync(target)) throw new Error(`${label}不存在：${target}`);
  return target;
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${path.basename(args[0])} 退出：${result.status ?? result.signal}`);
}

function copy(source, target, filter) {
  requirePath(source, '打包来源');
  if (isSecretFile(source)) return;
  if (filter && !filter(source)) return;
  const stat = fs.lstatSync(source);
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) copy(path.join(source, entry), path.join(target, entry), filter);
    return;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function copyContents(source, target, filter) {
  requirePath(source, '打包来源');
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source)) {
    copy(path.join(source, entry), path.join(target, entry), filter);
  }
}

function copyRuntimePackage(packageName, appRoot, copied = new Set()) {
  if (copied.has(packageName)) return;
  copied.add(packageName);
  const source = path.join(desktopRoot, 'node_modules', ...packageName.split('/'));
  const packageFile = path.join(source, 'package.json');
  requirePath(packageFile, `Node 运行依赖 ${packageName}`);
  const target = path.join(appRoot, 'node_modules', ...packageName.split('/'));
  copy(source, target, projectFilter);
  const metadata = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
  for (const dependency of Object.keys(metadata.dependencies || {})) {
    copyRuntimePackage(dependency, appRoot, copied);
  }
}

function projectFilter(source) {
  const name = path.basename(source);
  const relative = path.relative(projectRoot, source).split(path.sep);
  if (!includePythonSource(relative)) return false;
  if (relative[0] === 'src' && ['autoflow', 'pyproject.toml'].includes(relative[1])) return false;
  // A public initial installer must not include local user-created tasks or screenshots.
  if (thin && relative[0] === 'scripts' && relative.length > 1 && !['__init__.py','_party.py','_souls.py','_navigation.py','御魂.py','README.md'].includes(relative[1])) return false;
  if (thin && relative[0] === 'assets' && relative[1] === 'templates' && relative[2] === 'steps') return false;
  if (relative[0] === 'scripts' && /^\..+\.(lock|tmp)$/i.test(name)) return false;
  if (relative[0] === 'assets' && iconFolders.includes(relative[1])) return false;
  return name !== '.pytest_cache';
}

function runtimeFilter(source) {
  const name = path.basename(source).toLowerCase();
  if (name === '__pycache__' || name === '.pytest_cache' || name === '.mypy_cache' || name === '.ruff_cache') return false;
  if (name.endsWith('.pyc')) return false;
  if (name === 'autoflow' || (name.startsWith('autoflow_device_sdk-') && name.endsWith('.dist-info'))) return false;
  // CPU 构建只允许使用固定的 CPU wheel，不能继承开发环境的 GPU Paddle。
  if (cpuOnly && (name === 'nvidia' || name.startsWith('nvidia_') || name === 'paddle'
    || /^paddlepaddle(_gpu)?-.*\.dist-info$/.test(name))) return false;
  return !['_pytest', 'pytest', 'mypy', 'mypyc', 'ruff'].includes(name)
    && !name.startsWith('pytest-') && !name.startsWith('mypy-') && !name.startsWith('ruff-');
}

function directorySize(root) {
  let total = 0;
  if (!fs.existsSync(root)) return total;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    total += entry.isDirectory() ? directorySize(file) : fs.statSync(file).size;
  }
  return total;
}

requirePath(iconArchive, '图标资源包（请先执行 npm run build:icons）');
if (!outputRoot.startsWith(`${releaseRoot}${path.sep}`)) throw new Error('拒绝清理 release 目录以外的路径');
if (!verify) fs.rmSync(outputRoot, { recursive: true, force: true });

// Electron 本体；resources/app 是 Electron 支持的未压缩应用目录。
console.log(`[portable] 复制 Electron → ${outputRoot}`);
copyContents(path.join(desktopRoot, 'node_modules', 'electron', 'dist'), outputRoot);
fs.mkdirSync(resourcesRoot, { recursive: true });
const electronExe = path.join(outputRoot, 'electron.exe');
const productExe = path.join(outputRoot, 'AutoFlow Studio.exe');
requirePath(electronExe, 'Electron 可执行文件');
fs.renameSync(electronExe, productExe);
fs.rmSync(path.join(resourcesRoot, 'default_app.asar'), { force: true });
console.log('[portable] 写入图标');
run(process.execPath, [path.join(__dirname, 'patch-windows-executable-icon.cjs'), productExe]);

console.log('[portable] 复制桌面程序');
const appRoot = path.join(resourcesRoot, 'app');
fs.mkdirSync(appRoot, { recursive: true });
require('./desktop-package.cjs').copyDesktopBuild(desktopRoot, appRoot);
fs.writeFileSync(path.join(appRoot, 'package.json'), `${JSON.stringify({
  name: 'onmyoji-studio',
  productName: 'AutoFlow Studio',
  version: require(path.join(desktopRoot, 'package.json')).version,
  main: 'dist-electron/main/main.js',
  dependencies: { ajv: require(path.join(desktopRoot, 'node_modules', 'ajv', 'package.json')).version },
  private: true,
}, null, 2)}\n`);
// TypeScript 主进程不会像 Vite 渲染器那样内联依赖，必须带上 AJV 及其传递依赖。
copyRuntimePackage('ajv', appRoot);

// Both runtime layouts already put the host project root on the Python search path.
const sdkStage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'studio-sdk-'));
try {
  const payload = path.join(sdkStage, 'payload');
  const builder = path.join(projectRoot, '.venv', 'Scripts', 'python.exe');
  run(builder, [path.join(projectRoot, 'tests', 'tools', 'stage_autoflow.py'), payload]);
  for (const entry of fs.readdirSync(payload)) {
    const destination = path.join(resourcesRoot, entry);
    if (fs.existsSync(destination)) throw Error(`SDK destination already exists: ${destination}`);
    copy(path.join(payload, entry), destination);
  }
  requirePath(path.join(resourcesRoot, 'autoflow', '__init__.py'), 'AutoFlow SDK');
  run(builder, [path.join(projectRoot, 'tests', 'tools', 'stage_autoflow.py'), resourcesRoot, '--verify-only']);
} finally {
  if (path.dirname(path.resolve(sdkStage)) === path.resolve(require('node:os').tmpdir()) && path.basename(sdkStage).startsWith('studio-sdk-')) {
    fs.rmSync(sdkStage, { recursive: true, force: true });
  }
}

// 用户可编辑项目内容。只发通用配置，绝不复制开发机 config.json 中的本地路径。
for (const folder of ['assets', 'src', 'scripts']) {
  console.log(`[portable] 复制 ${folder}`);
  copy(path.join(projectRoot, folder), path.join(resourcesRoot, folder), projectFilter);
}
copy(iconArchive, path.join(resourcesRoot, 'resources', path.basename(iconArchive)));
fs.mkdirSync(path.join(resourcesRoot, 'config'), { recursive: true });
const exampleConfig = path.join(projectRoot, 'config', 'config.example.json');
const portableConfig = JSON.parse(fs.readFileSync(exampleConfig, 'utf8'));
delete portableConfig.workflow_dir;
delete portableConfig.action_dir;
delete portableConfig.tasks;
fs.writeFileSync(path.join(resourcesRoot, 'config', 'config.example.json'), JSON.stringify(portableConfig, null, 2) + '\n', 'utf8');
// 默认关闭 GPU，避免接收者没有兼容显卡时无法启动；有 NVIDIA 环境时可在设置中开启。
if (portableConfig.ocr && typeof portableConfig.ocr === 'object') portableConfig.ocr.use_gpu = false;
fs.writeFileSync(
  path.join(resourcesRoot, 'config', 'config.json'),
  `${JSON.stringify(portableConfig, null, 2)}\n`,
  'utf8',
);
for (const file of ['README.md', 'LICENSE']) copy(path.join(projectRoot, file), path.join(resourcesRoot, file));
for (const folder of ['artifacts', 'logs']) fs.mkdirSync(path.join(resourcesRoot, folder), { recursive: true });

// 初始安装版只带资源清单；Python/OCR 在首次启动时下载到用户数据目录。
if (!thin) {
  console.log('[portable] 复制 Python 与运行依赖');
  copy(path.join(projectRoot, 'tools', 'python312-embed'), path.join(resourcesRoot, 'tools', 'python312-embed'));
  copy(path.join(projectRoot, '.venv', 'Lib', 'site-packages'), path.join(resourcesRoot, '.venv', 'Lib', 'site-packages'), runtimeFilter);
  if (cpuOnly) {
    const wheel = require('./cpu-paddle-wheel.json');
    run(path.join(projectRoot, '.venv', 'Scripts', 'python.exe'), [
      '-m', 'pip', 'install', '--disable-pip-version-check', '--no-deps', '--no-compile',
      '--target', path.join(resourcesRoot, '.venv', 'Lib', 'site-packages'),
      wheel.url + '#sha256=' + wheel.sha256,
    ]);
  }
} else {
  copy(
    path.join(__dirname, `runtime-v${require('../package.json').version}.json`),
    path.join(resourcesRoot, 'runtime-manifest.json'),
  );
}

// PaddleX 模型缓存存在时一起带走，避免接收者首次 OCR 再下载；不可读时安全跳过。
const modelCache = process.env.USERPROFILE ? path.join(process.env.USERPROFILE, '.paddlex') : '';
if (!thin && modelCache && fs.existsSync(modelCache)) {
  console.log('[portable] 复制 OCR 模型');
  try { copy(modelCache, path.join(resourcesRoot, '.paddlex')); } catch (error) {
    console.warn(`OCR 模型缓存未打包：${error instanceof Error ? error.message : String(error)}`);
  }
}

const guide = [
  'AutoFlow Studio Windows 解压即用版',
  '',
  '1. 保持本目录结构不变，双击“AutoFlow Studio.exe”。',
  '2. 先启动 MuMu 模拟器；默认会自动发现实例。',
  '3. 如自动发现失败，编辑 resources\\config\\config.json，填写 mumu_path/adb_path。',
  '4. Python 脚本与素材在 resources\\scripts 和 resources\\assets，请整体备份后再升级。',
  '5. Windows SmartScreen 首次可能提示未知发布者，这是当前版本尚未做代码签名。',
  ...(cpuOnly ? ['6. 此安装版使用兼容性更好的 CPU OCR，不包含约 3 GB 的 NVIDIA 运行库。'] : []),
  ...(thin ? ['6. 首次启动从 GitHub Release 下载并校验所选的 CPU 或 GPU 运行资源。'] : []),
].join('\r\n');
fs.writeFileSync(path.join(outputRoot, '使用说明.txt'), `${guide}\r\n`, 'utf8');

const bytes = directorySize(outputRoot);
console.log(`已生成：${outputRoot}`);
console.log(`目录大小：${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`);

if (verify) {
  console.log('[portable] 验证运行环境与启动');
  require('./verify-portable.cjs').verifyPortable(outputRoot, productExe);
}
