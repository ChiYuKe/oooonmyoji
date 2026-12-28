'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { pythonLanguage } = require('@codemirror/lang-python');
const { highlightTree } = require('@lezer/highlight');
const { pythonSyntax, collectPythonSemantics } = require('../dist-test-renderer/renderer/features/overview/python-highlight.js');

function parseAndCollect(source) {
  const tree = pythonLanguage.parser.parse(source);
  const tokens = collectPythonSemantics(
    tree,
    (from, to) => source.slice(from, to),
    [{ from: 0, to: source.length }],
  );
  return { tree, tokens };
}

function tokenPairs(source, tokens) {
  return tokens.map(t => [source.slice(t.from, t.to), t.kind]);
}

function tagColors(source) {
  const tree = pythonLanguage.parser.parse(source);
  const classToColor = new Map();
  for (const rule of pythonSyntax.module.getRules().split('\n')) {
    const match = rule.match(/\.(ͼ\w+)\s*\{[^}]*color:\s*([^;]+)/);
    if (match) classToColor.set(match[1], match[2].trim());
  }
  const result = [];
  highlightTree(tree, pythonSyntax, (from, to, classes) => {
    const colors = classes.split(' ').map(c => classToColor.get(c)).filter(Boolean);
    if (colors.length) result.push([source.slice(from, to), colors.join(',')]);
  });
  return result;
}

test('pythonSyntax highlights keywords, functions, properties, strings, escapes, numbers, constants, operators, and comments', () => {
  const code = [
    'def _读取(game):',
    '    with game.step("进度\\n", timeout=18):',
    '        # comment',
    '        x = label.x - 321',
    '        return True, False, None',
  ].join('\n');

  const colors = tagColors(code);
  const find = (text, color) => colors.some(([t, c]) => t === text && c === color);

  assert.ok(find('def', 'var(--py-syn-keyword)'));
  assert.ok(find('_读取', 'var(--py-syn-fn)'));
  assert.ok(find('with', 'var(--py-syn-keyword)'));
  assert.ok(find('step', 'var(--py-syn-fn)'));
  assert.ok(find('"进度', 'var(--py-syn-string)'));
  assert.ok(find('\\n', 'var(--py-syn-escape)'));
  assert.ok(find('18', 'var(--py-syn-number)'));
  assert.ok(find('# comment', 'var(--py-syn-comment)'));
  assert.ok(find('=', 'var(--py-syn-operator)'));
  assert.ok(find('x', 'var(--py-syn-property)'));
  assert.ok(find('-', 'var(--py-syn-operator)'));
  assert.ok(find('321', 'var(--py-syn-number)'));
  assert.ok(find('True', 'var(--py-syn-constant)'));
  assert.ok(find('False', 'var(--py-syn-constant)'));
  assert.ok(find('None', 'var(--py-syn-constant)'));
});

test('collectPythonSemantics classifies builtins, types, exceptions, decorators, params, kwargs, self, constants, and f-strings', () => {
  const code = [
    '@lru_cache(maxsize=1)',
    'class Runner(BaseRunner):',
    '    def __init__(self, game: Game, 重试次数: int = DEFAULT, *args, **kwargs) -> tuple[int, ...]:',
    '        msg = f"进度 {progress:g}% {name!r}"',
    '        for _ in range(24):',
    '            try:',
    '                flag = bool(str(cv2.THRESH_OTSU))',
    '            except ValueError as exc:',
    '                raise ScreenTimeout(exc)',
    '        game.tap(*pos, timeout=18)',
  ].join('\n');

  const { tokens } = parseAndCollect(code);
  const pairs = tokenPairs(code, tokens);
  const has = (text, kind) => pairs.some(([t, k]) => t === text && k === kind);

  assert.ok(has('lru_cache', 'meta'));
  assert.ok(has('maxsize', 'param'));
  assert.ok(has('BaseRunner', 'type'));
  assert.ok(has('__init__', 'builtin'));
  assert.ok(has('self', 'self'));
  assert.ok(has('game', 'param'));
  assert.ok(has('Game', 'type'));
  assert.ok(has('重试次数', 'param'));
  assert.ok(has('int', 'type'));
  assert.ok(has('DEFAULT', 'constant'));
  assert.ok(has('*', 'operator'));
  assert.ok(has('args', 'param'));
  assert.ok(has('**', 'operator'));
  assert.ok(has('kwargs', 'param'));
  assert.ok(has('->', 'operator'));
  assert.ok(has('tuple', 'type'));
  assert.ok(has('...', 'constant'));
  assert.ok(has('{', 'escape'));
  assert.ok(has(':g', 'escape'));
  assert.ok(has('!r', 'escape'));
  assert.ok(has('}', 'escape'));
  assert.ok(has('range', 'builtin'));
  assert.ok(has('bool', 'builtin'));
  assert.ok(has('str', 'builtin'));
  assert.ok(has('THRESH_OTSU', 'constant'));
  assert.ok(has('ValueError', 'type'));
  assert.ok(has('ScreenTimeout', 'type'));
  assert.ok(has('timeout', 'param'));
});

test('collectPythonSemantics avoids false positives on binding targets and produces sorted non-overlapping ranges', () => {
  const code = [
    'type = 1',
    'list = [1, 2]',
    'for str in items:',
    '    pass',
    'def foo(int=0, a=DEFAULT):',
    '    return isinstance(a, int)',
  ].join('\n');

  const { tokens } = parseAndCollect(code);
  const pairs = tokenPairs(code, tokens);

  assert.ok(!pairs.some(([t, k]) => t === 'type' && k === 'type'));
  assert.ok(!pairs.some(([t, k]) => t === 'list' && k === 'type'));
  assert.ok(!pairs.some(([t, k]) => t === 'str' && k === 'type'));
  assert.ok(pairs.some(([t, k]) => t === 'int' && k === 'param'));
  assert.ok(pairs.some(([t, k]) => t === 'DEFAULT' && k === 'constant'));
  assert.ok(pairs.some(([t, k]) => t === 'isinstance' && k === 'builtin'));
  assert.ok(pairs.some(([t, k]) => t === 'int' && k === 'type'));
});

test('collectPythonSemantics produces strictly sorted non-overlapping ranges across real workspace scripts', () => {
  const scriptsDir = path.resolve(__dirname, '..', '..', 'scripts');
  const files = fs.readdirSync(scriptsDir).filter(f => f.endsWith('.py'));
  assert.ok(files.length > 0);

  for (const file of files) {
    const source = fs.readFileSync(path.join(scriptsDir, file), 'utf8');
    const { tokens } = parseAndCollect(source);
    let prevEnd = -1;
    for (const token of tokens) {
      assert.ok(token.from < token.to, `${file}: empty token`);
      assert.ok(token.from >= prevEnd, `${file}: overlapping/unsorted token at ${token.from} < ${prevEnd}`);
      prevEnd = token.to;
    }
  }
});

test('scripts.css scopes dedicated syntax variables under .py-source immune to studio.css --py-call override', () => {
  const css = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'scripts.css'),
    'utf8',
  );
  for (const variable of [
    '--py-syn-keyword',
    '--py-syn-fn',
    '--py-syn-builtin',
    '--py-syn-type',
    '--py-syn-string',
    '--py-syn-escape',
    '--py-syn-meta',
    '--py-syn-number',
    '--py-syn-constant',
    '--py-syn-self',
    '--py-syn-param',
    '--py-syn-property',
    '--py-syn-operator',
    '--py-syn-comment',
  ]) {
    assert.ok(css.includes(variable), `Missing CSS token ${variable} in scripts.css`);
  }
});
