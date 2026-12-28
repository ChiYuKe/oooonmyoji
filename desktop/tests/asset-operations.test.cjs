const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAssetOperations } = require('../dist-test-renderer/renderer/features/overview/asset-operations.js');

function fixture(api = {}) {
  const events = [];
  const ops = createAssetOperations({ listAssets: async () => ['a'], ...api }, {
    loaded: (...args) => events.push(['loaded', ...args]),
    onAssetRedirect: result => events.push(['redirect', result]),
    reportError: error => events.push(['error', error]),
    setFooter: message => events.push(['footer', message]),
  });
  return { events, ...ops };
}

test('资源改名先通知引用变更，再一次性刷新图片和文件夹', async () => {
  const ops = fixture({ listAssetFolders: async () => ['dir'] });
  const result = { updatedFiles: 1, updatedReferences: 2 };
  await ops.runAssetOp(() => ops.handleAssetRedirectResult(result, '已改名'));
  assert.deepEqual(ops.events, [['redirect', result], ['loaded', ['a'], ['dir'], '已改名（已重定向 1 个文件 / 2 处引用）']]);
});

test('改名失败不刷新，旧接口缺少目录读取时仍能手动刷新', async () => {
  const ops = fixture();
  const conflict = new Error('同名');
  await ops.runAssetOp(async () => { throw conflict; });
  assert.deepEqual(ops.events, [['error', conflict]]);
  await ops.loadAssets();
  assert.deepEqual(ops.events[1], ['loaded', ['a'], [], '']);
});

test('目录读取失败只提示，不发布半份资源或覆盖原选择', async () => {
  const ops = fixture({ listAssetFolders: async () => { throw new Error('读取失败'); } });
  await ops.runAssetOp(async () => '已移动');
  assert.deepEqual(ops.events, [['footer', '读取模板图片失败：读取失败']]);
});
