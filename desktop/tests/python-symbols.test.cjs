const test = require('node:test');
const assert = require('node:assert/strict');
const { PythonSymbols } = require('../dist-test-renderer/renderer/features/overview/python-symbols.js');

const helper = 'def 队长(game, 轮数=1):\n    """组队挑战"""\n    return 轮数\n';

test('跨文件解析中文导入、别名、模块成员，不匹配注释、字符串和同名参数', () => {
  const symbols = new PythonSymbols();
  const main = [
    'from scripts._party import 队长 as 组队',
    'import scripts._party as p',
    'def run(game):',
    '    组队(game)',
    '    p.队长(game)',
    '    print("组队") # 组队',
    'def other(组队): return 组队',
  ].join('\n');
  symbols.update('测试/任务.py', main);
  symbols.update('_party.py', helper);
  const result = symbols.lookup('测试/任务.py', main.indexOf('组队(game)'));
  assert.equal(result.definition.file, '_party.py');
  assert.equal(result.definition.from, 4);
  assert.deepEqual(result.references.map(r => r.line), [1, 1, 4, 5]);
  assert.equal(symbols.lookup('测试/任务.py', main.lastIndexOf('组队')).definition.line, 7);
  assert.equal(symbols.lookup('测试/任务.py', main.indexOf('# 组队') + 2), undefined);
  assert.equal(symbols.lookup('测试/任务.py', main.indexOf('_party')).definition.file, '_party.py');
  symbols.update('_party.py', '\n' + helper);
  assert.equal(symbols.lookup('测试/任务.py', main.indexOf('p.队长') + 2).definition.line, 2);
  symbols.remove('_party.py');
  assert.equal(symbols.lookup('测试/任务.py', main.indexOf('p.队长') + 2), undefined);
});

test('从包名到模块成员逐级补全；本地参数和变量只在所属函数出现', () => {
  const symbols = new PythonSymbols();
  symbols.update('公共/_party.py', helper);
  function complete(source) {
    symbols.update('任务.py', source);
    return symbols.complete('任务.py', source.length);
  }
  const labels = source => complete(source).map(item => item.label);
  assert.deepEqual(labels('from scripts.'), ['公共']);
  assert.deepEqual(labels('from scripts.公共.'), ['_party']);
  assert.deepEqual(labels('from scripts.公共._party import '), ['队长']);
  assert.deepEqual(labels('from scripts.公共 import _party as p\np.'), ['队长']);
  assert.deepEqual(labels('import scripts.公共._party\nscripts.公共._party.'), ['队长']);
  const auto = complete('队')[0];
  assert.equal(auto.importFrom, 'scripts.公共._party');
  assert.equal(auto.signature, 'def 队长(game, 轮数=1)');
  assert.equal(auto.doc, '组队挑战');
  const code = 'def run(game):\n    次数 = 1\n    ';
  assert.ok(labels(code).includes('次数'));
  assert.ok(labels(code + 'g').includes('game'));
  assert.ok(!labels(code + '\ndef f(): return 1').includes('次数'));
});
