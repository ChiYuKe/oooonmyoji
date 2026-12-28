import type { StudioApi } from '../../../shared/contracts';
import { clickDefaults, type Step } from './step-model';
import './step-record.css';

type Point = { x: number; y: number };
type Entry = Point & {
  frame: number;
  at: number;
  delay: number;
  crop?: string;
  path?: string;
};

const W = 1920, H = 1080;

export async function recordSteps(api: StudioApi, instanceId: string | undefined, document: Document): Promise<Step[] | undefined> {
  const dialog = document.createElement('dialog');
  dialog.className = 'step-record';
  dialog.setAttribute('aria-label', '录制步骤');
  dialog.innerHTML = `
    <header><strong>录制步骤</strong><span data-source></span>
      <button data-refresh>模拟器截图</button><button data-open>打开本地截图</button>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
    </header>
    <div class="sr-tools">
      <select aria-label="录制动作"><option value="tap">点击位置</option><option value="click">框选图片并点击中心</option></select>
      <label><input type="checkbox" data-timing>记录点击间隔</label>
      <label><input type="checkbox" data-live>同步点击真实设备</label>
      <button data-pause>暂停</button><button data-undo>撤销上次</button>
    </div>
    <p data-warning>默认仅记录，不操作设备。开启同步后会立即点击真实设备，撤销和取消不能撤回操作。</p>
    <div class="sr-stage"><canvas width="1920" height="1080" hidden></canvas><span>打开一张完整游戏截图后开始录制</span></div>
    <footer><output aria-live="polite"></output><button data-cancel>取消</button><button data-append>追加步骤</button></footer>`;
  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const button = (name: string) => get<HTMLButtonElement>(`[data-${name}]`);
  const pause = button('pause'), undo = button('undo'), append = button('append');
  const refresh = button('refresh'), open = button('open'), cancel = button('cancel');
  const timing = get<HTMLInputElement>('[data-timing]'), live = get<HTMLInputElement>('[data-live]');
  const file = get<HTMLInputElement>('[type=file]'), mode = get<HTMLSelectElement>('select');
  const status = get<HTMLOutputElement>('output'), source = get<HTMLElement>('[data-source]');
  const canvas = get<HTMLCanvasElement>('canvas');
  const ctx = canvas.getContext('2d')!;
  const clean = document.createElement('canvas');
  clean.width = W; clean.height = H;
  const entries: Entry[] = [];
  let frame = 0, deviceFrame = false, paused = false, busy = false, loading = false;
  let clock = 0, pausedAt = 0, readyAt = 0, sequence = 0;
  let drag: (Point & { id: number }) | undefined;
  let result: Step[] | undefined;

  function controls(message = '') {
    const locked = busy || loading;
    refresh.disabled = locked || !instanceId;
    open.disabled = cancel.disabled = busy;
    pause.disabled = locked || !frame;
    pause.textContent = paused ? '继续录制' : '暂停';
    mode.disabled = timing.disabled = locked;
    live.disabled = locked || !deviceFrame || !instanceId;
    undo.disabled = append.disabled = locked || !entries.length;
    append.textContent = entries.length ? `追加 ${entries.length + entries.filter(e => e.delay).length} 个步骤` : '追加步骤';
    canvas.classList.toggle('sr-locked', locked || paused);
    dialog.classList.toggle('sr-live', live.checked);
    const last = entries.at(-1);
    const tip = paused ? '已暂停' : mode.value === 'tap' ? '在画面上依次点击' : '拖动框选图片，松开即记录';
    status.textContent = message || `${frame ? tip : '请选择截图'} · 已录 ${entries.length} 次${last ? ` · 上次${last.crop ? '识图' : '点击'} (${last.x}, ${last.y})` : ''}`;
  }

  function draw(end?: Point) {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(clean, 0, 0);
    ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    entries.forEach((entry, index) => {
      if (entry.frame !== frame) return;
      ctx.fillStyle = '#115d95'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(entry.x, entry.y, 24, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(String(index + 1), entry.x, entry.y, 43);
    });
    if (drag && end && mode.value === 'click') {
      ctx.strokeStyle = '#51e6dc'; ctx.lineWidth = 4;
      ctx.strokeRect(drag.x, drag.y, end.x - drag.x, end.y - drag.y);
    }
  }

  async function load(local?: File) {
    const token = ++sequence;
    loading = true; drag = undefined; deviceFrame = false;
    if (local) live.checked = false;
    canvas.hidden = true;
    get<HTMLElement>('.sr-stage span').hidden = false;
    source.textContent = local ? '本地截图' : instanceId ?? '';
    controls(local ? '正在打开图片…' : '正在获取模拟器画面…');
    const url = local && URL.createObjectURL(local);
    let error = '';
    try {
      const image = new Image();
      image.src = url ?? (await api.captureRoi({ instanceId, referenceResolution: [W, H] })).dataUrl;
      await image.decode();
      if (token !== sequence || !dialog.open) return;
      const original = clean.getContext('2d')!;
      original.clearRect(0, 0, W, H);
      original.drawImage(image, 0, 0, W, H);
      frame++; deviceFrame = !local;
      canvas.hidden = false;
      get<HTMLElement>('.sr-stage span').hidden = true;
      draw();
    } catch (reason) {
      if (token !== sequence) return;
      live.checked = false;
      error = `无法刷新画面，已关闭设备同步：${String(reason)}`;
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (token === sequence) { loading = false; controls(error); }
    }
  }

  function point(event: PointerEvent): Point {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(W - 1, Math.floor((event.clientX - rect.left) * W / rect.width))),
      y: Math.max(0, Math.min(H - 1, Math.floor((event.clientY - rect.top) * H / rect.height))),
    };
  }
  canvas.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || drag || paused || busy || loading || performance.now() < readyAt) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, ...point(event) };
  };
  canvas.onpointermove = event => { if (drag?.id === event.pointerId && mode.value === 'click') draw(point(event)); };
  canvas.onlostpointercapture = event => { if (drag?.id === event.pointerId) { drag = undefined; draw(); } };
  canvas.onpointerup = async event => {
    if (drag?.id !== event.pointerId) return;
    const start = drag; drag = undefined; draw();
    if (paused || loading || busy) return;
    const end = point(event);
    const at = performance.now() - clock;
    const previous = entries.at(-1);
    const delay = timing.checked && previous ? Math.min(3600, Math.round((at - previous.at) / 10) / 100) : 0;
    const entry: Entry = { ...end, at, frame, delay };
    if (mode.value === 'click') {
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const w = Math.abs(start.x - end.x) + 1, h = Math.abs(start.y - end.y) + 1;
      if (w < 4 || h < 4) return controls('图片区域太小，请拖动框选至少 4 × 4 像素');
      const crop = document.createElement('canvas'); crop.width = w; crop.height = h;
      crop.getContext('2d')!.drawImage(clean, x, y, w, h, 0, 0, w, h);
      entry.crop = crop.toDataURL('image/png');
      entry.x = x + Math.floor(w / 2); entry.y = y + Math.floor(h / 2);
    } else if (Math.hypot(start.x - end.x, start.y - end.y) > 18) {
      return controls('未记录拖动，请单击目标位置');
    }
    entries.push(entry); draw(); controls();
    if (!live.checked || !instanceId || !deviceFrame) return;
    busy = true; controls('正在点击真实设备，请等待画面刷新…');
    let error = '';
    try {
      await api.tapStep(instanceId, entry.x, entry.y);
      await new Promise(resolve => setTimeout(resolve, 450));
      await load();
      if (!deviceFrame) error = status.textContent ?? '';
    } catch (reason) {
      live.checked = false; deviceFrame = false;
      error = `步骤已记录，设备点击结果未知；已关闭同步，请重新截图确认：${String(reason)}`;
    } finally {
      busy = false; readyAt = performance.now() + 150; controls(error);
    }
  };
  pause.onclick = () => {
    paused = !paused;
    if (paused) pausedAt = performance.now(); else clock += performance.now() - pausedAt;
    controls();
  };
  undo.onclick = () => { entries.pop(); draw(); controls(); };
  mode.onchange = () => controls();
  live.onchange = () => controls(live.checked ? `已开启真实点击 · ${instanceId} · 此后点击会立即操作该设备` : '已关闭真实点击');
  refresh.onclick = () => void load();
  open.onclick = () => file.click();
  file.onchange = () => {
    const local = file.files?.[0]; file.value = '';
    if (local && !busy) void load(local);
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  append.onclick = async () => {
    if (busy || loading || !entries.length) return;
    busy = true; controls('正在保存录制步骤…');
    try {
      const steps: Step[] = [];
      for (const entry of entries) {
        if (entry.delay) steps.push({ kind: 'sleep', seconds: entry.delay });
        if (entry.crop) {
          entry.path ??= await api.saveTemplate({ filename: `steps/record-${crypto.randomUUID()}.png`, dataUrl: entry.crop });
          steps.push({ kind: 'click', path: entry.path, timeout: 10, threshold: .85, ...clickDefaults });
        } else steps.push({ kind: 'tap', x: entry.x, y: entry.y, ...clickDefaults });
      }
      result = steps; dialog.close();
    } catch (error) { busy = false; controls(`保存失败，可重试：${String(error)}`); }
  };
  document.body.append(dialog);
  try {
    const closed = new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
    dialog.showModal();
    if (instanceId) void load(); else controls('未选择实例，可以打开本地截图录制');
    await closed;
    return result;
  } finally { sequence++; dialog.remove(); }
}
