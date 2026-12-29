/** Python 工作台的设备发现、调试截图和 OCR 运行环境设置。 */

import type { OcrMode, RuntimeResourceProgress, RuntimeResourceStatus, RuntimeResourceVariantId } from '../../../shared/contracts';
const modeLabels = { auto: '自动选择', gpu: 'NVIDIA CUDA', directml: '通用 GPU（DirectML）', cpu: 'CPU 通用版' };
export interface SettingsPanelDeps {
  api: {
    getDebugSettings(): Promise<{ enabled: boolean; annotateScreenshots: boolean }>;
    updateDebugSettings(settings: { enabled: boolean; annotateScreenshots: boolean }): Promise<{ enabled: boolean; annotateScreenshots: boolean }>;
    getRuntimeResourceStatus(): Promise<RuntimeResourceStatus>;
    installRuntimeResources(variant: RuntimeResourceVariantId): Promise<void>;
    activateRuntimeResources(variant: OcrMode): Promise<RuntimeResourceStatus>;
    removeRuntimeResources(variant: RuntimeResourceVariantId): Promise<RuntimeResourceStatus>;
    onRuntimeResourceProgress(listener: (event: RuntimeResourceProgress) => void): () => void;
  };
  showToast(message: string, error?: boolean): void;
  /** 把工作台切到设置面板（没有工作台时为空操作）。 */
  showPanel(): void;
  refreshInstances(): void;
  /** 实例自动刷新间隔（毫秒），默认 5000。 */
  refreshIntervalMs?: number;
}

export interface SettingsPanelController {
  readSettings(): void;
  autoRefreshInstances(): boolean;
  /** 打开设置面板：同步控件状态并按需刷新 Debug 设置。 */
  openSettingsPanel(): void;
  /**
   * 面板已经显示着时同步控件与各分类页数据（重启后由工作台布局直接还原出来的
   * 设置面板走的就是这条路），不改变面板显隐也不抢焦点。
   */
  refreshPanelData(): void;
  refreshDebugSettings(): Promise<void>;
  /** 按当前自动刷新开关重建实例轮询定时器。 */
  restartInstanceRefresh(): void;
  /** 绑定设置控件的 change 事件。 */
  bind(): void;
  /** 退出前清掉轮询定时器。 */
  dispose(): void;
}

