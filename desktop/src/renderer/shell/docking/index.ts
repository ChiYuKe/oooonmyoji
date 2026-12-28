/** Python 工作台面板、布局与弹窗。 */
import {
  createDockview,
  DockviewGroupPanel,
  themeVisualStudio,
  type DockviewApi,
  type GroupPanelPartInitParameters,
  type IGroupHeaderProps,
  type IContentRenderer,
  type IHeaderActionsRenderer,
  type IDockviewGroupPanel,
  type IDockviewPanel,
  type ITabRenderer,
  type TabPartInitParameters,
} from 'dockview';
import { createElement, ExternalLink } from 'lucide';
import { isStudioPage } from '../studio-navigation';
import {
  LAYOUT_STORAGE_KEY,
  WORKBENCH_LAYOUT_STORAGE_KEY,
  POPOUT_ALWAYS_ON_TOP_STORAGE_KEY,
  WORKBENCH_MODE_KEY,
  clearPersistedLayout,
  mergeCommunityComparisonLayout,
  persistLayout,
  readPersistedLayout,
  resolveDropOverlayModel,
  stripHiddenGroupHeaders,
} from './layout';
import {
  registerDockBackGesture,
  registerDraggedSourceGroupVacancy,
  registerOutsidePopoutGesture,
  installTabStripWindowDragToggle,
} from './gestures';
import { installPopoutAlwaysOnTop } from './popout-topmost';
import { installGroupRelayout } from './relayout';
import type { PopoutTopmostStorage } from './popout-topmost';

