import type { StudioApi } from '../../../shared/contracts';
import { clickDefaults, labels, literal, validateSteps, type Step } from './step-model';
import { stepTitle } from './step-presets';

// Lazy traversal keeps even large nested loops interruptible. Each decision consumes one click.
function* walk(steps: Step[], index: number, prefix = ''): Generator<{step: Step; name: string}, boolean, boolean> {
  for (const [i, step] of steps.entries()) {
    if (step.disabled) continue;
    const name = `${prefix}${i + 1} · ${stepTitle(step) || labels[step.kind]}`;
    const matched = yield {step, name};
    if (step.kind === 'stop') return true;
    if (step.kind === 'group' || step.kind === 'popup') {
      if (yield* walk(step.children ?? [], index, `${step.text || labels[step.kind]} / `)) return true;
    }
    if (step.kind === 'instance' && (step.slot === 0 ? index > 0 : index + 1 === step.slot)) {
      if (yield* walk(step.children ?? [], index, `${name} / `)) return true;
    }
    if (step.kind === 'if' || step.kind === 'compare') {
      if (yield* walk((matched ? step.children : step.otherwise) ?? [], index, `${matched ? '满足' : '否则'} / `)) return true;
    }
    if (step.kind === 'repeat' && step.children?.some(s => !s.disabled)) {
      for (let n = 1; n <= (step.count ?? 1); n++) {
        if (yield* walk(step.children, index, `循环 ${n}/${step.count} / `)) return true;
      }
    }
  }
  return false;
}

