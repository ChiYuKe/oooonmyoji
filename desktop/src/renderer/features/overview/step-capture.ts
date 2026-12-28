import type { StudioApi } from '../../../shared/contracts';
import './step-capture.css';

type Point = { x: number; y: number };
type Capture = Point & { path?: string; endX?: number; endY?: number };
const WIDTH = 1920;
const HEIGHT = 1080;

export async function captureStep(
  api: StudioApi, instanceId: string | undefined, mode: 'point' | 'image' | 'swipe', document: Document,
): Promise<Capture | undefined> {
  const crop = mode === 'image';
  const swipe = mode === 'swipe';
  const title = swipe ? '绘制滑动路线' : crop ? '框选识别图片' : '选择点击位置';
  const dialog = document.createElement('dialog');
  dialog.className = 'step-capture';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `
    <header><strong>${title}</strong>
      <button type="button" data-refresh>重新截图</button>
      <button type="button" data-open>打开本地截图</button>
      <input type="file" hidden accept="image/png,image/jpeg,image/webp">
    </header>
    <div class="step-capture-stage">
      <canvas width="1920" height="1080" hidden></canvas>
      <span>请选择一张完整的游戏截图</span>
    </div>
    <footer><output aria-live="polite"></output>
      <button type="button" data-cancel>取消</button>
      <button type="button" data-confirm disabled>${swipe ? '使用路线' : crop ? '保存模板' : '确认位置'}</button>
    </footer>`;
  const canvas = dialog.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  // Keep the source separate so selection marks never become part of a template.
  const source = document.createElement('canvas');
  source.width = WIDTH;
  source.height = HEIGHT;
  const output = dialog.querySelector('output')!;
  const file = dialog.querySelector('input')!;
  const refresh = dialog.querySelector<HTMLButtonElement>('[data-refresh]')!;
  const open = dialog.querySelector<HTMLButtonElement>('[data-open]')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-cancel]')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('[data-confirm]')!;
  let start: Point | undefined;
  let end: Point | undefined;
  let pointer: number | undefined;
  let saving = false;
  let sequence = 0;
  let result: Capture | undefined;

  function selection() {
    if (!start || !end) return;
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    return { x, y, w: Math.abs(end.x - start.x) + 1, h: Math.abs(end.y - start.y) + 1 };
  }

  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(source, 0, 0);
    const rect = selection();
    confirm.disabled = true;
    if (!rect || !end || !start) {
      output.textContent = swipe ? '按住起点，拖到终点后松开。这里只绘制路线，不会操作设备。' : crop ? '按住鼠标拖出识别区域，尽量只框选目标图案。' : '点击画面选择位置，可再次点击调整。';
      return;
    }
    const { x, y, w, h } = rect;
    ctx.strokeStyle = '#51e6dc';
    ctx.lineWidth = 4;
    if (swipe) {
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      ctx.beginPath(); ctx.arc(start.x, start.y, 10, 0, Math.PI * 2);
      ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y);
      for (const tip of [angle + .5, angle - .5]) {
        ctx.moveTo(end.x, end.y); ctx.lineTo(end.x - 28 * Math.cos(tip), end.y - 28 * Math.sin(tip));
      }
      ctx.stroke();
      output.textContent = `起点 (${start.x}, ${start.y}) → 终点 (${end.x}, ${end.y})`;
      if (start.x === end.x && start.y === end.y) return;
    } else if (crop) {
      ctx.fillStyle = 'rgba(0,0,0,.48)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.drawImage(source, x, y, w, h, x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      if (w < 4 || h < 4) {
        output.textContent = '请拖动鼠标，框选至少 4 × 4 像素的区域。';
        return;
      }
      output.textContent = `区域 ${w} × ${h}　左上角 (${x}, ${y})`;
    } else {
      ctx.beginPath();
      ctx.arc(end.x, end.y, 16, 0, 2 * Math.PI);
      ctx.moveTo(end.x - 28, end.y);
      ctx.lineTo(end.x + 28, end.y);
      ctx.moveTo(end.x, end.y - 28);
      ctx.lineTo(end.x, end.y + 28);
      ctx.stroke();
      output.textContent = `点击位置 (${end.x}, ${end.y})　参考分辨率 1920 × 1080`;
    }
    confirm.disabled = pointer !== undefined;
  }

  function position(event: PointerEvent): Point {
    const box = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(WIDTH - 1, Math.floor((event.clientX - box.left) * WIDTH / box.width))),
      y: Math.max(0, Math.min(HEIGHT - 1, Math.floor((event.clientY - box.top) * HEIGHT / box.height))),
    };
  }
  canvas.onpointerdown = event => {
    if (event.button !== 0 || saving || pointer !== undefined) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    start = end = position(event);
    draw();
  };
  canvas.onpointermove = event => {
    if (pointer !== event.pointerId) return;
    end = position(event);
    draw();
  };
  canvas.onpointerup = event => {
    if (pointer !== event.pointerId) return;
    pointer = undefined;
    end = position(event);
    draw();
  };
  canvas.onlostpointercapture = event => {
    if (pointer !== event.pointerId) return;
    pointer = start = end = undefined;
    draw();
  };

  async function load(local?: File) {
    const request = ++sequence;
    pointer = start = end = undefined;
    confirm.disabled = refresh.disabled = canvas.hidden = true;
    const hint = dialog.querySelector('span')!;
    hint.hidden = false;
    output.textContent = local ? '正在读取图片…' : '正在获取模拟器画面…';
    try {
      const image = new Image();
      image.src = local ? URL.createObjectURL(local) : (await api.captureRoi({
        instanceId: instanceId!, referenceResolution: [WIDTH, HEIGHT],
      })).dataUrl;
      try {
        await image.decode();
        if (request !== sequence || !dialog.open) return;
        const original = source.getContext('2d')!;
        original.clearRect(0, 0, WIDTH, HEIGHT);
        original.drawImage(image, 0, 0, WIDTH, HEIGHT);
        hint.hidden = true;
        canvas.hidden = false;
        draw();
      } finally {
        if (local) URL.revokeObjectURL(image.src);
      }
    } catch (error) {
      if (request === sequence) output.textContent = `${local ? '图片读取失败' : '截图失败，可打开本地截图'}：${String(error)}`;
    } finally {
      if (request === sequence) refresh.disabled = !instanceId;
    }
  }
  refresh.disabled = !instanceId;
  refresh.onclick = () => void load();
  open.onclick = () => file.click();
  file.onchange = () => {
    const local = file.files?.[0];
    file.value = '';
    if (local) void load(local);
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  confirm.onclick = async () => {
    const rect = selection();
    if (!rect || !start || !end || confirm.disabled) return;
    if (!crop) {
      result = swipe ? { ...start, endX: end.x, endY: end.y } : end;
      dialog.close();
      return;
    }
    saving = cancel.disabled = open.disabled = refresh.disabled = confirm.disabled = true;
    output.textContent = '正在保存模板…';
    try {
      const { x, y, w, h } = rect;
      const tile = document.createElement('canvas');
      tile.width = w;
      tile.height = h;
      tile.getContext('2d')!.drawImage(source, x, y, w, h, 0, 0, w, h);
      const path = await api.saveTemplate({ filename: `steps/step-${Date.now()}.png`, dataUrl: tile.toDataURL('image/png') });
      result = { x: x + Math.floor(w / 2), y: y + Math.floor(h / 2), path };
      dialog.close();
    } catch (error) {
      saving = cancel.disabled = open.disabled = confirm.disabled = false;
      refresh.disabled = !instanceId;
      output.textContent = `保存失败：${String(error)}`;
    }
  };
  document.body.append(dialog);
  try {
    const closed = new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
    dialog.showModal();
    if (instanceId) void load();
    else output.textContent = '未选择实例，可打开本地截图进行标注。';
    await closed;
    return result;
  } finally {
    sequence++;
    dialog.remove();
  }
}
