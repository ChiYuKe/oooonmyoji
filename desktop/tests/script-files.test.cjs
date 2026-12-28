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

test('回收操作持锁期间拒绝第二写者，失败后可重试并拒绝旧版本', async t => {
  const { root, files } = workspace(t);
  const other = new ScriptFiles(root);
  const doc = files.save('任务.py', '# 原件', null);
  let cancel;
  const pending = files.trash(doc.name, doc.hash, () => new Promise((_, reject) => { cancel = reject; }));
  assert.throws(() => other.save(doc.name, '# 并发', doc.hash), /正在保存/);
  cancel(new Error('取消回收'));
  await assert.rejects(pending, /取消回收/);
  const saved = other.save(doc.name, '# 重试', doc.hash);
  assert.throws(() => files.save(doc.name, '# 旧版本', doc.hash), /已更新/);
  assert.deepEqual(files.read(doc.name), saved);
});

test('改名目标被占用时释放源锁且不移除其他写者的锁', t => {
  const { root, files } = workspace(t);
  const doc = files.save('原.py', '# 原件', null);
  const targetLock = path.join(root, 'scripts', '.新.py.lock');
  fs.mkdirSync(targetLock);
  assert.throws(() => files.rename(doc.name, '新.py', doc.hash), /正在保存/);
  assert.ok(fs.existsSync(targetLock));
  assert.equal(files.save(doc.name, '# 仍可保存', doc.hash).source, '# 仍可保存');
});

test('新建任务和功能模块按类型命名，不能覆盖已有模块', t => {
  const { files } = workspace(t);
  const { newScriptName } = require('../dist-electron/shared/scriptNames.js');
  assert.equal(newScriptName('战斗.py', false), '战斗.py');
  assert.throws(() => newScriptName('_party', false));
  assert.throws(() => newScriptName('__init__', true));
  assert.equal(newScriptName('_party.py', true), '_party.py');
  const name = newScriptName('组队/战斗工具', true);
  assert.equal(name, '组队/_战斗工具.py');
  files.save(name, '# helper', null);
  assert.deepEqual(files.listModules(), [name]);
  assert.throws(() => files.save(name, '', null), /已存在/);
});

test('工作台仅允许脚本目录内的本地 Python 文件', t => {
  const { root, files } = workspace(t);
  for (const name of ['../other.py', 'x\\other.py', 'con.py', 'x.owf', '__init__.py', '../_helper.py', 'a:b.py']) {
    assert.throws(() => files.save(name, '', null));
  }
  assert.throws(() => files.save('big.py', 'x'.repeat(2097153), null));
  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(root, 'scripts'), 'junction');
  assert.throws(() => files.save('x.py', '', null), /链接/);
  assert.deepEqual(fs.readdirSync(other), []);
});

test('项目锁阻止其他写入并保留外部锁和未创建的父目录', async t => {
  const { root, files } = workspace(t);
  files.createFolder('before');
  const gate = path.join(root, '.scripts-write.lock');
  fs.mkdirSync(gate);
  assert.throws(() => files.renameFolder('before', 'after'), /正在保存/);
  assert.throws(() => files.save('other/a.py', '', null), /正在保存/);
  await assert.rejects(files.trashFolder('before', async () => assert.fail()), /正在保存/);
  assert.ok(fs.existsSync(gate));
  assert.deepEqual(fs.readdirSync(path.join(root, 'scripts')), ['before']);
});

test('异步文件夹回收期间互斥仅限当前项目，失败后释放', async t => {
  const { files } = workspace(t);
  const other = workspace(t).files;
  files.createFolder('before');
  await assert.rejects(files.trashFolder('before', async () => {
    await Promise.resolve();
    assert.throws(() => files.createFolder('other'), /正在保存/);
    other.createFolder('other');
    throw Error('取消');
  }), /取消/);
  files.createFolder('other');
});

test('移动文件夹重定向内外引用并保留非引用、混合换行和 BOM', t => {
  const { files, root } = workspace(t);
  files.save('原/子/_工具.py', '# helper', null);
  files.save('原/任务.py', '\uFEFFimport scripts.原.子._工具 as tool\n# 注释\r\n', null);
  files.save('入口.py', 'from scripts.原.子 import _工具\nimport scripts.原图\n', null);
  files.renameFolder('原', '归档/新');
  assert.equal(files.read('入口.py').source, 'from scripts.归档.新.子 import _工具\nimport scripts.原图\n');
  const moved = path.join(root, 'scripts/归档/新');
  assert.equal(fs.readFileSync(path.join(moved, '任务.py'), 'utf8'), '\uFEFFimport scripts.归档.新.子._工具 as tool\n# 注释\r\n');
  assert.deepEqual(fs.readdirSync(moved).sort(), ['任务.py', '子']);
});

