import { ArrowLeft, ChevronDown, Copy, LayoutGrid, List, Minus, Play, RefreshCw, Search, Square, X, createIcons } from 'lucide';
import 'dockview/dist/styles/dockview.css';
import { createScriptPanel } from '../features/overview/index';
import type { RuntimeStateEvent } from '../../shared/contracts';
import { createWorkbenchFrame, type WorkbenchFrameController, type WorkbenchPanelId } from '../shell/docking/index';
import { createImpactConfirm } from '../ui/impact-confirm';
import { registerMcpApproval } from '../ui/mcp-approval';
import { createRuntimeLog } from './runtime-events';
import { createSettingsPanel } from '../features/settings/panel';
import { installTitlebarMenuBar } from '../shell/titlebar-menus';
import { createStudioNavigation } from '../shell/studio-navigation';
import { installTeamBuilderPages } from '../features/shikigami/atlas';
import { installTeamBuilderResizer } from '../features/souls/components/team-builder-layout';
import { installDuelPredictionPanel } from '../features/duel/prediction/view';
import { installDuelLive } from '../features/duel/live/view';
import { installSoulCalculator } from '../features/souls/calculator/index';
import { installSoulOptimizer } from '../features/souls/optimizer/view';
import { installSoulSpeedCalculator } from '../features/souls/calculator/speed';
import { installSoulWorkspace } from '../features/souls/inventory/workspace';
import { installSoulCommunityPanels } from '../features/souls/community/view';
import { soulCatalog } from '../../shared/soul-catalog-data';
import SoulOptimizerWorker from '../features/souls/optimizer/worker?worker';
import '../styles/workbench.css';

const api = window.onmyoji;
const desktopIcons = { ArrowLeft, ChevronDown, Copy, LayoutGrid, List, Minus, Play, RefreshCw, Search, Square, X };
const runtimeLogFrame = document.querySelector<HTMLIFrameElement>('#runtime-log-frame')!;
let workbenchFrame: WorkbenchFrameController | undefined;
const navigation = createStudioNavigation(id => {
  if (id === 'settings') settings.openSettingsPanel();
  else if (id === 'write' || id === 'overview') {
    workbenchFrame?.show('overview');
    scriptPanel.setWriting(id === 'write');
    workbenchFrame?.setWriting(scriptPanel.isWriting());
    navigation.sync('overview');
  } else workbenchFrame?.show(id);
}, () => scriptPanel.isWriting());
const scriptPanel = createScriptPanel(api,
  message => showToast(message, true),
  () => workbenchFrame?.show('overview'),
  () => { if (workbenchFrame?.isOpen('runtime')) workbenchFrame.show('runtime'); },
  editing => workbenchFrame?.setEditing(editing),
);
let toastTimer: number | undefined;
let visionTestOpening = false;
let liveViewOpening = false;

const impactConfirmModal = document.querySelector<HTMLElement>('#impact-confirm-modal')!;
const impactConfirmTitle = document.querySelector<HTMLElement>('#impact-confirm-title')!;
const impactConfirmSubtitle = document.querySelector<HTMLElement>('#impact-confirm-subtitle')!;
const impactConfirmBody = document.querySelector<HTMLElement>('#impact-confirm-body')!;
const impactConfirmOk = document.querySelector<HTMLButtonElement>('#impact-confirm-ok')!;
const impactConfirmCancel = document.querySelector<HTMLButtonElement>('#impact-confirm-cancel')!;
const impactConfirmClose = document.querySelector<HTMLButtonElement>('#impact-confirm-close')!;
/** 第三个动作（外部文件变化的「对比」等）；缺省时隐藏。 */
const impactConfirmExtra = document.querySelector<HTMLButtonElement>('#impact-confirm-extra')!;
const impactConfirm = createImpactConfirm(
  impactConfirmModal, impactConfirmTitle, impactConfirmSubtitle, impactConfirmBody,
  impactConfirmOk, impactConfirmCancel, impactConfirmClose, impactConfirmExtra,
);
// MCP 门控操作的确认走同一个弹窗；答案由主进程写回 artifacts/mcp-approvals。
const stopApproval = registerMcpApproval(api, impactConfirm);

const settings = createSettingsPanel({
  api,
  showToast,
  showPanel: () => { workbenchFrame?.show('settings'); },
  refreshInstances: scriptPanel.refreshInstances,
});

