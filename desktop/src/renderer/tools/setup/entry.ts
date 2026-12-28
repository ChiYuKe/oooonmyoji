import type {
  RuntimeResourceProgress,
  RuntimeResourceStatus,
  RuntimeResourceVariantId,
  RuntimeResourceVariantStatus,
} from '../../../shared/contracts';

const bar = document.querySelector<HTMLElement>('#bar')!;
const status = document.querySelector<HTMLElement>('#status')!;
const detail = document.querySelector<HTMLElement>('#detail')!;
const options = document.querySelector<HTMLElement>('#runtime-options')!;
const installButton = document.querySelector<HTMLButtonElement>('#install')!;
let selected: RuntimeResourceVariantId = 'cpu';
let current: RuntimeResourceStatus | undefined;
let busy = false;

document.querySelector('#setup-minimize')?.addEventListener('click', () => void window.onmyoji.minimizeWindow());
document.querySelector('#setup-maximize')?.addEventListener('click', () => void window.onmyoji.toggleMaximizeWindow());
document.querySelector('#setup-close')?.addEventListener('click', () => void window.onmyoji.closeWindow());

function size(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

function selectedVariant(): RuntimeResourceVariantStatus | undefined {
  return current?.variants.find((item) => item.id === selected);
}

function renderOptions(): void {
  options.textContent = '';
  for (const item of current?.variants ?? []) {
    const label = document.createElement('label');
    label.className = `setup-runtime-option${item.id === selected ? ' selected' : ''}${item.supported ? '' : ' disabled'}`;
    label.innerHTML = `<input type="radio" name="runtime-variant" value="${item.id}">
      <span class="setup-runtime-badge">${item.id === 'gpu' ? 'GPU' : 'CPU'}</span>
      <span class="setup-runtime-copy"><strong></strong><span class="setup-runtime-description"></span><span class="setup-runtime-meta"></span></span>`;
    label.querySelector('strong')!.textContent = item.label;
    label.querySelector<HTMLElement>('.setup-runtime-description')!.textContent = item.description;
    label.querySelector<HTMLElement>('.setup-runtime-meta')!.textContent = item.supported
      ? `${size(item.downloadBytes)} · ${item.id === 'cpu' ? '推荐' : item.supportMessage ?? '可用'}`
      : item.supportMessage ?? '当前设备不可用';
    const input = label.querySelector<HTMLInputElement>('input')!;
    input.checked = item.id === selected;
    input.disabled = !item.supported || busy;
    input.addEventListener('change', () => {
      if (!input.checked || busy) return;
      selected = item.id;
      renderOptions();
      showSelection(item);
    });
    options.appendChild(label);
  }
  installButton.disabled = busy || !selectedVariant()?.supported;
}

function showSelection(item: RuntimeResourceVariantStatus): void {
  const receivedBytes = item.cachedBytes ?? 0;
  renderProgress({ variant: item.id, phase: 'checking', receivedBytes, totalBytes: item.downloadBytes,
    message: receivedBytes ? '已保留上次下载进度' : `已选择${item.label}` });
}

function renderProgress(event: RuntimeResourceProgress): void {
  if (event.variant !== selected) return;
  const item = selectedVariant();
  if (item) item.cachedBytes = event.receivedBytes;
  status.textContent = status.title = event.message;
  const ratio = event.totalBytes > 0 ? Math.min(1, event.receivedBytes / event.totalBytes) : 0;
  bar.style.width = `${ratio * 100}%`;
  detail.textContent = `${size(event.receivedBytes)} / ${size(event.totalBytes)}`;
  if (event.phase === 'checking' || event.phase === 'failed') {
    installButton.textContent = ratio === 1 ? '继续安装' : ratio > 0 ? '继续下载'
      : event.phase === 'failed' ? '重试' : '安装并继续';
  }
}

async function install(): Promise<void> {
  const item = selectedVariant();
  if (!item || !item.supported || busy) return;
  busy = true;
  installButton.textContent = '正在安装…';
  renderOptions();
  try {
    renderProgress({ variant: selected, phase: 'downloading', receivedBytes: item.cachedBytes ?? 0, totalBytes: item.downloadBytes, message: '正在检查本地资源…' });
    if (!item.ready) await window.onmyoji.installRuntimeResources(selected);
    await window.onmyoji.activateRuntimeResources(selected);
  } catch (error) {
    renderProgress({
      variant: selected, phase: 'failed', receivedBytes: item.cachedBytes ?? 0, totalBytes: item.downloadBytes,
      message: (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''),
    });
    busy = false;
    renderOptions();
  }
}

async function initialize(): Promise<void> {
  current = await window.onmyoji.getRuntimeResourceStatus();
  const preferred = current.variants.find((item) => item.cachedBytes && item.supported)
    ?? current.variants.find((item) => item.id === current?.activeVariant && item.supported)
    ?? current.variants.find((item) => item.id === 'cpu' && item.supported)
    ?? current.variants.find((item) => item.supported);
  if (preferred) selected = preferred.id;
  renderOptions();
  const item = selectedVariant();
  if (item) showSelection(item);
  else status.textContent = '没有可用的运行环境';
}

window.onmyoji.onRuntimeResourceProgress(renderProgress);
installButton.addEventListener('click', () => void install());
void initialize().catch((error) => {
  status.textContent = error instanceof Error ? error.message : String(error);
  installButton.disabled = true;
});