test('移动文件夹拒绝内部旧锁和外部引用锁，保留他人锁', t => {
  const { files, root } = workspace(t);
  files.createFolder('before/nested');
  files.save('entry.py', 'import scripts.before\n', null);
  for (const relative of ['before/nested/.new.py.lock', '.entry.py.lock']) {
    const lock = path.join(root, 'scripts', relative);
    fs.mkdirSync(lock);
    assert.throws(() => files.renameFolder('before', 'after'), /正在保存/);
    assert.ok(fs.existsSync(lock));
    assert.ok(!fs.existsSync(path.join(root, 'scripts/after')));
    fs.rmdirSync(lock);
  }
  files.renameFolder('before', 'after');
});

test('目录预检拒绝非法编码，不移动目录或改写入口', t => {
  const { files, root } = workspace(t);
  files.createFolder('before');
  const file = path.join(root, 'scripts/before/bad.py');
  fs.writeFileSync(file, Buffer.from([0xff]));
  const entry = files.save('entry.py', 'import scripts.before', null);
  assert.throws(() => files.renameFolder('before', 'after'), /未移动.*bad\.py.*UTF-8/);
  assert.deepEqual(files.read('entry.py'), entry);
  assert.deepEqual(fs.readFileSync(file), Buffer.from([0xff]));
});

test('目录移动后写入中断报告新路径，清理暂存文件并保留外部修改', t => {
  const { files, root } = workspace(t);
  files.save('before/inside.py', 'import scripts.before', null);
  files.save('a.py', 'import scripts.before', null);
  const move = fs.renameSync;
  const moved = path.join(root, 'scripts/after');
  t.mock.method(fs, 'renameSync', (from, to) => {
    move(from, to);
    if (to === moved) fs.writeFileSync(path.join(moved, 'inside.py'), '# external');
  });
  assert.throws(() => files.renameFolder('before', 'after'), /已移动.*已完成：a\.py.*待核对：after[\\/]inside\.py.*已改变/);
  assert.equal(files.read('a.py').source, 'import scripts.after');
  assert.equal(files.read('after/inside.py').source, '# external');
  assert.deepEqual(fs.readdirSync(moved), ['inside.py']);
  files.createFolder('next');
});

test('无模块引用的普通目录允许空格，不能移入自身', t => {
  const { files } = workspace(t);
  files.createFolder('first');
  assert.throws(() => files.renameFolder('first', 'first/child'), /自身/);
  files.renameFolder('first', 'new folder');
  files.renameFolder('new folder', 'final');
  assert.deepEqual(files.listFolders(), ['final']);
});

test('存在引用时拒绝不可导入的目标，准备期间新增子锁也会中止', t => {
  const { files, root } = workspace(t);
  files.save('before/a.py', 'import scripts.before', null);
  assert.throws(() => files.renameFolder('before', 'new folder'), /导入路径/);
  const write = fs.writeFileSync;
  const lock = path.join(root, 'scripts/before/.later.py.lock');
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    write(file, ...args);
    if (typeof file === 'number') fs.mkdirSync(lock);
  });
  assert.throws(() => files.renameFolder('before', 'after'), /未移动.*正在保存/);
  assert.ok(fs.existsSync(lock));
  assert.deepEqual(fs.readdirSync(path.join(root, 'scripts')), ['before']);
});

function moduleCase(t, source = '# helper') {
  const { root, files } = workspace(t);
  const dir = path.join(root, 'scripts');
  const helper = files.save('_before.py', source, null);
  const entry = files.save('a.py', 'import scripts._before\n', null);
  const rename = () => files.rename(helper.name, '_after.py', helper.hash);
  return { files, dir, helper, entry, rename, other: new ScriptFiles(root) };
}

test('模块改名遇到引用锁时保留原件与他人锁', t => {
  const { files, dir, rename, helper, entry } = moduleCase(t);
  fs.mkdirSync(path.join(dir, '.a.py.lock'));
  assert.throws(rename, /正在保存/);
  assert.deepEqual(files.read(helper.name), helper);
  assert.deepEqual(files.read(entry.name), entry);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.a.py.lock', '_before.py', 'a.py']);
});

test('模块改名覆盖整个替换阶段的锁，结束后允许保存', t => {
  const { files, dir, rename, entry, other } = moduleCase(t);
  const move = fs.renameSync;
  let checked = false;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === path.join(dir, entry.name) && !checked) {
      checked = true;
      assert.throws(() => other.save(entry.name, '# 并发', entry.hash), /正在保存/);
      for (const name of ['_before.py', '_after.py']) assert.ok(fs.existsSync(path.join(dir, `.${name}.lock`)));
    }
    move(from, to);
  });
  rename();
  assert.ok(checked);
  const result = files.read(entry.name);
  assert.equal(result.source, 'import scripts._after\n');
  other.save(entry.name, '# 下一版', result.hash);
});