const runtimeLog = createRuntimeLog({ frame: runtimeLogFrame });
runtimeLogFrame.addEventListener('load', () => runtimeLog.markReady());
if (runtimeLogFrame.contentDocument?.readyState === 'complete') queueMicrotask(() => runtimeLog.markReady());

function showToast(message: string, error = false): void {
  const toast = document.querySelector<HTMLElement>('#app-toast')!;
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.classList.remove('hidden');
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.add('hidden'), 3600);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function updateRuntimeState(event: RuntimeStateEvent): void {
  navigation.setState(event.sessionState ?? event.state);
  if (event.state === 'running') {
    const update = event.continuing ? runtimeLog.updateRun : runtimeLog.beginRun;
    update({
      script: event.script || 'Python',
      instance: event.sources?.length ? event.sources.length + ' 个实例' : scriptPanel.deviceLabel(event.instance || ''),
      startedAt: event.startedAt ?? Date.now(), status: 'running', sources: event.sources,
    });
  } else if (event.state !== 'stopping') {
    runtimeLog.finishRun({ code: event.exitCode ?? (event.state === 'failed' ? -1 : 0), signal: null, stopped: event.state === 'idle' });
  }
}

function updateMaximizedState(maximized: boolean): void {
  const button = document.querySelector<HTMLButtonElement>('#window-maximize')!;
  const menuButton = document.querySelector<HTMLButtonElement>('#menu-window-maximize')!;
  button.title = maximized ? '还原' : '最大化';
  button.setAttribute('aria-label', maximized ? '还原' : '最大化');
  button.classList.toggle('maximized', maximized);
  button.innerHTML = `<i data-lucide="${maximized ? 'copy' : 'square'}"></i>`;
  menuButton.firstElementChild!.textContent = maximized ? '还原' : '最大化';
  createIcons({ icons: desktopIcons, root: button });
}

function closeTitlebarMenus(): void {
  document.querySelectorAll('.menu-root.open').forEach(menu => {
    menu.classList.remove('open');
    menu.querySelector('.menu-trigger')?.setAttribute('aria-expanded', 'false');
  });
}

function updateDockMenuState(): void {
  navigation.sync(workbenchFrame?.activePanelId());
  document.querySelectorAll<HTMLButtonElement>('[data-workbench-panel]').forEach(button => {
    const open = workbenchFrame?.isOpen(button.dataset.workbenchPanel as WorkbenchPanelId) ?? false;
    button.setAttribute('aria-checked', String(open));
    button.classList.toggle('checked', open);
  });
}

function popoutActivePanel(): void {
  const panel = workbenchFrame?.activePanelId();
  if (panel && panel !== 'overview') workbenchFrame?.popout(panel);
}

async function openVisionTest(): Promise<void> {
  if (visionTestOpening) return;
  const selectedInstance = scriptPanel.selectedDevice();
  if (!selectedInstance) {
    showToast('未检测到运行实例，请先启动 MuMu 模拟器', true);
    return;
  }
  visionTestOpening = true;
  try {
    await api.openVisionTest(selectedInstance);
  } catch (error) {
    showToast(`打开画面测试工具失败：${errorMessage(error)}`, true);
  } finally {
    visionTestOpening = false;
  }
}

/**
 * 打开独立窗口的实时视觉监视：显示正在运行的脚本每一步“眼中的画面”
 * （模板匹配框 / ROI / OCR / 点击轨迹 / 当前节点状态）。
 */
async function openLiveView(yoloMode = false): Promise<void> {
  if (liveViewOpening) return;
  const selectedInstance = scriptPanel.selectedDevice();
  if (!selectedInstance) {
    showToast('未检测到运行实例，请先启动 MuMu 模拟器', true);
    return;
  }
  liveViewOpening = true;
  try {
    await api.openLiveView(selectedInstance, yoloMode);
  } catch (error) {
    showToast(`打开${yoloMode ? 'YOLO 实时检测' : '实时视觉监视'}失败：${errorMessage(error)}`, true);
  } finally {
    liveViewOpening = false;
  }
}

/** 用系统默认程序打开项目 README 使用说明。 */
async function openHelpReadme(): Promise<void> {
  try {
    await api.openReadme();
  } catch (error) {
    showToast(`打开使用说明失败：${errorMessage(error)}`, true);
  }
}

