const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {RuntimeResourceManager, resolveRuntimeManifest} = require('../dist-electron/main/runtimeResources.js');

test('源码启动不能把本地重打的压缩包大小当作已发布资源大小', () => {
  const {project, data} = fixture();
  const app = path.join(data, 'desktop');
  const legacy = path.join(app, 'release', 'runtime-assets', 'runtime-manifest.json');
  const published = path.join(app, 'scripts', 'runtime-v0.1.0.json');
  assert.equal(resolveRuntimeManifest(data, app, '0.1.0', false), undefined);
  fs.mkdirSync(path.dirname(legacy), {recursive:true});
  fs.writeFileSync(legacy, 'unpublished');
  fs.mkdirSync(path.dirname(published), {recursive:true});
  fs.copyFileSync(require.resolve('../scripts/runtime-v0.1.0.json'), published);
  assert.equal(resolveRuntimeManifest(data, app, '0.1.0', false), published);
  assert.equal(resolveRuntimeManifest(data, app, '0.1.0', true), undefined);
  assert.equal(resolveRuntimeManifest(project, app, '0.1.0', true), path.join(project, 'runtime-manifest.json'));
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onmyoji-resources-'));
  const project = path.join(root, 'project');
  const data = path.join(root, 'data');
  const manifest = path.join(project, 'runtime-manifest.json');
  fs.mkdirSync(project, {recursive: true});
  fs.writeFileSync(manifest, JSON.stringify({
    schemaVersion: 2,
    platform: 'win32-x64',
    variants: [
      {id:'cpu',label:'CPU 通用版',description:'CPU',accelerator:'cpu',version:'test-1',url:'https://github.com/example/project/releases/download/runtime/cpu.zip',sha256:'a'.repeat(64),size:123},
      {id:'gpu',label:'GPU 加速版',description:'GPU',accelerator:'nvidia',version:'test-1',url:'https://github.com/example/project/releases/download/runtime/gpu.zip',sha256:'b'.repeat(64),size:456},
    ],
  }));
  return {manager: new RuntimeResourceManager(project, data, manifest, () => ({supported:true,message:'Test GPU'})), data, project, manifest};
}

test('缺少资源时进入首次初始化，版本与 Python 都齐全后跳过下载', () => {
  const {manager} = fixture();
  const initial = manager.status();
  assert.equal(initial.ready, false);
  assert.equal(initial.activeVariant, 'cpu');
  assert.deepEqual(initial.variants.map(item => [item.id,item.ready,item.supported,item.downloadBytes]), [
    ['cpu',false,true,123],['gpu',false,true,456],
  ]);
  const python = path.join(manager.runtimeRoot, 'tools', 'python312-embed', 'python.exe');
  fs.mkdirSync(path.dirname(python), {recursive: true});
  fs.writeFileSync(python, '');
  for (const packageName of ['paddle', 'paddlex']) {
    const init = path.join(manager.runtimeRoot, '.venv', 'Lib', 'site-packages', packageName, '__init__.py');
    fs.mkdirSync(path.dirname(init), {recursive: true});
    fs.writeFileSync(init, '');
  }
  fs.mkdirSync(path.join(manager.runtimeRoot, '.paddlex', 'official_models'), {recursive: true});
  fs.writeFileSync(path.join(manager.runtimeRoot, '.resource-ready.json'), JSON.stringify({version: 'test-1',variant:'cpu'}));
  assert.equal(manager.status().ready, true);
});

test('资源清单拒绝无效下载来源和摘要', () => {
  const {manager,manifest} = fixture();
  fs.writeFileSync(manifest, JSON.stringify({schemaVersion: 2, platform: 'win32-x64', variants:[{id:'cpu',label:'CPU',description:'',accelerator:'cpu',version:'x',url:'http://invalid.test/a.zip',sha256:'x',size:1}]}));
  assert.throws(() => manager.status(), /资源清单无效/);
});

test('CPU 只下载纯 CPU 包，GPU 继续使用原三片资源', () => {
  const {manifest, manager} = fixture();
  const catalog = structuredClone(require('../scripts/runtime-v0.1.0.json'));
  const cpu = catalog.variants.find(v => v.id === 'cpu');
  const gpu = catalog.variants.find(v => v.id === 'gpu');
  assert.equal(gpu.version, '0.1.0');
  assert.equal(gpu.artifacts.length, 3);
  assert.notEqual(cpu.version, gpu.version);
  assert.equal(cpu.artifacts.length, 1);
  assert.match(cpu.artifacts[0].url, /pure-cpu-0\.1\.0\.zip$/);
  assert.ok(gpu.artifacts.every(a => a.sha256 !== cpu.artifacts[0].sha256));
  fs.writeFileSync(manifest, JSON.stringify(catalog));
  assert.equal(manager.status().variants.find(v => v.id === 'cpu').downloadBytes, 399794412);
  cpu.artifacts[0].url = 'https://example.org/runtime.zip';
  fs.writeFileSync(manifest, JSON.stringify(catalog));
  assert.throws(() => manager.status(), /资源清单无效/);
});

test('新版 CPU 清单拒绝混入 GPU Paddle 的压缩包', async () => {
  const {manager, data, manifest} = fixture();
  const site = path.join(data, '.venv', 'Lib', 'site-packages');
  const cpu = path.join(site, 'paddlepaddle-3.3.1.dist-info');
  fs.mkdirSync(cpu, {recursive:true});
  fs.writeFileSync(path.join(cpu, 'METADATA'), 'Name: paddlepaddle');
  fs.mkdirSync(path.join(site, 'paddlepaddle_gpu-3.3.1.dist-info'));
  const archive = path.join(data, 'mixed.zip');
  execFileSync('tar.exe', ['-a', '-cf', archive, '.venv'], {cwd:data});
  const body = fs.readFileSync(archive);
  const catalog = structuredClone(require('../scripts/runtime-v0.1.0.json'));
  const artifact = catalog.variants.find(v => v.id === 'cpu').artifacts[0];
  artifact.sha256 = createHash('sha256').update(body).digest('hex');
  artifact.size = body.length;
  fs.writeFileSync(manifest, JSON.stringify(catalog));
  await assert.rejects(manager.install('cpu', async () => new Response(body), () => {}), /CPU Paddle/);
  assert.equal(manager.status().ready, false);
});

test('下载 HTTP 错误包含资源地址，便于定位未发布或失效的 Release 资源', async () => {
  const {manager} = fixture();
  await assert.rejects(
    manager.install('cpu', async (url) => new Response(null, {status: 404, statusText: 'Not Found'}), () => {}),
    /下载失败（HTTP 404）：https:\/\/github\.com\/example\/project\/releases\/download\/runtime\/cpu\.zip/,
  );
});

test('网络请求异常包含资源地址和底层错误', async () => {
  const {manager} = fixture();
  await assert.rejects(
    manager.install('cpu', async () => { throw new Error('socket closed'); }, () => {}),
    /资源请求失败：https:\/\/github\.com\/example\/project\/releases\/download\/runtime\/cpu\.zip（socket closed，已重试 3 次）/,
  );
});

test('网络请求短暂失败后会重试同一资源', async () => {
  const item = fixture();
  let attempts = 0;
  const source = path.join(item.data, 'retry-source');
  fs.mkdirSync(path.join(source, 'tools', 'python312-embed'), {recursive:true});
  fs.writeFileSync(path.join(source, 'tools', 'python312-embed', 'python.exe'), 'ok');
  fs.writeFileSync(path.join(source, 'tools', 'python312-embed', 'python312._pth'), 'python312.zip\nimport site\n');
  for (const name of ['paddle', 'paddlex']) {
    const file = path.join(source, '.venv', 'Lib', 'site-packages', name, '__init__.py');
    fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, '');
  }
  fs.mkdirSync(path.join(source, '.paddlex', 'official_models'), {recursive:true});
  const archive = path.join(item.data, 'retry.zip');
  execFileSync('tar.exe', ['-a', '-cf', archive, 'tools', '.venv', '.paddlex'], {cwd: source});
  const body = fs.readFileSync(archive);
  const catalog = JSON.parse(fs.readFileSync(item.manifest, 'utf8'));
  Object.assign(catalog.variants[0], {sha256:createHash('sha256').update(body).digest('hex'), size:body.length});
  fs.writeFileSync(item.manifest, JSON.stringify(catalog));
  await item.manager.install('cpu', async () => {
    attempts += 1;
    if (attempts < 3) throw new Error('temporary reset');
    return new Response(body);
  }, () => {});
  assert.equal(attempts, 3);
  assert.equal(item.manager.status().ready, true);
});