export async function debugSteps(api: StudioApi, ids: string[], steps: Step[], log: (message: string) => void, document: Document) {
  const error = validateSteps(steps);
  if (error) throw new Error(error);
  if (!steps.some(s => !s.disabled)) throw new Error('请先启用至少一个步骤');
  const dialog = document.createElement('dialog');
  dialog.className = 'sb-debug';
  dialog.setAttribute('aria-label', '单步调试');
  dialog.innerHTML = `<header><strong>单步调试</strong><button data-end>退出</button></header>
    <label>调试实例 <select></select></label>
    <p>仅走一轮。默认只检查画面，不会点击。每按一次推进一个步骤。</p>
    <label><input type="checkbox">允许向选中实例发送真实点击</label>
    <section><small>下一步</small><h3></h3><div></div></section>
    <output aria-live="polite"></output><footer><button data-next></button></footer>`;
  const select = dialog.querySelector('select')!;
  const live = dialog.querySelector('input')!;
  const output = dialog.querySelector('output')!;
  const next = dialog.querySelector<HTMLButtonElement>('[data-next]')!;
  const end = dialog.querySelector<HTMLButtonElement>('[data-end]')!;
  const abort = new AbortController();
  const vars = new Map<string, string | number>();
  ids.forEach((id, i) => select.add(new Option(`${i + 1} · ${id}`, id)));
  if (!ids.length) select.add(new Option('离线 · 仅坐标和逻辑', ''));
  live.disabled = !ids.length;
  let iterator = walk(steps, 0);
  let current = iterator.next();
  let pendingTap = false;
  function render() {
    const value = current.done ? undefined : current.value;
    const s = value?.step;
    dialog.querySelector('h3')!.textContent = value?.name ?? '调试完成';
    dialog.querySelector('section div')!.textContent = !s ? '' : s.kind === 'tap' ? `位置 (${s.x}, ${s.y})`
      : s.kind === 'swipe' ? `仅预览 (${s.x}, ${s.y}) → (${s.endX}, ${s.endY}) · ${s.durationMs} ms`
      : s.kind === 'ocr' ? `仅预览「${s.text}」 · ±${s.randomOffset ?? clickDefaults.randomOffset}px · 等待 ${s.randomMin ?? clickDefaults.randomMin}～${s.randomMax ?? clickDefaults.randomMax} 秒，请用截图回放检查 OCR 结果`
      : s.kind === 'popup' ? '单步模式下不会自动点击弹窗。可在步骤上测试识别。'
      : s.kind === 'sync' ? `单实例调试不等待其他实例 · ${s.text}`
      : s.kind === 'sleep' ? `等待 ${s.seconds} 秒` : s.kind === 'instance' ? (s.slot ? `仅实例 ${s.slot}` : '除首个实例外')
      : s.kind === 'repeat' ? `重复 ${s.count} 次` : s.text || s.path || '';
    const real = live.checked && (s?.kind === 'tap' || s?.kind === 'click');
    next.textContent = !s ? '完成' : real ? `真实点击 · ${select.value}` : '执行这一步';
    next.classList.toggle('real', real);
  }
  select.onchange = () => {
    vars.clear(); iterator = walk(steps, select.selectedIndex); current = iterator.next(); live.checked = false; render();
  };
  live.onchange = render;
  const delay = (ms: number) => new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, ms);
    abort.signal.addEventListener('abort', finish, { once: true });
  });
  async function run(step: Step) {
    let point = step.kind === 'tap' ? { x: step.x!, y: step.y! } : undefined;
    let message = step.kind === 'log' ? step.text : '完成';
    const key = step.variable ?? '';
    const value = literal(step.text);
    if (step.kind === 'set') { vars.set(key,value); message = `${key} = ${value}`; }
    if (step.kind === 'add') {
      const old = vars.get(key) ?? 0;
      if (typeof old !== 'number' || typeof value !== 'number') throw Error('增减操作需要整数');
      vars.set(key,old + value); message = `${key} = ${old + value}`;
    }
    if (step.kind === 'log') message = message?.replace(/\{([\p{L}_][\p{L}\p{N}_]*)\}/gu, (s,k) => String(vars.get(k) ?? s));
    if (step.kind === 'compare') {
      const a = vars.get(key), op = step.operator;
      if (a === undefined) throw Error(`请先设置变量：${key}`);
      if (!['==','!=','in'].includes(op!) && typeof a !== 'number') throw Error('大小比较需要整数');
      const matched = op === 'in' ? String(a).includes(String(value)) : op === '==' ? a === value : op === '!=' ? a !== value
        : op === '>' ? a > value : op === '>=' ? a >= value : op === '<' ? a < value : a <= value;
      return { matched, message:`${key} = ${a}，${matched ? '满足条件' : '进入否则分支'}` };
    }
    if (['ocr','swipe','popup','sync'].includes(step.kind)) {
      live.checked = false;
      message = '仅预览，未实际执行。已关闭真实点击。';
    }
    if (step.kind === 'sleep') await delay((step.seconds ?? 0) * 1000);
    if (step.kind === 'instance') message = (step.slot ? select.selectedIndex + 1 === step.slot : select.selectedIndex > 0) ? '进入分组' : '跳过分组';
    if (step.kind === 'click' || step.kind === 'wait' || step.kind === 'if') {
      if (!select.value) throw new Error('识图需要先勾选运行实例');
      let until = Date.now() + (step.timeout ?? 10) * 1000;
      let attempt = 0;
      while (!abort.signal.aborted) {
        const frame = await api.checkTemplate({ template: step.path!, roi: step.roi, threshold: step.threshold ?? .85,
          maxResults: 1, scaleSearch: false, referenceResolution: [1920, 1080], instanceId: select.value });
        const hit = frame.matches[0];
        if (hit) {
          message = `匹配 ${Math.round(hit.confidence * 100)}%`;
          if (step.kind === 'click') point = {
            x: Math.round((hit.x + hit.width / 2) * 1920 / frame.width),
            y: Math.round((hit.y + hit.height / 2) * 1080 / frame.height),
          };
          break;
        }
        if (step.kind === 'if') return { matched: false, message: '未匹配，进入否则分支' };
        if (Date.now() >= until) {
          if (attempt >= (step.retries ?? 0)) throw new Error('等待超时，请检查画面或调整识别条件');
          output.textContent = `重试 ${++attempt}/${step.retries}`;
          await delay((step.delay ?? 1)*1000);
          until = Date.now() + (step.timeout ?? 10)*1000;
          continue;
        }
        await delay(250);
      }
    }
    if (point && !abort.signal.aborted) {
      const offset = step.randomOffset ?? clickDefaults.randomOffset;
      const coordinate = (center: number, size: number) => {
        const low = Math.max(0, center - offset), high = Math.min(size - 1, center + offset);
        if (center < 0 || center >= size) throw Error('点击位置超出参考画面');
        return offset ? low + Math.floor(Math.random() * (high - low + 1)) : center;
      };
      point = { x: coordinate(point.x, 1920), y: coordinate(point.y, 1080) };
      const min = step.randomMin ?? clickDefaults.randomMin, max = step.randomMax ?? clickDefaults.randomMax;
      const seconds = max ? min + Math.random() * (max - min) : 0;
      const note = max ? ` · 点击前等待 ${seconds.toFixed(3)} 秒` : '';
      if (seconds) {
        output.textContent = `准备点击 (${point.x}, ${point.y})${note}`;
        await delay(seconds * 1000);
        if (abort.signal.aborted) return { matched: false, message: '已取消' };
      }
      if (live.checked) {
        pendingTap = true; end.disabled = true;
        try { await api.tapStep(select.value, point.x, point.y); }
        finally { pendingTap = false; end.disabled = false; }
      }
      message = `${live.checked ? '已点击' : '模拟点击'} (${point.x}, ${point.y})${note}`;
    }
    return {matched:true, message};
  }
  next.onclick = async () => {
    if (current.done) return dialog.close();
    if (next.disabled) return;
    const {step, name} = current.value;
    next.disabled = live.disabled = select.disabled = true;
    output.textContent = '正在执行…';
    try {
      const result = await run(step);
      if (abort.signal.aborted) return;
      output.textContent = `${name}：${result.message}`;
      log(`[调试 · ${select.value || '离线'}] ${output.textContent}`);
      current = iterator.next(result.matched);
      render();
    } catch (error) {
      live.checked = false; render(); output.textContent = `${String(error)}。停在当前步骤。`;
    } finally { next.disabled = false; live.disabled = !ids.length; }
  };
  dialog.oncancel = event => { if (pendingTap) event.preventDefault(); else abort.abort(); };
  end.onclick = () => { abort.abort(); dialog.close(); };
  document.body.append(dialog);
  try {
    render();
    const closed = new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
    dialog.showModal(); await closed;
  } finally { abort.abort(); dialog.remove(); }
}
