'use strict';
const field = id => document.getElementById(id);
const api = window.studio;
const list = field('scripts');
function display(status, result = '', error = false) {
  field('status').textContent = status;
  field('status').classList.toggle('error', error);
  field('result').textContent = result;
}
const source = field('source');
let doc = null, busy = false;
const dirty = () => !!doc && source.value !== doc.source.replace(/\r\n?/g, '\n');
function version() {
  return {name:doc.name, hash:doc.hash, selection:doc.selection};
}
function load(next) {
  doc = next;
  source.value = next?.source ?? '';
}
function reset() {
  field('inputs').value = '{}';
  field('frames').value = 'frames.json';
  display(list.value ? '可检查参数或回放' : '项目中没有公开脚本');
}
function controls(active) {
  busy = active;
  const changed = dirty();
  field('dirty').textContent = changed ? '未保存' : '';
  for (const element of document.querySelectorAll('select,textarea,input,button')) {
    element.disabled = busy || (!list.value && !['open', 'refresh'].includes(element.id));
  }
  source.disabled = busy || !doc;
  field('save').disabled = busy || !changed;
  field('check').disabled = field('replay').disabled = busy || !doc || changed;
}
async function perform(action) {
  if (busy) return;
  if (['open', 'refresh', 'switch'].includes(action) && dirty() && !window.confirm('脚本尚未保存。放弃修改并继续？')) {
    list.value = doc.name;
    return;
  }
  controls(true);
  try {
    if (action === 'switch') {
      load(await api.read(list.value));
      reset();
      return;
    }
    if (action === 'save') {
      doc = await api.save(version(), source.value);
      display('已保存');
      return;
    }
    if (action === 'open' || action === 'refresh') {
      const project = action === 'open' ? await api.open() : await api.current();
      if (!project) return;
      const keep = action === 'refresh' && field('root').textContent === project.root && project.scripts.includes(list.value);
      const previous = list.value;
      field('root').textContent = project.root;
      list.replaceChildren(...project.scripts.map(name => new Option(name, name)));
      if (keep) list.value = previous;
      load(null);
      if (list.value) load(await api.read(list.value));
      if (keep) display('已重新载入'); else reset();
      return;
    }
    if (!doc || dirty()) throw Error('请先保存脚本');
    const inputs = JSON.parse(field('inputs').value);
    display(action === 'check' ? '正在检查…' : '等待确认或回放…');
    const result = action === 'check' ? await api.check(version(), inputs) : await api.replay(version(), inputs, field('frames').value);
    display(result ? (action === 'check' ? '检查完成' : '回放完成') : '已取消', result ? JSON.stringify(result, null, 2) : '');
  } catch (error) {
    if (action === 'switch' && doc) list.value = doc.name;
    display('操作失败', error.message, true);
  }
  finally { controls(false); }
}
list.addEventListener('change', () => perform('switch'));
source.addEventListener('input', () => controls(busy));
window.addEventListener('beforeunload', event => {
  if (dirty()) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (!field('save').disabled) void perform('save');
  }
});
for (const id of ['open', 'refresh', 'save', 'check', 'replay']) field(id).addEventListener('click', () => perform(id));
void perform('refresh');
