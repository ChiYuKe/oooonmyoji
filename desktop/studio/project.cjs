// The standalone workbench uses only the installed SDK's JSON CLI.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {realpath, stat} = require('node:fs/promises');
const path = require('node:path');
const exec = promisify(execFile);

async function openProject(directory, python) {
  const root = await realpath(directory);
  const scripts = path.join(root, 'scripts');
  if (await realpath(scripts) !== scripts || !(await stat(scripts)).isDirectory()) {
    throw Error('项目必须包含本地 scripts 目录');
  }
  if (!path.isAbsolute(python) || !(await stat(python)).isFile()) throw Error('请指定已安装 AutoFlow SDK 的 Python 解释器绝对路径');
  async function cli(...args) {
    try {
      const {stdout} = await exec(python, ['-I', '-B', '-X', 'utf8', '-m', 'autoflow', '--root', root, ...args], {
        cwd: root, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
      });
      return JSON.parse(stdout);
    } catch (error) {
      if (error.killed) throw Error('命令超时，已停止。');
      let message = error.stderr?.trim();
      try { message = JSON.parse(message).error || message; } catch { /* Plain interpreter diagnostic. */ }
      throw Error(message?.slice(0, 2000) || '无法读取 SDK 返回值，请检查 Python 环境。');
    }
  }
  async function catalog() {
    const {scripts} = await cli('list-scripts');
    if (!Array.isArray(scripts) || scripts.some(item => typeof item !== 'string')) throw Error('脚本列表格式错误');
    return {root, scripts};
  }
  async function run(action, script, inputs, frames) {
    if (!['check', 'replay'].includes(action)) throw Error('不支持的操作');
    if (typeof script !== 'string' || script.startsWith('-') || !(await catalog()).scripts.includes(script)) throw Error('请选择公开脚本');
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw Error('参数必须为 JSON 对象');
    const json = JSON.stringify(inputs);
    if (json.length > 16000) throw Error('参数太长');
    const args = [action, script, '--inputs', json];
    if (action === 'replay') {
      if (typeof frames !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N}_. -]*\.json$/u.test(frames)) throw Error('请填写项目根目录中的帧文件名');
      const file = path.join(root, frames);
      if (await realpath(file) !== file || !(await stat(file)).isFile()) throw Error('帧文件必须位于项目内');
      args.push('--frames', frames);
    }
    return cli(...args);
  }
  return {catalog, run};
}
module.exports = {openProject};
