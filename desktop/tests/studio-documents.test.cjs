const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createDocuments} = require('../studio/documents.cjs');
const {openProject} = require('../studio/project.cjs');
const python = process.env.AUTOFLOW_PYTHON || path.resolve(__dirname, '../../.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'autoflow-docs-'));
  t.after(async () => {
    assert.equal(path.dirname(temp), os.tmpdir());
    assert.ok(path.basename(temp).startsWith('autoflow-docs-'));
    await fs.rm(temp, {recursive:true, force:true});
  });
  const roots = [path.join(temp, 'project one'), path.join(temp, 'project two')];
  for (const root of roots) {
    await fs.mkdir(path.join(root, 'scripts'), {recursive:true});
    await fs.writeFile(path.join(root, 'scripts', 'demo.py'), 'def run(game):\r\n    return 1\r\n');
    await fs.writeFile(path.join(root, 'frames.json'), '[{}]');
  }
  return roots;
}

test('版本绑定到本次项目选择，不因同名同内容脚本而串写', async t => {
  const [a,b] = await fixture(t);
  const first = createDocuments(a), second = createDocuments(b);
  const draft = first.read('demo.py');
  assert.equal(second.read('demo.py').hash, draft.hash);
  for (const destination of [second, createDocuments(a)]) {
    assert.throws(() => destination.save(draft, 'changed'), /项目已切换/);
    assert.equal(destination.read('demo.py').source, draft.source);
  }
  assert.throws(() => first.save({...draft, hash:null}, 'changed'), /版本/);
  for (const name of ['../demo.py','_private.py','nested/../demo.py']) assert.throws(() => first.read(name), /有效/);
});

test('保存保留原换行，拒绝过期写入与占用，回放读取已保存内容', async t => {
  const [root] = await fixture(t);
  const docs = createDocuments(root);
  const old = docs.read('demo.py');
  const saved = docs.save(old, 'def run(game):\n    return 42\n');
  assert.equal(saved.source, 'def run(game):\r\n    return 42\r\n');
  assert.notEqual(saved.hash, old.hash);
  assert.throws(() => docs.save(old, 'lost update'), /磁盘脚本已更改/);
  const project = await openProject(root, python);
  assert.equal((await project.run('replay', saved.name, {}, 'frames.json')).output, 42);
  await fs.mkdir(path.join(root, '.scripts-write.lock'));
  assert.throws(() => docs.save(saved, 'blocked'), /正在保存/);
  assert.equal(docs.read('demo.py').source, saved.source);
  await fs.writeFile(path.join(root, 'scripts', 'demo.py'), 'external change');
  assert.throws(() => docs.assertCurrent(saved), /磁盘脚本已更改/);
  assert.equal(docs.read('demo.py').source, 'external change');
});
