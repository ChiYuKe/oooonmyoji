const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {electronFiles, rendererFiles} = require('../scripts/desktop-package.cjs');

test('portable builds keep production Electron dependencies without editor and graph services', () => {
  const files = electronFiles(path.resolve(__dirname, '../dist-electron')).map(file => path.basename(file));
  for (const name of ['main', 'preload', 'runtimeService', 'projectResources', 'scriptFiles', 'soulService']) {
    assert.ok(files.includes(name + '.js'), name);
  }
  assert.doesNotMatch(files.join(' '), /projectService|workflow|aiAssistant|graphCompiler/i);
});

test('renderer stages emitted workers but excludes stale and developer files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-files-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const entries = ['index.html', 'setup.html', 'live-view.html', 'vision-test.html', 'popout.html', 'assets/worker-abc.js'];
  fs.mkdirSync(path.join(dir, '.vite'));
  fs.writeFileSync(path.join(dir, '.vite/release.json'), JSON.stringify([...entries, 'ui-showcase.html']));
  fs.writeFileSync(path.join(dir, 'canvas.html'), 'stale');
  const files = rendererFiles(dir);
  for (const entry of [...entries, 'legacy/ui.css', 'runtime-log/index.html']) assert.ok(files.includes(entry), entry);
  assert.doesNotMatch(files.join(' '), /canvas|benchmark|showcase|workflow-test|inspector/);
});
