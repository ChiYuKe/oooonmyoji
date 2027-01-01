// Run after npm run build. No project scripts or emulators are accessed.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = process.env.WORKBENCH_TEST_RENDERER || path.resolve(__dirname, '../dist/renderer');
const file = path.join(dir, 'test-python-' + process.pid + '.html');
app.whenReady().then(async () => {
  setTimeout(() => { console.error('Python workbench smoke timeout'); app.exit(1); }, 45000).unref();
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.vite/manifest.json'), 'utf8'));
  const scripts = manifest['features/overview/scripts.ts'];
  assert.ok(scripts, 'Build the renderer first');
  const js = path.basename(scripts.file);
  const links = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/<link rel="stylesheet"[^>]+>|<meta http-equiv="Content-Security-Policy"[^>]+>/g);
  for (const name of new Set(Object.values(manifest).flatMap(chunk => chunk.css || []))) {
    if (scripts.css?.includes(name) || fs.readFileSync(path.join(dir, name), 'utf8').includes('.python-workspace[hidden]')) {
      links.push('<link rel="stylesheet" href="./' + name + '">');
    }
  }
  const template = fs.readFileSync(path.resolve(__dirname, '../src/renderer/features/overview/template.html'), 'utf8');
  fs.writeFileSync(file, '<meta charset="utf-8">' + links.join('') + template + '<iframe id="runtime-log-frame" src="./runtime-log/index.html"></iframe>');
  const win = new BrowserWindow({ show: false, width: 980, height: 680, webPreferences: { partition: 'test-python', backgroundThrottling: false } });
  await win.loadFile(file);
  const run = code => win.webContents.executeJavaScript(code);
  const result = await run(`(async () => {
    const { mountScripts } = await import('./assets/${js}');
    const panel = document.querySelector('.python-workspace');
    panel.parentElement.classList.add('python-active');
    panel.parentElement.style.height = '100vh';
    const get = s => panel.querySelector(s);
    const action = name => get('[data-act=' + name + ']').click();
    const tick = () => new Promise(resolve => setTimeout(resolve, 80));
    let saved, calls = 0;
    window.editSavedPython = (from, to) => {
      if (!saved.source.includes(from)) throw Error('待修改的 Python 片段不存在：' + from);
      saved.source = saved.source.replace(from, to);
    };
    const settings = new Map();
    const interval = window.setInterval;
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 2000) { window.testSchedule = fn; return 0; }
      return interval(fn, ms, ...args);
    };
    window.testTaps = [];
    const meta = { name: '离线测试.py', defaults: { 次数: 3 }, hash: 'v1' };
    window.externalSave = version => {
      meta.hash = version;
      meta.defaults = { 次数: 3, 新参数: version };
    };
    mountScripts(panel, {
      onRuntimeState(cb) { window.testState = cb; }, onRunEvent(cb) { window.testStep = cb; },
      async listInstances() { return [{id:'mock-1'}, {id:'mock-2'}]; },
      async runScript(request) { window.testLaunch = request; window.launchCount = (window.launchCount || 0)+1; },
      async stopScriptInstance(id) { (window.stopped ??= []).push(id); },
      readLayout(key) { return settings.get(key) ?? null; },
      writeLayout(key, value) { settings.set(key, value); },
      async tapStep(...args) { window.testTaps.push(args); },
      async captureRoi() { return (await this.readAssetData())[0]; },
      async checkTemplate() { return { width:960, height:540, matches:[{ x:10,y:20,width:80,height:40,confidence:.92 }] }; },
      async scriptWorkspace() { return {scripts:[meta, ...(saved && saved.name !== meta.name ? [saved] : [])], api:{Game:{}, properties:{}}}; },
      async readScript(name) { return saved?.name === name ? saved : { ...meta, source: 'def run(game, 次数=3):\\n    pass\\n    return 次数' }; },
      async readAssetData() {
        const canvas = document.createElement('canvas');
        canvas.width = 120; canvas.height = 42;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#e5bf78'; ctx.fillRect(0,0,120,42);
        ctx.fillStyle = '#3a2819'; ctx.font = 'bold 22px sans-serif'; ctx.fillText('挑战',38,29);
        return [{dataUrl:canvas.toDataURL()}];
      },
      async inspectScript() { return ++calls === 1 ? { error: '检查定位', line: 2 } : meta; },
      async saveScript(name, source, hash) { window.testSource=source; return saved = { name, source, hash, defaults: { 轮数: 1 } }; },
      async replayScript() { return { steps: [], taps: [], elapsed: 1, output: 3 }; }
    }, () => [{id:'mock-1'}, {id:'mock-2'}], device => '测试实例 ' + device.id, 'test', async () => {});
    await tick();
    if (!get('.sb-catalog [aria-pressed=true]') || get('.py-node') || !get('.py-source').hidden) throw Error('默认应显示运行任务');
    for (const name of ['visual','code','new','save','copy','check','replay','reload']) {
      if (get('[data-act=' + name + ']').offsetWidth) throw Error('运行模式显示了编辑工具 ' + name);
    }
    get('.py-params input').value = '17';
    get('.py-params input').dispatchEvent(new Event('input'));
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail: 'reload' })); await tick();
    if (get('.py-window:popover-open')) throw Error('菜单重新载入不应弹出编辑器');
    if (get('.py-params input').value !== '17') throw Error('重新加载丢失运行参数');
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail: 'new' }));
    if (!get('.py-create-dialog:modal') || get('.py-window:popover-open') ||
        document.activeElement !== get('.py-create input')) throw Error('新建应直接聚焦名称，保持编辑器关闭');
    get('.py-create button[type=button]').click();
    if (get('.py-create-dialog[open], .py-window:popover-open')) throw Error('取消新建应返回任务列表');
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail: 'edit' }));
    if (!get('.py-window:popover-open .py-source') || !get('.py-home .sb-catalog').offsetWidth) throw Error('Missing editor window or task list');
    action('code');
    const marker = folded => [...panel.querySelectorAll('.py-fold-marker')].find(el =>
      el.dataset.folded === String(folded) && getComputedStyle(el).visibility === 'visible');
    for (let i = 0; i < 25 && !marker(false); i++) await tick();
    const arrow = marker(false);
    if (!arrow?.querySelector('svg')?.getBoundingClientRect().width) throw Error('Missing fold arrow');
    arrow.removeAttribute('title');
    arrow.click(); await tick();
    if (!get('.cm-foldPlaceholder') || !marker(true)) throw Error('Fold failed');
    marker(true).click(); await tick();
    if (get('.cm-foldPlaceholder')) throw Error('Unfold failed');
    action('visual');
    action('maximize');
    if (get('.py-window').offsetWidth !== innerWidth) throw Error('Maximize failed');
    action('maximize');
    if (get('.py-window').offsetWidth >= innerWidth) throw Error('Restore failed');
    action('close-editor');
    if (get('.py-window:popover-open')) throw Error('Editor did not close');
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail: 'edit' }));
    if (!get('.py-source').hidden || !get('.py-node .sb-name')) throw Error('编辑模式应显示手写脚本步骤');
    const fold = get('.py-fold');
    const child = get('.py-node .sb-list .py-line');
    if (!get('.py-node .tok-keyword') || child.offsetLeft !== get('.py-line').offsetLeft) throw Error('步骤高亮或行号对齐错误');
    fold.click();
    if (child.offsetWidth || !get('.py-count').offsetWidth) throw Error('折叠未显示子步骤数');
    fold.click();
    if (!child.offsetWidth || get('.py-count').offsetWidth) throw Error('展开未恢复步骤');
    action('close-editor');
    if (!get('.sb-catalog') || get('.py-node')) throw Error('未返回运行模式');
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail: 'edit' }));
    if (get('.py-params input').value !== '17') throw Error('切换模式重置了运行参数');
    get('.py-params input').value = '3';
    get('.py-params input').dispatchEvent(new Event('input'));
    action('check');
    await tick();
    const log = document.querySelector('#runtime-log-frame').contentDocument;
    if (get('.py-trace') || !log.querySelector('#trace-view:not(.hidden) button.py-entry')) throw Error('检查定位未显示在右侧执行记录');
    log.querySelector('button.py-entry').click();
    if (!get('.py-source').hidden) throw Error('检查定位应找到步骤');
    get('.py-node .sb-list .py-line').click();
    document.execCommand('insertText', false, '    # 备注');
    await tick();
    action('save');
    await tick();
    action('replay');
    await tick();
    const replay = log.querySelector('.py-trace').innerText;
    log.querySelector('#btn-clear').click();
    if (log.querySelector('.py-trace').childElementCount) throw Error('执行记录未清空');
    return [get('.py-params input').value, saved?.source, replay,
      get('.cm-editor').clientHeight, document.querySelectorAll('.overview-toolbar').length];
  })()`);
  assert.equal(result[0], '3');
  assert.match(result[1], /\n    # 备注/);
  assert.match(result[2], /回放完成/);
  assert.ok(result[3] > 200);
  assert.equal(result[4], 0);
  await run(`(async () => {
    const get = s => document.querySelector('.python-workspace ' + s);
    const action = name => get('[data-act=' + name + ']').click();
    const tick = () => new Promise(resolve => setTimeout(resolve, 80));
    action('visual');
    get('.py-node .sb-name').click();
    const input = get('.py-block-edit input');
    if (input.value !== '3') throw Error('未识别默认值');
    input.value = '7'; get('.py-block-edit form').requestSubmit(); await tick();
    if (get('.py-block-edit[open]')) throw Error(get('.py-block-edit output').textContent);
    get('.py-tree-top button[title="撤销"]').click();
    if (!get('.py-node small').textContent.includes('次数=3')) throw Error('撤销失败');
    get('.py-tree-top button[title="重做"]').click();
    action('code'); action('visual'); action('save'); await tick();
    if (window.testSource !== 'def run(game, 次数=7):\\n    # 备注    pass\\n    return 次数') throw Error('手写源码往返不一致: '+window.testSource);
  })()`);
  await run(`(async () => {
    const get = s => document.querySelector('.python-workspace ' + s);
    const action = name => get('[data-act=' + name + ']').click();
    const tick = () => new Promise(resolve => setTimeout(resolve, 80));
    function reloadFixture() {
      const original = window.confirm;
      window.confirm = message => message === '放弃当前草稿并从磁盘重新载入？';
      try { action('reload'); } finally { window.confirm = original; }
    }
    action('new');
    get('form input').value = '步骤测试';
    get('form select[aria-label="新建方式"]').value = 'click';
    get('form').requestSubmit();
    await tick();
    if (!get('.sb-fields') || get('.sb-board').hidden) throw Error('新建没有切换到步骤');
    const target = get('.sb-wide input');
    target.value = 'assets/templates/挑战.png';
    target.dispatchEvent(new Event('input'));
    get('.sb-card button[title="复制"]').click();
    get('.sb-top button[title="撤销"]').click();
    action('save'); await tick();
    reloadFixture(); await tick();
    if (get('.sb-wide input')?.value !== target.value || document.querySelectorAll('.sb-card').length !== 2) throw Error('步骤未保存');
    const randomValues = () => Array.from(panelRandom().querySelectorAll('input'), input => input.valueAsNumber);
    function panelRandom() { return get('.sb-random[open]'); }
    if (randomValues().join() !== '8,0.2,0.6') throw Error('随机化默认值错误');
    window.editSavedPython('random_offset=8, random_interval=(0.2, 0.6)', 'random_offset=4, random_interval=(0.01, 0.01)');
    reloadFixture(); await tick();
    if (randomValues().join() !== '4,0.01,0.01') throw Error('手改点击随机化未还原');
    get('.sb-top button[title="单步调试"]').click();
    document.querySelector('.sb-debug[open] [data-next]').click(); await tick();
    if (!document.querySelector('.sb-debug[open] output').textContent.includes('等待 0.010 秒')) throw Error('未模拟点击前等待');
    document.querySelector('.sb-debug[open] [data-end]').click(); await tick();
    panelRandom().querySelector('button').click();
    if (randomValues().join() !== '0,0,0') throw Error('关闭随机化失败');
    action('save'); await tick();
    window.editSavedPython('game.sleep(1)', 'game.sleep(2.75)');
    reloadFixture(); await tick();
    get('[data-kind=sleep] .sb-name').click();
    const seconds = get('[data-kind=sleep] .sb-fields input');
    if (seconds.value !== '2.75') throw Error('手改 Python 等待参数没有同步到步骤');
    seconds.value = '1.5'; seconds.dispatchEvent(new Event('input'));
    action('save'); await tick();
    if (!window.testSource.includes('game.sleep(1.5)')) throw Error('等待参数没有写回 Python');
    action('code');
    if (!get('.cm-content').textContent.includes('game.click')) throw Error('未生成识图动作');
    action('visual');
    if (get('.sb-board').clientHeight < 180) throw Error('步骤区不可见');
    const query = selector => document.querySelector(selector);
    async function closeDialog(selector) {
      const b = query(selector);
      const closed = new Promise(resolve => b.closest('dialog').addEventListener('close', resolve, {once:true}));
      if (b.disabled) throw Error('动作不可用：'+selector);
      b.click();
      await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(Error('关闭对话框超时：'+selector)), 5000))]);
      await tick();
    }
    get('.sb-top button[title="单步调试"]').click();
    query('.sb-debug[open] [data-next]').click(); await tick();
    if (window.testTaps.length || !query('.sb-debug[open] output').textContent.includes('模拟点击 (100, 80)')) throw Error('模拟调试错误');
    await closeDialog('.sb-debug[open] [data-end]');
    get('.sb-top button[title="单步调试"]').click();
    query('.sb-debug[open] input').click(); query('.sb-debug[open] [data-next]').click(); await tick();
    if (JSON.stringify(window.testTaps)!==JSON.stringify([['mock-1',100,80]])) throw Error('单步实例或坐标错误: '+JSON.stringify(window.testTaps)+' '+query('.sb-debug[open] output').textContent+' '+query('.sb-debug[open] select').value);
    await closeDialog('.sb-debug[open] [data-end]');
    get('.sb-record').click(); await tick();
    const canvas = query('.step-record canvas');
    if (canvas.hidden || query('.step-record [data-live]').checked) throw Error('录制未就绪');
    const bounds = canvas.getBoundingClientRect();
    canvas.setPointerCapture = () => {};
    const point = {pointerId:1,isPrimary:true,button:0,clientX:bounds.left+bounds.width/2,clientY:bounds.top+bounds.height/2};
    for (const type of ['pointerdown','pointerup']) canvas.dispatchEvent(new PointerEvent(type,point));
    await closeDialog('.step-record [data-append]');
    if (window.testTaps.length!==1 || !get('.sb-card[data-kind=tap]')) throw Error('录制追加错误');
    get('.sb-top button[title="撤销"]').click();
    if (get('.sb-card[data-kind=tap]')) throw Error('录制未整组撤销');
    action('new'); get('form input').value='组队示例'; get('form select[aria-label="新建方式"]').value='team'; get('form').requestSubmit();
    await tick();
    if (document.querySelectorAll('.sb-card[data-kind=instance]').length !== 2 || !get('.sb-board').textContent.includes('点击准备')) throw Error('组队分工未加载');
    get('.py-devices label:nth-child(2) input').click();
    get('.sb-card:nth-child(2) .sb-add > button').click();
    get('.sb-card:nth-child(2) .sb-add button[title="录制到这里"]').click(); await tick();
    if (query('.step-record [data-source]').textContent !== 'mock-2') throw Error('队员分组录制错误');
    await closeDialog('.step-record [data-cancel]');
    get('.sb-card:nth-child(2) .sb-add > button').click();
    if (get('.sb-card[data-kind=instance] button[title="等待所有实例"]')) throw Error('分支不应提供同步点');
    action('new'); get('form input').value='滑动查找'; get('form').requestSubmit(); await tick();
    const add = (title, parent = '.sb-board') => {
      const root = get(parent + ' > .sb-list > .sb-add');
      root.querySelector('button').click();
      root.querySelector('button[title="'+title+'"]').click();
    };
    const setText = value => {
      const input = get('.sb-fields .sb-wide input'); input.value = value; input.dispatchEvent(new Event('input'));
    };
    add('动作组合'); setText('翻页并选择');
    const group = '.sb-card[data-kind=group]';
    add('滑动', group);
    get('.sb-fields button[title="截图画路线"]').click(); await tick();
    const route = query('.step-capture canvas');
    const box = route.getBoundingClientRect(); route.setPointerCapture = () => {};
    for (const type of ['pointerdown','pointerup']) route.dispatchEvent(new PointerEvent(type,{...point,
      clientX:box.left+box.width*(type==='pointerdown'?.75:.25),clientY:box.top+box.height/2}));
    await closeDialog('.step-capture [data-confirm]');
    if (get('.sb-fields input').value !== '1440') throw Error('截图画路线起点错误');
    add('文字点击', group); setText('挑战');
    get(group+' .sb-name').click(); get('button[title="存入组合库"]').click();
    get(group+' button[title^="删除步骤"]').click();
    add('翻页并选择'); add('等待所有实例');
    action('save'); await tick(); reloadFixture(); await tick();
    if (!get(group+' [data-kind=ocr]') || !get('[data-kind=sync]') || window.testTaps.length!==1) throw Error('组合保存错误');
    action('new'); get('form input').value='挑战计数'; get('form').requestSubmit(); await tick();
    add('数值增减'); add('条件判断');
    add('文字点击','.sb-card[data-kind=compare]'); setText('挑战');
    const retry = get('.sb-fields details:not(.sb-random) input'); retry.value='2'; retry.dispatchEvent(new Event('input'));
    action('save'); await tick(); reloadFixture(); await tick();
    if (!window.testSource.includes('except ScreenTimeout')) throw Error('识别重试未生成');
    document.querySelector('.python-workspace').dispatchEvent(new CustomEvent('studio-python-command', { detail: 'schedule' }));
    if (!query('.sb-plans').open) throw Error('调度面板不可用');
    const confirm = window.confirm; window.confirm = () => true;
    query('.sb-plans form').requestSubmit(); window.confirm = confirm;
    if (!query('.sb-plan-list section')) throw Error(query('.sb-plans output').textContent);
    query('.sb-plan-list section button').click();
    query('.sb-plan-list section button:last-child').click();
    await closeDialog('.sb-plans [data-close]');
    if (window.testLaunch) throw Error('计划提前启动');
    action('schedule'); window.confirm = () => true;
    query('.sb-plans form').requestSubmit(); window.confirm = confirm;
    const due = new Date(query('.sb-plans input').value).getTime();
    await closeDialog('.sb-plans [data-close]');
    const clock = Date.now; Date.now = () => due + 1000;
    window.testSchedule(); await tick(); window.testSchedule(); await tick(); Date.now = clock;
    if (window.launchCount !== 1 || window.testLaunch.name !== '挑战计数.py') throw Error('单次计划未恰好执行一次');
    const line = window.testSource.split('\\n').findIndex(s => s.includes('with game.step("1. 文字点击')) + 1;
    const script = '挑战计数.py';
    window.firstRun = {id:'a',script,instance:'mock-2',status:'running',label:'吃鱼'};
    window.testState({script,state:'running',sessionState:'running',label:'模拟运行',sources:[window.firstRun]});
    const stepBoard = get('.sb-board');
    stepBoard.scrollTop = stepBoard.scrollHeight;
    const manualPosition = stepBoard.scrollTop;
    if (!manualPosition) throw Error('步骤列表没有可滚动空间');
    window.testStep({script,instance_id:'mock-2',step:{status:'running',name:'文字点击',source:{file:'scripts/'+script,line}}});
    if (stepBoard.scrollTop !== manualPosition) throw Error('运行高亮改变了手动滚动位置');
    if (!get('[data-kind=ocr][data-progress=running]')) throw Error('嵌套高亮错误');
    if (get('.sb-board').closest('[inert]') || get('.py-file select').disabled) throw Error('运行中不能编辑步骤或切换脚本');
    for (const name of ['code','visual','save','copy','new','reload','check']) {
      if (get('[data-act='+name+']').disabled) throw Error('运行时编辑操作被锁定：'+name);
    }
    get('.sb-board').scrollTop=0;
    await tick();
  })()`);
  if (process.env.WORKBENCH_SCREENSHOT) {
    win.webContents.invalidate();
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    fs.writeFileSync(process.env.WORKBENCH_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  }
  await run(`(async () => {
    const get = s => document.querySelector('.python-workspace ' + s);
    const tick = () => new Promise(resolve => setTimeout(resolve, 80));
    get('[data-act=close-editor]').click();
    if (get('.sb-board').inert || get('.py-runtime').inert || get('.py-file select').disabled) throw Error('运行模式被锁定');
    document.querySelector('.python-workspace').dispatchEvent(new CustomEvent('studio-python-command', {detail:'edit'}));
    get('[data-act=code]').click(); await tick();
    const content = get('.py-source .cm-content');
    if (!content.getClientRects().length || content.closest('[inert]')) throw Error('无法重新打开正在运行的脚本');
    content.focus();
    document.execCommand('insertText', false, ' ');
    await tick();
    if (!get('.py-status').textContent.includes('未保存')) throw Error('运行时未记录编辑');
    const before = window.testSource;
    get('[data-act=save]').click(); await tick();
    if (window.testSource === before || window.launchCount !== 1 || window.stopped?.length) throw Error('运行时保存失败或干扰了实例');
    get('[data-act=close-editor]').click(); await tick();
    get('.sb-catalog [aria-pressed=false]').click(); await tick();
    if (!get('[data-act=stop]').disabled || !get('.py-occupied').textContent.includes('挑战计数')) throw Error('切换任务后停止目标错误');
    const free = get('.py-devices input');
    if (free.checked) free.click();
    if (!get('[data-act=run]').disabled) throw Error('空选择仍可运行');
    get('.py-devices input').click();
    get('.py-params input').value = '23';
    window.externalSave('v2');
    window.dispatchEvent(new Event('focus')); await tick();
    if (get('.py-params [name=新参数]')?.value !== 'v2') throw Error('窗口激活后没有重载外部修改');
    window.externalSave('v3');
    get('[data-act=run]').click(); await tick();
    if (window.testLaunch.hash !== 'v3' || window.testLaunch.inputs.新参数 !== 'v3' || window.testLaunch.inputs.次数 !== 23)
      throw Error('运行前没有同步版本或保留参数 ' + JSON.stringify(window.testLaunch));
    if (window.launchCount !== 2 || window.testLaunch.name !== '离线测试.py' || window.testLaunch.instances.join() !== 'mock-1') throw Error('第二个任务未独立启动');
    const second = {id:'b',script:'离线测试.py',instance:'mock-1',status:'running',label:'扫地工'};
    window.testState({script:second.script,state:'running',label:'并行',sources:[window.firstRun,second]});
    if (get('.py-devices input') || !get('[data-act=run]').disabled) throw Error('忙碌实例仍可选择');
    get('[data-act=stop]').click();
    if (window.stopped.join() !== 'b') throw Error('停止影响了其他任务');
    window.testStep({type:'run_finished',script:second.script,log_source:'b'});
    if (!get('.py-devices input')?.checked || !get('[data-act=stop]').disabled || get('[data-act=run]').disabled) throw Error('结束实例未恢复勾选或无法再次运行');
    get('.py-occupied button').click();
    if (window.stopped.join() !== 'b,a') throw Error('单实例停止目标错误');
    get('.py-devices input').click();
    window.testState({state:'idle',label:'运行完成',sources:[]});
    if (get('.py-devices input').checked) throw Error('手动取消的勾选被恢复');
    window.externalSave('v4');
    for (let i = 0; i < 35 && get('.py-params [name=新参数]')?.value !== 'v4'; i++) await tick();
    if (get('.py-params [name=新参数]')?.value !== 'v4') throw Error('未自动发现磁盘更新');
    document.querySelector('.python-workspace').dispatchEvent(new CustomEvent('studio-python-command', {detail:'edit'}));
    get('[data-act=code]').click(); await tick();
    const source = get('.py-source .cm-content');
    source.focus();
    document.execCommand('insertText', false, '# 本地草稿');
    window.externalSave('v5');
    window.dispatchEvent(new Event('focus')); await tick();
    if (!source.textContent.includes('本地草稿') || get('.py-params [name=新参数]')?.value !== 'v4')
      throw Error('外部更新覆盖了本地草稿');
  })()`);
  await win.loadFile(file);
  await run(`(async () => {
    const { mountScripts } = await import('./assets/${js}');
    const panel = document.querySelector('.python-workspace');
    panel.parentElement.classList.add('python-active');
    panel.parentElement.style.height = '100vh';
    const get = s => panel.querySelector(s);
    const tick = () => new Promise(resolve => setTimeout(resolve, 100));
    const task = {name:'任务.py',hash:'a'.repeat(64),source:''};
    const helper = {name:'_party.py',hash:'b'.repeat(64),source:'def 队长(game):\\n    pass\\nclass 房间:\\n    def 邀请(self, 昵称: str): pass'};
    const waitFor = async predicate => {
      for (let i = 0; i < 60 && !predicate(); i++) await tick();
    };
    const studio = mountScripts(panel, {
      onRuntimeState() {}, onRunEvent() {}, readLayout() {}, writeLayout() {},
      async scriptWorkspace() { return {scripts:[task],modules:[helper.name],api:{
        Game:{frame:{signature:'frame() -> Frame',doc:'获取画面'}},
        Frame:{detect:{signature:'detect(name: str) -> bool',doc:'查找目标'}},properties:{}}}; },
      async readScript(name) { return name === task.name ? task : helper; },
      async inspectScript(name) { return { name }; },
    }, () => [], () => '', 'navigation', async () => {});
    await tick();
    panel.dispatchEvent(new CustomEvent('studio-python-command', { detail:'edit' }));
    get('[data-act=code]').click();
    await tick();
    const key = (key, shiftKey = false) => get('.cm-content').dispatchEvent(new KeyboardEvent('keydown', {key, shiftKey, bubbles:true, cancelable:true}));
    get('.cm-content').focus();
    document.execCommand('insertText', false, '队');
    await waitFor(() => get('.cm-completionLabel'));
    if (get('.cm-completionLabel')?.textContent !== '队长') throw Error('未自动提示中文函数');
    key('Escape');
    get('.py-navigation button:nth-child(2)').click();
    await waitFor(() => get('.cm-completionLabel'));
    if (get('.cm-completionLabel')?.textContent !== '队长') throw Error('缺少中文自动导入候选：' + get('.cm-completionLabel')?.textContent);
    key('Tab'); await tick();
    if (!get('.cm-content').textContent.includes('from scripts._party import 队长')) throw Error('未插入导入语句');
    key('F12'); await waitFor(() => get('.cm-content').textContent.includes('def 队长'));
    if (!get('.cm-content').textContent.includes('def 队长')) throw Error('跨文件定义跳转失败');
    key('F12', true); await waitFor(() => get('.py-locations button'));
    if (panel.querySelectorAll('.py-locations button').length !== 2) throw Error('未找到草稿中的导入与调用：' + get('.py-locations').textContent);
    get('.py-navigation button').click(); await tick();
    if (!get('.cm-content').textContent.includes('from scripts._party import 队长')) throw Error('返回时草稿丢失');
    document.execCommand('insertText', false, '\\nfrom scripts._party import 房间\\n大厅 = 房间()\\n大厅.');
    await waitFor(() => get('.cm-completionLabel'));
    if (![...panel.querySelectorAll('.cm-completionLabel')].some(n => n.textContent === '邀请')) throw Error('未能推断跨文件实例方法');
    key('Escape');
    document.execCommand('insertText', false, '邀请(');
    await waitFor(() => get('.py-signature:not([hidden])'));
    if (!get('.py-signature').textContent.includes('昵称')) throw Error('缺少方法参数提示');
    key('ArrowLeft');
    get('.py-navigation button:nth-child(4)').click();
    await waitFor(() => get('.py-locations mark'));
    if (get('.py-locations mark')?.textContent !== '邀请' || !get('.cm-content').textContent.includes('大厅')) throw Error('定义预览未保持当前位置');
    key('Escape');
    key('End');
    document.execCommand('insertText', false, ')\\nfrom autoflow import Game\\ndef run(game: Game):\\n    frame = game.frame()\\n    frame.');
    await waitFor(() => get('.cm-completionLabel'));
    if (![...panel.querySelectorAll('.cm-completionLabel')].some(n => n.textContent === 'detect')) throw Error('SDK 返回类型未参与补全');
    key('Escape');
    window.editorMenuTest = { get, tick, waitFor, key, studio };
  })()`);
  const editorPoint = () => run(`(() => {
    const line = [...document.querySelectorAll('.py-source .cm-line')].find(node => node.textContent === '队长');
    const range = document.createRange();
    range.selectNodeContents(line);
    const r = range.getBoundingClientRect();
    return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
  })()`);
  const rightClick = async () => {
    const point = await editorPoint();
    for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({type, button:'right', clickCount:1, ...point});
  };
  await rightClick();
  await run(`(async () => {
    const {get, tick, waitFor, key} = window.editorMenuTest;
    const menu = () => document.querySelector('.py-editor-menu:popover-open');
    const command = label => [...menu().querySelectorAll('button')].find(b => b.textContent.startsWith(label));
    await waitFor(menu);
    if (!menu()) throw Error('鼠标右键未弹出源码菜单');
    const rect = menu().getBoundingClientRect();
    if (rect.right > innerWidth || rect.bottom > innerHeight || !menu().contains(document.elementFromPoint(rect.left + 12, rect.top + 12))) throw Error('源码菜单被编辑窗口遮挡或越界');
    command('预览定义').click();
    await waitFor(() => get('.py-locations mark'));
    if (get('.py-locations mark')?.textContent !== '队长') throw Error('未按鼠标右键位置预览定义');
    key('F10', true);
    if (!menu()) throw Error('Shift+F10 未打开菜单');
    command('转到定义').click();
    await waitFor(() => get('.cm-content').textContent.includes('def 队长'));
    if (!get('.cm-content').textContent.includes('def 队长')) throw Error('右键转到定义失败');
    key('ContextMenu');
    command('查找所有引用').click();
    await waitFor(() => get('.py-locations button'));
    if (document.querySelectorAll('.py-locations button').length !== 2) throw Error('右键查找引用失败');
    key('F10', true);
    command('返回').click(); await tick();
    key('F10', true);
    command('全选').click(); await tick();
    if (!getSelection().toString().includes('大厅')) throw Error('菜单全选失败');
    window.testEditorMenu = menu;
  })()`);
  await rightClick();
  await run(`(async () => {
    const {waitFor, get, studio, tick, key} = window.editorMenuTest;
    await waitFor(window.testEditorMenu);
    if (!window.testEditorMenu()) throw Error('选区内右键未弹出菜单');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
    if (window.testEditorMenu() || !get('.py-window:popover-open') || !getSelection().toString().includes('大厅')) throw Error('右键或 Esc 丢失原有选区或关闭了编辑窗');
    key('ArrowLeft');
    studio.setWriting(true);
    await tick();
    if (!get('.py-inline .cm-content')?.offsetWidth) throw Error('未进入内嵌编辑布局');
  })()`);
  await rightClick();
  await run(`(async () => {
    const {waitFor, get, tick} = window.editorMenuTest;
    await waitFor(window.testEditorMenu);
    const menu = window.testEditorMenu();
    if (!menu) throw Error('内嵌编辑器未显示右键菜单');
    const rect = menu.getBoundingClientRect();
    if (!menu.contains(document.elementFromPoint(rect.right - 10, rect.bottom - 10))) throw Error('内嵌菜单被遮挡');
    const command = label => [...window.testEditorMenu().querySelectorAll('button')].find(b => b.textContent.startsWith(label));
    command('切换行注释').click(); await tick();
    if (!get('.cm-content').textContent.includes('# 队长')) throw Error('右键行注释错误');
    window.editorMenuTest.key('F10', true);
    command('撤销').click(); await tick();
    if (get('.cm-content').textContent.includes('# 队长')) throw Error('右键撤销失败');
  })()`);
  console.log('Python workbench smoke passed');
}).catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { fs.rmSync(file, { force: true }); app.exit(process.exitCode || 0); });
