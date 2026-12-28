const test = require('node:test');
const assert = require('node:assert/strict');
const { mountSchedule } = require('../dist-test-renderer/renderer/features/overview/task-schedule.js');

function element() {
  const selectors = new Map();
  return {
    dataset: {}, parentElement: {}, children: [], remove() {},
    append(...items) { this.children.push(...items); },
    replaceChildren() { this.children = []; },
    querySelector(key) {
      if (!selectors.has(key)) selectors.set(key, element());
      return selectors.get(key);
    },
    dispatchEvent() { this.onchange?.(); },
  };
}

function fixture(t, names = ['old/a.py', 'other.py']) {
  let now = 1800000000000, timer, dialog;
  t.mock.method(Date, 'now', () => now);
  const h = { reads: [], runs: [], logs: [], writes: 0, confirm: true, hash: 'a'.repeat(64) };
  h.data = JSON.stringify(names.map(name => ({
    request: { name, hash: h.hash, instances: ['mock'], inputs: {} },
    frequency: 'interval', minutes: 5, next: now + 10000, status: 'initial',
  })));
  global.document = { body: element(), createElement(tag) {
    const node = element();
    if (tag === 'dialog') dialog = node;
    return node;
  } };
  global.window = { setInterval(fn) { timer = fn; }, clearInterval() {}, confirm: () => h.confirm };
  h.api = {
    readLayout: () => h.data,
    writeLayout(key, data) {
      h.writes++;
      if (h.failure === 'throw') throw Error('storage error');
      if (h.failure !== 'stale') h.data = data;
    },
    async readScript(name) { h.reads.push(name); return { hash: h.hash }; },
    async listInstances() { return [{ id: 'mock' }]; },
    async runScript(request) { h.runs.push(request.name); },
  };
  h.open = () => {
    h.schedule?.dispose();
    h.schedule = mountSchedule(element(), h.api, 'test', () => assert.fail(), msg => h.logs.push(msg), () => false);
  };
  t.after(() => { h.schedule.dispose(); delete global.document; delete global.window; });
  h.open();
  h.rows = () => dialog.querySelector('.sb-plan-list').children;
  h.toggle = i => h.rows()[i].children[2].onclick();
  h.active = () => h.rows().map(row => row.children[2].textContent === '暂停');
  h.tick = async (ms = 10000) => { now += ms; timer(); await new Promise(resolve => setImmediate(resolve)); };
  h.trigger = (ms = 10000) => { now += ms; timer(); };
  h.saved = () => JSON.parse(h.data).map(p => p.request.name);
  names.forEach((_, i) => h.toggle(i));
  assert.deepEqual(h.active(), names.map(() => true));
  h.writes = 0;
  return h;
}

test('单文件重定向写入抛错时只暂停命中计划，其他到期任务仍可执行', async t => {
  const h = fixture(t);
  h.failure = 'throw';
  assert.throws(() => h.schedule.redirect('old/a.py', 'new/a.py'), /storage error/);
  assert.deepEqual(h.active(), [false, true]);
  assert.equal(h.writes, 1);
  h.failure = null;
  await h.tick();
  assert.deepEqual(h.runs, ['other.py']);
});

test('目录重定向读回不符时暂停所有命中计划，不误伤相似前缀', t => {
  const h = fixture(t, ['old/a.py', 'old/sub/b.py', 'older/c.py']);
  h.failure = 'stale';
  assert.throws(() => h.schedule.redirectPrefix('old', 'new'), /计划未能保存/);
  assert.deepEqual(h.active(), [false, false, true]);
  assert.match(h.rows()[0].children[1].textContent, /核对/);
  assert.deepEqual(h.saved(), ['old/a.py', 'old/sub/b.py', 'older/c.py']);
  assert.equal(h.writes, 1);
});

test('其他计划的暂停、运行进度保存和重启数据不包含未确认新路径', async t => {
  const h = fixture(t);
  h.failure = 'throw';
  assert.throws(() => h.schedule.redirect('old/a.py', 'new/a.py'), /已暂停/);
  h.failure = null;
  h.toggle(1);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  h.toggle(1);
  await h.tick();
  assert.deepEqual(h.runs, ['other.py']);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  h.open();
  assert.deepEqual(h.active(), [false, false]);
});

test('读回不符同样隔离候选路径且无关保存不解除隔离', t => {
  const h = fixture(t);
  h.failure = 'stale';
  assert.throws(() => h.schedule.redirect('old/a.py', 'new/a.py'), /已暂停/);
  h.failure = null;
  h.toggle(1);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  assert.equal(h.schedule.references('new/a.py'), true);
});

test('明确重新启用时才提交隔离路径，写入失败继续保持暂停', t => {
  const h = fixture(t);
  h.failure = 'throw';
  assert.throws(() => h.schedule.redirect('old/a.py', 'new/a.py'), /已暂停/);
  h.failure = 'stale';
  h.toggle(0);
  assert.equal(h.active()[0], false);
  assert.match(h.rows()[0].children[1].textContent, /保持暂停/);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  h.failure = null;
  h.toggle(0);
  assert.equal(h.active()[0], true);
  assert.deepEqual(h.saved(), ['new/a.py', 'other.py']);
});

