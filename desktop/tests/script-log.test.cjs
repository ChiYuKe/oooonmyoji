const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function replay(...steps) {
  const nodes = new Map();
  const element = () => ({
    children: [], dataset: {}, parentElement: { classList: { toggle() {} } },
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, addEventListener() {},
    append(...items) { this.children.push(...items); },
    appendChild(item) { this.append(item); },
    set innerHTML(value) { this.children = []; },
  });
  const document = {
    body: element(), createElement: element, addEventListener() {}, querySelectorAll: () => [],
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
  };
  const window = { parent: { postMessage() {} }, addEventListener(type, fn) { this[type] = fn; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/runtime-log/run-log.js'), 'utf8'),
    { document, window, setInterval() {} });
  const events = steps.map(step => ({ type: 'step', ts: 100, step }));
  window.message({ data: { type: 'init', events } });
  return { run: window.__runLog.state.runs.get('default'), nodes };
}

test('脚本步骤按完整路径配对，保留名称、动作和错误位置', () => {
  const a = { step_id: 'tap', step_path: ['a', 'tap'], status: 'running', action: 'python',
    name: '点击', breadcrumb: '首轮 → 点击', started_at: 99 };
  const b = { ...a, step_path: ['b', 'tap'], breadcrumb: '次轮 → 点击' };
  const { run, nodes } = replay(a, b, { step_id: 'tap', step_path: a.step_path,
    status: 'failed', error: '超时', error_breadcrumb: '首轮 → 点击 · demo.py:10' });
  assert.equal(run.rows.length, 2);
  assert.equal(run.openRows.size, 1);
  assert.equal(run.rows[0].startedAt, 99);
  assert.equal(run.rows[0].status, 'failed');
  assert.equal(run.rows[0].action, 'python');
  assert.equal(nodes.get('current-step').title, '次轮 → 点击');
  const [row] = nodes.get('step-list').children;
  assert.equal(row.dataset.stepId, 'tap');
  assert.equal(row.children[0].children[1].textContent, '点击');
  assert.ok(row.children[1].children[0].children.some(item => item.textContent === '首轮 → 点击 · demo.py:10'));
});

test('无开始事件也能读取新步骤和旧节点记录', () => {
  const { run, nodes } = replay(
    { step_path: ['outer', 'inner'], step_id: 'inner', action: 'python', status: 'succeeded' },
    { node_path: ['root', 'old'], node_name: '旧步骤', action: 'python', status: 'succeeded' },
  );
  assert.equal(nodes.get('completed-count').textContent, '2');
  assert.equal(nodes.get('step-list').children[0].children[0].children[1].textContent, 'inner');
  assert.equal(run.rows[1].name, '旧步骤');
  assert.equal(run.rows[1].stepId, 'old');
});
