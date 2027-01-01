const {test} = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const {RuntimeService} = require('../dist-electron/main/runtimeService.js');

test('录制点击在调用工具前拒绝非法参数和运行冲突', async t => {
  const runtime = new RuntimeService({projectRoot: __dirname});
  const send = t.mock.method(childProcess, 'execFile', () => assert.fail('不应执行设备工具'));
  for (const args of [['',0,0], ['  ',0,0], ['a',0.5,0], ['a',1920,0], ['a',0,1080], ['a',0,-1], ['a','1',1]]) {
    await assert.rejects(runtime.tapStep(...args), /实例|坐标/);
  }
  runtime.sessions.set({}, {instances: new Set(['a'])});
  await assert.rejects(runtime.tapStep('a',0,0), /停止任务/);
  assert.equal(send.mock.callCount(), 0);
});

test('录制点击使用固定工具并在成功或失败前排斥其他点击和运行', async t => {
  const runtime = new RuntimeService({projectRoot: __dirname});
  let finish;
  const send = t.mock.method(childProcess, 'execFile', (_cmd, args, options, callback) => {
    assert.deepEqual(args.slice(0,3), ['-m','src.oooonmyoji.tools.tap_step','--config']);
    assert.deepEqual(args.slice(4), ['--instance=mumu-1','--x','1919','--y','1079']);
    assert.ok(!options.shell);
    finish = callback;
  });
  const request = () => runtime.tapStep('mumu-1',1919,1079);
  const pending = request();
  assert.equal(runtime.running, true);
  await assert.rejects(request(), /停止任务/);
  await assert.rejects(runtime.launch({instances:['b']}), /正在录制点击/);
  finish(null, '', '');
  await pending;
  assert.equal(runtime.running, false);
  const failed = request();
  finish(new Error('failed'), '', '离线');
  await assert.rejects(failed, /离线/);
  assert.equal(runtime.running, false);
  assert.equal(send.mock.callCount(), 2);
});
