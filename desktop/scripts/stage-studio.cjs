// Build the offline Studio app directory from an explicit UI list and the
// runtime dependency graph of the shared ScriptFiles service. No game assets.
const fs = require('node:fs');
const path = require('node:path');

const assert = require('node:assert/strict');
const desktop = path.resolve(__dirname, '..');
const compiled = path.join(desktop, 'dist-electron');

function stageStudio(destination) {
  const root = path.resolve(destination);
  const files = new Set(['main.cjs', 'preload.cjs', 'project.cjs', 'documents.cjs', 'renderer.js', 'studio.css', 'index.html']
    .map(name => path.join(desktop, 'studio', name)));
  const entry = path.join(compiled, 'main', 'scriptFiles.js');
  require(entry);
  function visit(mod) {
    if (files.has(mod.filename)) return;
    const relative = path.relative(compiled, mod.filename).split(path.sep).join('/');
    assert.match(relative, /^(?:main\/scriptFiles|main\/core\/pythonModuleRewrite|shared\/scriptNames)\.js$/, 'Review new dependency before shipping: ' + relative);
    files.add(mod.filename);
    for (const child of mod.children) visit(child);
  }
  visit(require.cache[entry]);
  for (const file of files) {
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Expected regular file: ' + file);
  }
  // Never reuse an old output folder, even when it looks empty.
  fs.mkdirSync(root);
  for (const file of files) {
    const out = path.join(root, path.relative(desktop, file));
    fs.mkdirSync(path.dirname(out), {recursive:true});
    fs.copyFileSync(file, out, fs.constants.COPYFILE_EXCL);
  }
  const manifest = {name:'autoflow-studio-offline', private:true, version:require('../package.json').version, main:'studio/main.cjs'};
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', {flag:'wx'});
  return root;
}
if (require.main === module) {
  if (process.argv.length !== 3) throw Error('Usage: node scripts/stage-studio.cjs <new-directory>');
  console.log(stageStudio(process.argv[2]));
}
module.exports = {stageStudio};
