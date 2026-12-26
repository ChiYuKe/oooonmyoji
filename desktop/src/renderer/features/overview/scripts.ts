import type { LocalScript, StudioApi, RuntimeInstance, ScriptDocument } from '../../../shared/contracts';
import { scriptEditor } from './script-editor';
import { createScriptDrafts } from './script-drafts';
import './scripts.css';

const starter = `from src.oooonmyoji.sdk import Game


def run(game: Game, 轮数: int = 1):
    for i in range(轮数):
        with game.step(f"第 {i + 1} 轮"):
            game.check()
    return 轮数
`;

export function mountScripts(panel: HTMLElement, api: StudioApi, devices: () => RuntimeInstance[],
  label: (device: RuntimeInstance) => string, root: string, discover: () => Promise<void>) {
  panel.innerHTML = `
    <header class="py-actions">
      <select aria-label="Python 脚本文件"></select>
      <button data-act="new">新建</button><button data-act="reload">重新载入</button>
      <button data-act="save" title="Ctrl + S">保存</button><button data-act="copy">另存为</button>
      <span class="py-status" role="status"></span>
      <button data-act="check" title="Ctrl + Enter">检查</button><button data-act="replay">截图回放</button>
      <button data-act="run" class="py-primary">运行</button><button data-act="stop">停止</button>
    </header>
    <form class="py-create" hidden>
      <label>scripts / <input required placeholder="文件名" aria-label="文件名">.py</label>
      <button type="submit">创建</button><button type="button">取消</button>
    </form>
    <div class="py-body">
      <section class="py-source" aria-label="源码"></section>
      <aside class="py-runtime">
        <h3>运行参数</h3><div class="py-params"></div>
        <p class="py-description"></p>
        <h3>运行实例 <button type="button" data-act="devices">刷新</button></h3><div class="py-devices"></div>
        <p>按勾选顺序分配实例。运行与回放均会执行本地 Python 代码，请只使用可信文件。</p>
      </aside>
      <section class="py-debug"><header><strong>调试输出</strong><span></span><button>清空</button></header>
        <div class="py-trace" role="log"></div></section>
    </div>`;
  const get = <T extends HTMLElement = HTMLElement>(key: string) => panel.querySelector<T>(key)!;
  const button = (id: string) => get<HTMLButtonElement>(`[data-act="${id}"]`);
  const select = get<HTMLSelectElement>('select');
  const create = get<HTMLFormElement>('form');
  const filename = get<HTMLInputElement>('form input');
  const params = get('.py-params');
  const trace = get('.py-trace');
  const status = get('.py-status');
  const ids: string[] = [];
  let doc: ScriptDocument | undefined;
  let busy = false;
  let running = false;
  let sources: string[] = [];
  let inspected = '';
  let fresh = true;
  let copy = false;
  let current: LocalScript | undefined;
  const editor = scriptEditor(get('.py-source'), changed, () => void perform(save), () => void perform(check));
  const drafts = createScriptDrafts(root, localStorage, message => log(message, 'error'));
  let conflict = false;
  const dirty = () => !!doc && editor.read() !== doc.source.replace(/\r\n?/g, '\n');

  let draftTimer: number | undefined;
  function changed() {
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(cacheDraft, 250);
    status.textContent = '● 未保存';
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
    const locked = running || busy;
    for (const action of ['save', 'copy', 'check', 'replay', 'run']) button(action).disabled = locked || !doc;
    button('new').disabled = button('reload').disabled = select.disabled = locked;
    button('stop').disabled = !running || !sources.length;
    button('run').disabled ||= !ids.length || conflict;
    button('replay').disabled ||= conflict;
    button('save').disabled ||= conflict;
    status.textContent = running ? '运行中' : busy ? '处理中…' : !doc ? '尚未打开脚本'
      : conflict ? '版本冲突' : dirty() ? '● 未保存' : inspected !== editor.read() ? '待检查' : current?.error ? '检查失败' : '已保存';
    get('.py-runtime').toggleAttribute('inert', locked);
    get('.py-source').toggleAttribute('inert', locked || !doc);
  }

  async function perform(fn: () => Promise<unknown>) {
    if (busy || running) return;
    if (draftTimer !== undefined) cacheDraft();
    busy = true;
    refresh();
    try { await fn(); }
    catch (reason) { log(reason instanceof Error ? reason.message : String(reason), 'error'); }
    finally { busy = false; refresh(); }
  }

  function log(text: string, kind = '', line?: number) {
    const row = document.createElement(line ? 'button' : 'div');
    row.className = 'py-entry ' + kind;
    row.textContent = line ? `L${line}   ${text}` : text;
    if (line) row.onclick = () => editor.jump(line);
    trace.append(row);
    while (trace.childElementCount > 300) trace.firstElementChild?.remove();
    trace.scrollTop = trace.scrollHeight;
  }

  function failure(message: string, location: unknown) {
    const source = location as {file?: string; line?: number} | undefined;
    const line = source?.file === 'scripts/' + doc?.name ? source?.line : undefined;
    const prefix = source?.file && !line ? source.file + ':' + source.line + '  ' : '';
    log(prefix + message, 'error', line);
  }

  function step(event: Record<string, unknown>, prefix = '') {
    const source = event.source as { file?: string; line?: number } | undefined;
    const line = source?.file === 'scripts/' + doc?.name ? source?.line : undefined;
    const external = source?.file && !line ? `${source.file}:${source.line}  ` : '';
    const labels: Record<string, string> = { running: '执行', failed: '失败', succeeded: '完成', cancelled: '已取消' };
    const duration = typeof event.duration_ms === 'number' ? `  ${event.duration_ms} ms` : '';
    log(`${prefix}${labels[String(event.status)] || event.status}  ${external}${event.breadcrumb || event.name || ''}${duration}  ${event.error || ''}`,
      event.status === 'failed' ? 'error' : '', line);
  }

  function renderArgs(meta: LocalScript, retain = false) {
    const old = new Map([...params.querySelectorAll('input')].map(input => [input.name, input]));
    current = meta;
    inspected = editor.read();
    params.replaceChildren();
    get('.py-description').textContent = meta.description || '';
    for (const [name, value] of Object.entries(meta.defaults || {})) {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' ? 'number' : 'text';
      input.name = name;
      input.required = input.type === 'number';
      if (input.type === 'number') input.step = meta.types?.[name] === 'float' || !Number.isInteger(value) ? 'any' : '1';
      input.value = String(value);
      input.checked = Boolean(value);
      const previous = old.get(name);
      if (retain && previous && previous.type === input.type && previous.dataset.initial === String(value)) {
        input.value = previous.value;
        input.checked = previous.checked;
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
    for (const input of params.querySelectorAll('input')) {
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
    const meta = await api.inspectScript(doc.name, editor.read());
    renderArgs(meta, true);
    if (!meta.error) log('语法和入口检查通过，未执行脚本', 'ok');
    return !meta.error;
  }

  async function save() {
    if (!doc) return;
    if (conflict) throw new Error('磁盘版本已变化，请另存为或重新载入。');
    doc = await api.saveScript(doc.name, editor.read(), doc.hash);
    drafts.clear(doc.name);
    log(`已保存 scripts/${doc.name}`, 'ok');
    if (inspected !== editor.read()) await check();
  }

  let list: LocalScript[] = [];
  async function load(name?: string, discard = false) {
    if (!list.length || discard) {
      const workspace = await api.scriptWorkspace();
      editor.setApi(workspace.api);
      list = workspace.scripts;
    }
    create.hidden = true;
    const meta = list.find(item => item.name === name) || list.find(item => !item.error) || list[0];
    if (!meta) {
      doc = current = undefined;
      conflict = false;
      select.replaceChildren();
      editor.load('');
      params.replaceChildren();
      get('.py-description').textContent = '';
      log('scripts 目录尚无可运行的入口，请点击新建。');
      return;
    }
    select.replaceChildren(...list.map(item => new Option(item.name, item.name)));
    select.value = doc?.name || '';
    const file = await api.readScript(meta.name);
    doc = file;
    select.value = file.name;
    drafts.remember(file.name);
    trace.replaceChildren();
    get('.py-debug span').textContent = '';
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
    log('已打开 scripts/' + file.name);
  }

  async function launch(replay: boolean) {
    if (!doc) return;
    if (conflict || dirty()) throw new Error('请先保存当前修改，再运行或回放。');
    if (inspected !== editor.read() && !await check()) return;
    if (current?.error) return log(current.error, 'error', current.line);
    const args = inputs();
    if (replay) {
      const result = await api.replayScript(doc.name, doc.hash, args);
      if (!result) return;
      trace.replaceChildren();
      for (const event of result.steps) step(event);
      for (const { message, ...fields } of result.logs || []) {
        log(String(message) + (Object.keys(fields).length ? '  ' + JSON.stringify(fields) : ''));
      }
      get('.py-debug span').textContent = `离线回放 · 点击 ${result.taps.length} 次 · 虚拟时间 ${result.elapsed.toFixed(2)} s`;
      if (result.status === 'failed') failure(result.traceback || result.error || '回放失败', result.error_location);
      else log('回放完成  ' + JSON.stringify(result.output), 'ok');
    } else {
      if (!ids.length) throw new Error('请选择运行实例');
      sources = [];
      trace.replaceChildren();
      get('.py-debug span').textContent = ids.join(' / ');
      await api.runScript({ name: doc.name, hash: doc.hash, instances: [...ids], inputs: args });
    }
  }

  function refreshDevices() {
    const target = get('.py-devices');
    const list = devices();
    const allowed = new Set(list.map(device => device.id));
    if (!list.length) target.textContent = '未连接实例，仍可检查和回放。';
    ids.splice(0, ids.length, ...ids.filter(id => allowed.has(id)));
    if (list.length && fresh) {
      ids.push(list[0].id);
      fresh = false;
    }
    if (list.length) target.replaceChildren();
    for (const device of list) {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = ids.includes(device.id);
      input.onchange = () => {
        if (input.checked) ids.push(device.id);
        else ids.splice(ids.indexOf(device.id), 1);
        refreshDevices();
      };
      const badge = document.createElement('b');
      if (input.checked) badge.textContent = String(ids.indexOf(device.id) + 1);
      row.append(input, label(device), badge);
      target.append(row);
    }
    refresh();
  }

  const unsubscribeState = api.onRuntimeState(event => {
    if (!doc || event.script !== doc.name) return;
    running = ['running', 'stopping'].includes(event.sessionState || event.state);
    sources = (event.sources || []).filter(s => s.script === doc?.name && s.status === 'running').map(s => s.id);
    log(event.label, (event.sessionState || event.state) === 'failed' ? 'error' : '');
    refresh();
  });
  const unsubscribeEvent = api.onRunEvent(event => {
    if (!doc || event.script !== doc.name) return;
    if (event.type === 'script_log') {
      const fields = event.fields as Record<string, unknown> | undefined;
      log(String(event.instance_id) + '  ' + String(event.message) + (fields && Object.keys(fields).length ? '  ' + JSON.stringify(fields) : ''));
    }
    if (event.step) step(event.step as Record<string, unknown>, String(event.instance_id) + '  ');
    if (event.error) failure(String(event.error), event.error_location);
  });
  select.onchange = () => {
    const name = select.value;
    select.value = doc?.name || '';
    void perform(() => load(name));
  };
  button('reload').onclick = () => {
    if (!dirty() || window.confirm('放弃当前草稿并从磁盘重新载入？')) void perform(() => load(doc?.name, true));
  };
  for (const action of ['new', 'copy']) button(action).onclick = () => {
    copy = action === 'copy';
    create.hidden = false;
    filename.value = '';
    filename.focus();
  };
  get('form button[type=button]').onclick = () => { create.hidden = true; };
  create.onsubmit = event => {
    event.preventDefault();
    void perform(async () => {
      const name = filename.value.trim().replace(/\.py$/, '') + '.py';
      await api.saveScript(name, copy ? editor.read() : starter, null);
      create.hidden = true;
      await load(name, true);
    });
  };
  button('save').onclick = () => void perform(save);
  button('check').onclick = () => void perform(check);
  button('replay').onclick = () => void perform(() => launch(true));
  button('run').onclick = () => void perform(() => launch(false));
  button('stop').onclick = () => void Promise.all(sources.map(id => api.stopScriptInstance(id))).catch(error => log(String(error), 'error'));
  get('.py-debug button').onclick = () => trace.replaceChildren();
  panel.addEventListener('keydown', event => event.stopPropagation());
  refreshDevices();
  button('devices').onclick = () => void perform(discover);
  const last = drafts.last();
  void perform(() => load(last || undefined));
  return {
    refreshDevices,
    selectedDevice: () => ids[0],
    dispose() {
      if (draftTimer !== undefined) cacheDraft();
      window.removeEventListener('pagehide', cacheDraft);
      unsubscribeState();
      unsubscribeEvent();
      editor.dispose();
    },
  };
}
