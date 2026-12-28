import type { StudioApi } from '../../../shared/contracts';
import { captureStep } from './step-capture';
import { recordSteps } from './step-record';
import { debugSteps } from './step-debug';
import { partyActions, stepTitle } from './step-presets';
import { clickDefaults, clickKinds, comparisons, containers, type Kind, type Step } from './step-model';
import { combinationLibrary } from './step-library';
import './step-board.css';

const names: Record<Kind, string> = {
  set:'设置变量', add:'数值增减', compare:'条件判断',
  ocr: '文字点击', swipe: '滑动', popup: '自动关弹窗', sync: '等待所有实例', group: '动作组合',
  click: '识图点击', wait: '等待图片', tap: '点击位置', sleep: '暂停等待',
  repeat: '重复执行', if: '如果出现图片', instance: '指定实例', log: '输出消息', stop: '结束任务',
};
const defaults: Record<Kind, Partial<Step>> = {
  set:{variable:'次数',text:'0'}, add:{variable:'次数',text:'1'}, compare:{variable:'次数',operator:'>=',text:'3',children:[],otherwise:[]},
  ocr: { text: '', timeout: 10 }, swipe: { x: 1450, y: 540, endX: 470, endY: 540, durationMs: 500 },
  popup: { path: '', threshold: .9, count: 3, children: [] }, sync: { text: '全员就绪', timeout: 30 },
  group: { text: '我的组合', children: [] },
  click: { path: '', threshold: .85, timeout: 10 }, wait: { path: '', threshold: .85, timeout: 10 },
  tap: { x: 960, y: 540 }, sleep: { seconds: 1 }, repeat: { count: 2, children: [] },
  if: { path: '', threshold: .85, children: [], otherwise: [] }, instance: {slot: 1, children: []}, log: { text: '执行完成' }, stop: {},
};
export function makeStep(kind: Kind): Step {
  return { kind, ...(clickKinds.includes(kind) ? clickDefaults : {}), ...structuredClone(defaults[kind]) };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function btn(text: string, click: () => void, title = text) {
  const b = el('button', '', text);
  b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = click;
  return b;
}

export function stepBoard(host: HTMLElement, api: StudioApi, devices: () => string[],
  update: (steps: Step[]) => void, report: (message: string) => void, log: (message: string) => void, root: string) {
  // The renderer server has a different port on every launch; localStorage is origin-scoped.
  const library = combinationLibrary(root, {
    getItem: key => api.readLayout(key),
    setItem(key, value) {
      api.writeLayout(key, value);
      if (api.readLayout(key) !== value) throw new Error('组合库写入失败，请检查用户数据目录是否可写。');
    },
  });
  // Capture from the same instance as the enclosing group, never fall back to captain for a missing member.
  function device(group: Step[]) {
    function find(list: Step[], slot: number): number | undefined {
      if (group === list) return slot;
      for (const step of list) {
        const next = step.kind === 'instance' ? step.slot || 2 : slot;
        for (const child of [step.children, step.otherwise]) {
          if (!child) continue;
          const found = find(child, next);
          if (found !== undefined) return found;
        }
      }
    }
    return devices()[(find(steps, 1) ?? 1) - 1];
  }
  let steps: Step[] = [];
  let selected: Step | undefined;
  let dragged: { group: Step[]; step: Step } | undefined;
  let past: Step[][] = [], future: Step[][] = [];
  let generation = 0;
  function remember() {
    past.push(structuredClone(steps));
    if (past.length > 60) past.shift();
    future = [];
  }
  function commit(focus?: Step) {
    selected = focus;
    update(steps);
    draw();
    if (focus) host.querySelector('.sb-selected')?.scrollIntoView({ block: 'nearest' });
  }
  function history(from: Step[][], to: Step[][]) {
    if (!from.length) return;
    to.push(steps); steps = from.pop()!; commit();
  }
  function add(group: Step[], step: Step) {
    remember(); group.push(step); commit(step);
  }
  async function record(group: Step[]) {
    const token = generation;
    try {
      const result = await recordSteps(api, device(group), host.ownerDocument);
      if (!result?.length || token !== generation || host.closest('[inert]')) return;
      remember(); group.push(...result); commit(result[0]);
      log(`录制已追加 ${result.length} 个步骤，可撤销或保存。`);
    } catch (error) { report(String(error)); }
  }
  function picker(group: Step[], label: string, depth: number, shared: boolean) {
    const row = el('div', 'sb-add');
    const choices = el('div', 'sb-choices');
    choices.hidden = true;
    function category(heading: string, kinds: Kind[]) {
      choices.append(el('small', '', heading));
      for (const kind of kinds) {
        if (depth >= 7 && containers.includes(kind)) continue;
        if (kind === 'sync' && !shared) continue;
        choices.append(btn(names[kind], () => add(group, makeStep(kind))));
      }
    }
    category('操作与识别', ['click','ocr','tap','swipe','wait','sleep']);
    choices.append(btn('录制到这里', () => void record(group)));
    category('变量与判断', ['set','add','compare','if']);
    category('逻辑与协作', ['repeat','popup','instance','sync','group','log','stop']);
    choices.append(el('small', '', '组队常用动作 · 已配好图片和识别区域'));
    for (const item of partyActions) choices.append(btn(item.title, () => add(group, structuredClone(item.step))));
    const saved = el('div', 'sb-library');
    choices.append(saved);
    function showSaved() {
      saved.replaceChildren();
      try {
        const entries = library.read();
        if (!entries.length) return;
        saved.append(el('small', '', '我的组合 · 插入独立副本'));
        for (const entry of entries) {
          const pair = el('span');
          pair.append(btn(entry.text!, () => {
            function fits(step: Step, level: number): boolean {
              if ((level >= 7 && containers.includes(step.kind)) || (!shared && step.kind === 'sync')) return false;
              return [...step.children ?? [], ...step.otherwise ?? []].every(child => fits(child, level + 1));
            }
            if (!fits(entry, depth)) return report('组合嵌套过深或含有同步点，请改为在任务最外层插入。');
            add(group, structuredClone(entry));
          }), btn('×', () => {
            if (!confirm(`从组合库删除「${entry.text}」？已插入的步骤不受影响。`)) return;
            try { library.remove(entry.text!); showSaved(); } catch (e) { report(String(e)); }
          }, '从组合库删除'));
          saved.append(pair);
        }
      } catch (e) { report(String(e)); }
    }
    const toggle = btn('＋ ' + label, () => {
      choices.hidden = !choices.hidden;
      toggle.setAttribute('aria-expanded', String(!choices.hidden));
      if (!choices.hidden) { showSaved(); choices.scrollIntoView({ block: 'nearest' }); }
    });
    row.append(toggle, choices);
    return row;
  }
  function fields(step: Step, group: Step[]) {
    const form = el('div', 'sb-fields');
    const field = (title: string, key: 'x'|'y'|'endX'|'endY'|'durationMs'|'seconds'|'timeout'|'count'|'threshold'|'path'|'text'|'variable'|'retries'|'delay'|keyof typeof clickDefaults, min = 0, max = 9999) => {
      const label = el('label', '', title);
      const input = el('input');
      const scale = key === 'threshold' ? 100 : 1;
      const numeric = key !== 'text' && key !== 'path' && key !== 'variable';
      if (numeric) {
        input.type = 'number'; input.required = true;
        input.min = String(min); input.max = String(max);
        input.step = ['seconds','timeout','delay','randomMin','randomMax'].includes(key) ? 'any' : '1';
        input.value = String(Number((Number(step[key] ?? (key === 'delay' ? 1 : clickDefaults[key as keyof typeof clickDefaults] ?? 0)) * scale).toFixed(4)));
      } else {
        label.className = 'sb-wide'; input.value = String(step[key] ?? '');
        input.placeholder = key === 'path' ? '点击「框选图片」或填写已有模板路径' : step.kind === 'ocr' ? '例如：挑战' : step.kind === 'log' ? '写一条运行提示' : '给它起个名字';
      }
      let saved = false;
      input.onfocus = () => { saved = false; };
      input.oninput = () => {
        if (!input.validity.valid) return;
        if (!saved) { remember(); saved = true; }
        Object.assign(step, { [key]: numeric ? input.valueAsNumber / scale : input.value });
        if (key === 'path') delete step.roi;
        update(steps);
        undo.disabled = false; redo.disabled = true;
      };
      input.onblur = () => {
        if (!input.validity.valid) {
          report(`${title}需在 ${min} 到 ${max} 之间，已恢复原值`);
          input.value = String(Number(step[key] ?? (key === 'delay' ? 1 : clickDefaults[key as keyof typeof clickDefaults] ?? 0)) * scale);
        }
        if (saved && key === 'path') preview();
      };
      label.append(input); form.append(label);
    };
    const pick = (mode: 'point'|'image'|'swipe') => btn(mode === 'swipe' ? '截图画路线' : mode === 'point' ? '截图选点' : '框选图片', async () => {
      const token = generation;
      try {
        const result = await captureStep(api, device(group), mode, host.ownerDocument);
        if (!result || token !== generation || host.closest('[inert]')) return;
        remember();
        if (mode === 'swipe') Object.assign(step, result);
        else if (mode === 'point') { step.x = result.x; step.y = result.y; }
        else { step.path = result.path; delete step.roi; }
        commit(step);
      } catch (error) { report(String(error)); }
    });
    if (step.kind === 'tap') {
      form.append(pick('point')); field('横坐标', 'x', 0, 1919); field('纵坐标', 'y', 0, 1079);
      form.append(el('small', '', '参考画面 1920 × 1080'));
    }
    if (step.kind === 'swipe') {
      form.append(pick('swipe'));
      field('起点 X', 'x', 0, 1919); field('Y', 'y', 0, 1079);
      field('终点 X', 'endX', 0, 1919); field('Y', 'endY', 0, 1079);
      field('时长（毫秒）', 'durationMs', 100, 5000);
    }
    if (step.kind === 'ocr') {
      field('目标文字', 'text'); field('超时（秒）', 'timeout', .1, 300);
      form.append(el('small', '', '只点击唯一完整匹配的文字。找不到或存在同名目标时等待，不猜测位置。'));
    }
    if (['set','add','compare'].includes(step.kind)) {
      field('变量名', 'variable');
      if (step.kind === 'compare') {
        const op = el('select'); op.setAttribute('aria-label','比较方式');
        for (const [value, label] of comparisons) op.add(new Option(label,value));
        op.value = step.operator ?? '==';
        op.onchange = () => { remember(); step.operator = op.value; commit(step); };
        form.append(op);
      }
      field(step.kind === 'add' ? '增减量' : '值', 'text');
      form.append(el('small','',step.kind === 'add' ? '未设置时从 0 开始。填 1 增加一次，填 -1 减少一次。' : '整数按数值处理，其他内容按文字处理。变量在当前实例的各轮间保留。'));
    }
    if (step.kind === 'sync') {
      field('同步点', 'text'); field('超时（秒）', 'timeout', 1, 300);
      form.append(el('small', '', '本次运行的所有实例到达后一起继续。单开直接通过，超时则报错。'));
    }
    if (step.kind === 'group') {
      field('组合名称', 'text');
      form.append(btn('存入组合库', () => {
        try {
          if (!library.save(step)) {
            if (!confirm(`覆盖组合库中的「${step.text}」？已插入的副本不变。`)) return;
            library.save(step, true);
          }
          log(`已保存「${step.text}」，在本项目任意任务的「添加步骤」中可再次插入。`);
          draw();
        } catch (error) { report(String(error)); }
      }), el('small', '', '先在下方添加步骤，再保存为本机可复用的组合。'));
    }
    function preview() {
      form.querySelector('.sb-preview')?.remove();
      if (!step.path) return;
      const slot = el('small', 'sb-preview', '读取中…'); form.prepend(slot);
      void api.readAssetData([step.path]).then(rows => {
        if (!rows[0]?.dataUrl) { slot.textContent = '图片不存在'; return; }
        const img = el('img'); img.alt = '目标图片'; img.src = rows[0].dataUrl; slot.replaceChildren(img);
      }).catch(() => { slot.textContent = '图片不可用'; });
    }
    if (['click', 'wait', 'if', 'popup'].includes(step.kind)) {
      preview();
      form.append(pick('image'));
      const pathOptions = el('details', 'sb-path');
      pathOptions.append(el('summary', '', '图片路径'));
      field('目标', 'path');
      pathOptions.append(form.lastElementChild!); form.append(pathOptions);
      field('相似度 %', 'threshold', 1, 100);
      if (step.kind === 'popup') {
        field('连续上限', 'count', 1, 10);
        form.append(el('small', '', '请框选关闭按钮。进入分组和组内查找图片时，发现该按钮就点击；离开分组后失效。'));
      } else if (step.kind !== 'if') field('超时（秒）', 'timeout', .1, 3600);
      const test = btn('测试识别', async () => {
        const instanceId = device(group);
        if (!step.path || !instanceId) return report('请先勾选该分组对应的运行实例并选择目标图片');
        test.disabled = true;
        try {
          const result = await api.checkTemplate({ template: step.path, roi: step.roi, instanceId, referenceResolution: [1920, 1080], threshold: step.threshold ?? .85, maxResults: 1, scaleSearch: false });
          const match = result.matches[0];
          test.textContent = match ? `已匹配 ${Math.round(match.confidence * 100)}%` : '未找到 · 重试';
        } catch (error) { report(String(error)); }
        finally { test.disabled = false; }
      });
      form.append(test);
      if (step.roi) form.append(btn('改为全屏识别', () => { remember(); delete step.roi; commit(step); }));
    }
    if (step.kind === 'instance') {
      const selector = el('select');
      selector.setAttribute('aria-label', '执行实例');
      selector.add(new Option('所有队员（第 2 个起）', '0'));
      for (let n = 1; n <= Math.max(3, devices().length, step.slot ?? 1); n++) {
        selector.add(new Option(n === 1 ? '第 1 个 · 队长' : `第 ${n} 个 · 队员`, String(n)));
      }
      selector.value = String(step.slot);
      selector.onchange = () => { remember(); step.slot = Number(selector.value); commit(step); };
      form.append(selector, el('small', '', '按右侧勾选顺序分配。需要汇合时，在分组外添加「等待所有实例」。'));
    }
    if (step.kind === 'sleep') field('等待（秒）', 'seconds', .01, 3600);
    if (step.kind === 'repeat') field('重复次数', 'count', 1, 9999);
    if (step.kind === 'log') { field('消息', 'text'); form.append(el('small','','用花括号引用变量，例如：已完成 {次数} 次。')); }
    if (clickKinds.includes(step.kind)) {
      const options = el('details', 'sb-path sb-random'); options.open = true;
      const row = el('div', 'sb-random-row');
      options.append(el('summary', '', '点击随机化'), row);
      field('随机偏移（±px）', 'randomOffset', 0, 1920); row.append(form.lastElementChild!);
      field('点击前最短（秒）', 'randomMin', 0, 60); row.append(form.lastElementChild!);
      field('最长（秒）', 'randomMax', 0, 60); row.append(form.lastElementChild!);
      row.append(btn('关闭随机化', () => {
        remember(); Object.assign(step, { randomOffset: 0, randomMin: 0, randomMax: 0 }); commit(step);
      }));
      const hint = el('small');
      const explain = () => {
        const invalid = (step.randomMin ?? clickDefaults.randomMin) > (step.randomMax ?? clickDefaults.randomMax);
        hint.textContent = invalid ? '最短等待不能大于最长等待。' : 'X、Y 独立随机偏移。偏移为 0 时点击原位，两个时间都为 0 时不等待。';
        hint.classList.toggle('sb-error', invalid);
      };
      row.oninput = explain; explain(); options.append(hint); form.append(options);
    }
    if (['ocr','wait','click'].includes(step.kind)) {
      const options = el('details','sb-path'); options.open = !!step.retries;
      options.append(el('summary','','识别超时后重试'));
      field('额外次数','retries',0,10); options.append(form.lastElementChild!);
      field('间隔（秒）','delay',0,60); options.append(form.lastElementChild!);
      options.append(el('small','','0 次即不重试。只在未找到目标时重试，不会重发已完成的点击。'));
      form.append(options);
    }
    if (step.kind === 'stop') form.append(el('small', '', '执行到这里时结束当前实例的整个任务。'));
    return form;
  }
  function groupView(group: Step[], prefix: string, label: string, depth: number, shared = true): HTMLElement {
    const list = el('div', 'sb-list');
    group.forEach((step, i) => {
      const index = prefix + (i + 1);
      const card = el('article', `sb-card${step === selected ? ' sb-selected' : ''}${step.disabled ? ' sb-muted' : ''}`);
      card.dataset.kind = step.kind;
      card.dataset.stepIndex = index;
      const header = el('div', 'sb-head');
      const handle = el('span', 'sb-handle', '⠿ ' + index); handle.title = '拖动调整同组顺序'; handle.draggable = true;
      handle.ondragstart = event => { dragged = { group, step }; event.dataTransfer?.setData('text/plain', index); };
      handle.ondragend = () => { dragged = undefined; };
      function move(from: number, to: number) {
        if (from < 0 || from === to || to < 0 || to >= group.length) return;
        remember(); const [moved] = group.splice(from, 1); group.splice(to, 0, moved); commit(moved);
      }
      header.ondragover = event => { if (dragged?.group === group) event.preventDefault(); };
      header.ondrop = event => { event.preventDefault(); if (dragged?.group === group) move(group.indexOf(dragged.step), i); dragged = undefined; };
      const summary = step.kind === 'set' || step.kind === 'add' || step.kind === 'compare' ? `${step.variable} ${step.kind === 'set' ? '=' : step.kind === 'add' ? '+=' : comparisons.get(step.operator ?? '')} ${step.text}`
        : step.kind === 'swipe' ? `(${step.x}, ${step.y}) → (${step.endX}, ${step.endY}) · ${step.durationMs} ms`
        : step.kind === 'ocr' || step.kind === 'sync' || step.kind === 'group' ? step.text || '待填写'
        : step.kind === 'popup' ? step.path ? `最多连续处理 ${step.count} 次` : '待选关闭按钮'
        : step.kind === 'instance' ? step.slot ? `第 ${step.slot} 个` : '所有队员' : step.kind === 'tap' ? `${step.x}, ${step.y}` : step.kind === 'repeat' ? `${step.count} 次`
        : step.kind === 'sleep' ? `${step.seconds} 秒` : step.kind === 'log' ? step.text : step.kind === 'stop' ? ''
        : !step.path ? '待选图片' : step.kind === 'if' ? `相似度 ${Math.round((step.threshold ?? .85)*100)}%` : `最多等待 ${step.timeout ?? 10} 秒`;
      const open = btn(stepTitle(step) || names[step.kind], () => { selected = step === selected ? undefined : step; draw(); });
      open.className = 'sb-name'; open.setAttribute('aria-expanded', String(step === selected));
      open.append(el('small', '', step.disabled ? '已禁用' : step === selected ? '' : summary));
      const up = btn('↑', () => move(i, i - 1), '上移'); up.disabled = !i;
      const down = btn('↓', () => move(i, i + 1), '下移'); down.disabled = i + 1 === group.length;
      header.append(handle, open, up, down, btn('复制', () => {
        remember(); const clone = structuredClone(step); group.splice(i + 1, 0, clone); commit(clone);
      }), btn(step.disabled ? '启用' : '禁用', () => { remember(); step.disabled = !step.disabled; commit(step); }),
      btn('×', () => { remember(); group.splice(i, 1); commit(); }, '删除步骤（可撤销）'));
      card.append(header);
      if (step === selected) card.append(fields(step, group));
      if (containers.includes(step.kind)) {
        const branch = step.kind === 'if' || step.kind === 'compare';
        const common = shared && !branch && step.kind !== 'instance';
        card.append(groupView(step.children ??= [], index + '.', branch ? '满足条件时添加' : step.kind === 'repeat' ? '添加循环步骤' : '为该组添加步骤', depth + 1, common));
        if (branch) card.append(groupView(step.otherwise ??= [], index + 'b.', '否则添加', depth + 1, false));
      }
      list.append(card);
    });
    if (depth < 8) list.append(picker(group, label, depth, shared));
    return list;
  }
  const undo = btn('撤销', () => history(past, future));
  const redo = btn('重做', () => history(future, past));
  function draw() {
    generation++;
    const top = el('div', 'sb-top');
    undo.disabled = !past.length; redo.disabled = !future.length;
    const recordButton = btn('● 录制步骤', () => void record(steps));
    recordButton.className = 'sb-record';
    const debug = btn('单步调试', () => void debugSteps(api, devices(), steps, log, host.ownerDocument).catch(error => report(String(error))));
    debug.disabled = !steps.length;
    top.append(el('strong', '', '执行步骤'), el('small', '', '点击步骤修改'), recordButton, debug, undo, redo);
    const list = groupView(steps, '', '添加步骤', 0);
    if (!steps.length) {
      const intro = el('div', 'sb-intro');
      intro.append(el('strong', '', '先选一个动作'), el('p', '', '可以直接在截图上选取目标，不需要手写坐标或代码。'));
      for (const kind of ['click', 'tap', 'wait', 'repeat'] as Kind[]) intro.append(btn(names[kind], () => add(steps, makeStep(kind))));
      list.prepend(intro);
    }
    host.replaceChildren(top, list);
  }
  return (value: Step[]) => { steps = value; selected = steps[0]; past = []; future = []; draw(); host.scrollTop = 0; };
}