export function createSettingsPanel(deps: SettingsPanelDeps): SettingsPanelController {
  const { api, showToast, showPanel, refreshInstances } = deps;
  const settingsNav = document.querySelector<HTMLElement>('#module-settings .settings-nav');
  const refreshIntervalMs = deps.refreshIntervalMs ?? 5000;
  const autoRefresh = document.querySelector<HTMLInputElement>('#settings-auto-refresh')!;
  const debugEnabled = document.querySelector<HTMLInputElement>('#settings-debug-enabled')!;
  const debugAnnotate = document.querySelector<HTMLInputElement>('#settings-debug-annotate')!;
  const debugStatus = document.querySelector<HTMLElement>('#settings-debug-status')!;
  const runtimeResources = document.querySelector<HTMLElement>('#settings-runtime-resources')!;
  const runtimeProgress = document.querySelector<HTMLElement>('#settings-runtime-progress')!;

  let autoRefreshInstances = true;
  let instanceRefreshTimer: number | undefined;
  let resourceBusy = false;

  const resourceSize = (bytes: number): string => bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;

  function renderRuntimeResources(value: RuntimeResourceStatus): void {
    runtimeResources.textContent = '';
    const mode = value.mode ?? value.activeVariant;
    const auto = document.createElement('article');
    auto.className = 'runtime-resource-card' + (mode === 'auto' ? ' active' : '');
    auto.innerHTML = '<span class="runtime-resource-icon">自动</span><span class="runtime-resource-copy"><strong>自动选择（推荐）</strong><small>按 CUDA → DirectML → CPU 的顺序尝试初始化。</small></span><span class="runtime-resource-actions"><button type="button" data-runtime-action="activate" data-variant="auto">切换</button></span>';
    const backend = value.backend ?? value.activeVariant;
    const dml = auto.cloneNode(true) as HTMLElement;
    dml.classList.toggle('active', mode === 'directml');
    dml.querySelector('.runtime-resource-icon')!.textContent = 'GPU';
    dml.querySelector('strong')!.textContent = modeLabels.directml + (backend === 'directml' ? ' · 当前使用' : '');
    dml.querySelector('small')!.textContent = value.directmlReady ? '使用 Windows 默认显卡，支持兼容 DirectX 12 的 AMD、Intel 和 NVIDIA 显卡。' : '当前环境未安装 RapidOCR 和 ONNX Runtime DirectML 组件。';
    const switchDml = dml.querySelector('button')!;
    switchDml.dataset.variant = 'directml';
    switchDml.disabled = resourceBusy || !value.directmlReady;
    if (mode === 'directml' && value.directmlReady) switchDml.remove();
    if (mode === 'auto') {
      auto.querySelector('strong')!.textContent += ' · 当前选择';
      auto.querySelector('button')!.remove();
    } else auto.querySelector('button')!.disabled = resourceBusy || !value.variants.some(v => v.ready && v.supported);
    runtimeResources.appendChild(auto);
    runtimeResources.appendChild(dml);
    for (const item of value.variants) {
      const card = document.createElement('article');
      card.className = `runtime-resource-card${mode === item.id ? ' active' : ''}${item.supported ? '' : ' unsupported'}`;
      const icon = document.createElement('span');
      icon.className = 'runtime-resource-icon';
      icon.textContent = item.id === 'gpu' ? 'GPU' : 'CPU';
      const copy = document.createElement('span');
      copy.className = 'runtime-resource-copy';
      const title = document.createElement('strong');
      title.textContent = `${modeLabels[item.id]}${backend === item.id ? ' · 当前使用' : ''}`;
      const description = document.createElement('small');
      description.textContent = item.description;
      const meta = document.createElement('em');
      meta.textContent = item.supported
        ? `${item.ready ? `已安装 ${item.installedVersion}` : `需下载 ${resourceSize(item.downloadBytes)}`} · ${item.supportMessage ?? ''}`
        : item.supportMessage ?? '当前设备不可用';
      copy.append(title, description, meta);
      const actions = document.createElement('span');
      actions.className = 'runtime-resource-actions';
      if (!item.ready && !item.downloadBytes) {
        meta.textContent = item.supportMessage ?? '环境未就绪';
      } else if (!item.ready) {
        const install = document.createElement('button');
        install.type = 'button'; install.textContent = '安装'; install.dataset.runtimeAction = 'install'; install.dataset.variant = item.id;
        install.disabled = resourceBusy || !item.supported;
        actions.appendChild(install);
      } else if (mode !== item.id) {
        const activate = document.createElement('button');
        activate.type = 'button'; activate.textContent = '切换'; activate.dataset.runtimeAction = 'activate'; activate.dataset.variant = item.id;
        activate.disabled = resourceBusy || !item.supported;
        actions.appendChild(activate);
        // 本地源码环境只是切换 OCR 设备，不管理下载包；安装包运行时才提供删除入口。
        if (item.downloadBytes > 0 && value.activeVariant !== item.id) {
          const remove = document.createElement('button');
          remove.type = 'button'; remove.textContent = '删除'; remove.className = 'danger'; remove.dataset.runtimeAction = 'remove'; remove.dataset.variant = item.id;
          remove.disabled = resourceBusy;
          actions.appendChild(remove);
        }
      }
      card.append(icon, copy, actions);
      runtimeResources.appendChild(card);
    }
  }

  async function refreshRuntimeResources(): Promise<void> {
    renderRuntimeResources(await api.getRuntimeResourceStatus());
  }

  /** 把"配置文件里现在到底是什么"写在页面上：勾选框只有回填成功才可信。 */
  function showDebugStatus(text: string, error = false): void {
    debugStatus.className = error ? 'settings-footnote settings-footnote-error' : 'settings-footnote';
    debugStatus.textContent = text;
  }

  function debugStatusText(settings: { enabled: boolean; annotateScreenshots: boolean }): string {
    return settings.enabled
      ? `配置文件里当前是：调试截图 开（写 step-*.png / last-frame.png 与 debug/）· 标注 ${settings.annotateScreenshots ? '开' : '关'} · 改完从下次运行生效`
      : '配置文件里当前是：调试截图 关 · 一张截图都不会写 · 改完从下次运行生效';
  }

  async function refreshDebugSettings(): Promise<void> {
    try {
      const settings = await api.getDebugSettings();
      debugEnabled.checked = settings.enabled;
      debugAnnotate.checked = settings.annotateScreenshots;
      debugAnnotate.disabled = !settings.enabled;
      showDebugStatus(debugStatusText(settings));
    } catch (error) {
      // 读不到就明说。以前只有一句 toast，页面照样显示"未勾选"，看着像开关没生效。
      showDebugStatus(`读取配置失败：${String(error)}`, true);
      throw error;
    }
  }

  /**
   * 面板控件与各分类页数据在"面板该显示什么"这件事上的唯一出处。
   *
   * 设置面板的显隐归工作台布局（重启会直接还原成打开状态），分类页的切换归
   * public/settings/settings.js。这两条路径都不读配置，所以面板显示出来之后必须有人
   */
  function loadPanelData(): void {
    autoRefresh.checked = autoRefreshInstances;
    void refreshDebugSettings().catch((error) => showToast(`读取 Debug 设置失败：${String(error)}`));
    void refreshRuntimeResources().catch((error) => showToast(`读取运行环境失败：${String(error)}`, true));
  }

  /** 单个分类页的数据：切到哪一页就读哪一页，不做没人看的请求。 */
  function refreshPage(page: string | undefined): void {
    if (page === 'runtime') {
      void refreshDebugSettings().catch((error) => showToast(`读取 Debug 设置失败：${String(error)}`));
      void refreshRuntimeResources().catch((error) => showToast(`读取运行环境失败：${String(error)}`, true));
    }
  }

  function selectedPage(): string | undefined {
    return settingsNav?.querySelector<HTMLElement>('[data-settings-page][aria-selected="true"]')?.dataset.settingsPage;
  }

  /** settings.js 认的换页按键；其余按键不该触发读配置。 */
  const NAV_KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End'];

  function syncSelectedPage(event: Event): void {
    if (event.type === 'keydown' && !NAV_KEYS.includes((event as KeyboardEvent).key)) return;
    const target = event.target as HTMLElement | null;
    // 设置面板可能被移到独立窗口，跨文档用 instanceof 判断会失败。
    if (event.type === 'click' && (typeof target?.closest !== 'function' || !target.closest('[data-settings-page]'))) return;
    // settings.js 的处理器绑在按钮上，先于这里的委托执行，读到的已是切换后的选中状态。
    refreshPage(selectedPage());
  }

  function openSettingsPanel(): void {
    loadPanelData();
    showPanel();
  }

  function readSettings(): void {
    autoRefreshInstances = window.localStorage.getItem('onmyoji-studio.settings.auto-refresh') !== 'false';
  }

  function restartInstanceRefresh(): void {
    if (instanceRefreshTimer !== undefined) {
      window.clearInterval(instanceRefreshTimer);
      instanceRefreshTimer = undefined;
    }
    if (autoRefreshInstances) {
      instanceRefreshTimer = window.setInterval(() => void refreshInstances(), refreshIntervalMs);
    }
  }

  function bind(): void {
    autoRefresh.addEventListener('change', () => {
      autoRefreshInstances = autoRefresh.checked;
      window.localStorage.setItem('onmyoji-studio.settings.auto-refresh', String(autoRefreshInstances));
      restartInstanceRefresh();
    });
    const saveDebugSettings = async (): Promise<void> => {
      debugEnabled.disabled = true;
      debugAnnotate.disabled = true;
      try {
        const settings = await api.updateDebugSettings({
          enabled: debugEnabled.checked,
          annotateScreenshots: debugAnnotate.checked,
        });
        debugEnabled.checked = settings.enabled;
        debugAnnotate.checked = settings.annotateScreenshots;
        showDebugStatus(debugStatusText(settings));
        showToast(settings.enabled ? '调试截图已开启，下次运行生效' : '调试截图已关闭，不会再写任何截图');
      } catch (error) {
        showDebugStatus(`保存失败：${String(error)}`, true);
        showToast(`保存 Debug 设置失败：${String(error)}`);
        await refreshDebugSettings().catch(() => undefined);
      } finally {
        debugEnabled.disabled = false;
        debugAnnotate.disabled = !debugEnabled.checked;
        debugAnnotate.disabled = !debugEnabled.checked;
      }
    };
    debugEnabled.addEventListener('change', () => void saveDebugSettings());
    debugAnnotate.addEventListener('change', () => void saveDebugSettings());
    runtimeResources.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const button = target?.closest<HTMLButtonElement>('[data-runtime-action]');
      const id = button?.dataset.variant;
      if (!button || (id !== 'cpu' && id !== 'gpu' && id !== 'auto' && id !== 'directml') || resourceBusy) return;
      const action = button.dataset.runtimeAction;
      if (action === 'remove' && !window.confirm('删除该运行环境？以后仍可重新下载。')) return;
      void (async () => {
        resourceBusy = true;
        runtimeProgress.textContent = action === 'install' ? '正在准备下载…' : action === 'activate' ? '正在切换运行环境…' : '正在删除…';
        await refreshRuntimeResources().catch(() => undefined);
        try {
          if (action === 'install' && (id === 'cpu' || id === 'gpu')) await api.installRuntimeResources(id);
          else if (action === 'activate') {
            await api.activateRuntimeResources(id);
            showToast(`已切换到${modeLabels[id]}`);
            refreshInstances();
          } else if (action === 'remove' && (id === 'cpu' || id === 'gpu')) await api.removeRuntimeResources(id);
          runtimeProgress.textContent = action === 'install' ? '安装完成，可点击“切换”启用。' : '';
        } catch (error) {
          runtimeProgress.textContent = '';
          showToast(`${action === 'install' ? '安装' : action === 'activate' ? '切换' : '删除'}运行环境失败：${String(error)}`, true);
        } finally {
          resourceBusy = false;
          await refreshRuntimeResources().catch(() => undefined);
        }
      })();
    });
    // 分类页的显隐由 public/settings/settings.js 只切 hidden 类，数据得跟着页面读一次。
    // 点击与方向键换页都走这里；settings.js 的处理器绑在按钮上，先于这份委托执行。
    settingsNav?.addEventListener('click', syncSelectedPage);
    settingsNav?.addEventListener('keydown', syncSelectedPage);
  }

  const stopResourceProgress = api.onRuntimeResourceProgress((event) => {
    runtimeProgress.textContent = event.phase === 'downloading' && event.totalBytes > 0
      ? `${event.message} ${resourceSize(event.receivedBytes)} / ${resourceSize(event.totalBytes)}`
      : event.message;
  });

  return {
    readSettings,
    autoRefreshInstances: () => autoRefreshInstances,
    openSettingsPanel,
    refreshPanelData: loadPanelData,
    refreshDebugSettings,
    restartInstanceRefresh,
    bind,
    dispose: () => {
      stopResourceProgress();
      if (instanceRefreshTimer !== undefined) window.clearInterval(instanceRefreshTimer);
      instanceRefreshTimer = undefined;
    },
  };
}
