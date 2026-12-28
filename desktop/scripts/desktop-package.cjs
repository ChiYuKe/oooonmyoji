// Stage only this build's native shell, even if an incremental build left old files on disk.
const fs = require('node:fs');
const path = require('node:path');

const publicEntries = [
  'fonts/harmonyos-sans-sc', 'legacy/ui.css', 'settings/settings.css', 'settings/settings.js', 'shared/tooltip.js',
  'shortcuts/shortcuts.js', 'workbench/workbench.css',
  'theme/theme.css', 'theme/theme.js', 'theme/log-light.css', 'theme/workbench-light.css',
  'runtime-log/index.html', 'runtime-log/run-log.css', 'runtime-log/run-log.js',
];

function inside(root, file) {
  const absolute = path.resolve(root, file);
  if (!absolute.startsWith(path.resolve(root) + path.sep)) throw Error('Invalid package file ' + file);
  return absolute;
}

function electronFiles(root) {
  const files = new Set();
  function add(file) {
    const absolute = inside(root, file);
    if (files.has(absolute)) return;
    files.add(absolute);
    if (absolute.endsWith('.json')) return;
    const source = fs.readFileSync(absolute, 'utf8');
    // Follow actual imports in emitted CommonJS, ignoring erased type-only dependencies.
    for (const [, fileName] of source.matchAll(/\brequire\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      add(require.resolve(path.resolve(path.dirname(absolute), fileName)));
    }
  }
  add('main/main.js');
  add('preload/preload.js');
  return [...files].map(file => path.relative(root, file));
}

function rendererFiles(root) {
  const outputs = JSON.parse(fs.readFileSync(path.join(root, '.vite', 'release.json'), 'utf8'));
  for (const entry of ['index.html', 'setup.html', 'live-view.html', 'vision-test.html', 'popout.html']) {
    if (!outputs.includes(entry)) throw Error('Missing renderer entry ' + entry);
  }
  const files = outputs.filter(file => !file.startsWith('.vite/') && !/^(assets\/)?ui-showcase[.-]/.test(file));
  return [...files, ...publicEntries];
}

// Node 24.12 on Windows can fail-fast (0xc0000409) in cpSync on the font tree.
function copyEntry(source, dest) {
  const stat = fs.lstatSync(source);
  if (stat.isFile()) return fs.copyFileSync(source, dest);
  if (!stat.isDirectory()) throw Error('Unsupported package entry ' + source);
  fs.mkdirSync(dest, {recursive: true});
  for (const name of fs.readdirSync(source)) {
    copyEntry(path.join(source, name), path.join(dest, name));
  }
}

function copyDesktopBuild(desktop, target) {
  // BrowserWindow uses a stable path, while Vite hashes the image for the renderer.
  const icon = 'renderer/assets/onmyoji-icon.png';
  fs.mkdirSync(path.join(target, 'dist/renderer/assets'), {recursive: true});
  fs.copyFileSync(path.join(desktop, 'src', icon), path.join(target, 'dist', icon));
  for (const [folder, select] of [['dist-electron', electronFiles], ['dist/renderer', rendererFiles]]) {
    const root = path.join(desktop, folder);
    for (const file of select(root)) {
      const source = inside(root, file);
      const dest = inside(path.join(target, folder), file);
      fs.mkdirSync(path.dirname(dest), {recursive: true});
      copyEntry(source, dest);
    }
  }
}

module.exports = {copyDesktopBuild, electronFiles, rendererFiles};