/** 顶置偏好读写：JSON 存在布局存储里，两套 dockview 实例共用同一份。 */
const popoutTopmostStorage = (): PopoutTopmostStorage => ({
  read: () => {
    try {
      return JSON.parse(readPersistedLayout(POPOUT_ALWAYS_ON_TOP_STORAGE_KEY) ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  },
  write: (flags) => persistLayout(POPOUT_ALWAYS_ON_TOP_STORAGE_KEY, JSON.stringify(flags)),
});

export type SharedDockPanelId = 'contentBrowser' | 'runtime';
export type WorkbenchPanelId = 'overview' | 'settings' | 'onmyojiTeamBuilder' | 'soulCalculator' | 'soulOptimizer' | 'soulCommunityUpload' | 'duelPrediction' | 'referenceViewer' | 'runConfig' | SharedDockPanelId;


export interface DockPanelDefinition {
  title: string;
  moduleElementId: string;
  reference?: WorkbenchPanelId;
  direction?: 'within' | 'left' | 'right' | 'above' | 'below';
  initialWidth?: number;
  initialHeight?: number;
  minimumWidth?: number;
  minimumHeight?: number;
  inactive?: boolean;
}

export interface WorkbenchFrameController {
  readonly dockviewApi: DockviewApi;
  setEditing(editing: boolean): void;
  setWriting(writing: boolean): void;
  isOpen(panelId: WorkbenchPanelId): boolean;
  show(panelId: WorkbenchPanelId): void;
  /** 首次打开时浮动；再次打开时保留已有停靠位置。 */
  showFloating(panelId: WorkbenchPanelId): void;
  toggle(panelId: WorkbenchPanelId): void;
  popout(panelId: WorkbenchPanelId): void;
  activePanelId(): WorkbenchPanelId | undefined;
  resetLayout(): void;
  markDragHandled(): void;
  dispose(): void;
}

const WORKBENCH_PANEL_DEFINITIONS: Record<WorkbenchPanelId, DockPanelDefinition> = {
  overview: {
    title: '任务与脚本',
    moduleElementId: 'module-overview',
    minimumWidth: 480,
    minimumHeight: 360,
  },
  settings: {
    title: '设置',
    moduleElementId: 'module-settings',
    reference: 'overview',
    direction: 'within',
    minimumWidth: 300,
    minimumHeight: 220,
  },
  referenceViewer: {
    title: '引用查看器',
    moduleElementId: 'module-reference-viewer',
    reference: 'overview',
    direction: 'right',
    initialWidth: 680,
    minimumWidth: 420,
    minimumHeight: 300,
  },
  onmyojiTeamBuilder: {
    title: '式神图鉴',
    moduleElementId: 'module-onmyoji-team-builder',
    reference: 'overview',
    direction: 'within',
    initialWidth: 1000,
    initialHeight: 720,
    minimumWidth: 320,
    minimumHeight: 220,
  },
  soulCalculator: {
    title: '御魂计算',
    moduleElementId: 'module-soul-calculator',
    reference: 'overview',
    direction: 'within',
    initialWidth: 1000,
    initialHeight: 720,
    minimumWidth: 320,
    minimumHeight: 220,
  },
  soulOptimizer: {
    title: '御魂配装',
    moduleElementId: 'module-soul-optimizer',
    reference: 'soulCalculator',
    direction: 'within',
    initialWidth: 1000,
    initialHeight: 760,
    minimumWidth: 320,
    minimumHeight: 240,
  },
  soulCommunityUpload: {
    title: '上传御魂方案',
    moduleElementId: 'module-soul-community-upload',
    reference: 'soulOptimizer',
    direction: 'right',
    initialWidth: 760,
    initialHeight: 480,
    minimumWidth: 320,
    minimumHeight: 220,
  },
  duelPrediction: {
    title: '对弈竞猜',
    moduleElementId: 'module-duel-prediction',
    reference: 'overview',
    direction: 'within',
    initialWidth: 920,
    initialHeight: 680,
    minimumWidth: 320,
    minimumHeight: 240,
  },
  contentBrowser: {
    title: '脚本与素材',
    moduleElementId: 'module-content-browser',
    reference: 'overview',
    direction: 'left',
    initialWidth: 256,
    minimumWidth: 210,
    minimumHeight: 260,
  },
  runConfig: {
    title: '运行参数',
    moduleElementId: 'module-run-config',
    reference: 'runtime',
    direction: 'within',
    initialWidth: 390,
    minimumWidth: 240,
    minimumHeight: 180,
  },
  runtime: {
    title: '运行日志',
    moduleElementId: 'module-runtime',
    minimumHeight: 110,
    reference: 'runConfig',
    direction: 'below',
    minimumWidth: 280,
    initialHeight: 300,
  },
};

const DEFAULT_WORKBENCH_PANEL_ORDER: WorkbenchPanelId[] = ['overview', 'runConfig', 'runtime'];

// Remove the source tab from its old slot for the duration of a drag. The
// drag ghost remains visible under the pointer and the real tab returns only
// when the drop (or cancellation) completes.
const ONMYOJI_DOCKVIEW_THEME = {
  ...themeVisualStudio,
  tabAnimation: 'smooth' as const,
};

class ExistingModuleRenderer implements IContentRenderer {
  readonly element = document.createElement('div');
  private moduleElement?: HTMLElement;

  constructor(
    private readonly modules: Map<string, HTMLElement>,
    private readonly moduleStore: HTMLElement,
  ) {
    this.element.className = 'dock-module-host';
  }

  init(parameters: GroupPanelPartInitParameters): void {
    const moduleElementId = String(parameters.params.moduleElementId ?? '');
    const moduleElement = this.modules.get(moduleElementId);
    if (!moduleElement) throw new Error(`未找到停靠模块：${moduleElementId}`);
    this.moduleElement = moduleElement;
    this.element.appendChild(moduleElement);
  }

  dispose(): void {
    if (this.moduleElement?.parentElement === this.element) this.moduleStore.appendChild(this.moduleElement);
  }
}

class FixedWorkbenchTab implements ITabRenderer {
  readonly element = document.createElement('div');
  private content = document.createElement('div');
  private titleDisposable?: { dispose(): void };
  private frameId?: number;

  constructor() {
    this.element.className = 'dv-default-tab fixed-workbench-tab';
    this.content.className = 'dv-default-tab-content';
    this.element.appendChild(this.content);
  }

  init(params: TabPartInitParameters): void {
    this.content.textContent = params.title;
    const ownerWindow = this.element.ownerDocument.defaultView ?? window;
    if (this.frameId !== undefined) ownerWindow.cancelAnimationFrame(this.frameId);
    this.frameId = ownerWindow.requestAnimationFrame(() => {
      const tab = this.element.closest<HTMLElement>('.dv-tab');
      if (!tab) return;
      tab.draggable = false;
      tab.title = '固定根模块';
      tab.dataset.fixedWorkbench = 'true';
    });
    this.titleDisposable?.dispose();
    this.titleDisposable = params.api.onDidTitleChange((event) => {
      this.content.textContent = event.title;
    });
  }

  dispose(): void {
    const ownerWindow = this.element.ownerDocument.defaultView ?? window;
    if (this.frameId !== undefined) ownerWindow.cancelAnimationFrame(this.frameId);
    this.frameId = undefined;
    this.titleDisposable?.dispose();
    this.titleDisposable = undefined;
  }
}

class PopoutHeaderAction implements IHeaderActionsRenderer {
  readonly element = document.createElement('div');
  private button = document.createElement('button');
  private params?: IGroupHeaderProps;
  private locationDisposable?: { dispose(): void };
  private layoutDisposable?: { dispose(): void };

  constructor(
    private readonly canPopout: (group: IDockviewGroupPanel) => boolean = () => true,
  ) {
    this.element.className = 'dock-header-actions';
    this.button.type = 'button';
    this.button.className = 'dock-popout-action';
    this.button.title = '移到独立窗口';
    this.button.setAttribute('aria-label', '移到独立窗口');
    this.button.appendChild(createElement(ExternalLink, { width: '13', height: '13', 'aria-hidden': 'true' }));
    this.button.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.button.addEventListener('click', (event) => {
      event.stopPropagation();
      const params = this.params;
      if (!params || params.api.location.type === 'popout' || !this.canPopout(params.group)) return;
      void params.containerApi.addPopoutGroup(params.group as DockviewGroupPanel, { popoutUrl: '/popout.html' });
    });
    this.element.appendChild(this.button);
  }

  init(params: IGroupHeaderProps): void {
    this.params = params;
    const update = (): void => {
      const isPopout = params.api.location.type === 'popout';
      const isFixed = !this.canPopout(params.group);
      this.button.disabled = isPopout || isFixed;
      this.element.style.display = isPopout || isFixed ? 'none' : '';
      this.button.title = isPopout ? '已在独立窗口' : isFixed ? '固定模块不可移出' : '移到独立窗口';
      this.button.setAttribute('aria-label', this.button.title);
    };
    this.locationDisposable?.dispose();
    this.layoutDisposable?.dispose();
    this.locationDisposable = params.api.onDidLocationChange(update);
    this.layoutDisposable = params.containerApi.onDidLayoutChange(update);
    update();
  }

  dispose(): void {
    this.locationDisposable?.dispose();
    this.layoutDisposable?.dispose();
    this.locationDisposable = undefined;
    this.layoutDisposable = undefined;
    this.params = undefined;
    this.button.replaceChildren();
  }
}

export function createWorkbenchFrame(onLayoutChange?: () => void, onPopoutFailure?: () => void): WorkbenchFrameController {
  installTabStripWindowDragToggle();
  const container = document.querySelector<HTMLElement>('#workbench-frame')!;
  const runLayoutKey = WORKBENCH_LAYOUT_STORAGE_KEY + '.python';
  const editLayoutKey = runLayoutKey + '.editor';
  let pythonLayoutKey = readPersistedLayout(WORKBENCH_MODE_KEY) === 'edit' ? editLayoutKey : runLayoutKey;
  const layouts = new Map<string, string>();
  const runConfigMigrationKey = 'onmyoji-studio.run-config-dock-migrated.v1';
  const moduleStore = document.querySelector<HTMLElement>('#workbench-module-store')!;
  const modules = new Map<string, HTMLElement>();
  for (const definition of Object.values(WORKBENCH_PANEL_DEFINITIONS)) {
    modules.set(definition.moduleElementId, document.querySelector<HTMLElement>(`#${definition.moduleElementId}`)!);
  }

  const api = createDockview(container, {
    theme: ONMYOJI_DOCKVIEW_THEME,
    className: 'onmyoji-dockview onmyoji-workbench-dockview',
    defaultRenderer: 'always',
    popoutUrl: '/popout.html',
    floatingGroupDragHandle: 'titlebar',
    dndStrategy: 'auto',
    dndEdges: false,
    // 关闭 dockview 的 tab 溢出下拉（组头部右侧的“∨ 数量”角标）。
    disableTabsOverflowList: true,
    dropOverlayModel: ({ location }) => resolveDropOverlayModel(location),
    createRightHeaderActionComponent: () => new PopoutHeaderAction((group) => !group.panels.some(panel => panel.api.id === 'overview')),
    createTabComponent: ({ name }) => name === 'fixed-workbench' ? new FixedWorkbenchTab() : undefined,
    createComponent: () => new ExistingModuleRenderer(modules, moduleStore),
  });

  let suspendPersistence = true;

  const addPanel = (panelId: WorkbenchPanelId): void => {
    if (api.getPanel(panelId)) return;
    const definition = WORKBENCH_PANEL_DEFINITIONS[panelId];
    // 参照面板可能还没打开（例如内容浏览器被拖到了外侧容器）：按回退链挑第一个
    // 存在的，全都找不到时才退回Python 工作台，避免面板静默地不出现。
    // 本来就没有参照面板的（Python 工作台本身）不参与这条链，否则会去参照自己。
    // 运行参数优先与运行日志叠在同一个标签组；若运行日志未打开，则停靠在任务与脚本右侧，
    // 避免误叠进内容浏览器或任务与脚本。
    const runtimePanel = panelId === 'runConfig' ? api.getPanel('runtime') : undefined;
    const compactTree = panelId === 'contentBrowser' && container.clientWidth < 1080 && api.getPanel('runConfig');
    const reference = compactTree || (panelId === 'soulOptimizer'
      ? api.getPanel('soulCalculator') ?? api.getPanel('overview')
      : panelId === 'runConfig'
      ? runtimePanel ?? api.getPanel('overview')
      : definition.reference
        ? api.getPanel(definition.reference)
          ?? api.getPanel('contentBrowser')
          ?? api.getPanel('runtime')
          ?? api.getPanel('overview')
        : undefined);
    const direction = compactTree ? 'within' : panelId === 'runConfig'
      ? (runtimePanel ? 'within' : 'right')
      : definition.direction;
    api.addPanel({
      id: panelId,
      title: definition.title,
      component: 'existing-module',
      tabComponent: panelId === 'overview' ? 'fixed-workbench' : undefined,
      params: { moduleElementId: definition.moduleElementId },
      renderer: 'always',
      initialWidth: definition.initialWidth,
      initialHeight: definition.initialHeight,
      minimumWidth: definition.minimumWidth,
      minimumHeight: definition.minimumHeight,
      inactive: compactTree && suspendPersistence ? true : definition.inactive,
      position: reference && direction
        ? { referencePanel: reference, direction }
        : undefined,
    });
  };

  const saveLayout = (): void => {
    if (suspendPersistence) return;
    const snapshot = JSON.stringify(api.toJSON());
    if (layouts.get(pythonLayoutKey) === snapshot) return;
    layouts.set(pythonLayoutKey, snapshot);
    persistLayout(pythonLayoutKey, snapshot);
    onLayoutChange?.();
  };

  const resetLayout = (): void => {
    suspendPersistence = true;
    api.clear();
    DEFAULT_WORKBENCH_PANEL_ORDER.forEach(addPanel);
    if (pythonLayoutKey === editLayoutKey) addPanel('contentBrowser');
    api.layout(container.clientWidth, container.clientHeight);
    if (container.clientWidth >= 1080) api.getPanel('contentBrowser')?.group.api.setSize({ width: 256 });
    const width = Math.min(382, Math.max(280, Math.round(container.clientWidth * .26)));
    api.getPanel('runConfig')?.group.api.setSize({ width, height: Math.round(container.clientHeight * .52) });
    api.getPanel('overview')?.api.setActive();
    if (pythonLayoutKey === runLayoutKey) persistLayout(runConfigMigrationKey, '1');
    suspendPersistence = false;
    saveLayout();
  };

  const restoreLayout = (): boolean => {
    const savedLayout = layouts.get(pythonLayoutKey) ?? readPersistedLayout(pythonLayoutKey);
    if (!savedLayout) return false;
    suspendPersistence = true;
    try {
      const layout = JSON.parse(savedLayout) as ReturnType<DockviewApi['toJSON']>;
      // 同上：外层工作台的标签栏也不能被存档里的 hideHeader 关掉。
      stripHiddenGroupHeaders(layout);
      // 社区和计算共用配装工作区；旧的外层社区栏迁入内部停靠布局。
      mergeCommunityComparisonLayout(layout);
      api.fromJSON(layout);
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        api.layout(container.clientWidth, container.clientHeight, true);
      }
      return api.totalPanels > 0;
    } catch (error) {
      console.error('恢复工作台布局失败，改用默认布局', error);
      layouts.delete(pythonLayoutKey);
      clearPersistedLayout(pythonLayoutKey);
      return false;
    } finally {
      suspendPersistence = false;
    }
  };
  const restored = restoreLayout();
  if (!restored) resetLayout();
  // 「Python 工作台」是兜底根模块，任何布局里都必须在；其余面板关掉就是关掉，
  // 不再无条件补回来（要开走顶部「窗口」菜单）。
  else if (!api.getPanel('overview')) addPanel('overview');
  suspendPersistence = false;
  // 升级后首次恢复已有布局时，把从右侧边栏拆出的「运行参数」一次性放进运行日志标签组；
  // 写入迁移标记后，若用户手动关闭该面板，下次启动不会再次弹出。
  if (restored && pythonLayoutKey === runLayoutKey && !readPersistedLayout(runConfigMigrationKey)) {
    persistLayout(runConfigMigrationKey, '1');
    if (!api.getPanel('runConfig')) {
      addPanel('runConfig');
      api.getPanel('runConfig')?.api.setActive();
    }
  }

  // 设置默认与Python 工作台叠在同一行标签（见 settings.direction 与 show()）；但恢复
  // 布局时尊重用户自己停靠的位置，只关掉内容依赖本次会话的面板。
  const restoredReferenceViewer = api.getPanel('referenceViewer');
  if (restoredReferenceViewer) restoredReferenceViewer.api.close();
  // 「变量引用」同理（它现在可以停在内层或外层），由 connectSharedPanelDocking 统一清理。

  // The selected tab in the overview group owns the tools even when a tool has focus.
  const taskTools = new Set<string>(['runConfig', 'runtime', 'contentBrowser']);
  let writing = false;
  const syncTaskTools = (): void => {
    const overview = api.getPanel('overview');
    if (!overview || suspendPersistence) return;
    const visible = !writing && overview.group.activePanel === overview;
    for (const group of api.groups) {
      // The rail replaces tabs for top-level pages. Keep real tool tabs draggable.
      const pageOnly = group === overview.group && group.panels.every(panel => isStudioPage(panel.id));
      if (pageOnly !== group.element.classList.contains('studio-page-group')) {
        group.element.classList.toggle('studio-page-group', pageOnly);
        group.header.hidden = pageOnly;
        group.relayout();
      }
      if (group === overview.group || group.api.location.type !== 'grid') continue;
      if (group.panels.length && group.panels.every(panel => taskTools.has(panel.id))
        && group.api.isVisible !== visible) group.api.setVisible(visible);
    }
  };
  syncTaskTools();
  const layoutDisposable = api.onDidLayoutChange(() => {
    syncTaskTools();
    saveLayout();
  });
  const panelDisposable = api.onDidActivePanelChange(() => {
    syncTaskTools();
    // 切换激活标签页/激活组也属于布局状态（activeView/activeGroup 参与序列化），
    // 与结构变化一起持久化，保证重启后恢复最后激活的标签页。
    saveLayout();
    onLayoutChange?.();
  });

  const show = (panelId: WorkbenchPanelId): void => {
    if (taskTools.has(panelId)) api.getPanel('overview')?.api.setActive();
    addPanel(panelId);
    const panel = api.getPanel(panelId);
    panel?.api.setActive();
    if (panel?.api.location.type === 'popout') panel.group.api.getWindow().focus();
    panel?.focus();
    onLayoutChange?.();
  };

  const geometryListeners = [
    api.onDidPopoutGroupPositionChange(saveLayout),
    api.onDidPopoutGroupSizeChange(saveLayout),
    api.onDidMaximizedGroupChange(saveLayout),
  ];
  const pendingPopouts = new Set<WorkbenchPanelId>();
  const setEditing = (editing: boolean): void => {
    persistLayout(WORKBENCH_MODE_KEY, editing ? 'edit' : 'run');
    const next = editing ? editLayoutKey : runLayoutKey;
    // Rebuilding Dockview closes independent windows. Keep the live layout while detached.
    if (next === pythonLayoutKey || pendingPopouts.size || api.groups.some(g => g.api.location.type === 'popout')) return;
    saveLayout();
    pythonLayoutKey = next;
    if (!restoreLayout()) resetLayout();
    if (!api.getPanel('overview')) addPanel('overview');
    syncTaskTools();
    container.scrollTop = 0;
    container.scrollLeft = 0;
    groupRelayoutDisposable.relayoutNow();
    saveLayout();
  };
  const popout = (panelId: WorkbenchPanelId): void => {
    if (panelId === 'overview') return;
    const panel = api.getPanel(panelId);
    if (!panel) return;
    if (panel.api.location.type === 'popout') { panel.group.api.getWindow().focus(); return; }
    if (pendingPopouts.has(panelId)) return;
    const position = panelId === 'referenceViewer' ? {
      left: window.screenX + 72,
      top: window.screenY + 56,
      width: Math.min(1280, Math.max(820, window.screen.availWidth - 144)),
      height: Math.min(820, Math.max(560, window.screen.availHeight - 112)),
    } : panelId === 'settings' ? {
      left: window.screenX + 120,
      top: window.screenY + 72,
      width: Math.min(760, Math.max(520, window.screen.availWidth - 160)),
      height: Math.min(560, Math.max(440, window.screen.availHeight - 144)),
    } : panelId === 'soulCalculator' ? {
      left: window.screenX + 80,
      top: window.screenY + 56,
      width: Math.min(1100, Math.max(320, window.screen.availWidth - 160)),
      height: Math.min(800, Math.max(220, window.screen.availHeight - 112)),
    } : undefined;
    pendingPopouts.add(panelId);
    void api.addPopoutGroup(panel, { popoutUrl: panelId === 'soulCalculator' ? '/popout.html?panel=soulCalculator' : '/popout.html', position }).then((opened) => {
      if (!opened) onPopoutFailure?.();
    }).catch(() => onPopoutFailure?.()).finally(() => pendingPopouts.delete(panelId));
  };

  const popoutFailureDisposable = api.onDidOpenPopoutWindowFail(() => onPopoutFailure?.());
  const outsidePopoutDisposable = registerOutsidePopoutGesture(api, container, onPopoutFailure, (item) => {
    if (item instanceof DockviewGroupPanel) return !item.panels.some(panel => panel.api.id === 'overview');
    return item.api.id !== 'overview';
  });
  const groupRelayoutDisposable = installGroupRelayout(api, container);
  // Keep the source group in the grid until Dockview commits the drop.
  // Hiding it during drag conflicts with task-tool visibility and changes hit targets.
  const dockBackDisposable = registerDockBackGesture(api);
  const popoutTopmostDisposable = installPopoutAlwaysOnTop(api, popoutTopmostStorage());

  return {
    dockviewApi: api,
    setEditing,
    setWriting(next) {
      writing = next;
      syncTaskTools();
    },
    isOpen: (panelId) => Boolean(api.getPanel(panelId)),
    show,
    showFloating: (panelId) => {
      const existed = Boolean(api.getPanel(panelId));
      show(panelId);
      const panel = api.getPanel(panelId);
      if (!panel || existed || panelId === 'overview') return;
      const definition = WORKBENCH_PANEL_DEFINITIONS[panelId];
      const width = Math.min(definition.initialWidth ?? 760, Math.max(320, container.clientWidth - 80));
      const height = Math.min(definition.initialHeight ?? 560, Math.max(220, container.clientHeight - 80));
      api.addFloatingGroup(panel, {
        width, height,
        x: Math.max(0, (container.clientWidth - width) / 2),
        y: Math.max(0, (container.clientHeight - height) / 2),
      });
    },
    toggle: (panelId) => {
      if (panelId === 'overview') return;
      const panel = api.getPanel(panelId);
      if (panel) panel.api.close();
      else show(panelId);
    },
    popout,
    activePanelId: () => api.activePanel?.api.id as WorkbenchPanelId | undefined,
    resetLayout,
    markDragHandled: outsidePopoutDisposable.markHandled,
    dispose: () => {
      popoutTopmostDisposable.dispose();
      groupRelayoutDisposable.dispose();
      dockBackDisposable.dispose();
      saveLayout();
      geometryListeners.forEach(listener => listener.dispose());
      layoutDisposable.dispose();
      panelDisposable.dispose();
      popoutFailureDisposable.dispose();
      outsidePopoutDisposable.dispose();
      api.dispose();
    },
  };
}

// 再导出拆分出的符号，保持对外导入面不变。
export { registerDockBackGesture, registerOutsidePopoutGesture, registerDraggedSourceGroupVacancy, installTabStripWindowDragToggle } from './gestures';
export { LAYOUT_STORAGE_KEY, WORKBENCH_LAYOUT_STORAGE_KEY, readPersistedLayout, persistLayout, resolveDropOverlayModel, stripHiddenGroupHeaders, moveLayoutPanel } from './layout';
export { installGroupRelayout } from './relayout';
