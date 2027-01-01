import { scriptExplorer } from './script-explorer';
import { editorWindow } from './editor-window';
import { isHelperModule, newScriptName } from '../../../shared/scriptNames';
import { ArrowRight, Check, createElement, Search } from 'lucide';
import { scriptIcon } from './script-icons';
import type { LocalScript, MoveContentResult, StudioApi, RuntimeInstance, RuntimeStateEvent, ScriptDocument } from '../../../shared/contracts';
import { scriptEditor } from './script-editor';
import { createScriptDrafts } from './script-drafts';
import { reconcileScriptMove } from './script-move';
import { makeStep, stepBoard } from './step-board';
import { teamExample } from './step-presets';
import { compileSteps, parseSteps, validateSteps } from './step-model';
import { recoverSteps } from './recover-steps';
import { pythonBoard } from './python-board';
import { mountSchedule } from './task-schedule';
import { mountScriptBrowser, type ScriptActions } from './script-browser';
import './scripts.css';

const moduleStarter = '"""供任务脚本导入的公共函数。"""\n\ndef 示例函数(game):\n    pass\n';
const starter = `from autoflow import Game, multi_instance


@multi_instance(independent=False)
def run(game: Game, 轮数: int = 1):
    for i in range(轮数):
        with game.step(f"第 {i + 1} 轮"):
            game.check()
    return 轮数
`;

