// Full renderer, production preload, real Python process and disposable project. No devices.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {copyDesktopBuild} = require('./desktop-package.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'python-startup-'));
const bundle = path.join(root, 'app');
copyDesktopBuild(path.resolve(__dirname, '..'), bundle);
const { RuntimeService } = require(path.join(bundle, 'dist-electron/main/runtimeService.js'));
const { ScriptFiles } = require(path.join(bundle, 'dist-electron/main/scriptFiles.js'));
const renderer = path.join(bundle, 'dist/renderer/index.html');
const scripts = new ScriptFiles(root);
const runtime = new RuntimeService({projectRoot: path.resolve(__dirname, '../..')});
Object.defineProperty(runtime, 'configPath', {value: path.join(root, 'settings.json')});
const errors = [];
const checkThemes = process.argv.includes('--log-themes');
const checkMenus = process.argv.includes('--menus');
const studio = checkMenus || checkThemes || process.argv.includes('--studio');
const tasks = ['每日任务', '结界突破', '御魂挑战', '探索副本', '公会突破'].map(name => ({name: name + '.py', hash: name, defaults: {轮数: 3}}));
let palette = 'dark';
ipcMain.on('appearance:read', event => {event.returnValue = palette;});
const layouts = new Map();
ipcMain.on('layout:read', (event, key) => { event.returnValue = layouts.get(key) ?? null; });
ipcMain.on('layout:write', (_, key, value) => layouts.set(key, value));
setTimeout(()=>{console.error('startup timeout', errors.slice(0,3));app.exit(1);}, 60000).unref();
const handlers = {
  'project:list-assets': () => [],
  'project:list-asset-folders': () => [],
  'project:read-asset-data': paths => paths.map(() => ({dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAH0lEQVQYGZXBAQEAAABAIP6ftkHJJJNMMskkk0wyyRQKVgAKPTDDMAAAAABJRU5ErkJggg=='})),
  'souls:community-list': () => ({items:[], total:0}),
  'scripts:folders': () => [],
  'souls:community-account': () => ({}),
  'souls:list-instances': () => [],
  'heroes:list-instances': () => [],
  'window:is-maximized': () => false,
  'project:bootstrap': () => ({projectRoot: root}),
  'runtime:list-instances': () => [{id:'device-a'}, {id:'device-b'}],
  'resources:status': () => ({variants: []}),
  'runtime:get-debug-settings': () => ({enabled: false}),
  'scripts:workspace': () => studio ? {scripts: tasks, api: {Game:{}, properties:{}}} : runtime.scriptWorkspace(),
  'scripts:read': name => studio ? {...tasks.find(task => task.name === name), source:[
    '"""选择运行实例，按设定轮数执行任务。"""',
    'from autoflow import Game',
    ...(name === tasks[1].name ? ['path = "assets/templates/test.png"'] : []),
    '', 'def run(game: Game, 轮数=3):', '    for i in range(轮数):', '        game.check()', '    return 轮数',
  ].join('\n')} : scripts.read(name),
  'scripts:save': (...args) => scripts.save(...args),
  'scripts:inspect': (...args) => runtime.inspectScript(...args),
  'scripts:replay': (name, hash, inputs) => runtime.replayScript(name, hash, inputs, root),
};
for (const [channel, handler] of Object.entries(handlers)) {
  ipcMain.handle(channel, (_event, ...args) => handler(...args));
}
app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false, width:1200, height:780, webPreferences:{
    preload:path.join(bundle, 'dist-electron/preload/preload.js'), partition:'python-startup',
    contextIsolation:true, sandbox:false, backgroundThrottling:false,
  }});
  const page = win.webContents;
  page.on('console-message', (_event, ...args) => {
    const info = args[0];
    if (info?.level === 'error' || info === 3) errors.push(String(info?.message || args[1]).slice(0, 300));
  });
  const js = code => page.executeJavaScript(code);
  const wait = async (code, label) => {
    for (let i=0; i<100; i++) {
      if (await js(code)) return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error(label + ': ' + await js("document.body.innerText.slice(-500)"));
  };
  if (studio) win.setContentSize(1384, 891);
  await win.loadFile(renderer);
  if (studio) {
    await wait("document.querySelector('.sb-catalog')?.children.length === 5 && document.querySelectorAll('.py-devices input').length === 2", 'task list');
    const click = selector => js(`document.querySelector('${selector}').click()`);
    const selected = id => wait(`document.querySelector('[data-destination=${id}]').getAttribute('aria-pressed') === 'true'`, id);
    await selected('overview');
    if (checkMenus) {
      const menus = () => js("Array.from(document.querySelectorAll('.menu-trigger')).filter(b=>b.offsetWidth).map(b=>b.textContent)");
      assert.deepEqual(await menus(), ['文件','运行','视图','工具','帮助']);
      await click('.menu-root:nth-child(2) .menu-trigger');
      await wait("document.querySelector('.menu-root.open .menu-script-name')?.textContent === '每日任务.py'", 'run target');
      assert.ok(await js("document.querySelector('[data-python-command=stop]').disabled"));
      await click('[data-python-command=schedule]');
      await wait("document.querySelector('.sb-plans').open && !document.querySelector('.py-window:popover-open')", 'schedule without editor');
      await click('.sb-plans [data-close]');
      await click('[data-app-command=write]');
      await selected('write');
      assert.ok((await menus()).includes('编辑'));
      for (const [id, label] of Object.entries({soulCalculator:'御魂',onmyojiTeamBuilder:'图鉴',soulOptimizer:'配装',duelPrediction:'对弈',settings:'偏好设置'})) {
        await click('[data-destination='+id+']');
        await selected(id);
        assert.ok(await js("document.getElementById('studio-content-status').hidden"));
        const status = await js("document.querySelector('.studio-status').innerText");
        assert.ok(!status.includes('个脚本') && !status.includes('个文件夹'));
        if (id === 'soulCalculator') assert.match(status, /御魂计算 · 0 条御魂/);
        assert.deepEqual(await menus(), [label,'视图','工具','帮助']);
        await click('[data-menu-pages='+id+'] .menu-trigger');
        assert.ok(await js("document.querySelector('.menu-root.open .titlebar-dropdown').offsetHeight > 50"));
        if (id === 'soulCalculator') {
          await js("document.querySelector('[data-menu-target=\"#soul-search\"]').click()");
          await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
          assert.equal(await js('document.activeElement.id'), 'soul-search');
        }
      }
      await click('[data-app-command=overview]');
      await selected('overview');
      assert.ok(await js("!document.getElementById('studio-content-status').hidden && document.getElementById('studio-page-status').hidden"));
      assert.deepEqual(errors, []);
      console.log('Studio menus passed');
      return;
    }
    await js('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))');
    await wait("document.querySelector('.python-workspace > .py-commands')?.offsetHeight >= 56", 'workspace toolbar');
    if (checkThemes) {
      await js(`[...document.querySelectorAll('#workbench-frame .dv-tab')].find(tab => tab.textContent.trim() === '运行日志').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,button:0}))`);
      const frame = `document.querySelector('#runtime-log-frame')`;
      await wait(`${frame}.offsetWidth > 0 && ${frame}.contentDocument?.querySelector('#empty-state')?.offsetHeight > 0`, 'visible log');
      for (palette of ['graphite','warm','contrast','pink','cream','light','dark']) {
        page.send('appearance:changed', palette);
        await wait(`document.documentElement.dataset.palette === '${palette}' && ${frame}.contentDocument.documentElement.dataset.palette === '${palette}'`, palette);
        const mismatches = await js(`(async () => {
          const log = ${frame}.contentDocument;
          await Promise.all([document,log].flatMap(doc => doc.getAnimations().filter(a => a instanceof doc.defaultView.CSSTransition).map(a => a.finished.catch(()=>{}))));
          const probe = document.createElement('span');
          document.body.append(probe);
          const failures = [];
          for (const [selector,property,token] of [
            ['body','backgroundColor','panel'], ['#summary','backgroundColor','bg'],
            ['#empty-state','color','muted'], ['#script-name','color','text'],
            ['#engine-view','backgroundColor','bg'], ['.filterbar','borderBottomColor','line'],
            ['#filters .active','backgroundColor','selected'], ['#tab-steps','color','selected-text']
          ]) {
            probe.style.color = 'var(--ui-' + token + ')';
            const expected = getComputedStyle(probe).color;
            const actual = log.defaultView.getComputedStyle(log.querySelector(selector))[property];
            if (actual !== expected) failures.push({selector,property,actual,expected});
          }
          probe.remove();
          return failures;
        })()`);
        assert.deepEqual(mismatches, [], palette + ': ' + JSON.stringify(mismatches));
        if (process.env.WORKBENCH_SCREENSHOT && palette === 'graphite') {
          await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
          fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT, (await page.capturePage()).toPNG());
        }
        console.log('Log theme passed:', palette);
      }
      return;
    }
    if (process.env.WORKBENCH_SCREENSHOT) {
      await page.capturePage();
      page.invalidate();
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT,(await page.capturePage()).toPNG());
    }
    await click('.sb-catalog button:nth-child(2)');
    await wait("!!document.querySelector('.sb-catalog button:nth-child(2)[aria-pressed=true]')", 'select task with template');
    assert.equal(await js("document.querySelector('.py-runtime')?.firstElementChild?.textContent"), '运行参数');
    assert.ok(await js("!document.querySelector('.py-runtime .template-preview')"));
    await click('.sb-catalog button:first-child');
    await wait("!!document.querySelector('.sb-catalog button:first-child[aria-pressed=true]')", 'restore first task');
    const railWidth = "document.querySelector('#studio-rail').offsetWidth";
    const startX = await js(railWidth);
    assert.equal(startX, 72);
    const caption = "document.querySelector('#studio-rail button span').offsetWidth";
    assert.equal(await js(caption), 0);
    assert.equal(await js(`document.elementFromPoint(${startX}, 200).id`), 'studio-divider');
    await js("const divider=document.querySelector('#studio-divider')");
    page.sendInputEvent({type:'mouseMove', x:startX, y:200});
    await wait("divider.matches(':hover')", 'hover divider');
    assert.equal(await js("divider.childElementCount"), 0);
    for (const [type, x] of [['mouseDown', startX], ['mouseMove', 160], ['mouseUp', 160]]) {
      page.sendInputEvent({type, x, y: 200, button:'left', clickCount:1, modifiers:type === 'mouseMove' ? ['leftButtonDown'] : []});
    }
    await wait(`${railWidth} === 160 && localStorage.getItem('studio.railWidth') === '160'`, 'drag sidebar');
    assert.ok(await js(caption) > 0);
    if (process.env.STUDIO_RAIL_SCREENSHOT) {
      page.sendInputEvent({type:'mouseMove', x:180, y:200});
      page.sendInputEvent({type:'mouseMove', x:160, y:200});
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      await page.capturePage();
      page.invalidate();
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const image = await page.capturePage();
      fs.writeFileSync(process.env.STUDIO_RAIL_SCREENSHOT, image.crop({x:0,y:0,width:280,height:891}).toPNG());
    }
    await click('#studio-toggle');
    await click('#studio-toggle');
    assert.equal(await js(railWidth), 160);
    const arrow = key => js(`divider.dispatchEvent(new KeyboardEvent('keydown', {key:'${key}'}))`);
    for (let i=0; i<5; i++) await arrow('ArrowLeft');
    assert.equal(await js(railWidth), 110);
    assert.ok(await js(caption) > 0);
    await arrow('ArrowLeft');
    assert.equal(await js(caption), 0);
    for (let i=0; i<24; i++) await arrow('ArrowRight');
    assert.equal(await js(railWidth), 320);
    win.setContentSize(880, 680);
    await wait(`${railWidth} === 220`, 'limit sidebar for narrow window');
    win.setContentSize(1384, 891);
    await wait(`${railWidth} === 320`, 'restore preferred sidebar width');
    await js("document.querySelector('#studio-divider').dispatchEvent(new MouseEvent('dblclick'))");
    assert.equal(await js(railWidth), startX);
    await js("const search=document.querySelector('.sb-search input'); search.value='探索'; search.dispatchEvent(new Event('input'))");
    assert.equal(await js("document.querySelectorAll('.sb-catalog button:not([hidden])').length"), 1);
    await js("search.value=''; search.dispatchEvent(new Event('input'))");
    win.setContentSize(1000, 680);
    await wait("innerWidth === 1000 && document.querySelector('.py-commands').getBoundingClientRect().right < 1000", 'compact workspace');
    await click('[data-destination=onmyojiTeamBuilder]');
    await selected('onmyojiTeamBuilder');
    await click('#studio-back');
    await selected('overview');
    await click('#studio-forward');
    await selected('onmyojiTeamBuilder');
    for (const id of ['soulCalculator', 'soulOptimizer', 'duelPrediction']) {
      await click(`[data-destination=${id}]`);
      await selected(id);
      assert.equal(await js("document.querySelector('.fixed-workbench-tab').offsetWidth"), 0);
    }
    await click('[data-destination=overview]');
    await selected('overview');
    await click('#studio-toggle');
    assert.ok(await js("document.querySelector('#studio-rail').offsetWidth === 0"));
    await click('#studio-toggle');
    await click('[data-destination=settings]');
    await selected('settings');
    await click('#settings-tab-interface');
    await click('[data-destination=overview]');
    await selected('overview');
    await click('[data-act=edit]');
    await click('[data-act=code]');
    await wait("document.querySelector('.py-source .cm-editor')?.offsetHeight > 150", 'code editor');
    await click('[data-destination=onmyojiTeamBuilder]');
    await selected('onmyojiTeamBuilder');
    await click('[data-destination=overview]');
    await wait("document.querySelector('.py-source .cm-editor')?.offsetHeight > 150", 'return to code editor');
    await click('[data-act=tasks]');
    assert.equal(await js("document.querySelectorAll('.sb-catalog button:not([hidden])').length"), 5);
    win.setContentSize(1812, 970);
    await wait('innerWidth === 1812', 'wide workbench');
    await click('[data-act=edit]');
    await click('[data-layout-command=reset]');
    const wideEditor = `(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const tree = rect('.script-browser'), editor = rect('.python-workspace');
      const config = rect('#module-run-config'), log = rect('#runtime-log-frame');
      return tree.width >= 210 && tree.right <= editor.left && editor.width > 900
        && editor.right <= config.left && log.top >= config.bottom && log.width >= 280;
    })()`;
    await wait(wideEditor, 'three-column editor');
    await wait("document.querySelectorAll('.script-browser.is-tree .script-browser-tree .script-browser-item').length === 5", 'script file tree');
    await js(`const treeSearch = document.querySelector('.script-browser-search input');
      treeSearch.value='结界'; treeSearch.dispatchEvent(new Event('input'))`);
    await wait("document.querySelectorAll('.script-browser.is-searching .script-browser-list .script-browser-item').length === 1", 'search compact tree');
    await js("treeSearch.value=''; treeSearch.dispatchEvent(new Event('input'))");
    await wait("document.querySelectorAll('.script-browser-tree .script-browser-item').length === 5", 'clear tree search');
    await click('.script-browser-tree .script-browser-item[aria-current=false]');
    await wait("document.querySelector('.py-actions > select').value === '结界突破.py'", 'open from tree');
    assert.ok(await js("document.querySelector('[data-act=edit]').getBoundingClientRect().right <= document.querySelector('.py-actions > select').getBoundingClientRect().left"));
    if (process.env.EDITOR_SCREENSHOT) {
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      fs.writeFileSync(process.env.EDITOR_SCREENSHOT,(await page.capturePage()).toPNG());
    }
    await wait("document.querySelector('#module-run-config .py-devices')?.offsetWidth > 0", 'custom dock');
    const dragTab = (id, target, side) => js(`(async () => {
      const tab = document.querySelector('[data-tab-panel-id=${id}]');
      const transfer = new DataTransfer();
      const settle = () => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const fire = (el,type,x,y) => el.dispatchEvent(new DragEvent(type, {
        bubbles:true, cancelable:true, dataTransfer:transfer, clientX:x, clientY:y, screenX:screenX+x, screenY:screenY+y
      }));
      const start = tab.getBoundingClientRect();
      fire(tab,'dragstart',start.x+10,start.y+10);
      await settle();
      const box = document.querySelector('${target}').getBoundingClientRect();
      const x = Math.round('${side}'==='right' ? box.right-8 : box.x+box.width/2);
      const y = Math.round('${side}'==='bottom' ? box.bottom-8 : box.y+box.height/2);
      for(const type of ['dragenter','dragover','dragover','drop']) fire(document.elementFromPoint(x,y),type,x,y);
      fire(tab,'dragend',x,y);
      await settle();
    })()`);
    await dragTab('contentBrowser','.python-workspace','bottom');
    await wait("!!document.querySelector('.script-browser:not(.is-tree) .script-browser-list .script-browser-item')", 'wide browser cards');
    await dragTab('runConfig','.python-workspace','right');
    await dragTab('runtime','#module-run-config','right');
    await wait(`(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const config = rect('#module-run-config .py-params input');
      return config.width > 0 && config.left >= rect('.python-workspace').right
        && rect('.script-browser').top >= config.bottom && rect('#runtime-log-frame').left >= config.right;
    })()`, 'dock positions and visible parameters');
    assert.ok(await js("document.querySelector('#module-run-config .py-devices input').offsetWidth > 0"));
    await click('[data-act=tasks]');
    await wait("!document.querySelector('.script-browser').offsetWidth", 'independent run layout');
    await click('.sb-catalog button:nth-child(2)');
    await wait("!!document.querySelector('.sb-catalog button:nth-child(2)[aria-pressed=true]')", 'switch task after docking');
    await click('[data-act=edit]');
    await wait("document.querySelector('.script-browser').getBoundingClientRect().top > 150", 'restore customized edit layout');
    assert.deepEqual(errors, []);
    await click('[data-workbench-panel=runtime]');
    await click('#studio-toggle');
    await click('[data-destination=overview]');
    const geometry = `['.script-browser', '#module-run-config', '.python-workspace'].flatMap(selector => {
      const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
      return [x,y,width,height];
    })`;
    await wait("!document.querySelector('#runtime-log-frame').offsetWidth", 'closed log');
    await wait("document.querySelector('.script-browser').getBoundingClientRect().top < 900 && document.querySelector('.python-workspace').getBoundingClientRect().width < 1100", 'settled editor geometry');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const before = await js(geometry);
    assert.ok(before[1] > 150 && before[1] < 900, JSON.stringify(before));
    await win.loadFile(renderer);
    await wait("document.querySelector('.py-source .cm-editor')?.offsetHeight > 100 && document.querySelector('.script-browser')?.offsetWidth > 0", 'restore editor and source tab');
    assert.ok(await js("document.querySelector('#studio-rail').hidden && !document.querySelector('#runtime-log-frame').offsetWidth"));
    assert.equal(await js("document.querySelector('#settings-tab-interface').getAttribute('aria-selected')"), 'true');
    await wait("document.querySelector('.python-workspace').getBoundingClientRect().width < 1100", 'restored split');
    const after = await js(geometry);
    assert.ok(after.every((n,i)=>Math.abs(n-before[i])<=2), JSON.stringify({before,after}));
    await click('[data-destination=settings]');
    await win.loadFile(renderer);
    await wait("document.querySelector('#settings-tab-interface')?.offsetWidth > 0", 'restore active settings panel');
    assert.deepEqual(errors, []);
    console.log('Studio navigation, settings, editor and layout reload passed');
    return;
  }
  if (process.argv.includes('--task-layout')) {
    await wait("document.querySelector('.python-workspace')?.offsetWidth > 0", 'workbench');
    await js("document.querySelector('[data-workbench-panel=contentBrowser]').click()");
    const toolCount = `['runtime','runConfig','contentBrowser'].filter(id => {
      const tab = document.querySelector('[data-tab-panel-id=' + id + ']');
      if (!tab) return false;
      const box = tab.getBoundingClientRect();
      return tab.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    }).length`;
    const toolsVisible = toolCount + ' === 3';
    await wait(toolsVisible, 'task tools');
    await js("document.querySelector('[data-destination=onmyojiTeamBuilder]').click()");
    await wait("document.querySelector('#module-onmyoji-team-builder').offsetWidth >= document.querySelector('#workbench-frame').clientWidth - 8 && document.querySelector('#module-onmyoji-team-builder').offsetHeight >= document.querySelector('#workbench-frame').clientHeight - 40", 'full atlas');
    await wait(toolCount + " === 0", "hide task tabs");
    assert.equal(await js("document.querySelector('.fixed-workbench-tab').offsetWidth"), 0);
    await js("document.querySelector('[data-destination=overview]').click()");
    await wait(toolsVisible, 'restore task tools');
    assert.deepEqual(errors, []);
    await js("document.querySelector('[data-workbench-panel=runConfig]').click();document.querySelector('[data-workbench-panel=runConfig]').click()");
    await wait("!!document.querySelector('.dv-active-tab[data-tab-panel-id=runConfig]')", 'selected config');
    await win.loadFile(renderer);
    await wait(toolsVisible, 'restore tool tabs after reload');
    await wait("!!document.querySelector('.dv-active-tab[data-tab-panel-id=runConfig]')", 'restore config tab');
    assert.deepEqual(errors, []);
    console.log('Task tools and atlas layout passed');
    return;
  }
  await wait("document.querySelector('.python-workspace [data-act=new]:enabled')?.offsetWidth > 0", 'editor');
  await js("document.querySelector('[data-python-command=new]').click()");
  await js("const nameInput=document.querySelector('.py-create input');nameInput.value='示例';nameInput.form.requestSubmit()");
  await wait("document.querySelector('.py-params input')?.value === '1'", 'new');
  fs.writeFileSync(path.join(root,'01.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAH0lEQVQYGZXBAQEAAABAIP6ftkHJJJNMMskkk0wyyRQKVgAKPTDDMAAAAABJRU5ErkJggg==','base64'));
  await js("document.querySelector('.py-params input').value='3';document.querySelector('.py-actions [data-act=replay]').click()");
  const trace = "document.querySelector('#runtime-log-frame').contentDocument?.querySelector('.py-trace')?.textContent";
  await wait(`/回放完成 +3/.test(${trace})`, 'replay');
  assert.ok(!fs.existsSync(path.join(root, 'workflows')));
  assert.ok(!fs.existsSync(path.join(root, 'plugins')));
  assert.ok(await js("document.querySelector('.py-source .cm-editor').clientHeight > 200"));
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  assert.ok(await js("document.elementFromPoint(90,150)?.closest('.py-source') !== null"), 'editor is covered');
  if (process.env.WORKBENCH_SCREENSHOT) fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT,(await page.capturePage()).toPNG());
  for (const name of ['runWorkflow', 'saveWorkflow', 'openWorkflow', 'getAiSettings', 'stopWorkflow']) {
    assert.equal(await js('typeof window.onmyoji.' + name), 'undefined', name);
  }
  for (const name of ['runScript', 'saveScript', 'stopScripts', 'stopScriptInstance']) {
    assert.equal(await js('typeof window.onmyoji.' + name), 'function', name);
  }
  assert.equal(await js("document.querySelectorAll('iframe[src*=canvas], #module-palette, [data-editor-command]').length"), 0);
  await wait("document.querySelectorAll('.py-devices input').length === 2", 'discovery');
  const source = scripts.read('示例.py');
  const reload = async () => {
    await win.loadFile(renderer);
    await wait("document.querySelector('.python-workspace [data-act=new]:enabled')?.offsetWidth > 0", 'reopen');
  };
  await js("document.querySelector('.cm-content').focus();document.execCommand('insertText', false, '# local draft')");
  await wait("document.querySelector('.cm-content').innerText.includes('local draft')", 'edit');
  await reload();
  await wait(`${trace}?.includes('已恢复本地草稿')`, 'restore');
  assert.equal(scripts.read('示例.py').hash, source.hash);
  const updated = scripts.save('示例.py', '# on disk\n' + source.source, source.hash);
  await reload();
  await wait(`${trace}?.includes('冲突')`, 'conflict');
  assert.ok(await js("document.querySelector('[data-act=save]').disabled && document.querySelector('[data-act=replay]').disabled"));
  assert.ok(await js("document.querySelector('.cm-content').innerText.includes('local draft')"));
  assert.equal(scripts.read('示例.py').hash, updated.hash);
  await js("window.confirm=()=>true;document.querySelector('[data-act=reload]').click()");
  await wait("document.querySelector('.cm-content').innerText.includes('on disk') && document.querySelector('[data-act=save]:enabled') !== null", 'discard');
  await js("document.querySelector('[data-app-command=settings]').click()");
  await wait("document.querySelector('#module-settings')?.offsetWidth > 0", 'settings');
  await js("document.querySelector('[data-app-command=overview]').click()");
  await js("document.querySelector('[data-workbench-panel=runtime]').click()");
  await wait("document.querySelector('#module-runtime')?.offsetWidth > 0", 'runtime panel');
  assert.deepEqual(errors, []);
  console.log('Python startup, replay, draft recovery, conflict, settings and runtime passed');
}).catch(e=>{console.error(e.message, errors.slice(0,4));process.exitCode=1;})
  .finally(()=>{fs.rmSync(root,{recursive:true,force:true});app.exit(process.exitCode||0);});
