'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EditorState } = require('@codemirror/state');
const { python } = require('@codemirror/lang-python');
const {
  decodePythonStringLiteral,
  normalizeAssetImagePath,
  findAssetImageAt,
  renderAssetHoverTooltip,
} = require('../dist-test-renderer/renderer/features/overview/python-asset-hover.js');

function stateOf(doc) {
  return EditorState.create({ doc, extensions: [python()] });
}

test('normalizeAssetImagePath normalizes valid asset image paths and rejects unsafe or non-image paths', () => {
  assert.equal(normalizeAssetImagePath('assets/templates/realm/retry-today.png'), 'assets/templates/realm/retry-today.png');
  assert.equal(normalizeAssetImagePath('./assets/templates/realm/retry.PNG'), 'assets/templates/realm/retry.PNG');
  assert.equal(normalizeAssetImagePath('assets\\templates\\realm\\retry.webp'), 'assets/templates/realm/retry.webp');
  assert.equal(normalizeAssetImagePath('  assets/templates/中文/按钮.jpeg  '), 'assets/templates/中文/按钮.jpeg');
  assert.equal(normalizeAssetImagePath('assets/icons/sample.jpg'), 'assets/icons/sample.jpg');
  assert.equal(normalizeAssetImagePath('assets/icons/anim.gif'), 'assets/icons/anim.gif');
  assert.equal(normalizeAssetImagePath('assets/icons/legacy.bmp'), 'assets/icons/legacy.bmp');

  assert.equal(normalizeAssetImagePath(''), null);
  assert.equal(normalizeAssetImagePath('templates/realm/retry.png'), null);
  assert.equal(normalizeAssetImagePath('assets/templates/../secret.png'), null);
  assert.equal(normalizeAssetImagePath('assets/templates/./retry.png'), null);
  assert.equal(normalizeAssetImagePath('assets//retry.png'), null);
  assert.equal(normalizeAssetImagePath('assets/templates/notes.txt'), null);
  assert.equal(normalizeAssetImagePath('assets/.png'), null);
  assert.equal(normalizeAssetImagePath('assets/templates/retry.png\n'), null);
  assert.equal(normalizeAssetImagePath('https://example.com/assets/retry.png'), null);
});

test('decodePythonStringLiteral decodes single, double, triple, raw, and escaped strings while skipping bytes', () => {
  assert.equal(decodePythonStringLiteral('"assets/templates/a.png"'), 'assets/templates/a.png');
  assert.equal(decodePythonStringLiteral("'assets/templates/a.png'"), 'assets/templates/a.png');
  assert.equal(decodePythonStringLiteral('r"assets\\templates\\a.png"'), 'assets\\templates\\a.png');
  assert.equal(decodePythonStringLiteral('"assets\\\\templates\\\\a.png"'), 'assets\\templates\\a.png');
  assert.equal(decodePythonStringLiteral('u"assets/templates/a.png"'), 'assets/templates/a.png');
  assert.equal(decodePythonStringLiteral('"""assets/templates/a.png"""'), 'assets/templates/a.png');
  assert.equal(decodePythonStringLiteral('b"assets/templates/a.png"'), null);
  assert.equal(decodePythonStringLiteral('"assets/templates/a.png'), null);
});

test('findAssetImageAt detects hovered image path strings across quotes, slashes, raw strings, and multiple literals on one line', () => {
  const line = '失败 = Image("assets/templates/realm/retreat-loss.png", (930, 100, 660, 400), 0.75, (\'assets/templates/realm/loss-alt.png\',))';
  const state = stateOf(line);

  const firstStart = line.indexOf('"assets/templates/realm/retreat-loss.png"');
  const firstEnd = firstStart + '"assets/templates/realm/retreat-loss.png"'.length;
  const secondStart = line.indexOf("'assets/templates/realm/loss-alt.png'");
  const secondEnd = secondStart + "'assets/templates/realm/loss-alt.png'".length;

  // Hover on opening quote, slash, hyphen, and closing quote of first path
  assert.deepEqual(findAssetImageAt(state, firstStart, 1), {
    from: firstStart,
    to: firstEnd,
    path: 'assets/templates/realm/retreat-loss.png',
  });
  assert.deepEqual(findAssetImageAt(state, line.indexOf('/realm/'), 1), {
    from: firstStart,
    to: firstEnd,
    path: 'assets/templates/realm/retreat-loss.png',
  });
  assert.deepEqual(findAssetImageAt(state, firstEnd, -1), {
    from: firstStart,
    to: firstEnd,
    path: 'assets/templates/realm/retreat-loss.png',
  });

  // Hover outside the string (on '(' before quote or ',' after quote) does not match
  assert.equal(findAssetImageAt(state, firstStart, -1), null);
  assert.equal(findAssetImageAt(state, firstEnd, 1), null);
  assert.equal(findAssetImageAt(state, 0, 1), null);

  // Hover on second string in alternatives tuple
  assert.deepEqual(findAssetImageAt(state, secondStart + 10, 1), {
    from: secondStart,
    to: secondEnd,
    path: 'assets/templates/realm/loss-alt.png',
  });
});