/** 在设置面板中打开“关于”页。 */
function openAboutPage(): void {
  workbenchFrame?.show('settings');
  window.setTimeout(() => {
    document.querySelector<HTMLButtonElement>('#settings-tab-about')?.click();
  }, 0);
}

let disposeSoulCalculator: (() => void) | undefined;
let disposeSoulOptimizer: (() => void) | undefined;
let disposeSoulCommunity: (() => void) | undefined;
let disposeTeamBuilderPages: (() => void) | undefined;
let disposeTeamBuilderResizer: (() => void) | undefined;
let disposeDuelPrediction: (() => void) | undefined;
let disposeDuelLive: (() => void) | undefined;

function bindUi(): void {
  const openSoulCalculator = (): void => {
    workbenchFrame?.show('soulCalculator');
  };
  const calculateHost = document.createElement('section');
  const communityHost = document.createElement('section');
  const speedHost = document.createElement('section');
  const speedCalculator = installSoulSpeedCalculator(speedHost, api, () => new SoulOptimizerWorker());
  const soulWorkspace = installSoulWorkspace(document.querySelector<HTMLElement>('#module-soul-optimizer')!, calculateHost, communityHost, speedHost, api);
  const soulCommunity = installSoulCommunityPanels(
    communityHost,
    document.querySelector<HTMLElement>('#module-soul-community-upload')!,
    api, soulCatalog.suits,
    // 社区在配装工作区右侧对照，用户拆出去后继续聚焦原窗口。
    upload => (upload
      ? workbenchFrame?.showFloating('soulCommunityUpload')
      : (workbenchFrame?.show('soulOptimizer'), soulWorkspace.show('community'))),
    document.querySelector<HTMLButtonElement>('#user-account')!,
  );
  disposeSoulCommunity = soulCommunity.dispose;
  // 御魂配装和设置/概览一样是工作台里的可停靠面板；点击工具栏「配装计算」时由停靠布局把它显示到前面。
  const soulOptimizer = installSoulOptimizer(
    calculateHost,
    api,
    () => new SoulOptimizerWorker(),
    { open: () => { workbenchFrame?.show('soulOptimizer'); soulWorkspace.show('calculate'); }, openCalculator: openSoulCalculator, community: soulCommunity },
  );
  disposeSoulOptimizer = () => { soulWorkspace.dispose(); soulOptimizer.dispose(); speedCalculator.dispose(); };
  disposeSoulCalculator = installSoulCalculator(document.querySelector<HTMLElement>('#team-builder-soul-calculator')!, api, soulOptimizer, speedCalculator);
  disposeTeamBuilderPages = installTeamBuilderPages(document.querySelector<HTMLElement>('#module-onmyoji-team-builder')!, api);
  disposeTeamBuilderResizer = installTeamBuilderResizer(
    document.querySelector<HTMLElement>('#module-onmyoji-team-builder')!,
    document.querySelector<HTMLElement>('#team-builder-resizer')!,
    api,
  );
  disposeDuelPrediction = installDuelPredictionPanel(document.querySelector<HTMLElement>('#module-duel-prediction')!);
  disposeDuelLive = installDuelLive(document.querySelector<HTMLElement>('#module-duel-prediction')!);
  document.querySelectorAll<HTMLButtonElement>('[data-python-command]').forEach(button => {
    button.onclick = () => {
      workbenchFrame?.show('overview');
      document.querySelector<HTMLElement>('.python-workspace')?.dispatchEvent(
        new CustomEvent('studio-python-command', { detail: button.dataset.pythonCommand })
      );
    };
  });
  document.querySelectorAll<HTMLElement>('[data-app-command]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.appCommand === 'settings') settings.openSettingsPanel();
      if (button.dataset.appCommand === 'visionTest') void openVisionTest();
      if (button.dataset.appCommand === 'liveView') void openLiveView();
      if (button.dataset.appCommand === 'yoloLiveView') void openLiveView(true);
      if (button.dataset.appCommand === 'onmyojiTeamBuilder') {
        workbenchFrame?.show('onmyojiTeamBuilder');
      }
      if (button.dataset.appCommand === 'soulCalculator') {
        openSoulCalculator();
      }
      if (button.dataset.appCommand === 'soulSpeed') {
        workbenchFrame?.show('soulOptimizer');
        soulWorkspace.show('speed');
      }
      if (button.dataset.appCommand === 'soulOptimizer') soulOptimizer.open();
      if (button.dataset.appCommand === 'duelPrediction') workbenchFrame?.show('duelPrediction');
      if (button.dataset.appCommand === 'help') void openHelpReadme();
      if (button.dataset.appCommand === 'about') openAboutPage();
    });
  });
  settings.bind();
  document.querySelectorAll<HTMLButtonElement>('[data-workbench-panel]').forEach((button) => {
    button.addEventListener('click', () => {
      const panelId = button.dataset.workbenchPanel as WorkbenchPanelId;
      if (panelId === 'settings') {
        if (workbenchFrame?.isOpen('settings')) workbenchFrame.toggle('settings');
        else settings.openSettingsPanel();
      }
      else if (panelId !== 'overview') workbenchFrame?.toggle(panelId);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-dock-command]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.dockCommand === 'popoutActive') popoutActivePanel();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-layout-command]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.layoutCommand === 'reset') workbenchFrame?.resetLayout();
    });
  });
  installTitlebarMenuBar(closeTitlebarMenus);
  document.querySelectorAll<HTMLElement>('[data-window-command]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.windowCommand === 'minimize') void api.minimizeWindow();
      if (button.dataset.windowCommand === 'toggleMaximize') void api.toggleMaximizeWindow().then(updateMaximizedState);
    });
  });
  document.querySelector('#window-minimize')!.addEventListener('click', () => void api.minimizeWindow());
  document.querySelector('#window-maximize')!.addEventListener('click', async () => updateMaximizedState(await api.toggleMaximizeWindow()));
  document.querySelector('#window-close')!.addEventListener('click', () => void api.closeWindow());
  document.addEventListener('click', closeTitlebarMenus);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeTitlebarMenus();
    if (event.key === 'F6' && event.shiftKey && !event.altKey && !event.ctrlKey) {
      event.preventDefault();
      popoutActivePanel();
    }
  });
  window.addEventListener('blur', closeTitlebarMenus);
}