export function mountScripts(panel: HTMLElement, api: StudioApi, devices: () => RuntimeInstance[],
  label: (device: RuntimeInstance) => string, root: string, discover: () => Promise<void>, reveal = () => {}, revealLog = () => {}, setEditing?: (editing: boolean) => void) {
  panel.innerHTML = `
    <aside class="py-explorer" aria-label="脚本目录">
      <header>资源管理器</header>
      <nav aria-label="脚本文件"></nav>
    </aside>
    <div class="py-splitter" role="separator" aria-orientation="vertical" aria-label="调整脚本目录宽度"></div>
    <dialog class="py-create-dialog" aria-label="脚本文件">
      <form class="py-create">
        <h2>新建脚本</h2>
        <div class="create-folder"></div>
        <label><span>任务名称</span> <input required placeholder="例如：每日挑战" aria-label="文件名"></label>
        <label>文件类型<select aria-label="文件类型"><option value="task">任务脚本</option><option value="module">功能模块</option></select></label>
        <label class="create-template">脚本模板<select aria-label="新建方式"><option value="blank">空白步骤</option><option value="counter">入门练习 · 计数与判断（不点击）</option><option value="click">识图点击后等待</option><option value="loop">循环判断图片</option><option value="team">已组队 · 队长挑战与队员准备</option><option value="python">Python 代码</option></select></label>
        <span class="module-hint" hidden>自动添加 _ 前缀，仅供导入</span>
        <div role="alert"></div>
        <div class="create-buttons"><button type="button">取消</button><button type="submit">创建脚本</button></div>
      </form>
    </dialog>
    <div class="py-window python-workspace" popover="manual" role="dialog" aria-label="编辑脚本">
      <div class="py-caption">
        <strong>脚本编辑器</strong>
        <label class="py-file"><select aria-label="选择任务"></select></label>
        <button aria-label="最大化" title="最大化" data-act="maximize"></button>
        <button aria-label="关闭编辑窗口" title="关闭 (Esc)" data-act="close-editor"></button>
      </div>
      <header class="py-actions">
      <div class="py-views" role="group" aria-label="编辑视图">
        <button data-act="visual" aria-pressed="true">可视化</button><button data-act="code" aria-pressed="false" title="编辑 Python 源码">Python</button>
      </div>
      <button data-act="new">新建</button><button data-act="reload">重新载入</button>
      <button data-act="save" title="Ctrl + S">保存</button><button data-act="copy">另存为</button>
      <button data-act="check" title="Ctrl + Enter">检查</button><button data-act="replay">截图回放</button>
    </header>
    <div class="py-body">
      <section class="sb-board" aria-label="任务步骤"></section>
      <section class="py-source" aria-label="源码" hidden></section>
    </div>
    </div>
    <div class="py-body py-home"><section class="sb-board" aria-label="运行任务"></section></div>
    <footer class="py-commands">
      <span class="py-status" role="status"></span>
      <span class="py-schedule"></span><button data-act="stop">停止</button><button data-act="run" class="py-primary">开始运行</button>
    </footer>`;
  const workspace = panel.querySelector<HTMLElement>('.py-window')!;
  const get = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(key)!;
  const commands = get('.py-commands');
  const button = (id: string) => (id === 'run' || id === 'stop' || id === 'schedule' ? commands : workspace).querySelector<HTMLButtonElement>(`[data-act="${id}"]`)!;
  button('run').append(createElement(ArrowRight));
  const select = get<HTMLSelectElement>('.py-file select');
  const dialog = get<HTMLDialogElement>('.py-create-dialog');
  const create = get<HTMLFormElement>('.py-create');
  const createError = get('.py-create [role=alert]');
  let createFolder = '';
  const filename = get<HTMLInputElement>('form input');
  const runtimeHost = document.querySelector<HTMLElement>('#module-run-config');
  const runtime = document.createElement('aside');
  runtime.className = 'py-runtime';
  runtime.innerHTML = `
    <h3>运行参数</h3><div class="py-params"></div>
    <p class="py-description"></p>
    <section class="py-targets"><h3>运行实例 <button type="button" data-act="devices">刷新</button></h3><div class="py-devices"></div>
    <p>按勾选顺序分配实例。运行与回放均会执行本地 Python 代码，请只使用可信文件。</p></section>`;
  if (runtimeHost) runtimeHost.replaceChildren(runtime);
  else get('.py-home').append(runtime);
  const params = runtime.querySelector<HTMLElement>('.py-params')!;
  const description = runtime.querySelector<HTMLElement>('.py-description')!;
  const devicesBox = runtime.querySelector<HTMLElement>('.py-devices')!;
  const targets = runtime.querySelector<HTMLElement>('.py-targets')!;
  const devicesButton = runtime.querySelector<HTMLButtonElement>('[data-act="devices"]')!;
  // Keep the entries and their editor callbacks alive across dock iframe reloads.
  const frame = document.querySelector<HTMLIFrameElement>('#runtime-log-frame')!;
  const trace = document.createElement('div');
  trace.className = 'py-trace';
  trace.setAttribute('role', 'log');
  function followTrace() {
    const view = trace.parentElement;
    if (view && view.ownerDocument.querySelector<HTMLInputElement>('#auto-scroll')?.checked) view.scrollTop = view.scrollHeight;
  }
  function attachTrace() {
    frame.contentDocument?.getElementById('trace-view')?.replaceChildren(trace);
    followTrace();
  }
  function showLogSteps(revealPanel = false) {
    if (revealPanel) revealLog();
    frame.contentWindow?.dispatchEvent(new Event('studio-show-steps'));
  }
  function showTrace(revealPanel = true) {
    if (revealPanel) revealLog();
    frame.contentWindow?.dispatchEvent(new Event('studio-show-trace'));
  }
  frame.addEventListener('load', attachTrace);
  attachTrace();
  const status = get('.py-status');
  // Keep selection order while occupied instances temporarily leave the runnable list.
  const selectedIds = new Set<string>();
  let ids: string[] = [];
  let doc: ScriptDocument | undefined;
  let busy = false;
  let active: NonNullable<RuntimeStateEvent['sources']> = [];
  const currentRuns = () => active.filter(source => source.script === doc?.name);
  let inspected = '';
  let fresh = true;
  let copy = false;
  let current: LocalScript | undefined;
  const editor = scriptEditor(get('.py-source'), changed, () => void perform(save), () => void perform(check), {
    current: () => doc?.name,
    names: () => list.map(item => item.name),
    async read(name) {
      const file = await api.readScript(name);
      return drafts.restore(file)?.source ?? file.source;
    },
    async open(name) {
      if (busy || !list.some(item => item.name === name)) return false;
      if (name === doc?.name) return true;
      if (doc && dirty() && !drafts.save(doc, editor.read())) return false;
      let opened = false;
      await perform(async () => {
        await load(name);
        mode(true);
        opened = true;
      });
      return opened && doc?.name === name;
    },
    readAssetData: paths => api.readAssetData(paths),
  });
  const tree = get('.py-explorer nav');
  const sidebar = get('.py-explorer');
  const splitter = get('.py-splitter');
  let dragOffset = 0;
  splitter.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    dragOffset = event.clientX - sidebar.getBoundingClientRect().width;
    splitter.setPointerCapture(event.pointerId);
  };
  splitter.onpointermove = event => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    sidebar.style.width = Math.max(0, event.clientX - dragOffset) + 'px';
  };
  splitter.ondblclick = () => sidebar.style.removeProperty('width');
  const board = get('.sb-board');
  const kind = get<HTMLSelectElement>('form select[aria-label="文件类型"]');
  const preset = get<HTMLSelectElement>('form select[aria-label="新建方式"]');
  function updateCreateType() {
    const helper = kind.value === 'module';
    get('.create-template').hidden = copy || helper;
    get('.py-create h2').textContent = copy ? '另存为' : helper ? '新建功能模块' : '新建脚本';
    get('.py-create [type=submit]').textContent = copy ? '保存副本' : helper ? '创建模块' : '创建脚本';
    get('.module-hint').hidden = !helper;
    get('form label span').textContent = helper ? '模块名称' : '任务名称';
    filename.placeholder = helper ? '例如：战斗工具' : '例如：每日挑战';
  }
  kind.onchange = updateCreateType;
  const locations = new Map<number,string>();
  const activeCards = new Map<string,HTMLElement>();
  function resetHighlights() {
    activeCards.clear();
    for (const card of board.querySelectorAll<HTMLElement>('[data-progress]')) {
      delete card.dataset.progress;
      card.querySelector(':scope > .sb-head > .sb-state')?.remove();
    }
  }
  function highlight(line:number, state:string, instance:string) {
    const path = locations.get(line);
    if (!path || board.hidden) return;
    const card = board.querySelector<HTMLElement>(`[data-step-index="${path}"]`);
    if (!card) return;
    const previous = activeCards.get(instance);
    if (state === 'running') activeCards.set(instance,card);
    else if (previous === card) activeCards.delete(instance);
    function paint(node:HTMLElement, fallback:string) {
      const names = [...activeCards].filter(([,c]) => c === node).map(([name]) => name.trim());
      const header = node.querySelector('.sb-head')!;
      const badge = header.querySelector('.sb-state') ?? document.createElement('span');
      badge.className = 'sb-state';
      node.dataset.progress = names.length ? 'running' : fallback;
      badge.textContent = names.length ? `执行中 ${names.join(' / ')}` : fallback === 'failed' ? '失败' : fallback === 'cancelled' ? '已停止' : '完成';
      header.append(badge);
    }
    if (previous && previous !== card) paint(previous,'succeeded');
    paint(card,state);
  }
  const showSteps = stepBoard(board, api, () => [...ids], steps => {
    locations.clear();
    editor.replace(compileSteps(steps, locations));
  }, message => log(message, 'error'), log, root);
  function currentSteps() {
    // The task compiler generates a run() entry and would overwrite module functions.
    if (isHelperModule(doc?.name)) return undefined;
    const source = editor.read();
    return parseSteps(source) ?? recoverSteps(source);
  }
  let editing = false;
  let writing = false;
  const home = get('.py-home .sb-board');
  function closeEditor() {
    switchMode(false);
    if (isHelperModule(doc?.name)) void perform(() => load(drafts.last() || undefined));
  }
  function openEditor() {
    if (busy) return false;
    if (writing) return true;
    if (editing) popup.open();
    else switchMode(true);
    return editing;
  }
  const popup = editorWindow(workspace, closeEditor);
  const viewKey = 'onmyoji-studio.script-editor-view';
  let preferCode = api.readLayout(viewKey) === 'code';
  function selectView(code: boolean) {
    preferCode = code;
    api.writeLayout(viewKey, code ? 'code' : 'visual');
    mode(code);
  }
  let taskFilter = '';
  function mode(code: boolean) {
    const helper = isHelperModule(doc?.name);
    code = editing && code;
    get('.py-views').hidden = !editing;
    select.hidden = !editing;
    for (const action of ['visual', 'code', 'new', 'reload', 'save', 'copy', 'check', 'replay']) {
      button(action).hidden = !editing;
    }
    board.setAttribute('aria-label', editing ? (helper ? '模块步骤' : '任务步骤') : '运行任务');
    board.hidden = code;
    get('.py-source').hidden = !code;
    button('visual').setAttribute('aria-pressed', String(!code));
    button('code').setAttribute('aria-pressed', String(code));
    locations.clear(); activeCards.clear();
    showTasks();
    if (!editing) { board.replaceChildren(); return; }
    if (code) return;
    const steps = currentSteps();
    if (steps) { compileSteps(steps, locations); return showSteps(steps); }
    if (doc) {
      board.scrollTop = 0;
      return pythonBoard(board, editor, locations, {
        helper,
        api, device: () => ids[0], jump: line => { mode(true); editor.jump(line); },
        async inspect(source) {
          if (!doc || busy) throw Error('请等待当前操作完成。');
          const file = doc;
          const result = await api.inspectScript(file.name, source);
          if (file !== doc || busy) throw Error('任务状态已更改，请重新打开步骤。');
          if (result.error) throw Error((result.line ? `第 ${result.line} 行：` : '') + result.error);
          return result;
        },
        applied: meta => renderArgs(meta, true), report: message => log(message, 'error'),
      });
    }
    board.textContent = '点击「新建」创建第一个脚本。';
  }
  function showTasks() {
    const list = runnableTasks();
    home.innerHTML = `<div class="sb-tasks">
      <header><div><strong>我的任务</strong> <small></small><p></p></div>
        <label class="sb-search"><input type="search" placeholder="搜索任务" aria-label="搜索任务"></label>
      </header>
      <div class="sb-catalog"></div><p class="sb-no-match" hidden>没有匹配的任务，请更换关键词。</p>
    </div>`;
    const search = get<HTMLInputElement>('.sb-search input');
    get('.sb-search').prepend(createElement(Search));
    get('.sb-search').hidden = !list.length;
    search.value = taskFilter;
    const catalog = get('.sb-catalog');
    get('.sb-tasks header p').textContent = list.length ? '选择任务，设置参数并勾选实例后点击「运行」。'
      : '暂无任务，可在内容浏览器中新建，或在「文件 → 新建脚本」创建。';
    for (const item of list) {
      const spec = scriptIcon(item.name);
      const tile = document.createElement('button');
      tile.dataset.kind = spec.kind;
      tile.dataset.tone = spec.tone;
      const filename = item.name.split(/[\\/]/).pop()!;
      tile.title = item.name;
      const name = document.createElement('strong'); name.textContent = filename.replace(/\.py$/, '');
      const hint = document.createElement('span');
      hint.textContent = item.error ? '需要检查' : item.description || filename;
      tile.setAttribute('aria-pressed', String(item.name === doc?.name));
      tile.append(createElement(spec.icon), name, hint, createElement(Check));
      tile.onclick = () => { if (item.name !== doc?.name) void perform(() => load(item.name)); };
      catalog.append(tile);
    }
    const filterTasks = () => {
      taskFilter = search.value;
      const query = taskFilter.trim().toLowerCase();
      let count = 0;
      for (const tile of catalog.querySelectorAll('button')) {
        tile.hidden = !tile.title.toLowerCase().includes(query) && !tile.textContent?.toLowerCase().includes(query);
        if (!tile.hidden) count++;
      }
      get('.sb-tasks header small').textContent = query ? `${count} / ${list.length}` : String(count);
      get('.sb-no-match').hidden = !list.length || count > 0;
    };
    search.oninput = filterTasks;
    filterTasks();
  }
  const drafts = createScriptDrafts(root, localStorage, message => log(message, 'error'));
  let conflict = false;
  const dirty = () => !!doc && editor.read() !== doc.source.replace(/\r\n?/g, '\n');

  let draftTimer: number | undefined;
  function changed() {
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(cacheDraft, 250);
    status.textContent = '未保存';
  }
  window.addEventListener('pagehide', cacheDraft);
  function cacheDraft() {
    window.clearTimeout(draftTimer);
    draftTimer = undefined;
    if (!doc) return;
    if (dirty()) drafts.save(doc, editor.read());
    else drafts.clear(doc.name);
    refresh();
  }

  function refresh() {
    const runs = currentRuns();
    // Workers use a source snapshot. Only lock the editor during document operations.
    const runLocked = editing && runs.length > 0;
    sidebar.inert = busy;
    browser?.lock(busy);
    for (const action of ['save', 'copy', 'check', 'replay', 'run']) button(action).disabled = busy || !doc;
    button('new').disabled = button('reload').disabled = select.disabled = busy;
    button('stop').disabled = busy || !runs.length;
    button('stop').textContent = runs.length > 1 ? `停止本任务 (${runs.length})` : '停止';
    button('stop').title = runs.map(source => source.label).join('、');
    button('run').disabled ||= runLocked || !ids.length || conflict;
    button('replay').disabled ||= runLocked || conflict;
    if (isHelperModule(doc?.name)) button('run').disabled = button('replay').disabled = true;
    button('save').disabled ||= conflict;
    const fileStatus = !doc ? '尚未打开脚本'
      : conflict ? '版本冲突' : dirty() ? '未保存' : inspected !== editor.read() ? '待检查' : current?.error ? '检查失败' : '已保存';
    status.textContent = busy ? '处理中…' : runs.length ? `${runs.length} 个实例运行中 · ${fileStatus}` : fileStatus;
    runtime.toggleAttribute('inert', busy || runLocked);
    targets.toggleAttribute('inert', busy || runLocked);
    get('.py-source').toggleAttribute('inert', busy || !doc);
    board.toggleAttribute('inert', busy);
    home.toggleAttribute('inert', busy || runLocked);

    button('close-editor').disabled = busy;
    create.toggleAttribute('inert', busy);
    button('code').disabled = busy || !doc;
    button('visual').disabled = busy;
    const target = document.querySelector<HTMLElement>('.menu-script-name');
    if (target) {
      target.textContent = doc?.name.split(/[\\/]/).pop() || '未选择脚本';
      target.title = doc?.name ?? '';
    }
    for (const entry of document.querySelectorAll<HTMLButtonElement>('[data-python-command]')) {
      const cmd = entry.dataset.pythonCommand!;
      entry.disabled = busy || (cmd === 'edit' || cmd === 'reload' ? !doc : !!button(cmd)?.disabled);
    }
  }

  async function perform(fn: () => Promise<unknown>) {
    if (busy) return;
    if (draftTimer !== undefined) cacheDraft();
    busy = true;
    refresh();
    try { await fn(); }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (dialog.open) createError.textContent = message;
      else log(message, 'error');
      if (fn === refreshCatalog || managing) {
        browser?.error(message);
        if (writing) explorer.notice(message);
      }
    }
    finally { busy = false; refresh(); }
  }

  function log(text: string, kind = '', line?: number, revealTrace = true) {
    const row = document.createElement(line ? 'button' : 'div');
    row.className = 'py-entry ' + kind;
    row.textContent = line ? `L${line}   ${text}` : text;
    if (line) row.onclick = () => {
      if (!editing || busy) return;
      const path = locations.get(line);
      const card = path && !board.hidden && board.querySelector<HTMLElement>(`[data-step-index="${path}"]`);
      if (card) { card.scrollIntoView({block:'nearest'}); card.querySelector<HTMLButtonElement>('.sb-name')?.focus(); }
      else { mode(true); editor.jump(line); }
    };
    trace.append(row);
    while (trace.childElementCount > 300) trace.firstElementChild?.remove();
    if (revealTrace && !currentRuns().length && (kind === 'error' || kind === 'warn')) showTrace();
    followTrace();
  }

  function failure(message: string, location: unknown, revealTrace = true) {
    const source = location as {file?: string; line?: number} | undefined;
    const line = source?.file === 'scripts/' + doc?.name ? source?.line : undefined;
    const prefix = source?.file && !line ? source.file + ':' + source.line + '  ' : '';
    log(prefix + message, 'error', line, revealTrace);
  }

  function step(event: Record<string, unknown>, prefix = '', revealTrace = true) {
    const source = event.source as { file?: string; line?: number } | undefined;
    const line = source?.file === 'scripts/' + doc?.name ? source?.line : undefined;
    const external = source?.file && !line ? `${source.file}:${source.line}  ` : '';
    if (line) highlight(line,String(event.status),prefix || '回放');
    const labels: Record<string, string> = { running: '执行', failed: '失败', succeeded: '完成', cancelled: '已取消' };
    const duration = typeof event.duration_ms === 'number' ? `  ${event.duration_ms} ms` : '';
    log(`${prefix}${labels[String(event.status)] || event.status}  ${external}${event.breadcrumb || event.name || ''}${duration}  ${event.error || ''}`,
      event.status === 'failed' ? 'error' : '', line, revealTrace);
  }

  function renderArgs(meta: LocalScript, retain = false) {
    const old = new Map([...params.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].map(input => [input.name, input]));
    const scriptName = doc?.name;
    current = meta;
    inspected = editor.read();
    params.replaceChildren();
    description.textContent = meta.description || '';
    for (const [name, value] of Object.entries(meta.defaults || {})) {
      const row = document.createElement('label');
      const input = meta.choices?.[name] ? document.createElement('select') : document.createElement('input');
      const select = input instanceof HTMLSelectElement;
      if (select) for (const choice of meta.choices![name]) input.add(new Option(choice, choice));
      else input.type = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' ? 'number' : 'text';
      input.name = name;
      input.required = !select && input.type === 'number';
      if (!select && input.type === 'number') input.step = meta.types?.[name] === 'float' || !Number.isInteger(value) ? 'any' : '1';
      input.value = String(value);
      if (!select && input.type === 'checkbox') input.checked = Boolean(value);
      if (scriptName) {
        const step = !select && input.type === 'number' ? input.step : '';
        const key = 'autoflow.run-arg.v1:' + JSON.stringify([root, scriptName, name, input.type, step]);
        try {
          const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
          if (typeof saved === 'boolean' && !select && input.type === 'checkbox') input.checked = saved;
          if (typeof saved === 'string' && (select ? meta.choices?.[name]?.includes(saved) : input.type === 'text')) input.value = saved;
          if (typeof saved === 'number' && input.type === 'number' && Number.isFinite(saved)
            && (input.step === 'any' || Number.isSafeInteger(saved))) input.value = String(saved);
        } catch { /* Missing or unreadable preferences must not prevent loading a task. */ }
        const remember = () => {
          if (!input.validity.valid) return;
          const next = !select && input.type === 'checkbox' ? input.checked : !select && input.type === 'number' ? input.valueAsNumber : input.value;
          if (!select && input.step === '1' && !Number.isSafeInteger(next)) return;
          try {
            if (next === value) localStorage.removeItem(key);
            else localStorage.setItem(key, JSON.stringify(next));
          } catch { log('无法记住运行参数，当前输入仍可使用。', 'warn', undefined, false); }
        };
        // Native select controls emit `change` when an option is chosen, while
        // some embedded Chromium paths also emit `input`. Listen to both so a
        // choice is remembered regardless of how the control was activated.
        input.addEventListener('change', remember);
        input.addEventListener('input', remember);
      }
      const previous = old.get(name);
      if (retain && previous && previous.type === input.type && previous.dataset.initial === String(value)
          && (!select || meta.choices?.[name]?.includes(previous.value))) {
        input.value = previous.value;
        if (!select && input.type === 'checkbox') {
          (input as HTMLInputElement).checked = (previous as HTMLInputElement).checked;
        }
      }
      input.dataset.initial = String(value);
      row.append(name, input);
      params.append(row);
    }
    if (!params.childElementCount) params.textContent = meta.error ? '检查源码后生成参数' : '无参数';
    editor.diagnostic(meta.error, meta.line, meta.column);
    if (meta.error) log(meta.error, 'error', meta.line);
  }

  function inputs() {
    const values: Record<string, unknown> = Object.create(null);
    for (const input of params.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      if (!input.checkValidity()) throw new Error(`请检查参数「${input.name}」`);
      if (input.type === 'number' && input.step === '1' && !Number.isSafeInteger(input.valueAsNumber)) {
        throw new Error('参数「' + input.name + '」超出安全整数范围');
      }
      values[input.name] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
    }
    return values;
  }

  async function check() {
    if (!doc) return;
    const steps = currentSteps();
    const error = steps && validateSteps(steps);
    if (error) { log(error, 'error'); return false; }
    const meta = await api.inspectScript(doc.name, editor.read());
    renderArgs(meta, true);
    if (!meta.error) log(isHelperModule(doc.name) ? '辅助模块语法检查通过' : '语法和入口检查通过，未执行脚本', 'ok');
    return !meta.error;
  }

  async function save() {
    if (!doc) return;
    if (conflict) throw new Error('磁盘版本已变化，请另存为或重新载入。');
    doc = await api.saveScript(doc.name, editor.read(), doc.hash);
    drafts.clear(doc.name);
    log(`已保存 scripts/${doc.name}`, 'ok');
    if (inspected !== editor.read()) await check();
    list = list.map(item => item.name === doc?.name ? { ...current, name: doc.name, hash: doc.hash } : item);
    browser?.update(list, doc.name, folders);
  }

  let list: LocalScript[] = [];
  const runnableTasks = () => list.filter(item => !isHelperModule(item.name));
  let folders: string[] = [];
  let managing = false;
  const host = document.querySelector<HTMLElement>('#module-content-browser');
  const actions: ScriptActions = {
    open(name) {
      reveal();
      void perform(async () => {
        if (doc?.name !== name) await load(name);
        if (doc?.name !== name) throw Error('未找到脚本 ' + name);
        if (editing) {
          if (!writing) popup.open();
          mode(true);
        } else switchMode(true, true);
        requestAnimationFrame(() => {
          if (editing && doc?.name === name && board.hidden) editor.focus();
        });
      });
    },
    create(folder, helper) {
      reveal();
      if (!busy) showCreate(false, folder, helper);
    },
    refresh() { void perform(refreshCatalog); },
    async change(item, next) {
      managing = true;
      try { await perform(() => changeFile(item, next)); }
      finally { managing = false; }
    },
    async createFolder(folder) {
      managing = true;
      try {
        await perform(async () => {
          await api.createScriptFolder(folder);
          await refreshCatalog();
        });
      } finally { managing = false; }
    },
    async renameFolder(folder, next) {
      managing = true;
      try {
        await perform(async () => {
          if (anyRunning) throw Error('请先停止运行中的脚本');
          const prefix = `${folder}/`;
          const nextPrefix = `${next}/`;
          const affected = list.filter(item => item.name.startsWith(prefix));
          if (doc?.name.startsWith(prefix) && (dirty() || conflict)) {
            throw Error('该文件夹下存在未保存的当前修改，请先保存或另存为。');
          }
          const names = new Set(affected.map(item => item.name));
          if (doc?.name.startsWith(prefix)) names.add(doc.name);
          const paths = new Map([...names].map(name => [name, nextPrefix + name.slice(prefix.length)]));
          await coordinateMove(folder, next, paths, () => api.renameScriptFolder(folder, next),
            () => schedule.redirectPrefix(folder, next));
        });
      } finally { managing = false; }
    },
    async trashFolder(folder) {
      managing = true;
      try {
        await perform(async () => {
          if (anyRunning) throw Error('请先停止运行中的脚本');
          const prefix = `${folder}/`;
          const affected = list.filter(item => item.name.startsWith(prefix));
          if (affected.some(item => (doc?.name === item.name && (dirty() || conflict)) || drafts.has(item.name) || schedule.references(item.name))) {
            throw Error('该文件夹下存在未保存草稿或关联计划，请先处理。');
          }
          if (!await api.trashScriptFolder(folder)) return;
          if (doc?.name.startsWith(prefix)) {
            doc = current = undefined;
            drafts.remember('');
            editor.load('');
            params.replaceChildren();
            description.textContent = '';
            mode(false);
          }
          await refreshCatalog();
          if (!doc && list.length) await load(list[0].name);
        });
      } finally { managing = false; }
    },
    onAssetRedirect(result: MoveContentResult) {
      void perform(async () => {
        const hitCurrent = doc && result.rewritten.some(entry => entry.path === `scripts/${doc!.name}`);
        if (hitCurrent && doc) {
          if (dirty() || conflict) {
            log(`模板已移动到 ${result.targetPath}，当前脚本有未保存草稿，磁盘版本已更新引用，请手动核对或重新载入。`, 'warn');
          } else {
            const file = await api.readScript(doc.name);
            doc = file;
            editor.load(file.source);
            renderArgs(await api.inspectScript(file.name, editor.read()));
          }
        }
        await refreshCatalog();
        const extra = result.updatedReferences > 0
          ? `（已重定向 ${result.updatedFiles} 个文件，共 ${result.updatedReferences} 处引用）`
          : '';
        log(`已更新模板 ${result.sourcePath} → ${result.targetPath}${extra}`, 'ok');
      });
    },
  };
  const browser = host && mountScriptBrowser(host, api, actions);
  function suggestName(folder: string, helper: boolean) {
    const prefix = (folder ? folder + '/' : '') + (helper ? '_新建模块' : '新建脚本');
    const taken = new Set([...list.map(item => item.name), ...folders].map(name => name.toLowerCase()));
    let name = prefix + '.py';
    for (let i = 2; taken.has(name.toLowerCase()) || drafts.has(name) || schedule.references(name); i++) {
      name = prefix + i + '.py';
    }
    return name;
  }

  function createFile(name: string) {
    if (drafts.has(name)) throw Error('目标路径已存在未保存草稿，请先处理。');
    if (schedule.references(name)) throw Error('目标路径已被「计划」引用，请先调整计划。');
    managing = true;
    void perform(async () => {
      dialog.close();
      await api.saveScript(name, isHelperModule(name) ? moduleStarter : starter, null);
      await load(name, true);
      mode(true);
    }).finally(() => { managing = false; });
  }

  const explorer = scriptExplorer(tree, actions, () => list, { suggest: suggestName, save: createFile }, name => {
    if (busy) return;
    void perform(async () => {
      if (name !== doc?.name) await load(name);
      if (doc?.name === name) {
        if (!board.hidden) mode(true);
        requestAnimationFrame(() => { if (writing && board.hidden) editor.focus(); });
      }
    });
  });

  function syncCatalog() {
    editor.resetIndex();
    const groups = ['任务脚本', '功能模块'].map(label => {
      const group = document.createElement('optgroup');
      group.label = label;
      return group;
    });
    for (const { name } of list) {
      const spec = scriptIcon(name);
      const module = spec.kind === 'module';
      const option = new Option(name, name);
      option.title = `${name} · ${spec.kindLabel}`;
      option.dataset.kind = spec.kind;
      option.dataset.tone = spec.tone;
      option.prepend(createElement(spec.icon));
      groups[module ? 1 : 0].append(option);
    }
    select.replaceChildren(...groups.filter(group => group.childElementCount));
    select.value = doc?.name || '';
    explorer.render(list.map(item => item.name), folders, select.value);
    browser?.update(list, select.value, folders);
    showTasks();
  }

  async function refreshCatalog() {
    const workspace = await api.scriptWorkspace();
    const nextFolders = typeof api.listScriptFolders === 'function' ? await api.listScriptFolders() : [];
    editor.setApi(workspace.api);
    list = [...workspace.scripts, ...(workspace.modules || []).map(name => ({ name, description: '辅助模块，仅供其他脚本导入。' }))];
    folders = nextFolders;
    syncCatalog();
  }

  async function coordinateMove(from: string, to: string, paths: Map<string, string>,
    publish: () => Promise<void>, redirectPlans: () => number) {
    for (const target of paths.values()) {
      if (drafts.has(target)) throw Error(`目标路径 ${target} 已存在未保存草稿，请先处理。`);
      if (schedule.references(target)) throw Error(`目标路径 ${target} 已被「计划」引用，请先调整计划。`);
    }
    const notes = await reconcileScriptMove({
      from, to, publish, refresh: refreshCatalog,
      document: () => doc, read: name => api.readScript(name),
      protected: () => dirty() || conflict,
      markConflict() { conflict = true; },
      async replace(file) {
        const meta = await api.inspectScript(file.name, file.source);
        if (dirty() || conflict) throw Error('编辑内容已变化，未重新载入。');
        doc = file;
        editor.load(file.source);
        renderArgs(meta);
      },
      redirect() {
        const renamed = doc && paths.get(doc.name);
        if (doc && renamed) {
          doc = { ...doc, name: renamed };
          if (current) current = { ...current, name: renamed };
        }
        const issues: string[] = [];
        let moved = 0;
        for (const [oldName, newName] of paths) {
          try { if (drafts.move(oldName, newName)) moved++; }
          catch (error) { issues.push(`草稿 ${oldName}：${String(error)}`); }
        }
        let plans = 0;
        try { plans = redirectPlans(); }
        catch (error) { issues.push(`计划界面与已保存路径可能不一致：${String(error)}`); }
        if (issues.length) throw Error(issues.join('；'));
        return [plans ? `已重定向 ${plans} 个计划` : '', moved ? `已迁移 ${moved} 份草稿` : ''].filter(Boolean);
      },
    });
    log(`已移动 scripts/${from} → scripts/${to}${notes.length ? `（${notes.join('，')}）` : ''}`, 'ok');
  }

  async function changeFile(item: LocalScript, next: string | null) {
    const { name } = item;
    const selected = doc?.name === name;
    if (anyRunning) throw Error('请先停止运行中的脚本');
    if (next !== null) {
      if (selected && (dirty() || conflict)) {
        throw Error('当前打开的脚本有未保存修改，请先保存或另存为。');
      }
      const hash = selected ? doc!.hash : item.hash || (await api.readScript(name)).hash;
      return coordinateMove(name, next, new Map([[name, next]]), () => api.renameScript(name, next, hash),
        () => schedule.redirect(name, next));
    } else {
      if ((selected && (dirty() || conflict)) || drafts.has(name)) {
        throw Error('存在未保存的草稿，请先保存或另存为，再处理该脚本。');
      }
      if (schedule.references(name)) throw Error('请先在「计划」中移除关联计划。');
      const hash = selected ? doc!.hash : item.hash || (await api.readScript(name)).hash;
      if (!await api.trashScript(name, hash)) return;
      list = list.filter(entry => entry.name !== name);
      if (selected) {
        doc = current = undefined;
        drafts.remember('');
        editor.load('');
        params.replaceChildren();
        description.textContent = '';
        mode(false);
      }
    }
    syncCatalog();
    if (!doc && list.length) await load(list[0].name);
  }

  async function load(name?: string, discard = false) {
    if (!list.length || discard) await refreshCatalog();
    if (discard && name && !list.some(item => item.name === name)) {
      throw Error(`目录中找不到 ${name}，已保留当前内容。请核对移动后的路径或另存为。`);
    }
    dialog.close();
    const tasks = runnableTasks();
    const meta = list.find(item => item.name === name) || tasks.find(item => !item.error) || tasks[0] || (editing ? list[0] : undefined);
    if (!meta) {
      doc = current = undefined;
      conflict = false;
      select.replaceChildren();
      editor.load('');
      mode(false);
      params.replaceChildren();
      description.textContent = '';
      log('暂无任务，请进入编辑模式新建任务。');
      return;
    }
    const file = await api.readScript(meta.name);
    doc = file;
    select.value = file.name;
    explorer.select(file.name);
    browser?.update(list, file.name, folders);
    if (isHelperModule(file.name)) switchMode(true);
    else drafts.remember(file.name);
    trace.replaceChildren();
    if (discard) drafts.clear(file.name);
    const draft = discard ? undefined : drafts.restore(file);
    conflict = draft?.conflict ?? false;
    if (draft) {
      editor.load(draft.source);
      doc = { ...file, hash: draft.hash };
      log(conflict ? '草稿与磁盘版本有冲突。请另存为或重新载入。' : '已恢复本地草稿', 'warn');
      renderArgs(await api.inspectScript(file.name, editor.read()));
    } else {
      editor.load(file.source);
      renderArgs(meta.hash === file.hash ? meta : await api.inspectScript(file.name, editor.read()));
    }
    mode(writing || preferCode);
    log('已打开 ' + file.name.replace(/\.py$/, ''));
  }

  let disposed = false;
  let checkingDisk = false;
  async function reloadChangedScript(background: boolean) {
    const opened = doc;
    const blocked = () => disposed || !opened || doc !== opened || conflict || dirty()
      || (background && (busy || dialog.open || !!board.querySelector('dialog[open]')));
    if (!opened || blocked()) return;
    const file = await api.readScript(opened.name);
    if (file.hash === opened.hash || blocked()) return;
    const meta = await api.inspectScript(file.name, file.source);
    if (blocked()) return;
    // Inspection runs in Python. Don't publish an older snapshot over a second save.
    const latest = await api.readScript(file.name);
    if (blocked()) return;
    if (latest.hash !== file.hash) {
      if (background) return;
      throw Error('脚本仍在更新，请稍后再运行。');
    }
    doc = file;
    editor.load(file.source);
    const updated = { ...meta, name: file.name, hash: file.hash };
    list = list.map(item => item.name === file.name ? updated : item);
    renderArgs(updated, true);
    syncCatalog();
    mode(writing || preferCode);
    refresh();
    log('已自动重载 ' + file.name, 'ok', undefined, false);
  }

  async function checkDisk() {
    if (checkingDisk) return;
    checkingDisk = true;
    try { await reloadChangedScript(true); }
    catch { /* A file may briefly disappear during atomic saves. Launch reports persistent errors. */ }
    finally { checkingDisk = false; }
  }
  const diskTimer = window.setInterval(checkDisk, 1500);
  window.addEventListener('focus', checkDisk);

  async function launch(replay: boolean) {
    if (isHelperModule(doc?.name)) throw Error('辅助模块不能单独运行。');
    if (!doc) return;
    await reloadChangedScript(false);
    const steps = currentSteps();
    if (!editing && dirty()) throw new Error('请打开脚本编辑器保存草稿后再运行。');
    if (steps) {
      const error = validateSteps(steps);
      if (error) throw new Error(error);
      if (!steps.some(step => !step.disabled)) throw new Error('请先添加并启用至少一个步骤。');
      if (dirty()) await save();
    }
    if (conflict || dirty()) throw new Error('请先保存当前修改，再运行或回放。');
    if (inspected !== editor.read() && !await check()) return;
    if (current?.error) return log(current.error, 'error', current.line);
    const args = inputs();
    if (steps && Number(args.轮数) < 1) throw new Error('轮数应为正整数');
    resetHighlights();
    if (replay) {
      const result = await api.replayScript(doc.name, doc.hash, args);
      if (!result) return;
      trace.replaceChildren();
      showTrace();
      for (const event of result.steps) step(event);
      for (const { message, ...fields } of result.logs || []) {
        log(String(message) + (Object.keys(fields).length ? '  ' + JSON.stringify(fields) : ''));
      }
      log(`离线回放 · 点击 ${result.taps.length} 次 · 滑动 ${result.swipes?.length ?? 0} 次 · 虚拟时间 ${result.elapsed.toFixed(2)} s`);
      if (result.status === 'failed') failure(result.traceback || result.error || '回放失败', result.error_location);
      else log('回放完成  ' + JSON.stringify(result.output), 'ok');
    } else {
      if (!ids.length) throw new Error('请选择运行实例');
      if (!currentRuns().length) trace.replaceChildren();
      log(ids.join(' / '));
      await api.runScript({ name: doc.name, hash: doc.hash, instances: [...ids], inputs: args });
      showLogSteps(false);
    }
  }

  function stop(sourceId: string) {
    void api.stopScriptInstance(sourceId).catch(error => log(String(error), 'error'));
  }

  function refreshDevices() {
    const target = devicesBox;
    const list = devices();
    const occupied = new Map(active.map(source => [source.instance, source]));
    const connected = new Set(list.map(device => device.id));
    if (!list.length) target.textContent = '未连接实例，仍可检查和回放。';
    for (const id of selectedIds) {
      if (!connected.has(id) && !occupied.has(id)) selectedIds.delete(id);
    }
    if (list.length && fresh) {
      if (!occupied.has(list[0].id)) selectedIds.add(list[0].id);
      fresh = false;
    }
    ids = [...selectedIds].filter(id => connected.has(id) && !occupied.has(id));
    if (list.length) target.replaceChildren();
    for (const device of list) {
      const source = occupied.get(device.id);
      if (source) {
        const row = document.createElement('div');
        row.className = 'py-occupied';
        const task = document.createElement('b');
        const name = source.script.replace(/\.py$/, '');
        task.textContent = name + ' · 运行中';
        const cancel = document.createElement('button');
        cancel.textContent = '停止';
        cancel.title = `停止 ${label(device)} 的 ${name}`;
        cancel.onclick = () => stop(source.id);
        row.append(label(device), task, cancel);
        target.append(row);
        continue;
      }
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = ids.includes(device.id);
      input.onchange = () => {
        if (input.checked) selectedIds.add(device.id);
        else selectedIds.delete(device.id);
        refreshDevices();
      };
      const badge = document.createElement('b');
      if (input.checked) badge.textContent = String(ids.indexOf(device.id) + 1);
      row.append(input, label(device), badge);
      target.append(row);
    }
    refresh();
  }

  let anyRunning = false;
  const schedule = mountSchedule(get('.py-schedule'), api, root, () => {
    if (isHelperModule(doc?.name)) throw Error('辅助模块不能创建计划。');
    if (!doc || busy || (editing && currentRuns().length > 0) || conflict || dirty() || inspected !== editor.read() || current?.error) throw Error('请先保存并检查任务。');
    if (!ids.length) throw Error('请先勾选运行实例。');
    const steps = currentSteps();
    const args = inputs();
    if (steps && (validateSteps(steps) || !steps.some(s => !s.disabled) || Number(args.轮数) < 1)) throw Error('请检查步骤和轮数。');
    return { name:doc.name, hash:doc.hash, instances:[...ids], inputs:args };
  }, (msg, error) => log(msg, error ? 'error' : 'ok'), () => busy || anyRunning || dirty() || dialog.open || !!document.querySelector('dialog[open]:not(.sb-plans)'));
  const unsubscribeState = api.onRuntimeState(event => {
    anyRunning = event.state === 'running' || event.state === 'stopping';
    const wasRunning = currentRuns().length > 0;
    active = (event.sources ?? []).filter(source => source.status === 'running');
    if (doc && event.script === doc.name) {
      if (!wasRunning && event.sessionState === 'running') resetHighlights();
      log(event.label, (event.sessionState || event.state) === 'failed' ? 'error' : '', undefined, false);
    }
    refreshDevices();
  });
  const unsubscribeEvent = api.onRunEvent(event => {
    // A team member can finish before its worker exits. Never free a newer run on the same device.
    if (event.type === 'run_finished' && active.some(source => source.id === event.log_source)) {
      active = active.filter(source => source.id !== event.log_source);
      refreshDevices();
    }
    if (!doc || event.script !== doc.name) return;
    if (event.type === 'script_log') {
      const fields = event.fields as Record<string, unknown> | undefined;
      log(String(event.instance_id) + '  ' + String(event.message) + (fields && Object.keys(fields).length ? '  ' + JSON.stringify(fields) : ''), '', undefined, false);
    }
    if (event.step) step(event.step as Record<string, unknown>, String(event.instance_id) + '  ', false);
    if (event.error) failure(String(event.error), event.error_location, false);
  });
  select.onchange = () => {
    const name = select.value;
    select.value = doc?.name || '';
    void perform(() => load(name));
  };
  button('reload').onclick = () => {
    if (!dirty() || window.confirm('放弃当前草稿并从磁盘重新载入？')) void perform(() => load(doc?.name, true));
  };
  mode(preferCode);
  setEditing?.(false);
  browser?.setEditing(editing);
  function setWriting(next: boolean) {
    if (writing === next) return;
    writing = next;
    panel.classList.toggle('py-writing', next);
    if (next) {
      if (editing) popup.close();
      workspace.removeAttribute('popover');
      workspace.removeAttribute('role');
      workspace.classList.add('py-inline');
      get('.py-caption').append(status);
      if (!editing) switchMode(true, true);
      else mode(true);
      explorer.select(doc?.name ?? '');
    } else {
      explorer.closeContextMenu();
      workspace.classList.remove('py-inline');
      commands.prepend(status);
      workspace.setAttribute('popover', 'manual');
      workspace.setAttribute('role', 'dialog');
      closeEditor();
    }
  }
  function switchMode(next: boolean, code = preferCode) {
    if (editing === next) return;
    editing = next;
    if (editing) {
      workspace.append(commands);
      if (!writing) popup.open();
    } else {
      panel.append(commands);
      popup.close();
    }
    dialog.close();
    browser?.setEditing(editing);
    mode(code);
    refresh();
  }
  panel.addEventListener('studio-python-command', event => {
    const cmd = (event as CustomEvent<string>).detail;
    if (busy) return;
    if (cmd === 'edit' && !openEditor()) return;
    if (cmd && cmd !== 'edit') button(cmd)?.click();
  });
  button('visual').onclick = () => { if (board.hidden) selectView(false); };
  button('code').onclick = () => { if (!board.hidden) selectView(true); };
  button('new').onclick = () => showCreate(false);
  button('copy').onclick = () => showCreate(true);
  function showCreate(asCopy: boolean, folder = '', helper = asCopy ? isHelperModule(doc?.name) : browser?.moduleFilterActive()) {
    copy = asCopy;
    createFolder = folder;
    createError.textContent = '';
    get('.create-folder').textContent = '保存位置　scripts/' + folder;
    kind.value = helper ? 'module' : 'task';
    kind.disabled = copy;
    updateCreateType();
    preset.value = 'blank';
    filename.value = '';
    dialog.showModal();
    filename.focus();
  }
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onkeydown = event => event.stopPropagation();
  get('form button[type=button]').onclick = () => { dialog.close(); };
  create.onsubmit = event => {
    event.preventDefault();
    void perform(async () => {
      const helper = kind.value === 'module';
      const leaf = filename.value.trim();
      if (!leaf) throw Error('请输入名称');
      const name = newScriptName(createFolder ? createFolder + '/' + leaf : leaf, helper);
      const steps = preset.value === 'counter' ? [makeStep('set'), { ...makeStep('repeat'), count:3, children:[makeStep('add'),
        { ...makeStep('compare'), children:[{...makeStep('log'), text:'已达到目标：{次数} 次'}], otherwise:[{...makeStep('log'),text:'当前 {次数} 次，继续'}] },
      ] }] : preset.value === 'team' ? teamExample() : preset.value === 'click' ? [makeStep('click'), makeStep('sleep')]
        : preset.value === 'loop' ? [{ ...makeStep('repeat'), children: [
          { ...makeStep('if'), children: [makeStep('log')], otherwise: [makeStep('sleep')] },
        ] }] : [];
      const source = helper ? moduleStarter
        : preset.value === 'python' ? starter : compileSteps(steps);
      await api.saveScript(name, copy ? editor.read() : source, null);
      dialog.close();
      if (!editing) switchMode(true);
      await load(name, true);
      if (!copy && !helper && preset.value === 'python') mode(true);
    });
  };
  button('save').onclick = () => void perform(save);
  button('check').onclick = () => void perform(check);
  button('replay').onclick = () => void perform(() => launch(true));
  button('run').onclick = () => void perform(() => launch(false));
  button('stop').onclick = () => {
    const runs = currentRuns();
    if (runs.length > 1 && !window.confirm(`停止本任务的 ${runs.length} 个实例？如需单独停止，请使用实例旁的停止按钮。`)) return;
    for (const source of runs) stop(source.id);
  };
  workspace.addEventListener('keydown', event => {
    event.stopPropagation();
    if (board.querySelector('.py-block-edit[open]')) return;
    if (!editing || board.hidden || dialog.open || !event.ctrlKey) return;
    if (event.key.toLowerCase() === 's' || event.key === 'Enter') {
      event.preventDefault();
      void perform(event.key === 'Enter' ? check : save);
    }
  });
  refreshDevices();
  devicesButton.onclick = () => void perform(discover);
  const last = drafts.last();
  void perform(() => load(last || undefined));
  return {
    refreshDevices,
    selectedDevice: () => ids[0],
    isWriting: () => writing,
    setWriting,
    dispose() {
      disposed = true;
      window.clearInterval(diskTimer);
      window.removeEventListener('focus', checkDisk);
      explorer.closeContextMenu();
      popup.dispose();
      commands.remove();
      if (draftTimer !== undefined) cacheDraft();
      window.removeEventListener('pagehide', cacheDraft);
      frame.removeEventListener('load', attachTrace);
      trace.remove();
      unsubscribeState();
      schedule.dispose();
      unsubscribeEvent();
      editor.dispose();
      if (runtimeHost) runtime.remove();
    },
  };
}