test('下载、哈希校验、解压和项目路径写入形成完整初始化事务', async () => {
  const item = fixture();
  const source = path.join(item.data, 'source');
  const pythonDir = path.join(source, 'tools', 'python312-embed');
  fs.mkdirSync(pythonDir, {recursive: true});
  for (const packageName of ['paddle', 'paddlex']) {
    const init = path.join(source, '.venv', 'Lib', 'site-packages', packageName, '__init__.py');
    fs.mkdirSync(path.dirname(init), {recursive: true});
    fs.writeFileSync(init, '');
  }
  fs.mkdirSync(path.join(source, '.paddlex', 'official_models'), {recursive: true});
  fs.writeFileSync(path.join(pythonDir, 'python.exe'), 'placeholder');
  fs.writeFileSync(path.join(pythonDir, 'python312._pth'), 'python312.zip\n.\n..\\..\\.venv\\Lib\\site-packages\nimport site\n');
  const archive = path.join(item.data, 'fixture.zip');
  execFileSync('tar.exe', ['-a', '-cf', archive, 'tools', '.venv', '.paddlex'], {cwd: source});
  const body = fs.readFileSync(archive);
  const catalog=JSON.parse(fs.readFileSync(item.manifest,'utf8'));
  Object.assign(catalog.variants[0],{sha256:createHash('sha256').update(body).digest('hex'),size:body.length});
  fs.writeFileSync(item.manifest,JSON.stringify(catalog));
  const phases = [];
  await item.manager.install('cpu', async () => new Response(body), (event) => phases.push(event.phase));
  assert.equal(item.manager.status().variants.find(item=>item.id==='cpu').ready, true);
  item.manager.activate('cpu');
  assert.equal(item.manager.status().ready, true);
  const pth = fs.readFileSync(path.join(item.manager.runtimeRoot, 'tools', 'python312-embed', 'python312._pth'), 'utf8');
  assert.match(pth, new RegExp(item.project.replaceAll('\\', '\\\\')));
  assert.ok(phases.includes('verifying'));
  assert.ok(phases.includes('extracting'));
  assert.equal(phases.at(-1), 'ready');
});