test('模块改名保留 BOM、混合换行并更新移动后的自身引用', t => {
  const source = '\uFEFFimport scripts._before\n# 注释\r\n';
  const { files, dir, rename } = moduleCase(t, source);
  files.save('中文.py', source, null);
  rename();
  for (const file of ['中文.py', '_after.py']) {
    assert.equal(fs.readFileSync(path.join(dir, file), 'utf8'), source.replace('_before', '_after'));
  }
});

test('模块改名发现不可解码文件时不移动或损坏字节', t => {
  const { files, dir, rename, helper } = moduleCase(t);
  const file = path.join(dir, 'a.py');
  fs.appendFileSync(file, Buffer.from([35, 255]));
  const original = fs.readFileSync(file);
  assert.throws(rename, /a\.py.*UTF-8/);
  assert.deepEqual(files.read(helper.name), helper);
  assert.deepEqual(fs.readFileSync(file), original);
});

test('模块改名读取失败时保留旧路径并报告文件', t => {
  const { files, dir, rename, helper } = moduleCase(t);
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file === path.join(dir, 'a.py')) throw Error('读取失败');
    return read(file, ...args);
  });
  assert.throws(rename, /a\.py.*读取失败/);
  assert.deepEqual(files.read(helper.name), helper);
});

test('模块改名准备期间发生外部编辑时停止并保留编辑', t => {
  const { files, dir, rename, helper } = moduleCase(t);
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    write(file, ...args);
    if (typeof file === 'number' || file.endsWith('.tmp')) write(path.join(dir, 'a.py'), '# 外部');
  });
  assert.throws(rename, /已改变/);
  assert.deepEqual(files.read(helper.name), helper);
  assert.equal(files.read('a.py').source, '# 外部');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['_before.py', 'a.py']);
});

test('模块移动后第二次替换失败报告完成和待核对项，不回滚或重试', t => {
  const { files, dir, rename, entry } = moduleCase(t);
  files.save('b.py', entry.source, null);
  const move = fs.renameSync;
  let attempts = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.endsWith('.tmp') && ++attempts === 2) throw Error('模拟替换失败');
    move(from, to);
  });
  assert.throws(rename, /已移动.*_after\.py.*已完成.*a\.py.*待核对.*b\.py.*模拟替换失败/);
  assert.equal(attempts, 2);
  assert.equal(files.read('a.py').source, 'import scripts._after\n');
  assert.equal(files.read('b.py').source, entry.source);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['_after.py', 'a.py', 'b.py']);
  files.save('b.py', '# 恢复', entry.hash);
});

test('移动后首次替换前复核磁盘，保留外部编辑', t => {
  const { files, dir, rename } = moduleCase(t);
  const move = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    move(from, to);
    if (to === path.join(dir, '_after.py')) fs.writeFileSync(path.join(dir, 'a.py'), '# 新版');
  });
  assert.throws(rename, /已移动.*已完成：无.*待核对：a\.py.*已改变/);
  assert.equal(files.read('a.py').source, '# 新版');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['_after.py', 'a.py']);
});

test('模块改名报告解锁失败并继续释放其余锁', t => {
  const { files, dir, rename } = moduleCase(t);
  const remove = fs.rmdirSync;
  const lock = path.join(dir, '.a.py.lock');
  t.mock.method(fs, 'rmdirSync', (file, ...args) => {
    if (file === lock) throw Error('模拟锁清理失败');
    return remove(file, ...args);
  });
  assert.throws(rename, /已移动，引用更新完成.*清理失败.*模拟锁清理失败/);
  assert.equal(files.read('a.py').source, 'import scripts._after\n');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.a.py.lock', '_after.py', 'a.py']);
});

test('跨目录改名保留别名和拆分导入的换行', t => {
  const { files, helper } = moduleCase(t);
  files.save('b.py', 'from scripts import _other, _before as util\r\n', null);
  files.rename(helper.name, '目录/_after.py', helper.hash);
  assert.equal(files.read('b.py').source, 'from scripts import _other\r\nfrom scripts.目录 import _after as util\r\n');
  assert.equal(files.read('a.py').source, 'import scripts.目录._after\n');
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
  const dir = path.join(root, 'scripts');
  fs.writeFileSync(path.join(dir, '__init__.py'), '');
  fs.writeFileSync(path.join(dir, '_party.py'), 'raise RuntimeError()');
  const catalog = await runtime.scriptWorkspace();
  assert.deepEqual(catalog.modules, ['_party.py']);
  assert.deepEqual(catalog.scripts.map(s => s.name), [doc.name]);
  const helper = files.read('_party.py');
  assert.equal((await runtime.inspectScript(helper.name, helper.source)).error, undefined);
  assert.equal((await runtime.inspectScript(helper.name, 'def !')).line, 1);
  assert.throws(() => runtime.replayScript(helper.name, helper.hash, {}, root));
  files.save(helper.name, 'x = 1', helper.hash);
  assert.equal(files.read(helper.name).source, 'x = 1');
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
