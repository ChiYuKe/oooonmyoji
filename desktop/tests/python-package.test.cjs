const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {includePythonSource} = require('../scripts/python-package.cjs');
const project = path.resolve(__dirname, '../..');
const python = path.join(project, '.venv/Scripts/python.exe');

test('便携版仅用发布的 Python 模块即可列出、检查、回放和导入工作进程', {skip: !fs.existsSync(python)}, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'package-python-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.cpSync(path.join(project,'src'), path.join(root,'src'), {
    recursive:true, filter: file => includePythonSource(path.relative(project, file).split(path.sep)),
  });
  const execute = (...args) => execFileSync(python,args,{cwd:root, encoding:'utf8', windowsHide:true,
    env:{...process.env, PYTHONPATH:root, PYTHONUTF8:'1', PYTHONDONTWRITEBYTECODE:'1'}});
  const pkg = path.join(root,'src/oooonmyoji');
  for (const legacy of ['workflows','actions','runtime/context.py','cli.py']) assert.ok(!fs.existsSync(path.join(pkg,legacy)));
  assert.ok(fs.existsSync(path.join(pkg, 'mcp/approval_dialog.py')));
  fs.mkdirSync(path.join(root,'scripts'));
  fs.mkdirSync(path.join(root,'config'));
  const config = JSON.parse(fs.readFileSync(path.join(project, 'config/config.example.json'), 'utf8'));
  for (const key of ['action_dir','workflow_dir','tasks']) delete config[key];
  fs.writeFileSync(path.join(root,'config/config.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(root,'scripts/入口.py'),'def run(game, n=2): return n');
  fs.writeFileSync(path.join(root,'01.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAH0lEQVQYGZXBAQEAAABAIP6ftkHJJJNMMskkk0wyyRQKVgAKPTDDMAAAAABJRU5ErkJggg==','base64'));
  execute('-c', 'from src.oooonmyoji.runtime import supervisor,worker; from src.oooonmyoji.config import load_config; load_config("config/config.json", devices_only=True)');
  const cli = (...args) => JSON.parse(execute('-m','src.oooonmyoji',...args));
  assert.equal(cli('list-scripts','--with-api').scripts[0].defaults.n,2);
  assert.equal(cli('run-script','入口.py','--check').inputs.n,2);
  assert.equal(cli('run-script','入口.py','--replay',root,'--set','n=4').output,4);
});
