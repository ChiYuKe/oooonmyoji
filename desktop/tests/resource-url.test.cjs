const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ProjectResources } = require('../dist-electron/main/projectResources.js');

const prefix = 'onmyoji-resource://project/';
for (const Service of [ProjectResources]) {
  test(`${Service.name}: resource URL contract`, t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-url-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const service = new Service(root);
    const image = path.join(root, 'assets', '图 1#%.png');
    const url = prefix + 'assets/%E5%9B%BE%201%23%25.png';
    assert.equal(service.resourceUrl(image), url);
    assert.equal(service.resolveResourceUrl(url), image);
    assert.equal(service.resourceUrl(root + '-other'), '');
    for (const invalid of ['not a URL', 'https://project/a', 'onmyoji-resource://other/a',
      prefix + '%ZZ', prefix + '..%2Foutside']) {
      assert.equal(service.resolveResourceUrl(invalid), undefined, invalid);
    }
    const icon = prefix + 'assets/hero-icons/262.png';
    const packed = path.join(root, 'resources/onmyoji-icons.asar/hero-icons/262.png');
    assert.equal(service.resolveResourceUrl(icon), path.join(root, 'assets/hero-icons/262.png'));
    fs.mkdirSync(path.dirname(packed), { recursive: true });
    fs.writeFileSync(packed, 'fixture');
    assert.equal(service.resolveResourceUrl(icon), packed);
    const local = path.join(root, 'artifacts', path.relative(root, packed));
    fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    fs.renameSync(path.join(root, 'resources'), path.join(root, 'artifacts/resources'));
    assert.equal(service.resolveResourceUrl(icon), local);
  });
}