test('GPU 分片按顺序下载并叠加到同一运行环境', async () => {
  const item=fixture();
  const base=path.join(item.data,'base');
  const overlay=path.join(item.data,'overlay');
  fs.mkdirSync(path.join(base,'tools','python312-embed'),{recursive:true});
  fs.writeFileSync(path.join(base,'tools','python312-embed','python.exe'),'');
  fs.writeFileSync(path.join(base,'tools','python312-embed','python312._pth'),'python312.zip\nimport site\n');
  for(const name of ['paddle','paddlex']){
    const init=path.join(base,'.venv','Lib','site-packages',name,'__init__.py');
    fs.mkdirSync(path.dirname(init),{recursive:true}); fs.writeFileSync(init,'');
  }
  fs.mkdirSync(path.join(base,'.paddlex','official_models'),{recursive:true});
  const marker=path.join(overlay,'.venv','Lib','site-packages','nvidia','cudnn','bin','cudnn.dll');
  fs.mkdirSync(path.dirname(marker),{recursive:true}); fs.writeFileSync(marker,'gpu');
  const archives=[path.join(item.data,'base.zip'),path.join(item.data,'overlay.zip')];
  execFileSync('tar.exe',['-a','-cf',archives[0],'tools','.venv','.paddlex'],{cwd:base});
  execFileSync('tar.exe',['-a','-cf',archives[1],'.venv'],{cwd:overlay});
  const bodies=archives.map(filename=>fs.readFileSync(filename));
  fs.writeFileSync(item.manifest,JSON.stringify({schemaVersion:2,platform:'win32-x64',variants:[{
    id:'gpu',label:'GPU',description:'GPU',accelerator:'nvidia',version:'test-1',artifacts:bodies.map((body,index)=>({
      url:`https://github.com/example/project/releases/download/runtime/part-${index}.zip`,sha256:createHash('sha256').update(body).digest('hex'),size:body.length,
    })),
  }]}));
  let index=0;
  await item.manager.install('gpu',async()=>new Response(bodies[index++]),()=>{});
  item.manager.activate('gpu');
  assert.equal(fs.readFileSync(path.join(item.manager.runtimeRoot,'.venv','Lib','site-packages','nvidia','cudnn','bin','cudnn.dll'),'utf8'),'gpu');
  assert.equal(item.manager.status().ready,true);
});

