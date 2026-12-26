const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ScriptFiles } = require('../dist-electron/main/scriptFiles.js');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'script-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, files: new ScriptFiles(root) };
}

test('脚本保存保留换行，拒绝同名新建和覆盖外部更改', t => {
  const { root, files } = workspace(t);
  const name = '测试 1.py';
  const saved = files.save(name, '# 草稿\r\n', null);
  assert.throws(() => files.save(name, '', null), /已存在/);
  const lock = path.join(root, 'scripts', `.${name}.lock`);
  fs.mkdirSync(lock);
  assert.throws(() => files.save(name, '', saved.hash), /正在保存/);
  fs.rmdirSync(lock);
  assert.throws(() => files.save(name, '\n'.repeat(1100000), saved.hash), /2 MB/);
  assert.equal(files.read(name).hash, saved.hash);
  const updated = files.save(name, '# 更新\n', saved.hash);
  assert.equal(updated.source, '# 更新\r\n');
  assert.notEqual(updated.hash, saved.hash);
  fs.writeFileSync(path.join(root, 'scripts', name), '# external');
  assert.throws(() => files.save(name, '', updated.hash), /已更新/);
  assert.equal(files.read(name).source, '# external');
  assert.deepEqual(fs.readdirSync(path.join(root, 'scripts')), [name]);
});

test('工作台仅允许脚本目录内的本地 Python 入口', t => {
  const { root, files } = workspace(t);
  for (const name of ['../other.py', 'x\\other.py', 'con.py', 'x.owf', '_helper.py', 'a:b.py']) {
    assert.throws(() => files.save(name, '', null));
  }
  assert.throws(() => files.save('big.py', 'x'.repeat(2097153), null));
  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(root, 'scripts'), 'junction');
  assert.throws(() => files.save('x.py', '', null), /链接/);
  assert.deepEqual(fs.readdirSync(other), []);
});

const projectRoot = path.resolve(__dirname, '../..');
test('桌面运行服务通过真实 Python 进程检查和回放临时入口', {
  skip: !fs.existsSync(path.join(projectRoot, '.venv/Scripts/python.exe')),
}, async t => {
  const { RuntimeService } = require('../dist-electron/main/runtimeService.js');
  const { root, files } = workspace(t);
  const runtime = new RuntimeService({ projectRoot });
  Object.defineProperty(runtime, 'configPath', { value: path.join(root, 'settings.json') });
  const doc = files.save('验证.py', [
    'def run(game, 次数=1):',
    '    with game.step("检查"):',
    '        print(123)',
    '        game.log("已执行")',
    '        game.frame()',
    '        return 次数',
  ].join('\n'), null);
  const catalog = await runtime.scriptWorkspace();
  assert.equal(catalog.scripts[0].hash, doc.hash);
  assert.match(catalog.api.Game.click.signature, /until/);
  assert.equal((await runtime.inspectScript(doc.name, doc.source)).defaults.次数, 1);
  assert.equal((await runtime.inspectScript(doc.name, doc.source + '!')).line, 6);
  const png = path.join(root, '01.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const replay = hash => runtime.replayScript(doc.name, hash, { 次数: 42 }, root);
  assert.match((await replay(doc.hash)).error, /aspect ratio/);
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAH0lEQVQYGZXBAQEAAABAIP6ftkHJJJNMMskkk0wyyRQKVgAKPTDDMAAAAABJRU5ErkJggg==', 'base64'));
  const out = await replay(doc.hash);
  assert.equal(out.output, 42);
  assert.equal(out.steps[0].source.line, 2);
  assert.equal(out.logs[0].message, '已执行');
  await assert.rejects(replay('b'.repeat(64)), /重新载入/);
});
