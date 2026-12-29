const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {openProject} = require('../studio/project.cjs');
const python = process.env.AUTOFLOW_PYTHON || path.resolve(__dirname, '../../.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

test('普通项目无需宿主模块即可列出、检查和回放，且拒绝非公开入口', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'studio project '));
  t.after(async () => {
    assert.equal(path.dirname(folder), os.tmpdir());
    assert.ok(path.basename(folder).startsWith('studio project '));
    await fs.rm(folder, {recursive:true, force:true});
  });
  await assert.rejects(openProject(folder, python));
  await fs.mkdir(path.join(folder, 'scripts'));
  await fs.writeFile(path.join(folder, 'scripts', '_helper.py'), 'VALUE = 21\n');
  await fs.writeFile(path.join(folder, 'scripts', 'demo.py'), [
    'from autoflow import Game', 'from scripts._helper import VALUE', 'import sys',
    'def run(game: Game, count: int = 1):', '    assert not any(k.startswith("src.oooonmyoji") for k in sys.modules)', '    return VALUE * count', '',
  ].join('\n'));
  await fs.writeFile(path.join(folder, 'frames.json'), '[{}]');
  const project = await openProject(folder, python);
  assert.deepEqual((await project.catalog()).scripts, ['demo.py']);
  assert.equal((await project.run('check', 'demo.py', {})).defaults.count, 1);
  const replay = await project.run('replay', 'demo.py', {count:2}, 'frames.json');
  assert.equal(replay.status, 'succeeded');
  assert.equal(replay.output, 42);
  await assert.rejects(project.run('check', '_helper.py', {}), /公开脚本/);
  await assert.rejects(project.run('run', 'demo.py', {}), /不支持/);
  await assert.rejects(project.run('replay', 'demo.py', {}, '../frames.json'), /帧文件/);
  await assert.rejects(project.run('check', 'demo.py', []), /JSON/);
});
