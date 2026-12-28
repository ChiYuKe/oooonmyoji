// 初始安装包只使用已发布的固定清单，绝不重打同名压缩包。
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const desktopRoot = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const initialStage = path.join(desktopRoot, 'release', 'AutoFlowStudio-initial-stage');
const installer = path.join(desktopRoot, 'release', 'initial-installer', `AutoFlow-Studio-Initial-Setup-${version}.exe`);
function run(script, ...args) {
  execFileSync(process.execPath, [path.resolve(__dirname, script), ...args], { cwd: desktopRoot, stdio: 'inherit' });
}
require.resolve(`./runtime-v${version}.json`);
run('package-windows-portable.cjs', '--thin');
run('verify-initial-stage.cjs');
run('../node_modules/electron-builder/out/cli/cli.js', '--win', 'nsis', '--x64', '--prepackaged', initialStage,
  '--config', path.join(desktopRoot, 'electron-builder-initial.yml'));
if (!fs.statSync(installer).size) throw new Error('初始安装程序未生成');
console.log(`初始安装包：${installer}`);