test('GPU 第二片中断后重启：保留第一片，只请求第二片剩余字节', async () => {
  const item = fixture();
  const parts = ['base', 'overlay'];
  const catalog = JSON.parse(fs.readFileSync(item.manifest, 'utf8'));
  catalog.variants[1].artifacts = parts.map((body, i) => ({
    url: `https://github.com/example/project/releases/download/runtime/${i}.zip`,
    sha256: createHash('sha256').update(body).digest('hex'), size: body.length,
  }));
  fs.writeFileSync(item.manifest, JSON.stringify(catalog));
  const extract = async (_, staging) => {
    const dir = path.join(staging, 'tools', 'python312-embed');
    fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(path.join(dir, 'python.exe'), '');
    fs.writeFileSync(path.join(dir, 'python312._pth'), 'import site');
  };
  item.manager.extract = extract;
  const events = [];
  await assert.rejects(item.manager.install('gpu', async url => new Response(url.endsWith('0.zip') ? 'base' : 'ove'),
    event => events.push(event)), /下载中断/);
  assert.equal(events.at(-1).receivedBytes, 7);
  const next = new RuntimeResourceManager(item.project, item.data, item.manifest, () => ({supported:true,message:'GPU'}));
  next.extract = extract;
  assert.equal(next.status().variants[1].cachedBytes, 7);
  const calls = [];
  await next.install('gpu', async (url, init) => {
    calls.push([url, init.headers.Range]);
    return new Response('rlay', {status:206, headers:{'Content-Range':'bytes 3-6/7'}});
  }, event => assert.ok(event.receivedBytes >= 7));
  assert.deepEqual(calls, [[catalog.variants[1].artifacts[1].url, 'bytes=3-']]);
  assert.equal(next.status().variants[1].cachedBytes, 0);
});

test('错误的续传范围不破坏缓存，忽略 Range 时整片替换，校验失败丢弃坏片', async () => {
  const {manager} = fixture();
  const install = response => manager.install('cpu', async () => response, () => {});
  await assert.rejects(install(new Response('abc')), /下载中断/);
  await assert.rejects(install(new Response('bad', {status:206, headers:{'Content-Range':'bytes 0-122/123'}})), /续传范围/);
  assert.equal(manager.status().variants[0].cachedBytes, 3);
  await assert.rejects(install(new Response('defg')), /下载中断/);
  assert.equal(manager.status().variants[0].cachedBytes, 4);
  await assert.rejects(install(new Response('x'.repeat(123))), /校验失败/);
  assert.equal(manager.status().variants[0].cachedBytes, 0);
});

test('CPU 与 GPU 可共存、切换，且不能删除当前环境', () => {
  const {manager}=fixture();
  for(const id of ['cpu','gpu']){
    const root=path.join(path.dirname(manager.runtimeRoot),id);
    fs.mkdirSync(path.join(root,'tools','python312-embed'),{recursive:true});
    fs.writeFileSync(path.join(root,'tools','python312-embed','python.exe'),'');
    for(const name of ['paddle','paddlex']){
      const init=path.join(root,'.venv','Lib','site-packages',name,'__init__.py');
      fs.mkdirSync(path.dirname(init),{recursive:true}); fs.writeFileSync(init,'');
    }
    fs.mkdirSync(path.join(root,'.paddlex','official_models'),{recursive:true});
    fs.writeFileSync(path.join(root,'.resource-ready.json'),JSON.stringify({version:'test-1',variant:id}));
  }
  manager.activate('gpu');
  assert.equal(manager.status().activeVariant,'gpu');
  assert.equal(path.basename(manager.runtimeRoot),'gpu');
  assert.throws(()=>manager.remove('gpu'),/当前正在使用/);
  manager.activate('cpu');
  manager.remove('gpu');
  assert.equal(manager.status().variants.find(item=>item.id==='gpu').ready,false);
});

test('旧清单已下载完整的 1.04 GiB 基础包按已发布清单计入进度', () => {
  const {data, project} = fixture();
  const manifest = require.resolve('../scripts/runtime-v0.1.0.json');
  const manager = new RuntimeResourceManager(project, data, manifest, () => ({supported:true,message:'GPU'}));
  const dir = path.join(data, 'runtime-gpu-downloads');
  fs.mkdirSync(dir, {recursive:true});
  const legacy = path.join(dir, '29e1146774505313f442fe0b92ef6927ff1f9ad52f8d82308701313b3bef25bb.zip');
  const catalog = require(manifest);
  const variant = structuredClone(catalog.variants[1]);
  variant.artifacts[0].size = 4;
  fs.writeFileSync(legacy, 'test');
  assert.equal(manager.cachedBytes(variant), 4);
  assert.equal(manager.status().variants[1].cachedBytes, 0);
});

test('旧版单资源清单继续按 CPU 环境读取', () => {
  const item=fixture();
  fs.writeFileSync(item.manifest,JSON.stringify({schemaVersion:1,version:'legacy',platform:'win32-x64',url:'https://github.com/example/project/releases/download/runtime/legacy.zip',sha256:'a'.repeat(64),size:12}));
  const status=item.manager.status();
  assert.deepEqual(status.variants.map(value=>value.id),['cpu']);
  assert.equal(status.variants[0].version,'legacy');
});