test('findAssetImageAt handles raw Windows paths, ignores comments and non-asset strings, and works on real scripts', () => {
  const doc = [
    '# Image("assets/templates/realm/commented.png")',
    'win = Image(r"assets\\templates\\realm\\retry.png")',
    'esc = Image("assets\\\\templates\\\\realm\\\\retry-empty.png")',
    'label = "普通字符串"',
  ].join('\n');
  const state = stateOf(doc);

  assert.equal(findAssetImageAt(state, doc.indexOf('commented'), 1), null);
  assert.equal(findAssetImageAt(state, doc.indexOf('普通字符串'), 1), null);
  assert.equal(findAssetImageAt(state, doc.indexOf('retry.png'), 1)?.path, 'assets/templates/realm/retry.png');
  assert.equal(findAssetImageAt(state, doc.indexOf('retry-empty.png'), 1)?.path, 'assets/templates/realm/retry-empty.png');

  const realmScript = fs.readFileSync(path.resolve(__dirname, '..', '..', 'scripts', '结界突破.py'), 'utf8');
  const realmState = stateOf(realmScript);
  const realmDoc = realmState.doc.toString();
  for (const rel of [
    'assets/templates/realm/retry-today.png',
    'assets/templates/realm/retry-empty.png',
    'assets/templates/realm/retry-dialog.png',
    'assets/templates/realm/retry.png',
  ]) {
    const idx = realmDoc.indexOf(rel);
    assert.ok(idx >= 0, `Expected ${rel} in 结界突破.py`);
    const hit = findAssetImageAt(realmState, idx + 4, 1);
    assert.equal(hit?.path, rel);
  }
});

test('renderAssetHoverTooltip renders image preview, natural size on load, fallback on error/missing, and avoids title attr', () => {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.attrs = {};
      this.children = [];
      this.listeners = {};
      this.textContent = '';
      this.hidden = false;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
    }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
  }

  const prevDocument = global.document;
  global.document = { createElement: tag => new FakeEl(tag) };
  try {
    let layoutCount = 0;
    const okNode = renderAssetHoverTooltip('assets/templates/realm/retry.png', 'data:image/png;base64,AA==', () => {
      layoutCount += 1;
    });
    assert.equal(okNode.className, 'py-asset-hover');
    assert.equal(okNode.attrs.role, 'tooltip');
    assert.equal('title' in okNode.attrs, false);
    const [stage, meta] = okNode.children;
    const [img] = stage.children;
    const [pathSpan, sizeSpan] = meta.children;
    assert.equal(img.tagName, 'IMG');
    assert.equal(img.src, 'data:image/png;base64,AA==');
    assert.equal(pathSpan.textContent, 'assets/templates/realm/retry.png');
    assert.equal('title' in pathSpan.attrs, false);
    assert.equal(sizeSpan.hidden, true);

    img.naturalWidth = 128;
    img.naturalHeight = 64;
    img.listeners.load();
    assert.equal(sizeSpan.hidden, false);
    assert.equal(sizeSpan.textContent, '128 × 64');
    assert.equal(layoutCount, 1);

    img.listeners.error();
    assert.equal(stage.children[0].className, 'py-asset-hover-missing');
    assert.equal(stage.children[0].textContent, '图片无法预览');
    assert.equal(sizeSpan.hidden, true);
    assert.equal(layoutCount, 2);

    const missingNode = renderAssetHoverTooltip('assets/templates/realm/missing.png', undefined);
    assert.equal(missingNode.children[0].children[0].className, 'py-asset-hover-missing');
    assert.equal(missingNode.children[0].children[0].textContent, '未找到图片文件');
  } finally {
    if (prevDocument === undefined) delete global.document;
    else global.document = prevDocument;
  }
});

test('script-editor, scripts, and scripts.css wire image path hover preview cleanly', () => {
  const editorSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'script-editor.ts'),
    'utf8',
  );
  const scriptsSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'scripts.ts'),
    'utf8',
  );
  const cssSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'src', 'renderer', 'features', 'overview', 'scripts.css'),
    'utf8',
  );

  assert.match(editorSource, /findAssetImageAt/);
  assert.match(editorSource, /renderAssetHoverTooltip/);
  assert.match(editorSource, /view\.requestMeasure\(\)/);
  assert.match(scriptsSource, /readAssetData:\s*paths\s*=>\s*api\.readAssetData\(paths\)/);
  assert.match(cssSource, /\.py-asset-hover-stage/);
  assert.match(cssSource, /:has\(>\s*\.py-asset-hover:only-child\)\s*\{\s*pointer-events:\s*none;\s*\}/);
});
