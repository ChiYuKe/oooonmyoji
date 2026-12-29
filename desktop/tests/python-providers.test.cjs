const test = require('node:test');
const assert = require('node:assert/strict');
const { hoverText, projectLocations, signatureText, sdkStub } = require('../dist-test-renderer/renderer/features/overview/python-providers.js');
const { pythonAssist } = require('../dist-test-renderer/renderer/features/overview/python-assist.js');

test('引用按文件和 UTF-16 位置排序去重，忽略外部与无效位置', () => {
  const sources = new Map([['a.py', '变量\n"🌙"; 变量'], ['b.py', '变量']]);
  const range = (line, character) => ({start: {line, character}, end: {line, character: character + 2}});
  const refs = projectLocations([
    {uri:'b.py', range:range(0, 0)}, {uri:'a.py', range:range(1, 6)},
    {targetUri:'a.py', targetSelectionRange:range(1, 6)}, {uri:'a.py', range:range(0, 0)},
    {uri:'stdlib.pyi', range:range(0, 0)}, {uri:'b.py', range:range(12, 0)},
  ], sources, uri => uri);
  assert.deepEqual(refs.map(loc => [loc.file, loc.from]), [['a.py',0], ['a.py',9], ['b.py',0]]);
  for (const loc of refs) assert.equal(sources.get(loc.file).slice(loc.from, loc.to), '变量');
});

test('服务返回前切换脚本或取消，不采用旧位置', async () => {
  let resolve;
  const provider = { scriptName: uri => uri, request: () => new Promise(done => { resolve = done; }) };
  const assist = pythonAssist({ current: () => 'a.py', names: () => ['a.py'] }, provider);
  for (const reset of [true, false]) {
    const controller = new AbortController();
    const query = assist.lookup('a.py', 'def f(): pass', 4, false, controller.signal);
    await new Promise(setImmediate);
    if (reset) assist.reset(); else controller.abort();
    resolve([{uri:'a.py',range:{start:{line:0,character:4},end:{line:0,character:5}}}]);
    assert.equal((await query).result, undefined);
  }
});

test('运行时 SDK 的无参和带参方法可用作虚拟声明，参数提示按偏移显示', () => {
  const stub = sdkStub({Game:{frame:{signature:'frame() -> Frame'}}, Frame:{detect:{signature:'detect(name: str) -> bool'}}});
  assert.match(stub, /count: int\s+"本次运行的实例总数/);
  assert.match(stub, /group_id: str\s+"当前多开任务分组标识/);
  assert.match(stub, /class OcrResult:\s+"OCR 识别结果/);
  assert.match(stub, /class Match:\s+"匹配结果/);
  assert.match(stub, /def sync.*\s+"等待本次运行/);
  assert.match(stub, /def frame\(self\) -> Frame:/);
  assert.match(stub, /def detect\(self, name: str\) -> bool:/);
  assert.match(signatureText({signatures:[{label:'邀请(昵称: str)',parameters:[{label:[3,5]}]}]}), /当前参数：昵称/);
});

test('悬浮说明翻译内置方法，保留签名和自定义文档', () => {
  const signature = 'def strip(\n    chars: str | None = None,\n    /\n) -> str';
  const doc = 'Return a copy of the string with leading and trailing whitespace removed.\n\nIf chars is given and not None, remove characters in chars instead.';
  const result = hoverText({contents: {kind:'plaintext', value:'(method) ' + signature + '\n\n' + doc}});
  assert.ok(result.startsWith('(方法) ' + signature));
  assert.match(result, /首尾空白字符/);
  assert.doesNotMatch(result, /If chars/);
  assert.equal(hoverText({contents:[signature, '自定义说明']}), signature + '\n自定义说明');
  assert.equal(hoverText(null), '');
});