window.addEventListener('message', (event: MessageEvent) => {
  const runtimeEnvelope = event.data;
  if (event.source === runtimeLogFrame.contentWindow && runtimeEnvelope?.source === 'desktop-run-log') {
    const type = runtimeEnvelope.message?.type;
    if (type === 'ready') {
      runtimeLog.markReady();
    } else if (type === 'stopScriptInstance' && typeof runtimeEnvelope.message?.sourceId === 'string') {
      void api.stopScriptInstance(runtimeEnvelope.message.sourceId)
        .catch(error => showToast(errorMessage(error), true));
    } else if (type === 'clear') {
      runtimeLog.clear();
    }
    return;
  }

});

async function start(): Promise<void> {
  window.StudioTooltip?.install({
    bridge: 'receive', assetPreview: true, ariaLabelTags: /^(BUTTON|INPUT|SELECT)$/,
    trimText: true, repositionOnResize: true, hideOnScroll: true, receiverFrames: () => [runtimeLogFrame],
  });
  workbenchFrame = createWorkbenchFrame(updateDockMenuState, () => showToast('无法打开独立模块窗口', true));
  updateDockMenuState();
  createIcons({ icons: desktopIcons });
  bindUi();
  api.onRuntimeOutput(event => runtimeLog.appendOutput(event));
  api.onRuntimeState(updateRuntimeState);
  api.onRuntimeLogClear(() => runtimeLog.clear());
  api.onRunEvent(event => runtimeLog.appendRunEvent(event));
  api.onWindowMaximized(updateMaximizedState);
  void api.isWindowMaximized().then(updateMaximizedState);
  settings.readSettings();
  if (workbenchFrame.isOpen('settings')) settings.refreshPanelData();
  const root = await scriptPanel.mount(document.querySelector<HTMLElement>('.python-workspace')!);
  document.querySelector<HTMLElement>('#settings-project-root')!.textContent = root;
  settings.restartInstanceRefresh();
}

window.addEventListener('beforeunload', () => {
  stopApproval();
  settings.dispose();
  scriptPanel.dispose();
  disposeTeamBuilderResizer?.();
  disposeDuelPrediction?.();
  disposeDuelLive?.();
  disposeSoulCalculator?.();
  disposeSoulOptimizer?.();
  disposeSoulCommunity?.();
  disposeTeamBuilderPages?.();
  workbenchFrame?.dispose();
});

void start().catch(error => showToast('初始化失败 ' + errorMessage(error), true));
