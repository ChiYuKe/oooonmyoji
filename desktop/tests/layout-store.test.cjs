const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLayoutStore } = require('../dist-electron/main/core/layoutStore.js');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '布局', 'store.json');
  return { file, ...createLayoutStore(() => file) };
}

test('布局首次保存创建目录，更新和删除不丢其他设置', t => {
  const h = fixture(t);
  assert.deepEqual(h.readLayoutStore(), {});
  h.writeLayout('plan', '旧');
  h.writeLayout('theme', 'dark');
  h.writeLayout('plan', '新');
  assert.deepEqual(h.readLayoutStore(), { plan: '新', theme: 'dark' });
  h.writeLayout('theme', null);
  assert.deepEqual(h.readLayoutStore(), { plan: '新' });
});

test('布局写入拒绝无效键值，保留原有长度边界', t => {
  const h = fixture(t);
  h.writeLayout('x'.repeat(160), '');
  h.writeLayout('x'.repeat(161), 'ignored');
  h.writeLayout('', 'ignored');
  h.writeLayout('theme', 1);
  assert.deepEqual(h.readLayoutStore(), { ['x'.repeat(160)]: '' });
});

for (const [key, value] of [['geometry', 'moved'], ['plan', 'new'], ['plan', null]]) {
  test(`布局读取发生 EIO 不覆盖原件：${key}=${value}`, t => {
    const h = fixture(t);
    h.writeLayout('plan', 'old');
    h.writeLayout('theme', 'dark');
    const before = fs.readFileSync(h.file);
    const read = fs.readFileSync;
    const mock = t.mock.method(fs, 'readFileSync', (file, ...args) => {
      if (file === h.file) throw Object.assign(Error('synthetic'), { code: 'EIO' });
      return read(file, ...args);
    });
    h.writeLayout(key, value);
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
    assert.deepEqual(fs.readFileSync(h.file), before);
    h.writeLayout('geometry', 'later');
    assert.deepEqual(h.readLayoutStore(), { plan: 'old', theme: 'dark', geometry: 'later' });
  });
}

for (const [label, raw] of [['空文件', ''], ['截断', '{'], ['数组', '[]'], ['空值', 'null'],
  ['混合类型', '{"theme":"dark","count":1}'],
  ['非法编码', Buffer.concat([Buffer.from('{"key":"'), Buffer.from([255]), Buffer.from('"}')])]]) {
  test(`布局不覆盖异常存储：${label}`, t => {
    const h = fixture(t);
    fs.mkdirSync(path.dirname(h.file));
    fs.writeFileSync(h.file, raw);
    if (label === '混合类型') assert.deepEqual(h.readLayoutStore(), { theme: 'dark' });
    h.writeLayout('geometry', 'changed');
    assert.deepEqual(fs.readFileSync(h.file), Buffer.from(raw));
  });
}

for (const first of [true, false]) {
  test(`布局写入中断不发布残缺内容：${first ? '首次创建' : '更新'}`, t => {
    const h = fixture(t);
    if (!first) h.writeLayout('plan', 'old');
    const write = fs.writeFileSync;
    const mock = t.mock.method(fs, 'writeFileSync', (target, data) => {
      write(target, data.slice(0, 5));
      throw Error('synthetic partial write');
    });
    h.writeLayout('plan', 'new');
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
    assert.deepEqual(fs.readdirSync(path.dirname(h.file)), first ? [] : ['store.json']);
    if (!first) assert.equal(fs.readFileSync(h.file, 'utf8'), '{"plan":"old"}');
    h.writeLayout('plan', 'later');
    assert.deepEqual(h.readLayoutStore(), { plan: 'later' });
  });
}

test('布局替换失败时原件仍可读，只清理本次创建的同目录暂存文件', t => {
  const h = fixture(t);
  h.writeLayout('plan', 'old');
  fs.writeFileSync(h.file + '.tmp', 'unrelated');
  let observed;
  t.mock.method(fs, 'renameSync', (src, dest) => {
    observed = [path.dirname(src), dest, fs.readFileSync(dest, 'utf8'), fs.readFileSync(src, 'utf8')];
    throw Error('synthetic rename');
  });
  h.writeLayout('plan', 'new');
  assert.deepEqual(observed, [path.dirname(h.file), h.file, '{"plan":"old"}', '{"plan":"new"}']);
  assert.deepEqual(h.readLayoutStore(), { plan: 'old' });
  assert.deepEqual(fs.readdirSync(path.dirname(h.file)).sort(), ['store.json', 'store.json.tmp']);
  assert.equal(fs.readFileSync(h.file + '.tmp', 'utf8'), 'unrelated');
});

test('布局暂存文件发生命名冲突时不覆盖、不删除、不重试', t => {
  const h = fixture(t);
  h.writeLayout('plan', 'old');
  const open = fs.openSync;
  let collision, attempts = 0;
  const mock = t.mock.method(fs, 'openSync', (file, flags, ...args) => {
    if (file !== h.file && flags === 'wx') {
      attempts++;
      collision = file;
      fs.writeFileSync(file, 'other');
    }
    return open(file, flags, ...args);
  });
  h.writeLayout('plan', 'new');
  mock.mock.restore();
  assert.equal(attempts, 1);
  assert.equal(fs.readFileSync(collision, 'utf8'), 'other');
  assert.deepEqual(h.readLayoutStore(), { plan: 'old' });
});
