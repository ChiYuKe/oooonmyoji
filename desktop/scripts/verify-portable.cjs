// Only used in mkdtemp stages. Never launch the developer's installed app or alter its profile.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');

function verifyPortable(root, executable) {
  const parent = path.resolve(__dirname, '../release');
  assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(parent));
  assert.match(path.basename(root), /^verify-[\w-]+$/);
  const resources = path.join(root, 'resources');
  const app = path.join(resources, 'app');
  const result = path.join(root, 'result.json');
  const env = {...process.env, PYTHONUTF8:'1', ONMYOJI_RUNTIME_ROOT:''};
  // Electron-based terminals can otherwise turn the packaged GUI into a Node REPL.
  delete env.ELECTRON_RUN_AS_NODE;
  const run = (program, args) => {
    console.log('[portable] 启动 ' + path.basename(program));
    const child = spawnSync(program, args, {cwd: root, encoding: 'utf8', windowsHide: true,
      env, timeout: 90000});
    if (child.error) throw child.error;
    if (child.status !== 0 || (program === executable && !fs.existsSync(result))) {
      const details = fs.existsSync(result) ? fs.readFileSync(result, 'utf8') : child.stderr;
      throw Error(`${path.basename(program)} exited ${child.status ?? child.signal}, no successful probe: ${String(details).slice(-1400)}`);
    }
    return child.stdout;
  };
  try {
    for (const relative of ['src/oooonmyoji/workflows', 'src/oooonmyoji/actions', 'app/dist/renderer/canvas.html',
      'app/dist-electron/main/projectService.js', 'app/dist/renderer/workflow-test.html']) {
      assert.equal(fs.existsSync(path.join(resources, relative)), false, relative);
    }
    const python = path.join(resources, 'tools/python312-embed/python.exe');
    run(python, ['-c', 'from src.oooonmyoji.runtime.supervisor import Supervisor; from src.oooonmyoji.runtime.runner import TaskRunner; import sys; assert not any(n.startswith("src.oooonmyoji.workflows") for n in sys.modules)']);
    const info = path.join(app, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(info, 'utf8'));
    assert.equal(pkg.main, 'dist-electron/main/main.js');
    fs.copyFileSync(path.join(__dirname, 'portable-probe.cjs'), path.join(app, 'probe.cjs'));
    fs.writeFileSync(info, JSON.stringify({...pkg, main: 'probe.cjs'}));
    run(executable, []);
    const report = JSON.parse(fs.readFileSync(result, 'utf8'));
    assert.equal(report.ok, true, report.error);
    console.log('Portable verification passed', report);
  } finally {
    fs.rmSync(root, {recursive:true, force:true, maxRetries:5, retryDelay:250});
  }
}

module.exports = {verifyPortable};