test('取消隔离计划的启用确认时不写入候选路径', t => {
  const h = fixture(t);
  h.failure = 'throw';
  assert.throws(() => h.schedule.redirect('old/a.py', 'new/a.py'), /已暂停/);
  h.failure = null;
  h.confirm = false;
  h.toggle(0);
  assert.equal(h.active()[0], false);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  assert.equal(h.schedule.references('new/a.py'), true);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('脚本读取等待期间计划路径改变，旧检查结果不能派发运行', async t => {
  const h = fixture(t, ['old/a.py']);
  const read = deferred();
  h.api.readScript = () => read.promise;
  h.trigger();
  await new Promise(resolve => setImmediate(resolve));
  h.schedule.redirect('old/a.py', 'new/a.py');
  read.resolve({ hash: h.hash });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.runs, []);
  assert.deepEqual(h.saved(), ['new/a.py']);
});

test('设备列表等待期间的路径变更使检查结果失效', async t => {
  const h = fixture(t, ['old/a.py']);
  const devices = deferred();
  h.api.listInstances = () => devices.promise;
  h.trigger();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.reads, ['old/a.py']);
  h.schedule.redirect('old/a.py', 'new/a.py');
  devices.resolve([{ id: 'mock' }]);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.runs, []);
});

test('磁盘文件在设备检查期间改变版本，不再派发运行', async t => {
  const h = fixture(t, ['old/a.py']);
  const devices = deferred();
  h.api.listInstances = () => devices.promise;
  h.trigger();
  await new Promise(resolve => setImmediate(resolve));
  h.hash = 'b'.repeat(64);
  devices.resolve([{ id: 'mock' }]);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.reads, ['old/a.py', 'old/a.py']);
  assert.deepEqual(h.runs, []);
  assert.deepEqual(h.active(), [false]);
});

test('正常重定向保留本次启用状态，无匹配时不写入', async t => {
  const h = fixture(t);
  h.toggle(1);
  h.writes = 0;
  assert.equal(h.schedule.redirectPrefix('other', 'new'), 0);
  assert.equal(h.schedule.redirect('old/a.py', 'old/a.py'), 0);
  assert.equal(h.schedule.redirectPrefix('old', 'new'), 1);
  assert.equal(h.writes, 1);
  assert.deepEqual(h.active(), [true, false]);
  await h.tick();
  assert.deepEqual(h.runs, ['new/a.py']);
  h.open();
  assert.deepEqual(h.active(), [false, false]);
});

test('连续两次移动保存失败仍隔离到最初确认的路径，重新启用只提交最终路径', t => {
  const h = fixture(t);
  h.failure = 'throw';
  assert.throws(() => h.schedule.redirect('old/a.py', 'mid/a.py'), /已暂停/);
  h.failure = 'stale';
  assert.throws(() => h.schedule.redirectPrefix('mid', 'new'), /已暂停/);
  h.failure = null;
  h.toggle(1);
  assert.deepEqual(h.saved(), ['old/a.py', 'other.py']);
  assert.deepEqual(h.active(), [false, false]);
  h.toggle(0);
  assert.deepEqual(h.saved(), ['new/a.py', 'other.py']);
});

test('等待期间暂停再启用不会复用先前检查，下一周期仍可运行', async t => {
  const h = fixture(t, ['old/a.py']);
  const devices = deferred();
  h.api.listInstances = () => devices.promise;
  await h.tick();
  assert.deepEqual(h.reads, ['old/a.py']);
  h.toggle(0);
  h.toggle(0);
  devices.resolve([{ id: 'mock' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.runs, []);
  assert.deepEqual(h.active(), [true]);
  await h.tick(300000);
  assert.deepEqual(h.runs, ['old/a.py']);
});

test('检查期间移出再移回相同路径，旧检查不能继续派发', async t => {
  const h = fixture(t, ['old/a.py']);
  const read = deferred();
  h.api.readScript = () => read.promise;
  await h.tick();
  h.schedule.redirectPrefix('old', 'new');
  h.schedule.redirectPrefix('new', 'old');
  read.resolve({ hash: h.hash });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.runs, []);
  assert.deepEqual(h.active(), [true]);
});

for (const stage of ['首次读取', '设备查询失败', '版本复核', '已派发成功', '已派发失败']) {
  test(`卸载重挂载后旧检查不覆盖新计划：${stage}`, async t => {
    const h = fixture(t);
    const gate = deferred();
    const sent = stage.startsWith('已派发');
    let waiting = false;
    async function pause(value) {
      waiting = true;
      await gate.promise;
      if (stage.endsWith('失败')) throw Error('模拟失败');
      return value;
    }
    const read = h.api.readScript;
    h.api.readScript = async name => {
      const file = await read(name);
      if (stage === '首次读取' || (stage === '版本复核' && h.reads.length === 2)) return pause(file);
      return file;
    };
    if (stage === '设备查询失败') h.api.listInstances = () => pause([]);
    if (sent) h.api.runScript = request => { h.runs.push(request.name); return pause(); };
    await h.tick();
    assert.equal(waiting, true);
    h.open();
    assert.deepEqual(h.active(), [false, false]);
    assert.equal(h.schedule.redirectPrefix('old', 'new'), 1);
    h.rows()[1].children[3].onclick();
    assert.deepEqual(h.saved(), ['new/a.py']);
    const saved = h.data, writes = h.writes;
    gate.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.runs, sent ? ['old/a.py'] : []);
    assert.deepEqual(h.saved(), ['new/a.py']);
    assert.equal(h.data, saved);
    assert.equal(h.writes, writes);
    assert.deepEqual(h.active(), [false]);
  });
}
