const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const childProcess = require('node:child_process');
const {RuntimeService} = require('../dist-electron/main/runtimeService.js');

const parallel = ['a', 'b'];

function harness(t, beforeDiscover = async () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onmyoji-concurrency-'));
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(path.join(root, 'config/config.json'), '{}');
  const processes = [];
  t.mock.method(childProcess, 'spawn', (_command, args) => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.args = args;
    child.finish = (code = 0) => { child.exitCode = code; child.emit('close', code); };
    child.kill = () => child.finish(null);
    processes.push(child);
    return child;
  });
  const workerPrototype = Object.getPrototypeOf(RuntimeService.prototype);
  t.mock.method(workerPrototype, 'listInstances', async () => {
    await beforeDiscover();
    return ['a', 'b', 'c'].map(id => ({id, displayName: id}));
  });
  const runtime = new RuntimeService({
    projectRoot: root, saveWorkflow: () => assert.fail('must not write graph'),
    resolveWorkflowPath: uri => path.resolve(root, uri),
    workflowReference: uri => path.relative(root, uri), resourceUrl: value => value,
  });
  const states = [], events = [];
  runtime.on('state', event => states.push(event));
  runtime.on('runEvent', event => events.push(event));
  t.after(async () => {
    for (const child of processes) if (child.exitCode === null) child.finish();
    await runtime.dispose();
    // Allow the existing tail-drain listeners to complete before removing their files.
    for (const session of workers) session.stopWatching();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const workers = [];
  const run = async (instanceId, extra = {}) => {
    await runtime.runScript({name: 'test.py', instances: extra.instances || [instanceId], hash: 'a'.repeat(64), inputs: {}});
    for (const worker of runtime.sessions.keys()) if (!workers.includes(worker)) workers.push(worker);
  };
  return {runtime, processes, states, events, run, workers};
}

test('different instances run concurrently; duplicate instance is rejected without losing logs', async t => {
  const h = harness(t);
  await h.run('a');
  await h.run('b');
  assert.equal(h.processes.length, 2);
  assert.equal(h.runtime.running, true);
  assert.equal(h.states.at(-1).continuing, true);
  assert.equal(h.states.at(-1).sources.length, 2);
  await assert.rejects(h.run('a'), /实例正在运行脚本：a/);
  assert.equal(h.processes.length, 2);
  assert.notEqual(h.processes[0].args.at(-1), h.processes[1].args.at(-1));
  h.processes[0].finish();
  assert.equal(h.runtime.running, true);
  assert.equal(h.states.at(-1).state, 'running');
  h.processes[1].finish();
  assert.equal(h.runtime.running, false);
});

test('completed instances leave the log before their process exits', async t => {
  const h = harness(t);
  await h.run('a', {instances: parallel});
  const old = h.workers[0];
  for (const file of old.watchedFiles.keys()) {
    fs.writeFileSync(file, '{"type":"run_finished","status":"cancelled"}\n');
  }
  old.tickWatcher();
  assert.equal(h.runtime.running, false);
  await h.run('c');
  assert.equal(h.states.at(-1).continuing, false);
  assert.deepEqual(h.states.at(-1).sources.map(s => s.instance), ['c']);
  const count = h.states.length;
  h.processes[0].finish(1);
  assert.equal(h.states.length, count);
  assert.equal(h.runtime.sessions.has(old), false);
  assert.equal(h.runtime.running, true);
});

test('reservation blocks double clicks while the first launch is discovering devices', async t => {
  let release;
  const h = harness(t, () => new Promise(resolve => { release = resolve; }));
  const pending = h.run('a');
  await assert.rejects(h.run('a'), /实例正在运行/);
  release();
  await pending;
  assert.equal(h.processes.length, 1);
});

test('finished parallel child can run independently while its sibling keeps running', async t => {
  const h = harness(t);
  await h.run('a', {instances: parallel});
  await assert.rejects(h.run('b'), /实例正在运行/);
  const worker = h.workers[0];
  const files = [...worker.watchedFiles.entries()];
  const [aFile] = files.find(([, watch]) => watch.instanceId === 'a');
  fs.writeFileSync(aFile, '{"type":"run_finished","status":"succeeded"}\n');
  worker.tickWatcher();
  await h.run('a', {instances: ['a']});
  assert.equal(h.processes.length, 2);
  assert.equal(h.processes[1].args.includes('test.py'), true);
  assert.equal(h.states.at(-1).sources.length, 3);
  const ids = h.states.at(-1).sources.map(source => source.id);
  assert.equal(new Set(ids).size, 3);
  assert.equal(h.events[0].log_source, ids[0]);
  await assert.rejects(h.run('b'), /实例正在运行/);
  fs.appendFileSync(aFile, '{"type":"step","step_id":"tail"}\n');
  worker.tickWatcher();
  assert.equal(h.events.at(-1).log_source, ids[0]);
});

test('stopping one parallel source only sends its instance to the owning process', async t => {
  const h = harness(t);
  await h.run('a', {instances: parallel});
  await h.run('c');
  const source = h.states.at(-1).sources.find(item => item.instance === 'b');
  const cancelFiles = h.processes.map(child => child.args[child.args.indexOf('--cancel-file') + 1]);
  const [file] = [...h.workers[0].watchedFiles.entries()].find(([, watch]) => watch.instanceId === 'b');
  fs.writeFileSync(file, '{"type":"run_started","status":"running"}\n');
  h.workers[0].tickWatcher();
  assert.equal(h.events.at(-1).log_source, source.id);
  assert.equal(h.events.at(-1).type, 'run_started');
  await h.runtime.stopScriptInstance(source.id);
  assert.equal(fs.readFileSync(cancelFiles[0], 'utf8'), '"b"\n');
  assert.equal(fs.existsSync(cancelFiles[1]), false);
  assert.ok(h.processes.every(child => child.exitCode === null));
  fs.appendFileSync(file, '{"type":"run_finished","status":"cancelled"}\n');
  h.workers[0].tickWatcher();
  await h.run('b');
  await h.runtime.stopScriptInstance(source.id);
  assert.equal(fs.readFileSync(cancelFiles[0], 'utf8'), '"b"\n');
});

test('stop cancels every active process and also pending starts', async t => {
  const h = harness(t);
  await h.run('a');
  await h.run('b');
  await h.runtime.stopScripts();
  assert.equal(h.runtime.running, false);
  assert.equal(h.states.at(-1).state, 'idle');

  let release;
  const pending = harness(t, () => new Promise(resolve => { release = resolve; }));
  const launch = pending.run('a');
  await pending.runtime.stopScripts();
  release();
  await launch;
  assert.equal(pending.processes.length, 0);
  assert.equal(pending.runtime.running, false);
});

test('failed preparation releases its reservation so the user can try again', async t => {
  let fail = true;
  const h = harness(t, async () => { if (fail) throw new Error('discovery failed'); });
  await assert.rejects(h.run('a'), /discovery failed/);
  assert.equal(h.runtime.running, false);
  fail = false;
  await h.run('a');
  assert.equal(h.processes.length, 1);
});

test('a failed Python instance can be restarted without releasing its sibling', async t => {
  const h = harness(t);
  await h.run('a', {instances: parallel});
  const worker = h.workers[0];
  const [file] = [...worker.watchedFiles.entries()].find(([, watch]) => watch.instanceId === 'a');
  fs.writeFileSync(file, '{"type":"run_finished","status":"failed"}\n');
  worker.tickWatcher();
  await assert.rejects(h.run('b'), /实例正在运行/);
  await h.run('a');
  assert.equal(h.processes.length, 2);
});

test('Python scripts reserve ordered instances without parsing or saving a graph', async t => {
  const h = harness(t);
  const hash = 'a'.repeat(64);
  const run = (name, instances) => h.runtime.runScript({name, instances, hash, inputs: {次数: 2}});
  await run('御魂.py', ['b', 'a']);
  const args = h.processes[0].args;
  assert.deepEqual(args.slice(args.indexOf('run-script'), args.indexOf('--events-file')),
    ['run-script', '御魂.py', '--instance', 'b', '--instance', 'a', '--source-hash', hash, '--inputs', '-']);
  assert.deepEqual(JSON.parse(h.processes[0].stdin.read()), {次数: 2});
  assert.deepEqual(args.slice(-4).filter((_, i) => i % 2 === 0), ['--events-file', '--cancel-file']);
  assert.match(args.at(-3), /desktop-events-.*\.jsonl$/);
  assert.equal(args.at(-1), args.at(-3).replace('desktop-events-', 'desktop-cancel-'));
  await assert.rejects(h.run('a'), /正在运行/);
  await assert.rejects(run('../outside.py', ['c']), /有效/);
  await assert.rejects(run('御魂.py', ['c', 'c']), /无效/);
  await run('活动循环.py', ['c']);
  assert.equal(h.processes.length, 2);
});

test('回放保持目录参数、标准输入及超时，且不启动设备进程', async t => {
  const h = harness(t);
  const hash = 'a'.repeat(64);
  const folder = '离线 回放';
  h.runtime.scriptCommand = async (...args) => args;
  assert.deepEqual(await h.runtime.replayScript('御魂.py', hash, {次数: 2}, folder), [
    ['run-script', '御魂.py', '--source-hash', hash, '--inputs', '-', '--replay', folder],
    '{"次数":2}', 120000,
  ]);
  assert.equal(h.processes.length, 0);
});
