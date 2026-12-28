const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileScriptMove } = require('../dist-test-renderer/renderer/features/overview/script-move.js');
const { createScriptDrafts } = require('../dist-test-renderer/renderer/features/overview/script-drafts.js');

function scenario(overrides = {}) {
  const events = [];
  const doc = { name: 'entry.py', hash: 'old', source: 'original' };
  const run = () => reconcileScriptMove({
    from: 'a', to: 'b', document: () => doc,
    async publish() { events.push('publish'); },
    redirect() { events.push('redirect'); return ['done']; },
    async read(name) { return { name, hash: 'new', source: 'rewritten' }; },
    protected: () => false,
    async replace(file) { events.push(file.source); },
    markConflict() { events.push('conflict'); },
    async refresh() { events.push('refresh'); },
    ...overrides,
  });
  return { events, run, doc };
}

test('移动结果不明时不迁移草稿和计划，已改写的外部入口保留编辑内容', async () => {
  const h = scenario({ async publish() { throw Error('中途失败'); } });
  await assert.rejects(h.run(), /中途失败.*entry.py.*未自动重定向草稿和计划/);
  assert.deepEqual(h.events, ['conflict', 'refresh']);
});

test('未移动且当前版本未变时不制造冲突', async () => {
  const h = scenario({ async publish() { throw Error('忙'); }, async read() { return h.doc; } });
  await assert.rejects(h.run(), /忙/);
  assert.deepEqual(h.events, ['refresh']);
});

test('旧文档消失且目录读取失败时保留三个错误，不重试', async () => {
  const h = scenario({
    async publish() { throw Error('清理失败'); }, async read() { throw Error('路径不存在'); },
    async refresh() { throw Error('目录不可读'); },
  });
  await assert.rejects(h.run(), /清理失败.*路径不存在.*目录不可读/);
  assert.deepEqual(h.events, ['conflict']);
});

test('计划持久化失败不能阻止读取已移动的自引用文件和刷新目录', async () => {
  const h = scenario({
    redirect() { h.doc.name = 'b/_self.py'; throw Error('计划未保存'); },
    async read(name) { assert.equal(name, 'b/_self.py'); return { hash: 'new', source: 'new import' }; },
  });
  await assert.rejects(h.run(), /计划未保存.*磁盘移动已完成/);
  assert.deepEqual(h.events, ['publish', 'new import', 'refresh']);
});

test('确认移动后仍不覆盖脏文档或冲突版本', async () => {
  const h = scenario({ protected: () => true });
  await assert.rejects(h.run(), /保留编辑内容/);
  assert.deepEqual(h.events, ['publish', 'redirect', 'conflict', 'refresh']);
});

test('完整移动仅核对和替换一次，返回迁移说明', async () => {
  const h = scenario();
  assert.deepEqual(await h.run(), ['done']);
  assert.deepEqual(h.events, ['publish', 'redirect', 'rewritten', 'refresh']);
});

function cache(overrides = {}) {
  const data = new Map();
  const drafts = createScriptDrafts('test', {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key), ...overrides,
  }, () => {});
  data.set('python-draft:test:a', 'original');
  return { drafts, data };
}

test('迁移时新出现的同名草稿不能被覆盖', () => {
  const { drafts, data } = cache();
  data.set('python-draft:test:b', 'other');
  assert.throws(() => drafts.move('a', 'b'), /目标草稿已存在/);
  assert.deepEqual([...data.values()], ['original', 'other']);
});

test('缓存读写异常不误报迁移成功，也不删除原件', () => {
  for (const fail of ['getItem', 'setItem']) {
    const { drafts, data } = cache({ [fail]() { throw Error('storage'); } });
    assert.throws(() => drafts.move('a', 'b'), /storage|未迁移/);
    assert.deepEqual([...data.values()], ['original']);
  }
});

test('清理旧草稿失败时报告两份副本，不执行补偿删除', () => {
  const { drafts, data } = cache({ removeItem() { throw Error('storage'); } });
  assert.throws(() => drafts.move('a', 'b'), /新旧路径均有草稿/);
  assert.deepEqual([...data.values()], ['original', 'original']);
});
