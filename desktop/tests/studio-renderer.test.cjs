const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setImmediate: nextTurn} = require('node:timers/promises');

// Exercise the real renderer with an in-memory bridge, no Electron or user files.
test('工作台保护草稿，拒绝陈旧保存并在保存后传递最新版本', async t => {
  const elements = {};
  for (const id of ['scripts', 'root', 'frames', 'inputs', 'check', 'replay', 'source', 'dirty', 'save', 'result', 'status', 'open', 'refresh']) {
    elements[id] = {
      id, value: '', classList: {toggle() {}},
      addEventListener(type, fn) { this[type] = fn; },
      replaceChildren(...items) { this.value = items[0]?.value ?? ''; },
    };
  }
  const events = {};
  const calls = [];
  let conflict = true;
  const bridge = {
    current: async () => ({root: 'project', scripts: ['a.py', 'b.py']}),
    read: async name => ({name, selection: 'A', source: 'before', hash: '1'}),
    save: async (doc, source) => {
      calls.push(['save', doc, source]);
      if (conflict) throw Error('stale');
      return {...doc, source, hash: '2'};
    },
    check: async doc => { calls.push(['check', doc]); return {hash: doc.hash}; },
  };
  const globals = {
    document: {getElementById: id => elements[id], querySelectorAll: () => Object.values(elements)},
    Option: class { constructor(label, value) { this.value = value; } },
    window: {studio: bridge, confirm: () => false, addEventListener(type, fn) { events[type] = fn; }},
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
    Object.defineProperty(globalThis, name, {value, configurable: true});
  }
  const renderer = require.resolve('../studio/renderer.js');
  t.after(() => { delete require.cache[renderer]; });
  require(renderer);
  await nextTurn();
  const {source, scripts, save, check, replay, result} = elements;
  assert.equal(source.value, 'before');
  source.value = 'draft';
  source.input();
  assert.ok(check.disabled && replay.disabled && !save.disabled);
  scripts.value = 'b.py';
  await scripts.change();
  assert.equal(scripts.value, 'a.py');
  assert.equal(source.value, 'draft');
  let prevented = false;
  events.beforeunload({preventDefault() { prevented = true; }});
  assert.ok(prevented);
  await save.click();
  assert.equal(result.textContent, 'stale');
  assert.equal(source.value, 'draft');
  assert.ok(!save.disabled && check.disabled);
  conflict = false;
  events.keydown({key: 's', ctrlKey: true, preventDefault() {}});
  await nextTurn();
  assert.ok(save.disabled && !check.disabled && !replay.disabled);
  await check.click();
  const first = {name: 'a.py', selection: 'A', hash: '1'};
  assert.deepEqual(calls, [['save', first, 'draft'], ['save', first, 'draft'], ['check', {...first, hash: '2'}]]);
  assert.equal(JSON.parse(result.textContent).hash, '2');
  events.beforeunload({preventDefault() { assert.fail('saved document prompted on close'); }});
});
