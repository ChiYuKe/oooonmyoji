/**
 * 画布入口组装。
 *
 * 原 `workflow-editor.js` 闭包已全部迁移为 TS 模块；本文件只按依赖顺序组装
 * 状态/模型、渲染、交互与壳层通信，不再有 `late()` 包裹的循环接线。
 *
 * 仅三处跨模块互调留在入口显式接线，其余依赖顺着构造顺序直接传入：
 * - render / focusNode：所有模块共用的重绘入口由 RenderEntry 提供，入口先建
 *   占位函数、渲染层就绪后赋值（各交互/渲染模块直接引用函数本身）；
 * - inspectorRenderers：详情面板 ⇄ 各详情渲染器互调，面板先建、内容后填表；
 * - assetHooks.requestTemplateReplacement：素材浏览器补图 ⇄ 素材动作互调。
 *
 * 编辑器命令出口以 `CanvasEditorHandle` 显式返回；`window.__btEditor` 仅作为
 * 验证脚本与旧展示页的调试出口（画布模块自身不再读取）。
 */
import { createCanvasEdges } from './canvas/edges';
import { attachInstanceRun, detachedInstanceRuns, detachInstanceRun } from './model/instance-runs';
import {
  createCanvasComments, COMMENT_TINTS, COMMENT_TINT_COLORS, DEFAULT_COMMENT_TINT, commentTintColor,
  commentOpacity, MIN_COMMENT_OPACITY, DEFAULT_COMMENT_OPACITY,
  DEFAULT_COMMENT_FONT_SIZE, MIN_COMMENT_FONT_SIZE, MAX_COMMENT_FONT_SIZE,
} from './canvas/comments';
import { addStructuralWaypoint, clearStructuralWaypoints, moveStructuralWaypoint, removeStructuralWaypoint, structuralWaypoints } from './model/edge-waypoints';
import { createCanvasMinimap } from './canvas/minimap';
import { createCanvasViewport } from './canvas/viewport';
import { groupMemberIdsOf } from './canvas/card-follow-layout';
import { inspectLayout, migrateDocument, pruneOrphanLayout } from './model/document-health';
import {
  groupIssueSummary as summarizeGroupIssues,
  issueTargets as computeIssueTargets,
  type IssueTarget,
} from './model/issue-navigation';
import { createWrapMeasurement } from './canvas/wrap-measurement';
import { documentText } from './state/document-text';
import { validateWorkflow } from '../shared/workflow/validate';
import { createEditorExport } from './export';
import { createAssetActions } from './interactions/asset-actions';
import { createAssetBrowser } from './interactions/asset-browser';
import { createCanvasConnections } from './interactions/connections';
import { createEfficiencyTools, type CreationChoice, type CreationContext } from './interactions/efficiency-tools';
import { createReusableFunctions } from './interactions/reusable-functions';
import { parameterValueAccepted } from './model/parameter-edits';
import { bindingTypesCompatible } from '../shared/workflow/bindings';
import { parameterToSchema } from '../shared/workflow/parameters';
import { createCanvasHitTest } from './interactions/hit-test';
import { createInputBridge } from './interactions/input-bridge';
import { createCanvasInlineEditor } from './interactions/inline-editor';
import { createNodeNameEditor } from './interactions/node-name-editor';
import { createCardAiAssistant } from './interactions/ai-assistant';
import { createTestNodeInserter } from './state/test-node-insertion';
import { createValueCardEditor } from './interactions/value-card-editor';
import { createCanvasPointer } from './interactions/pointer';
import { createCanvasPortMenu } from './interactions/port-menu';
import { createEditorRoiPicker } from './interactions/roi-picker';
import { createTemplateCheck } from './interactions/template-check';
import { createWorkflowBrowser } from './interactions/workflow-browser';
import { createCompositeInspector } from './inspector/composite-inspector';
import { createDetailInspectors } from './inspector/detail-inspectors';
import { createCommentInspector } from './inspector/comment-inspector';
import { createInspectorPanel, type InspectorRenderers } from './inspector/panel';
import { createParameterControls } from './inspector/parameter-controls';
import { createVariableInspectors } from './inspector/variable-inspectors';
import { createCanvasWorkflowModel } from './model/canvas-workflow-model';
import { fixedRowCardHeight, isBooleanInputNode } from './model/exec-ports';
import { isNodeLocked, toggleNodeLock } from './model/layout-locks';
import { createNodeGroups, isGroupInterfaceNode, isGroupOutputInterfaceNode, isGroupVariablesNode, isProjectedGroupNode } from './model/node-groups';
import { issuesByEdge, issueTitle, issuesByNode, nodeIssues, splitBySeverity, warningsByNode } from './model/card-issues';
import { editorAdvisories } from './model/advisories';
import { createCanvasReferences } from './model/references';
import { derivedNodeTitle, nodeDisplayTitle } from './model/node-title';
import { createEditorSchema } from './model/schema';
import { createSidebarState } from './model/sidebar-state';
import { createSubworkflowHelpers } from './model/subworkflow';
import { createVariableSystem } from './model/variable-system';
import { createWorkflowModel } from './model/workflow-model';
import { compactValue, instanceLabel } from './render/card-values';
import { createAssetPreview } from './render/asset-preview';
import { cardRowParams, hasCardLayout } from './render/card-layout';
import { createCanvasCards } from './render/cards';
import { createNodeCardRenderer } from './render/node-card';
import { createNodeCards } from './render/node-cards';
import { createRenderEntry, type CanvasRenderEntry } from './render/render-entry';
import { paramRowKindOf, paramRowGeometry } from './render/param-rows';
import type { RenderFlags } from './render/render-scheduler';
import { createCanvasMessages } from './shell/messages';
import { createCanvasCommands } from './state/commands';
import { createEditorCommandDispatch } from './state/editor-command-dispatch';
import { createEditorCommands } from './state/editor-commands';
import { createEditorStatus } from './state/editor-status';
import { createEditorHistory } from './state/history';
import { normalizeRaw } from './state/normalize';
import { createRunEvents } from './state/run-events';
import { createCanvasState, type CanvasState } from './state/canvas-state';
import { createEditorToolbar } from './toolbar';
import { createCanvasHelpers } from './ui/canvas-helpers';
import { createUi } from './ui/elements';
import { ACTION_LABELS, actionLabel, enumOption, fieldLabel } from './ui/labels';
import { createCanvasOverlays, type MenuEntry } from './ui/overlays';
import type { CanvasBridge } from './bridge';
import { readRuntimeEdgePreview, writeRuntimeEdgePreview } from '../shared/runtime-edge-preview';

/**
 * 编辑器命令出口（调试与独立窗口转发使用）。
 * 验证脚本与旧展示页经 `window.__btEditor` 读取；画布模块内部不走这里。
 */
export interface CanvasEditorHandle {
  state: CanvasState;
  connect(parentId: string, childId: string, replaceIndex?: number): boolean;
  disconnect(parentId: string, childId: string): void;
  autoLayout(record?: boolean): void;
  render(): void;
  exportFullCanvasImage(): void;
  copySelection(): void;
  cutSelection(): void;
  pasteClipboard(point: { x: number; y: number }): void;
  snapshot(): string;
  collectExportTemplatePaths(...args: any[]): any;
  applyInlineThumbnails(...args: any[]): any;
  placeVariableCard(...args: any[]): any;
  variableCardList(): any[];
  nodeVariablePins(node: any): any[];
  collectNodeCardVariableRefs(...args: any[]): any;
  connectVariableToPin(...args: any[]): any;
  referenceFieldsForPin(...args: any[]): any;
  nodeOutputFields(...args: any[]): any;
  removeVariable(...args: any[]): any;
  deleteVariable(...args: any[]): any;
  renderInspector(): void;
  /**
   * 画布基准入口：给 Electron 性能基准（scripts/canvas-benchmark.cjs）用。
   * 只暴露「测量视口/交互类操作」需要的能力，不改变编辑器语义。
   */
  benchmark: CanvasBenchmarkApi;
}

/** 画布基准接口：平移、缩放、拖拽与统计。 */
export interface CanvasBenchmarkApi {
  /** 当前渲染统计（整层重建次数、挂载卡片数等）。 */
  stats(): any;
  /** 画布内节点/连线/变量卡的实际 DOM 元素数量。 */
  domCounts(): { nodes: number; edges: number; variableEdges: number; variableCards: number; total: number };
  /** 平移视口（只改视口，不触发整层重建）。 */
  panBy(dx: number, dy: number): void;
  /** 以画布中心为锚点缩放。 */
  zoomBy(factor: number): void;
  /** 选中一个节点（用于拖拽基准）。 */
  selectNode(id?: string): string | null;
  /** 把选中节点移动 (dx, dy)（世界坐标），模拟拖拽。 */
  dragSelected(dx: number, dy: number): void;
  endDrag(): void;
  /** 触发一次视口重绘（与外层 rAF 对齐）。 */
  flushViewport(): void;
  /** 当前可见（已挂载）的节点数量。 */
  activeNodeCount(): number;
  /** 当前缩放分级。 */
  detailLevel(): string | null;
}

export function startCanvasEditor(bridge: CanvasBridge): CanvasEditorHandle {
  // 这些缓存必须在编辑器句柄发布前初始化；首次渲染会立即读取节点和连线问题。
  let issuesCache: { version: number; raw: unknown; byNode: Map<string, any> } | null = null;
  let issuesListCache: { version: number; raw: unknown; list: any[] } | null = null;
  let warningsNodeCache: { version: number; raw: any; byNode: Map<string, any[]> } | null = null;
  let edgeIssueCache: { version: number; raw: any; byEdge: Map<string, any[]> } | null = null;
  /** 上一个/下一个问题：记住当前位置，连续导航才不会来回跳同一个问题。 */
  let issueCursor = -1;
  const vscode = bridge.editorApi();
  const UI = createUi();
  const VariableSystem = createVariableSystem();
  const nodeCards = createNodeCards();
  const NS = 'http://www.w3.org/2000/svg';
  const NODE_W = 260;
  const BASE_H = 96;
  const DECO_H = 22;
  /** 判断节点底部多一段「真 / 假」口位标签行（口本身画在卡片底边上）。 */
  const CONDITION_PORT_H = 16;
  const PORT_R = 7;
  const RUN_CARD_W = 250;
  const RUN_CARD_BASE_H = 78;
  const RUN_VARIABLE_H = 24;
  /** 清单声明了固定卡片的 Action：左右单行控件的行高。 */
  const CARD_ROW_H = 30;
  const RUN_CARD_GAP_X = 48;
  const RUN_CARD_GAP_Y = 92;
  const PREVIEW = { x: 174, y: 56, width: 72, height: 30 };
  const VARIABLE_CARD_W = 168;
  const VARIABLE_CARD_H = 58;
  const VARIABLE_CARD_PORT_Y = 29;
  const VARIABLE_PIN_X = 10;
  /** 任务卡右侧「节点输出引用」口在节点内的 Y 偏移（表头中线）。 */
  const TASK_OUTPUT_PORT_Y = 16;
  /**
   * 「节点输出引用」口在节点内的 X 偏移：端点整体收在卡片右缘以内，
   * 与参数行值框的右边距（`param-rows` 的 `nodeWidth - 12`）对齐，
   * 不再半个圆挂在卡片外面。
   */
  const TASK_OUTPUT_PORT_X = NODE_W - 12;
  const VARIABLE_DRAG_MIME = 'application/x-onmyoji-variable';
  const TYPES = ['root', 'selector', 'sequence', 'simple_parallel', 'parallel', 'repeat_until', 'branch', 'switch', 'state_machine', 'instance_parallel', 'condition', 'bool_judge', 'break', 'task'];
  const TYPE_LABEL = { root: 'ROOT', selector: 'SELECTOR', sequence: 'SEQUENCE', simple_parallel: 'SIMPLE PARALLEL', parallel: 'PARALLEL', repeat_until: 'REPEAT UNTIL', branch: 'BRANCH', switch: 'SWITCH', state_machine: 'STATE MACHINE', instance_parallel: 'INSTANCE PARALLEL', condition: 'CONDITION', bool_judge: 'BOOL JUDGE', break: 'BREAK', task: 'TASK', group_entry: 'GRAPH ENTRY', group_exit: 'GRAPH EXIT' };
  const TYPE_NAMES = { root: '根节点', task: '任务', selector: '选择器', sequence: '顺序', simple_parallel: '简单并行', parallel: '并行', repeat_until: '循环直到', branch: '条件分支', switch: '多路开关', state_machine: '状态机', instance_parallel: '实例并行', condition: '判断', bool_judge: '布尔判断', break: '拆分', group_entry: '折叠图入口', group_exit: '折叠图出口' };
  const TYPE_ICON = { root: '◆', selector: '?', sequence: '→', simple_parallel: '∥', parallel: '⇉', repeat_until: '↻', branch: '⑂', switch: '⎇', state_machine: '⟳', instance_parallel: '⇶', condition: '◇', bool_judge: '◈', break: '⋔', task: '▣', group_entry: '⇥', group_exit: '⇤' };
  const RUN_LABEL = {
    running: '运行中', succeeded: '已完成', matched: '已匹配', not_matched: '未匹配',
    failed: '失败', cancelled: '已取消', branch_miss: '分支跳过',
  };
  const state = createCanvasState();

  let runtimeEdgePreviewEnabled = readRuntimeEdgePreview(window.localStorage);
  function setRuntimeEdgePreview(enabled: boolean): void {
    runtimeEdgePreviewEnabled = enabled;
    document.body.classList.toggle('runtime-edge-preview-disabled', !enabled);
    writeRuntimeEdgePreview(window.localStorage, enabled);
  }
  setRuntimeEdgePreview(runtimeEdgePreviewEnabled);

  /** 重绘入口占位：RenderEntry 就绪后赋值（模块直接引用 render/focusNode 函数本身）。 */
  let renderPieces: CanvasRenderEntry | null = null;
  /**
   * 连线重连旋钮的指针捕获：Connections 在 Edges 之后构造，先占位、构造后回填，
   * 避免 Edges ⇄ Connections 的环形依赖。
   */
  let captureConnectionPointer: (event: any) => number | null = () => null;
  /** 滚轮缩放合并：一帧内的多次滚轮只做一次视口更新。 */
  let wheelZoom = 1;
  let wheelPoint: { x: number; y: number } | null = null;
  let wheelScheduled = false;

  if (window.StudioTooltip) {
    window.StudioTooltip.install({
      bridge: 'send',
      embedded: 'auto',
      ariaLabelTags: /^(BUTTON|INPUT|SELECT)$/,
      suppressSelector: '[data-asset-preview]',
    });
  }

  const $ = (id: string): HTMLElement => document.getElementById(id)!;
  const graph = document.querySelector<SVGSVGElement>('#graph')!;
  const wrap = $('canvas-wrap');
  /** 视口尺寸缓存：画布每帧都在写 DOM，读 rect 会强制同步布局（实测占缩放的 50% 帧时间）。 */
  const wrapMeasurement = createWrapMeasurement(wrap as any);
  window.addEventListener('resize', () => wrapMeasurement.invalidate());
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const Overlays = createCanvasOverlays({ el: (tag, className, text) => el(tag, className, text), $: (id) => $(id) });
  const { showMenu, hideMenus, openLightbox, toast } = Overlays;
  const Model = createWorkflowModel(state);
  const { nodes, nodeById, layout, position } = Model;
  const { variableCards, variableLinks, nextVariableCardId, variableCardList: documentVariableCardList, clearVariableCardSelection, setVariableCardSelection } = Model;
  const { displayNameOfDefinition, variableDisplayNameOf, inputParameterMetadata } = Model;

  const EditorStatus = createEditorStatus({ state, vscode, $ });
  const { setDirty, currentInspectorSelection, requestInspector, requestInspectorRename } = EditorStatus;

  const StudioSchema = createEditorSchema();
  const { definitionSchema, compatibleRefType, appendNestedRefs } = StudioSchema;

  const References = createCanvasReferences({
    state, clone, nodes, definitionSchema, compatibleRefType, appendNestedRefs,
    variableSystem: VariableSystem, catalogByName,
  });
  const { defaultValue, allRefs, referenceLabel, referenceTitle } = References;
  /**
   * 卡片标题（UE 风格：值卡片的标题由类型派生，见 model/node-title）。
   * 画布卡片、结构树、顶栏搜索共用同一份，避免三处对同一个节点说不同的名字。
   */
  const nodeTitleOf = (node: any): string => nodeDisplayTitle(node, { referenceTitle });

  /** 子流程 task（workflow.run）的引用解析与摘要，状态/模型层即可构建。 */
  const SubworkflowHelpers = createSubworkflowHelpers({
    state, vscode, nodeById, $, showMenu, compactValue, referenceLabel,
  });
  const {
    resolveWorkflowRef, subWorkflowRef, requestOpenSubWorkflow, requestOpenWorkflowReference, compositeSubtitle,
    decoratorLabel, conditionSentence, conditionToText,
  } = SubworkflowHelpers;

  const History = createEditorHistory({
    state,
    cleanupReleased: (raw, before) => raw ? VariableSystem.cleanupReleased(raw, before) : [],
    clearVariableCardSelection,
    nodeById,
    setDirty: (value) => setDirty(value),
    render,
    renderGraph: () => renderGraph(),
    renderAll: () => renderPieces?.render({ full: true }),
  });
  const { snapshot, mutate, restore, replaceDocument, undo, redo } = History;

  /** 工作流浏览器：CanvasWorkflowModel 的子流程引用解析依赖它，故在模型前创建。 */
  const StudioWorkflowBrowser = createWorkflowBrowser({ state, $, el, nodeById, mutate, toast, requestWorkflows: () => vscode.postMessage({ type: 'refreshWorkflows' }) });
  const { workflowReference, openWorkflowBrowser, closeWorkflowBrowser, renderWorkflowBrowser } = StudioWorkflowBrowser;

  /** CanvasWorkflowModel 自身提供的子流程输入列表；经入口回填，避免构造期互相引用。 */
  let workflowInputs: (reference: any) => any[];
  const workflowNodeInputs = (node: { [key: string]: unknown }) => subWorkflowRef(node) ? workflowInputs(subWorkflowRef(node)) : [];

  const CanvasWorkflowModel = createCanvasWorkflowModel({
    state, Model, VariableSystem, nodes, position, variableCards,
    compatibleRefType, definitionSchema,
    nodeHeight,
    baseHeight: BASE_H, nodeWidth: NODE_W, decoHeight: DECO_H,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
    variableCardPortY: VARIABLE_CARD_PORT_Y, variablePinX: VARIABLE_PIN_X,
    runCardWidth: RUN_CARD_W, runCardBaseHeight: RUN_CARD_BASE_H, runVariableHeight: RUN_VARIABLE_H,
    runCardGapX: RUN_CARD_GAP_X, runCardGapY: RUN_CARD_GAP_Y,
    catalogByName, fieldLabel, workflowNodeInputs, nextVariableCardId,
    workflowReference, nodeRowHeight,
  });
  const {
    nodeVariablePins, collectNodeCardVariableRefs, variableCardPosition, paramRowsExpanded, nodeOutputFields,
    referenceFieldsForPin, referenceDisplayName, syncLegacyInputParameters, syncLegacyVariableCards, variablePinPosition,
    variableCompatibleWithPin, variableCompatibleWithInstanceInput, instanceRunCards, instanceRunInputPosition,
    outputReferenced, outputFieldReferenced, breakFieldPins, breakSourceCandidates, variableInUse,
  } = CanvasWorkflowModel;
  workflowInputs = CanvasWorkflowModel.workflowInputs;

  // 节点组是编辑器视图投影：运行时仍读取原始 nodes/children，打组不会改变执行语义。
  let renderNodeGroupBreadcrumb = (): void => {};
  let fitNodeGroupView = (): void => {};
  const refreshNodeGroupView = (fit = false): void => {
    renderPieces?.rebuildAll();
    renderPieces?.render({ full: true });
    renderNodeGroupBreadcrumb();
    if (fit) fitNodeGroupView();
  };
  const NodeGroups = createNodeGroups({
    state, nodes, nodeById, layout, mutate, toast, nodeWidth: NODE_W, nodeHeight, nodeVariablePins, nodeTitle: nodeTitleOf,
    baseHeight: BASE_H, runVariableHeight: RUN_VARIABLE_H,
    markDirty: () => setDirty(true),
    refreshView: refreshNodeGroupView,
    focusNode: (nodeId) => focusNode(nodeId),
  });
  const {
    currentGroup, runSummary: nodeGroupRunSummary, viewNodes, viewNodeById, viewReferenceSourceById, adjacentEdges, groupSelection, enterGroup, leaveGroup, ungroup, renameGroup, addToCurrentGroup, removeMembers,
    setPinExposed, pinMenuEntry, candidateMenu, boundaryVariableRefs, visibleVariableCardIds,
    execPinNames, addExecPin, renameExecPin, removeExecPin,
  } = NodeGroups;
  /**
   * 画布上该画哪些变量卡片。
   *
   * 组内视图只画**和这个组有关**的卡片（`NodeGroups.visibleVariableCardIds()`：归属于本组
   * 成员、还没归属任何节点、或本组成员引用到的变量）。归属在组外的卡片不画——否则进组之后
   * 画布上还飘着组外节点的变量卡，看起来就是「组里混进了别人的卡片」。
   *
   * 另外，已经被**组边界卡**代表了的变量也不再重复画一张——否则同一个变量会同时出现在边界
   * 行和画布上的同名卡片里（「一个变量画了两遍」）。文档里的卡片本身不动
   * （`documentVariableCardList`），退出组后照旧显示；渲染、命中测试、连线、包围盒与
   * 画布签名都走这一份列表，行为一致。
   */
  const variableCardList = (): any[] => {
    const cards = documentVariableCardList();
    if (!currentGroup()) return cards;
    const refs = boundaryVariableRefs();
    const visible = visibleVariableCardIds();
    return cards.filter((card: any) => !refs.has(`${card.scope}.${card.name}`) && visible.has(String(card.id)));
  };
  /**
   * 「当前组」：已经进入的组优先；没进组时退化为选中的那张组卡所代表的组
   * （组卡的 id 就是组 id）。两处都不成立时返回空串，调用方给出提示。
   */
  const currentNodeGroupId = (): string => {
    const entered = currentGroup();
    if (entered && entered.id) return String(entered.id);
    if (state.selected.size === 1) {
      const node: any = viewNodeById([...state.selected][0]);
      if (node && node._nodeGroup === true) return String(node.id);
    }
    return '';
  };

  /**
   * 按状态/类型临时隐藏（视图层，不写文档、不进历史）。
   *
   * 两个维度各自独立，命中的都算隐藏：`filterStatus` 收运行状态（running / failed …），
   * `filterTypes` 收节点类型（task / selector …）。空数组与 null 都表示该维度不过滤。
   */
  const nodeFilterActive = (): boolean => Boolean(
    (state.filterStatus && state.filterStatus.length) || (state.filterTypes && state.filterTypes.length),
  );
  const nodeRunStatusOf = (node: any): string => {
    if (!node) return '';
    if (node._nodeGroup) return String(nodeGroupRunSummary(String(node._nodeGroupId || node.id))?.status || '').toLowerCase();
    const entry = state.run && typeof state.run.get === 'function' ? state.run.get(String(node.id)) : undefined;
    return String(entry?.status || '').toLowerCase();
  };
  const isNodeFiltered = (node: any): boolean => {
    if (!node || !nodeFilterActive()) return false;
    const statuses = state.filterStatus || [];
    const types = state.filterTypes || [];
    if (statuses.length && statuses.includes(nodeRunStatusOf(node))) return true;
    return Boolean(types.length && types.includes(String(node.type || '')));
  };
  /** 切换筛选时清掉不再存在的状态/类型，避免「筛了个空的」。 */
  const pruneNodeFilter = (): void => {
    if (state.filterStatus && state.filterStatus.length) {
      const live = new Set(viewNodes().map((node: any) => nodeRunStatusOf(node)).filter(Boolean));
      const kept = state.filterStatus.filter((status: string) => live.has(status));
      state.filterStatus = kept.length ? kept : null;
    }
    if (state.filterTypes && state.filterTypes.length) {
      const live = new Set(viewNodes().map((node: any) => String(node.type || '')));
      const kept = state.filterTypes.filter((type: string) => live.has(type));
      state.filterTypes = kept.length ? kept : null;
    }
  };
  const toggleNodeFilterValue = (kind: 'status' | 'type', value: string): void => {
    const key = kind === 'status' ? 'filterStatus' : 'filterTypes';
    const current: string[] | null = state[key] || null;
    const list = current ? current.slice() : [];
    const index = list.indexOf(value);
    if (index >= 0) list.splice(index, 1); else list.push(value);
    state[key] = list.length ? list : null;
    render({ graph: true, minimap: true, panels: true });
  };
  const clearNodeFilter = (): void => {
    state.filterStatus = null;
    state.filterTypes = null;
    render({ graph: true, minimap: true, panels: true });
  };

  /** 锁定/解锁节点位置：文档元数据，走历史可撤销。 */
  const toggleNodeLockCommand = (id?: string): void => {
    const target = String(id || (state.selected.size === 1 ? [...state.selected][0] : ''));
    if (!target) { toast('请先选中要锁定位置的卡片', true); return; }
    const node: any = viewNodeById(target);
    if (!node) return;
    let locked = false;
    mutate(() => { locked = toggleNodeLock(state.raw, target); });
    // 锁定状态进了卡片内容签名，走图形重绘让角标立刻出现/消失。
    render({ graph: true, selection: true, panels: true });
    toast(locked ? `已锁定「${nodeTitleOf(node)}」的位置` : `已解锁「${nodeTitleOf(node)}」的位置`);
  };

  /**
   * 自动排列预览：先算虚影，确认后才写文档（一次 mutate = 一条历史）。
   * 范围没东西可排时（没选卡片 / 不在组里）给出提示而不是静默重排整张图。
   * UI 只暴露「全部」；确认走顶部「应用排列」按钮或 Enter，取消走「取消」或 Esc。
   */
  const ARRANGE_SCOPE_LABELS: Record<string, string> = { all: '全部', selected: '选中', group: '当前组' };
  const previewAutoLayout = (scope: 'all' | 'selected' | 'group'): boolean => {
    if (scope === 'selected' && state.selected.size === 0) { toast('请先选中要排列的卡片', true); return false; }
    if (scope === 'group' && !currentNodeGroupId()) { toast('请先进入或选中一个节点组', true); return false; }
    const positions = autoLayoutPreview(scope);
    const keys = Object.keys(positions);
    if (!keys.length) { toast('这个范围里没有可以排列的卡片', true); return false; }
    state.arrangePreview = { scope, nodes: positions };
    render({ interaction: true });
    return true;
  };
  const confirmArrangePreview = (): void => {
    const preview = state.arrangePreview;
    state.arrangePreview = null;
    if (!preview) return;
    const positions = preview.nodes;
    mutate(() => applyLayoutPositions(positions));
    render({ full: true });
    fitView();
    toast(`已按「${ARRANGE_SCOPE_LABELS[preview.scope] || preview.scope}」排列 ${Object.keys(positions).length} 张卡片`);
  };
  const cancelArrangePreview = (): void => {
    if (!state.arrangePreview) return;
    state.arrangePreview = null;
    render({ interaction: true });
  };
  const viewPosition = (node: any) => {
    // 只有组内两张合成卡（接口卡/变量卡）有投影位置；组卡位置直接存布局。
    if (!isGroupInterfaceNode(node) && !isGroupOutputInterfaceNode(node) && !isGroupVariablesNode(node)) return position(node);
    const saved = layout()[node.id];
    return saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? saved : node._nodeGroupPosition;
  };
  const viewNodeVariablePins = (node: any) => isProjectedGroupNode(node)
    ? (Array.isArray((node as any)._groupPins) ? (node as any)._groupPins : [])
    : nodeVariablePins(node);
  const viewNodeHeight = (node: any) => {
    // 变量卡高度由成员跨度与端点行数决定；其余合成卡按「基准高 + 行数 × 行高」推导。
    if (isGroupVariablesNode(node) && Number.isFinite(node._nodeGroupHeight)) return Number(node._nodeGroupHeight);
    if (isProjectedGroupNode(node)) return BASE_H + (Array.isArray((node as any)._groupPins) ? (node as any)._groupPins.length : 0) * RUN_VARIABLE_H;
    return nodeHeight(node);
  };
  // 缩放分级只隐藏卡内元素、不改卡片尺寸：连线锚点直接用真实布局高度。
  const viewInstanceRunCards = () => instanceRunCards().filter((card: any) => {
    if (card.detached) return !currentGroup();
    const visible = viewNodeById(card?.node?.id);
    return visible && !visible._nodeGroup;
  });

  const StudioSidebarState = createSidebarState({
    state, collectNodeCardVariableRefs, nodes, currentInspectorSelection, vscode, nodeTitle: nodeTitleOf,
    references: (scope, name) => (state.raw ? VariableSystem.references(state.raw, scope, name) : []),
  });
  const { postSidebarState } = StudioSidebarState;

  const Viewport = createCanvasViewport({
    state, nodes: viewNodes, position: viewPosition, layout, mutate, instanceRunCards: viewInstanceRunCards, variableCardList, nodeHeight: viewNodeHeight,
    // 自动排列要按变量端点把变量卡片跟着节点一起搬（真实节点的端点，不是当前投影的）。
    nodeVariablePins,
    // 绑定卡片纵向对齐到所属参数行：与创建卡片时同一套行几何。
    nodeRowHeight,
    variableCardPortY: VARIABLE_CARD_PORT_Y,
    // 组内排列跳过被组边界行代表的卡片：与 variableCardList() 的过滤同一个来源，
    // 否则组内根本不画的那张卡会被搬走，用户出组才发现外层布局被改了。
    groupRepresentedRefs: boundaryVariableRefs,
    // 锁定的卡片自动排列时保持原位（作为父级居中的锚点）。
    isLocked: (id) => isNodeLocked(state.raw, id),
    // 「当前组」= 已经进入的组；没进组时退化为选中的那张组卡。
    currentNodeGroupId: () => currentNodeGroupId(),
    wrap, measurement: wrapMeasurement, minimap: () => $('minimap'), render,
    nodeWidth: NODE_W, baseHeight: BASE_H, runCardWidth: RUN_CARD_W,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
  });
  const {
    autoLayout, autoLayoutPreview, applyLayoutPositions, ensureLayout, bounds, fitView, zoomAt, worldPoint, bezier,
    recordViewportSoon, viewportBack, viewportForward,
  } = Viewport;
  fitNodeGroupView = fitView;

  const Commands = createCanvasCommands({
    state, nodes, nodeById, layout, mutate, clone, toast: (message, error) => toast(message, error), worldPoint,
    wrap, nodeWidth: NODE_W, baseHeight: BASE_H,
    // 复制/剪切交给壳层保管：跨画布（含弹出到独立窗口的面板）粘贴靠它。
    publishClipboard: (payload) => vscode.postMessage({ type: 'clipboardWrite', clipboard: payload }),
    nextVariableCardId,
    onNodesCreated: addToCurrentGroup,
    onNodesRemoved: (ids) => removeMembers(ids),
  });
  const { parentOf, canConnect, canConnectNodes, connect, disconnect, buildNode, addNode, deleteSelection, copySelection, cutSelection, pasteClipboard } = Commands;
  const insertTestNode = createTestNodeInserter({
    catalog: () => state.catalog, buildNode, nodes, layout, mutate,
    point: () => worldPoint({ clientX: wrap.getBoundingClientRect().left + wrap.clientWidth / 2, clientY: wrap.getBoundingClientRect().top + wrap.clientHeight / 2 }),
    created: id => { addToCurrentGroup([id]); state.selected = new Set([id]); state.selectedEdge = null; state.selectedRun = null; state.inspector = 'node'; },
    focus: id => focusNode(id),
    reply: result => vscode.postMessage({ type: 'workflowTestNodeAdded', ...result }),
  });

  function choiceNode(choice: CreationChoice): any {
    const node = buildNode(choice.type);
    if (choice.action) { node.action = choice.action; node.params = clone(choice.params || {}); }
    if (choice.preset) node.name = choice.preset.name;
    if (choice.reusable) node.name = choice.title;
    return node;
  }
  function creationConnectionError(node: any, context: CreationContext): string | null {
    const connection = context.connection;
    if (!connection) return null;
    if (connection.direction === 'from-input') return canConnectNodes(node, nodeById(connection.child), null, currentNodeGroupId());
    const original = nodeById(connection.parent);
    if (!original) return '源节点已删除';
    const parent = clone(original);
    if (connection.oldChild) {
      const index = parent.children?.indexOf(connection.oldChild) ?? -1;
      if (index >= 0) { parent.children.splice(index, 1); parent.ports?.splice(index, 1); }
    }
    return canConnectNodes(parent, node, connection.slot, currentNodeGroupId());
  }
  function referenceCreationOptions(node: any, context: CreationContext) {
    const source = context.reference && nodeById(context.reference.nodeId);
    if (!source) return [];
    const fields = nodeOutputFields(source).filter((field: any) => context.reference.field == null || field.field === context.reference.field);
    if (node.type === 'condition' || node.type === 'bool_judge') return fields.filter((field: any) => bindingTypesCompatible({ type: 'boolean' }, field.schema)).map((field: any) => ({ param: '$expression', ref: field.ref, label: `布尔条件 ← ${referenceDisplayName(field.ref)}` }));
    if (node.type === 'break') return fields.filter((field: any) => ['object', 'array'].includes(field.schema?.type)).map((field: any) => ({ param: '$ref', ref: field.ref, label: `拆分来源 ← ${referenceDisplayName(field.ref)}` }));
    const definitions = node.type === 'task' ? catalogLike().byName(node.action)?.parameters || {} : {};
    return Object.entries<any>(definitions).flatMap(([param, definition]) => fields.filter((field: any) => bindingTypesCompatible(parameterToSchema(definition), field.schema)).map((field: any) => ({ param, ref: field.ref, label: `${fieldLabel(param)} ← ${referenceDisplayName(field.ref)}` })));
  }
  function addChoice(choice: CreationChoice, context: CreationContext): boolean {
    const node = choiceNode(choice);
    if (choice.action) {
      const spec = catalogLike().byName(choice.action);
      if (!spec) { toast('这个动作已不可用', true); return false; }
      for (const [param, value] of Object.entries(node.params)) if (!spec.parameters?.[param] || !parameterValueAccepted(spec.parameters[param], value)) { toast(`预设中的${fieldLabel(param)}不符合当前动作要求，请重新保存预设`, true); return false; }
    }
    const error = creationConnectionError(node, context);
    if (error) { toast(error, true); return false; }
    const point = context.point || worldPoint({ clientX: wrap.getBoundingClientRect().left + wrap.clientWidth / 2, clientY: wrap.getBoundingClientRect().top + wrap.clientHeight / 2 });
    const insert = (binding?: { param: string; ref: string }) => {
      // Rebuild at commit time so a menu left open cannot reuse an occupied id.
      const fresh = choiceNode(choice);
      const nextError = creationConnectionError(fresh, context);
      if (nextError) { toast(nextError, true); return; }
      if (binding) {
        if (!referenceCreationOptions(fresh, context).some((item: any) => item.param === binding.param && item.ref === binding.ref)) { toast('输出端点已发生变化，请重新拖线', true); return; }
        if (binding.param === '$expression') fresh.expression = { ref: binding.ref };
        else if (binding.param === '$ref') fresh.ref = { ref: binding.ref };
        else fresh.params[binding.param] = { ref: binding.ref };
      }
      mutate(() => {
        nodes().push(fresh); addToCurrentGroup([fresh.id]);
        layout()[fresh.id] = { x: Math.round(point.x - NODE_W / 2), y: Math.round(point.y - BASE_H / 2) };
        const connection = context.connection;
        if (connection?.direction === 'from-input') connect(fresh.id, connection.child);
        else if (connection) {
          if (connection.oldChild) disconnect(connection.parent, connection.oldChild);
          connect(connection.parent, fresh.id, connection.slot ?? connection.oldIndex);
        }
        state.selected = new Set([fresh.id]); state.selectedEdge = null; state.selectedRun = null; state.inspector = 'node';
      });
    };
    if (context.reference) {
      const options = referenceCreationOptions(node, context);
      if (!options.length) { toast('没有兼容的参数端点', true); return false; }
      if (options.length === 1) insert(options[0]);
      else {
        const rect = wrap.getBoundingClientRect();
        queueMicrotask(() => showMenu(rect.left + rect.width / 2, rect.top + rect.height / 2, options.map((item: any) => ({ label: item.label, run: () => insert(item) }))));
      }
    } else insert();
    return true;
  }
  const ReusableFunctions = createReusableFunctions({ state, bridge, mutate, toast });
  const CardAi = createCardAiAssistant({
    state, bridge, nodeById: (id) => viewNodeById(id) || nodeById(id), toast,
    rename: (node, name) => {
      if (isProjectedGroupNode(node)) renameGroup(node._nodeGroupId || node.id, name);
      else mutate(() => { nodeById(node.id).name = name; });
    },
  });
  const Efficiency = createEfficiencyTools({
    state, bridge, nodes, actionLabel, fieldLabel, typeNames: TYPE_NAMES, mutate,
    clearParameterLiteralCache: (nodeId, name) => clearParameterLiteralCache(nodeId, name),
    toast: (message, error) => toast(message, error),
    accept: (choice, context) => {
      const node = choiceNode(choice);
      return !creationConnectionError(node, context) && (!context.reference || referenceCreationOptions(node, context).length > 0);
    },
    create: addChoice,
    applyPreset: (preset) => {
      const node = nodes().find((item) => state.selected.size === 1 && state.selected.has(item.id));
      if (!node || node.type !== 'task' || node.action !== preset.action) { toast('请选择使用同一动作的任务节点', true); return false; }
      const defs = catalogLike().byName(preset.action)?.parameters || {};
      if (Object.entries(preset.params).some(([name, value]) => !defs[name] || !parameterValueAccepted(defs[name], value))) { toast('预设不符合当前动作要求，请重新保存', true); return false; }
      if (!window.confirm(`将「${preset.name}」的参数套用到「${nodeTitleOf(node)}」？现有参数及引用将被替换，可撤销。`)) return false;
      mutate(() => {
        node.params = clone(preset.params); clearParameterLiteralCache(node.id);
        for (const key of Object.keys(variableLinks())) if (key.startsWith(`${node.id}:`)) delete variableLinks()[key];
      }); return true;
    },
    createAsset: (asset, mode, point) => {
      if (mode !== 'click') return addChoice({ id: '', type: 'task', title: '', action: mode === 'wait' ? 'vision.wait_template' : 'vision.match_template', params: { template: asset } }, { point });
      const filename = asset.slice(asset.lastIndexOf('/') + 1);
      mutate(() => {
        const sequence = buildNode('sequence'); sequence.name = `识别并点击 ${filename}`; nodes().push(sequence);
        const wait = buildNode('task'); wait.action = 'vision.wait_template'; wait.params = { template: asset }; wait.name = `等待 ${filename}`; nodes().push(wait);
        const tap = buildNode('task'); tap.action = 'input.tap_match'; tap.params = { match: { ref: `nodes.${wait.id}.output.matches.0` } }; tap.name = `点击 ${filename}`; nodes().push(tap);
        addToCurrentGroup([sequence.id, wait.id, tap.id]); connect(sequence.id, wait.id); connect(sequence.id, tap.id);
        layout()[sequence.id] = { x: Math.round(point.x - NODE_W / 2), y: Math.round(point.y) };
        layout()[wait.id] = { x: Math.round(point.x - NODE_W - 20), y: Math.round(point.y + 190) };
        layout()[tap.id] = { x: Math.round(point.x + 20), y: Math.round(point.y + 190) };
        state.selected = new Set([sequence.id]); state.selectedEdge = null; state.selectedRun = null; state.inspector = 'node';
      }); return true;
    },
  });
  function pointInCanvas(point: { x: number; y: number }): boolean {
    const x = point.x * state.zoom + state.panX, y = point.y * state.zoom + state.panY;
    return x >= 0 && y >= 0 && x <= wrap.clientWidth && y <= wrap.clientHeight;
  }

  const HitTest = createCanvasHitTest({
    state, worldPoint, nodes: viewNodes, nodeById: viewNodeById, position: viewPosition, nodeHeight: viewNodeHeight, nodeRowHeight, nodeVariablePins: viewNodeVariablePins,
    variableCompatibleWithPin, variableCompatibleWithInstanceInput, instanceRunCards: viewInstanceRunCards,
    instanceRunInputPosition, variableCardList, referenceFieldsForPin,
    portRadius: PORT_R, nodeWidth: NODE_W, baseHeight: BASE_H, runVariableHeight: RUN_VARIABLE_H,
    variablePinX: VARIABLE_PIN_X, runCardWidth: RUN_CARD_W, runCardBaseHeight: RUN_CARD_BASE_H,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H, variableCardPortY: VARIABLE_CARD_PORT_Y,
  });
  const {
    connectionTargetAt, execPortAt, variableInputTargetAt, variableCardTargetAt, variableCardTargetAtInstanceInput,
    variableConnectionTargetAt, referenceConnectionTargetAt, referenceMissAt,
  } = HitTest;

  const EditorCommands = createEditorCommands({
    state, mutate, nodeById, nodes, layout, position, clone, toast,
    variableCards, variableLinks, nextVariableCardId,
    setVariableCardSelection, variableInputTargetAt,
    instanceRunCards, displayNameOfDefinition, wrap,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
    variableCardPortY: VARIABLE_CARD_PORT_Y, nodeWidth: NODE_W, runCardWidth: RUN_CARD_W,
  });
  const {
    removeVariableCard, releasePinBinding, removeVariableCards, placeVariableCard, addVariableCardCommand,
    renameNode, changeNodeType, setBoolJudgeOperator,
  } = EditorCommands;

  let handleEmptyVariableDrop: (connection: any, point: { x: number; y: number }) => boolean = () => false;
  const Connections = createCanvasConnections({
    state, graph, worldPoint, render, snapshot, mutate, disconnect, variableConnectionTargetAt,
    connect: (parentId, childId, port) => connectInstanceCard(parentId, childId) ?? connect(parentId, childId, port),
    nodeById, instanceRunCards, variableCompatibleWithPin, variableCompatibleWithInstanceInput,
    variableLinks, displayNameOfDefinition, variableDisplayNameOf, toast: (message, error) => toast(message, error),
    referenceConnectionTargetAt, referenceMissAt, fieldLabel, showMenu,
    referenceFieldsForPin, nodeOutputFields,
    referenceDisplayNameOf: (ref) => referenceDisplayName(ref), variableCardList,
    // 反向拖线落到判断节点时要知道接哪个执行口（真/假）。
    execPortAt: (point, parentId) => execPortAt(point, parentId),
    onEmptyVariableDrop: (connection, point) => handleEmptyVariableDrop(connection, point),
    onEmptyReferenceDrop: (reference, point) => {
      if (!pointInCanvas(point)) return false;
      Efficiency.openPicker({ reference, point }); return true;
    },
  });
  const {
    startConnection, startConnectionFromInput, captureConnectionPointer: capturePointerFromConnections,
    cancelConnection, finishConnection, startVariableConnectionFromCard, startVariableConnectionFromPin,
    startVariableConnectionFromInstanceInput, cancelVariableConnection, finishVariableConnection,
    connectVariableToPin, disconnectVariableFromPin, connectVariableToInstanceInput, disconnectVariableFromInstanceInput,
    startReferenceConnection, cancelReferenceConnection, finishReferenceConnection,
    connectReferenceToPin, disconnectReferenceFromPin,
  } = Connections;
  captureConnectionPointer = (event: any) => capturePointerFromConnections(event);

  const Pointer = createCanvasPointer({
    state, graph, wrap, measurement: wrapMeasurement, worldPoint, position: viewPosition, nodeById: viewNodeById, nodes: viewNodes, nodeHeight: viewNodeHeight, snapshot, render, hideMenus,
    clearVariableCardSelection, layout, variableCards, variableCardList, connectionTargetAt,
    // 清空选区（点空白）也要通知详情栏镜像，否则它会停在上一份选区上。
    notifyInspector: () => requestInspector(),
    variableConnectionTargetAt, referenceConnectionTargetAt,
    finishConnection, cancelConnection, finishVariableConnection, finishReferenceConnection, setDirty,
    finishEmptyConnection: (event) => {
      const connection = state.connect && { ...state.connect };
      const point = worldPoint(event as any);
      cancelConnection();
      if (connection?.direction === 'from-input' && Object.hasOwn(detachedInstanceRuns(state.raw), connection.child)) return;
      if (connection && pointInCanvas(point) && (!connection.startPoint || Math.hypot(point.x - connection.startPoint.x, point.y - connection.startPoint.y) >= 8 / state.zoom)) Efficiency.openPicker({ connection, point });
    },
    coalesce: (flags) => renderPieces?.coalesce(flags ?? { viewport: true, interaction: true }),
    // 框选矩形要跟着指针走：走带标记的同步重绘，不延后到下一帧。
    renderWith: (flags) => renderPieces?.render(flags),
    // 重连旋钮靠 setPointerCapture 捕获后续事件；没有原生指针标识就不挂这条交互。
    pointerCapture: (event) => (Number.isInteger((event as any).pointerId) ? (event as any).pointerId : null),
    // 位置锁定的卡片不参与拖拽。
    isNodeLocked: (id) => isNodeLocked(state.raw, id),
    // 折点拖拽：只写文档，重绘由渲染层的单边补丁负责（不重建整张画布）。
    moveStructuralWaypoint: (parentId, childId, pointIndex, point) => {
      moveStructuralWaypoint(state.raw, parentId, childId, pointIndex, point);
    },
    toast: (message, error) => toast(message, error),
    nodeWidth: NODE_W, variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
  });
  const { startNodeDrag, onPointerDown, onPointerMove, onPointerUp, contextMenuSuppressedByPan } = Pointer;

  /**
   * 注释框：独立图层 + 自己的内容签名，完全不参与卡片/连线的增量渲染路径。
   * 拖拽复用 pointer 模块的生命周期（autoPan、快照、撤销）。
   */
  const Comments = createCanvasComments({
    state, host: graph, svgEl, el, wrap, mutate, worldPoint, toast: (message, error) => toast(message, error),
    render: (flags) => render(flags),
    startCommentDrag: (event, comment, mode) => Pointer.startCommentDrag(event, comment, mode),
    clearVariableSelection: () => clearVariableCardSelection(),
    // 可见的「详细信息」面板是壳层里的镜像画布：选中注释框要把选区投影过去。
    requestInspector: () => requestInspector(),
  });

  const CanvasHelpers = createCanvasHelpers({
    state, $, nodes: viewNodes, worldPoint, render,
    contextMenuSuppressedByPan,
    setVariableCardSelection, wrap, measurement: wrapMeasurement,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
    localErrorCount: () => {
      let count = 0;
      for (const info of documentIssues().values()) count += info.node.length + info.params.size;
      return count;
    },
    // 提醒（warning）单独计数：不阻止保存，只在徽标里提示。
    localWarningCount: () => splitBySeverity(documentIssueList()).warnings.length,
  });
  const { updateIssueBadge, openPortContextMenu, focusVariableCard } = CanvasHelpers;

  const AssetPreview = createAssetPreview({ state, $ });
  const {
    templatePreview, assetPreviewForPath, hideAssetPathPreview, bindAssetPreview, bindAssetPathPreview,
  } = AssetPreview;

  /** 素材浏览器 ⇄ 素材动作互相调用（从当前画面补齐模板图），入口显式接线。 */
  const assetHooks: { requestTemplateReplacement: (...args: any[]) => void } = { requestTemplateReplacement: () => {} };
  const AssetActions = createAssetActions({
    state, $, el, vscode,
    requestTemplateReplacement: (...args) => assetHooks.requestTemplateReplacement(...args),
  });
  const { normalizedAssetPath, assetPathStatus, requestAssetInventory, appendMissingAssetAction, requestRoi } = AssetActions;

  const StudioTemplateCheck = createTemplateCheck({ state, $, el, nodeById, catalogByName, clone, vscode, toast });
  const { requestTemplateCheck, closeTemplateCheck, renderTemplateCheck } = StudioTemplateCheck;

  const StudioAssetBrowser = createAssetBrowser({ state, $, el, mutate, nodeById, toast, vscode, requestRoi });
  const { openAssetBrowser, closeAssetBrowser, renderAssetBrowser, restoreAssetBrowserAfterRoi } = StudioAssetBrowser;
  assetHooks.requestTemplateReplacement = StudioAssetBrowser.requestTemplateReplacement;

  const StudioRoiPicker = createEditorRoiPicker({ state, $, el, mutate, vscode, toast, nodeById, restoreAssetBrowserAfterRoi });
  const { openRoiPicker } = StudioRoiPicker;

  const Minimap = createCanvasMinimap({
    state, $, svgEl, bounds, nodes: viewNodes, position: viewPosition, nodeHeight: viewNodeHeight, instanceRunCards: viewInstanceRunCards, variableCardList,
    // 小地图标记：运行中/失败的卡片按状态着色，被筛选隐藏的不画。
    nodeRunStatus: (node) => nodeRunStatusOf(node),
    isNodeFiltered: (node) => isNodeFiltered(node),
    wrap, measurement: wrapMeasurement,
    nodeWidth: NODE_W, runCardWidth: RUN_CARD_W, variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
  });
  const { renderMinimap } = Minimap;

  const Edges = createCanvasEdges({
    state, svgEl, bezier, nodes: viewNodes, nodeById: viewNodeById, referenceSourceById: viewReferenceSourceById,
    edgeRunTargetIds: NodeGroups.viewEdgeRunTargetIds,
    // 连线上标错：children 路径的问题与成环/父节点数量等结构问题都落到边上。
    edgeIssues: (parentId, childId) => edgeIssues(parentId, childId),
    // 手工折线（UE Knot）：折点存在画布旁表 `_edgeWaypoints` 里，边界转换时挂回边上。
    structuralWaypoints: (parentId, childId) => structuralWaypoints(state.raw, parentId, childId),
    edgeMenuItems: (parentId, childId, point) => {
      const existing = structuralWaypoints(state.raw, parentId, childId);
      const items: MenuEntry[] = [
        {
          label: '添加折点',
          run: () => {
            mutate(() => { addStructuralWaypoint(state.raw, parentId, childId, point); });
            setDirty(true);
            render({ graph: true });
          },
        },
      ];
      if (existing.length) {
        items.push({
          label: `清除全部折点（${existing.length}）`,
          run: () => {
            mutate(() => { clearStructuralWaypoints(state.raw, parentId, childId); });
            setDirty(true);
            render({ graph: true });
          },
        });
      }
      return items;
    },
    showMenu: (x, y, items) => showMenu(x, y, items),
    removeStructuralWaypoint: (parentId, childId, pointIndex) => {
      mutate(() => { removeStructuralWaypoint(state.raw, parentId, childId, pointIndex); });
      setDirty(true);
      render({ graph: true });
    },
    startWaypointDrag: (event, parentId, childId, pointIndex) => Pointer.startWaypointDrag(event, parentId, childId, pointIndex),
    position: viewPosition, nodeHeight: viewNodeHeight, nodeRowHeight, instanceRunCards: viewInstanceRunCards, instanceRunInputPosition,
    variableCardList, nodeVariablePins: viewNodeVariablePins, variablePinPosition, disconnect,
    detachInstanceRun: (card) => {
      const id = 'instance_run_' + crypto.randomUUID();
      mutate(() => {
        if (!detachInstanceRun(state.raw, nodeById(card.node.id), card.index, id, { x: card.x, y: card.y })) return;
        state.selectedRun = { nodeId: id, index: 0 };
      });
      requestInspector({ kind: 'run', nodeId: id, index: 0 });
    },
    disconnectVariableFromPin, disconnectVariableFromInstanceInput, disconnectReferenceFromPin,
    mutate, requestInspector, render,
    worldPoint, captureConnectionPointer: (event) => captureConnectionPointer(event),
    nodeWidth: NODE_W, runCardWidth: RUN_CARD_W, baseHeight: BASE_H, runVariableHeight: RUN_VARIABLE_H,
    variableCardWidth: VARIABLE_CARD_W, variableCardPortY: VARIABLE_CARD_PORT_Y, variablePinX: VARIABLE_PIN_X,
    taskOutputPortY: TASK_OUTPUT_PORT_Y, taskOutputPortX: TASK_OUTPUT_PORT_X,
    breakFieldPinOffset,
  });
  const {
    renderVariableEdges, renderEdge, renderInstanceRunEdge, renderConnection,
    renderVariableConnection, renderReferenceConnection, renderReferenceEdges, referencePortPosition,
    patchEdge, patchInstanceRunEdge, patchNodeDataEdges, patchRunEdgeStates, resetPatchRegistry, edgeBounds,
  } = Edges;

  const PortMenu = createCanvasPortMenu({
    state, startConnectionFromInput, startConnection, startReferenceConnection,
    startVariableConnectionFromPin, startVariableConnectionFromInstanceInput, startVariableConnectionFromCard,
    parentOf, buildNode, canConnect, canConnectNodes, connect, disconnect, mutate, nodeById, position, layout, nodes,
    nodeVariablePins, nodeOutputFields, disconnectReferenceFromPin,
    connectReferenceToPin, breakSourceCandidates, setBoolJudgeOperator,
    openValueCardEditor: (nodeId: string) => ValueCardEditor.open(nodeId),
    variableCards, variableLinks, nextVariableCardId, variableCardList, variableCardPosition,
    focusVariableCard, placeVariableCard, disconnectVariableFromPin, disconnectVariableFromInstanceInput,
    removeVariableCard, fieldLabel, toast: (message, error) => toast(message, error),
    typeNames: TYPE_NAMES, nodeWidth: NODE_W,
    variableCardWidth: VARIABLE_CARD_W, variableCardPortY: VARIABLE_CARD_PORT_Y,
    nodeGroupPinMenu: pinMenuEntry,
  });
  const {
    nodeInputPortMenuItems, nodeOutputPortMenuItems, nodeReferencePortMenuItems, nodeVariablePinMenuItems,
    valueCardMenuItems, instanceRunPinMenuItems, variableCardPortMenuItems, promotePinToVariable,
  } = PortMenu;
  handleEmptyVariableDrop = (connection, point) => {
    if (connection?.direction !== 'from-pin') return false;
    const node = nodeById(String(connection.nodeId || ''));
    const pin = node && nodeVariablePins(node).find((item: any) => item.param === connection.param);
    if (!node || !pin) return false;
    // 组内的“空白落点”代表把成员参数暴露到组变量接口；不创建工作流级变量。
    if (currentGroup()) return setPinExposed(node.id, connection.param, true);
    promotePinToVariable(node.id, connection.param, pin, point);
    return true;
  };

  /** 详情面板 ⇄ 各详情渲染器互调：面板先建，内容渲染器构造后填表。 */
  const inspectorRenderers: InspectorRenderers = {
    renderTaskInspector: () => {}, renderCompositeInspector: () => {}, renderDecorators: () => {},
    renderWorkflowInspector: () => {}, renderVariablesInspector: () => {}, renderInstanceRunInspector: () => {},
    renderEdgeInspector: () => {}, renderCommentInspector: () => {},
    renderBatchParameters: (body, selected) => ParameterControls.renderBatchParameters(body, selected),
  };
  const InspectorPanel = createInspectorPanel({
    state, UI, $, el, nodeById: (id) => viewNodeById(id) || nodeById(id), hideAssetPathPreview, types: TYPES, typeNames: TYPE_NAMES, typeLabels: TYPE_LABEL,
    renameNodeGroup: renameGroup, execPinNames, addExecPin, renameExecPin, removeExecPin,
    changeNodeType, mutate, deleteSelection,
    openAiSuggestions: (node) => CardAi.open(node),
    renderers: inspectorRenderers,
  });
  const {
    clearInspector, section, field, textInput, selectInput, segmentedInput, checkbox, renderInspector,
  } = InspectorPanel;

  const StudioToolbar = createEditorToolbar({
    quickCreate: () => Efficiency.openPicker(), openPresets: () => Efficiency.openPicker({}, 'presets'),
    savePreset: () => Efficiency.savePreset(), replaceParameters: (query) => Efficiency.openReplacement(query),
    state, $, el, UI, vscode, showMenu, setDirty, toast, nodes: () => [...nodes(), ...viewNodes()], nodeTitle: nodeTitleOf, focusNode,
    actionTitle: actionLabel, fieldTitle: fieldLabel, referenceTitle: referenceLabel,
    currentNodeGroup: currentGroup, leaveNodeGroup: leaveGroup, groupSelection,
    // 保存走把关入口（只拦运行时会拒绝的错误）；问题导航与布局重建给「更多」菜单。
    requestSave: () => requestSave(),
    gotoIssue: (step) => gotoIssue(step),
    repairLayout: () => repairLayout(true),
  });
  const { renderInstancePicker, renderWorkflowPicker, renderWorkflowBreadcrumb, bindToolbar, searchNodeByName, setWorkflow, setInstance } = StudioToolbar;
  renderNodeGroupBreadcrumb = renderWorkflowBreadcrumb;
  bridge.setTopbarControls({ setWorkflow, setInstance, setRuntimeEdgePreview });

  const StudioExport = createEditorExport({
    state, graph, vscode, bounds, wrap, toast, NS,
    setRenderAll: (value: boolean) => renderPieces?.setRenderAll(value),
  });
  const { exportFullCanvasImage, setExportBusy, collectExportTemplatePaths, applyInlineThumbnails } = StudioExport;

  const ParameterControls = createParameterControls({
    state, mutate, UI, el, $, clone, toast, defaultValue, allRefs, referenceLabel,
    fieldLabel, enumOption, actionLabel, bindAssetPreview, assetPreviewForPath,
    assetPathStatus, openAssetBrowser, requestRoi,
    inputParameterMetadata, VariableSystem,
    ACTION_LABELS,
    requestTemplateCheck,
    requestTemplateReplacement: (nodeId: string, key: string, path: string, options: any) => StudioAssetBrowser.requestTemplateReplacement(nodeId, key, path, options),
    variableLinks, variableDisplayNameOf,
    renderInspector, appendMissingAssetAction, openWorkflowBrowser,
    selectInput, textInput, checkbox, segmentedInput, field,
  });
  const {
    actionDropdown, renderParameter, renderCoordinatePair, rememberParameterLiteral, restoreParameterLiteral, clearParameterLiteralCache,
    convertWaitTemplateToAny, convertWaitAnyToTemplate, complexValueControl, iconButton, addRowButton,
    conditionControl, conditionOperandControl, conditionParseLiteral, nodeChildrenOptions,
  } = ParameterControls;

  const DetailInspectors = createDetailInspectors({
    state, mutate, UI, el, $, nodeById, catalogByName, clone,
    defaultValue, referenceLabel,
    enumOption,
    runtimeInstanceLabel, workflowInputs, resolveWorkflowRef,
    workflowReference, requestOpenWorkflowReference,
    definitionSchema, compatibleRefType,
    actionDropdown, renderParameter, renderCoordinatePair, complexValueControl,
    displayNameOfDefinition, compactValue, renderInspector,
    selectInput, textInput, field, section, clearInspector,
  });
  const { renderTaskInspector, removeInstanceRun, renderInstanceRunInspector } = DetailInspectors;

  const VariableInspectors = createVariableInspectors({
    state, mutate, UI, el, $, nodeById, clone, toast,
    defaultValue, allRefs, referenceLabel,
    fieldLabel, actionLabel, disconnect, bindAssetPreview,
    openAssetBrowser, openWorkflowBrowser,
    variableCards, variableLinks, clearVariableCardSelection, VariableSystem,
    vscode,
    selectInput, textInput, checkbox, field, section, clearInspector,
  });
  const {
    renderEdgeInspector, renderWorkflowInspector, removeVariable, deleteVariable, addVariable, renderVariablesInspector,
    valueBindingMenu,
  } = VariableInspectors;

  const StudioCompositeInspector = createCompositeInspector({
    el, section, field, selectInput, checkbox, segmentedInput, textInput, iconButton, addRowButton,
    conditionControl, conditionOperandControl, conditionParseLiteral, conditionSentence, conditionToText, nodeChildrenOptions, nodeById,
    mutate, disconnect, runtimeInstanceLabel, removeInstanceRun, workflowInputs, render, state,
    decoratorLabel, clone, allRefs, referenceLabel, valueBindingMenu, toast, UI,
  });
  const { renderCompositeInspector, renderDecorators } = StudioCompositeInspector;

  // 注释框的详情面板：颜色（自由取色）/ 字号 / 标题文字。注释不是节点，选中态在 state.inspector 里。
  const CommentInspector = createCommentInspector({
    state, el, clearInspector, section, field, textInput,
    tints: COMMENT_TINTS,
    tintColors: COMMENT_TINT_COLORS,
    defaultTint: DEFAULT_COMMENT_TINT,
    resolveTint: (tint) => commentTintColor(tint),
    resolveOpacity: (opacity) => commentOpacity(opacity),
    opacityRange: { min: MIN_COMMENT_OPACITY, fallback: DEFAULT_COMMENT_OPACITY },
    fontSizeRange: { min: MIN_COMMENT_FONT_SIZE, max: MAX_COMMENT_FONT_SIZE, fallback: DEFAULT_COMMENT_FONT_SIZE },
    comments: {
      remove: (id) => {
        Comments.remove(id);
        // 删完别把面板留在注释档上：下一次重绘按新的选中项（多半是空态）走。
        state.inspector = 'node';
        render({ panels: true, selection: true });
      },
      setText: (id, text) => Comments.setText(id, text),
      setTint: (id, tint) => Comments.setTint(id, tint),
      setFontSize: (id, size) => Comments.setFontSize(id, size),
      setOpacity: (id, opacity) => Comments.setOpacity(id, opacity),
    },
  });

  inspectorRenderers.renderTaskInspector = renderTaskInspector;
  inspectorRenderers.renderInstanceRunInspector = renderInstanceRunInspector;
  inspectorRenderers.renderCompositeInspector = renderCompositeInspector;
  inspectorRenderers.renderDecorators = renderDecorators;
  inspectorRenderers.renderWorkflowInspector = renderWorkflowInspector;
  inspectorRenderers.renderVariablesInspector = renderVariablesInspector;
  inspectorRenderers.renderEdgeInspector = renderEdgeInspector;
  inspectorRenderers.renderCommentInspector = CommentInspector.renderCommentInspector;

  const Cards = createCanvasCards({
    state, svgEl, nodeCards, displayNameOfDefinition, assetPreviewForPath, bindAssetPathPreview,
    disconnectVariableFromInstanceInput, startVariableConnectionFromInstanceInput, startVariableConnectionFromCard,
    openPortContextMenu, showMenu, instanceRunPinMenuItems, variableCardPortMenuItems, requestInspector,
    requestOpenWorkflowReference,
    runInstanceWorkflow: (card) => vscode.postMessage({
      type: 'runWorkflow', text: documentText(state), instanceId: card.run.instance,
      ...(card.detached ? { detachedInstanceRunId: card.key } : { instanceRunIndex: card.index }),
    }),
    openWorkflowBrowser, render, contextMenuSuppressedByPan,
    removeInstanceRun, removeVariableCard, setVariableCardSelection, variableCardList, worldPoint, snapshot,
    startDetachedRunDrag: (event, id) => {
      const card = detachedInstanceRuns(state.raw)[id];
      if (card) Pointer.startCommentDrag(event, card, 'move');
    },
    startDetachedRunConnection: (event, id) => startConnectionFromInput(event, id),
    attachRunItems: (id) => viewNodes().filter((node) => node.type === 'instance_parallel').map((node) => ({
      label: `接到 ${nodeTitleOf(node)}`,
      run: () => mutate(() => {
        connectInstanceCard(node.id, id);
      }),
    })),
    variableInUse,
    runCardWidth: RUN_CARD_W, runCardBaseHeight: RUN_CARD_BASE_H, runVariableHeight: RUN_VARIABLE_H, portRadius: PORT_R,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H, variableCardPortY: VARIABLE_CARD_PORT_Y,
  });
  const { renderInstanceRunCard, renderVariableCard, registerCardPress } = Cards;

  function connectInstanceCard(parentId: string, childId: string): boolean | undefined {
    if (!Object.hasOwn(detachedInstanceRuns(state.raw), childId)) return;
    const attached = attachInstanceRun(state.raw, childId, nodeById(parentId));
    if (attached) state.selectedRun = null;
    return attached;
  }

  const InlineEditor = createCanvasInlineEditor({
    editNextParameter: (nodeId, param, direction) => {
      const node = nodeById(nodeId);
      if (!node || !viewNodeById(nodeId)) return;
      paramRowsExpanded().add(nodeId);
      const editable = (pin: any) => !pin.variable && !(pin.value && typeof pin.value === 'object' && typeof pin.value.ref === 'string') && !['complex', 'asset', 'workflow'].includes(paramRowKindOf(pin, pin.definition));
      const before = nodeVariablePins(node);
      const index = before.findIndex((pin: any) => pin.param === param);
      let nextIndex = index + direction;
      while (nextIndex >= 0 && nextIndex < before.length && !editable(before[nextIndex])) nextIndex += direction;
      if (nextIndex < 0 || nextIndex >= before.length) { wrap.tabIndex = -1; wrap.focus(); return; }
      const nextParam = before[nextIndex].param;
      render({ graph: true });
      queueMicrotask(() => {
        const pins = nodeVariablePins(node), next = pins.findIndex((pin: any) => pin.param === nextParam);
        if (next < 0) return;
        const info = paramRowInfo(node), pos = viewPosition(node);
        const row = paramRowGeometry({ nodeWidth: NODE_W, baseHeight: BASE_H, rowHeight: nodeRowHeight(node), index: next, pinX: VARIABLE_PIN_X, twoLine: info.twoLine, boxedInline: info.fixed && !info.twoLine });
        InlineEditor.openSequentialParameter({ node, pin: pins[next], rect: { x: pos.x + row.hit.x, y: pos.y + row.hit.y, width: row.hit.width, height: row.hit.height }, world: pos, clientX: 0, clientY: 0, valueAlign: info.fixed ? 'left' : 'right' });
      });
    },
    state, nodeById, wrap, el, mutate, clearParameterLiteralCache, rememberParameterLiteral, variableLinks,
    showMenu, nodeVariablePinMenuItems, requestInspector,
    toast: (message, error) => toast(message, error), enumOption, fieldLabel,
    openAssetBrowser, openWorkflowBrowser, requestRoi,
  });
  const { openParamEditor, closeInlineEditor, setParamLiteral, refreshInlineEditor } = InlineEditor;
  const NodeNameEditor = createNodeNameEditor({
    openAiSuggestions: (node) => CardAi.open(node),
    state, wrap, el, position: viewPosition, renameGroup,
    derivedTitle: (node) => derivedNodeTitle(node, { referenceTitle }),
    renameNode: (id, value) => {
      const node = nodeById(id);
      if (!node) return false;
      const name = String(value || '').trim();
      mutate(() => { if (name) node.name = name; else delete node.name; });
      return true;
    },
    nodeWidth: NODE_W,
  });
  /**
   * 值卡片（布尔判断 / 拆分）的浮动编辑器：卡片内容就地编辑，详情面板不再参与。
   * 卡片上的条件/拆分回读行点击即打开。
   */
  const ValueCardEditor = createValueCardEditor({
    state, wrap, el, mutate, nodeById, position: viewPosition, nodeWidth: NODE_W, displayTitle: nodeTitleOf,
    fields: { el, field, section, textInput, iconButton, addRowButton, conditionControl, conditionToText, referenceLabel },
    renderDecorators,
    renameNode: (id, value) => {
      const node = nodeById(id);
      if (!node) return;
      const name = String(value || '').trim();
      mutate(() => { if (name) node.name = name; else delete node.name; });
    },
  });

  const NodeCard = createNodeCardRenderer({
    state, svgEl, nodeCards, position: viewPosition, nodeHeight: viewNodeHeight, nodeRowHeight,
    subWorkflowRef, templatePreview,
    compositeSubtitle, conditionToText, variableDisplayNameOf, referenceDisplayNameOf: (ref) => referenceDisplayName(ref), referenceTitleOf: (ref) => referenceTitle(String(ref || '')),
    nodeIssueInfo, issueTitle,
    decoratorLabel, nodeVariablePins: viewNodeVariablePins, openLightbox,
    disconnectVariableFromPin, startVariableConnectionFromPin,
    openPortContextMenu, showMenu,
    nodeVariablePinMenuItems, nodeInputPortMenuItems, nodeOutputPortMenuItems,
    startConnectionFromInput, startConnection, startReferenceConnection,
    nodeReferencePortMenuItems, nodeGroupVariableMenuItems: candidateMenu,
    startNodeDrag,
    registerCardPress, requestInspector, requestOpenSubWorkflow, render,
    // 值卡片的内容就地编辑：点卡片上的条件 / 拆分回读行打开贴着卡片的浮动编辑器。
    openValueCardEditor: (nodeId: string) => ValueCardEditor.open(nodeId),
    valueCardMenuItems,
    extractReusableFunction: (nodeId: string) => ReusableFunctions.extract(nodeId),
    enterNodeGroup: enterGroup, ungroupNodeGroup: ungroup, groupSelection,
    focusNodeDetail,
    contextMenuSuppressedByPan,
    copySelection, cutSelection, deleteSelection,
    paramRowInfo, toggleParamRows, paramRowMenuItems,
    openParamEditor,
    compactValue,
    typeIcons: TYPE_ICON, typeNames: TYPE_NAMES, runLabels: RUN_LABEL,
    nodeGroupRunSummary,
    // 锁定的卡片显示小锁角标（拖动与自动排列都会跳过它）。
    isNodeLocked: (id) => isNodeLocked(state.raw, id),
    // 阶段 6：折叠组汇总内部问题（点徽标进组并定位）、节点提醒画琥珀点。
    groupIssueSummary: (groupId) => groupIssueSummary(groupId),
    nodeWarningCount: (id) => nodeWarningCount(id),
    nodeWidth: NODE_W, baseHeight: BASE_H, portRadius: PORT_R, decoratorHeight: DECO_H,
    runVariableHeight: RUN_VARIABLE_H, variablePinX: VARIABLE_PIN_X,
    taskOutputPortY: TASK_OUTPUT_PORT_Y, taskOutputPortX: TASK_OUTPUT_PORT_X, preview: PREVIEW, outputReferenced,
    breakFieldPins, breakFieldPinOffset, outputFieldReferenced,
  });
  const { renderNode, patchNodeRuntime } = NodeCard;

  const RenderEntry = createRenderEntry({
    state, $, graph, wrap, measurement: wrapMeasurement, svgEl, UI, nodes: viewNodes, nodeById: viewNodeById, position: viewPosition, nodeHeight: viewNodeHeight, nodeRowHeight, nodeVariablePins: viewNodeVariablePins,
    instanceRunCards: viewInstanceRunCards, variableCardList,
    renderNode, renderInstanceRunCard, renderVariableCard,
    renderEdge, renderInstanceRunEdge, renderConnection,
    renderVariableConnection, renderReferenceConnection, renderReferenceEdges, renderVariableEdges,
    renderMinimap: () => refreshMinimap(),
    renderInspector,
    postSidebarState, updateIssueBadge,
    ensureLayout, syncLegacyInputParameters, syncLegacyVariableCards, setDirty,
    // 变量卡片按文档里的绝对坐标绘制，裁剪与空间索引也读同一对坐标——
    // 这里刻意不再注入位置函数：`CanvasWorkflowModel.variableCardPosition(node, index)`
    // 是「把卡片放到某节点某一行旁边」的节点侧算法，用在卡片上会让所有卡片塌到同一个点。
    nodeIssueInfo: (node) => nodeIssueInfo(node),
    nodeRunStatus: (node) => nodeRunStatusOf(node),
    patchNodeRuntime,
    // 卡片内容签名：默认是节点 JSON；锁定状态存在文档元数据 `_layoutLocks` 里、
    // 不在节点对象上，不改签名的话切换锁定时卡片不会重建，小锁角标就画不出来。
    nodeSignature: (id) => {
      const node: any = viewNodeById(id);
      if (!node) return '';
      let json = '';
      try { json = JSON.stringify(node); } catch { json = String(node); }
      return isNodeLocked(state.raw, id) ? `${json}:locked` : json;
    },
    // 画布位置历史：视口变化后延迟记录一次（平移/缩放/定位共用）。
    recordViewportSoon: () => recordViewportSoon(),
    // 按状态/类型临时隐藏：卡片与结构连线只切 class，不重建。
    isNodeFiltered: (node) => isNodeFiltered(node),
    // 校验错误的整份指纹：一次遍历把所有节点的错误数折叠成一个字符串，
    // 避免每张卡片各查一次（500 节点首帧的主要开销就在这里）。
    issueFingerprint: () => {
      const map = documentIssues();
      if (!map.size) return '';
      const parts: string[] = [];
      for (const [id, info] of map) {
        let params = 0;
        if (info && info.params && typeof info.params.forEach === 'function') {
          info.params.forEach((items: any[]) => { params += (items || []).length; });
        }
        parts.push(`${id}:${(info && info.node ? info.node.length : 0)}/${params}`);
      }
      return parts.sort().join(',');
    },
    referenceSourceIds: (node) => {
      const ids: string[] = [];
      for (const pin of nodeVariablePins(node)) {
        const ref = pin && pin.value && typeof pin.value === 'object' && !Array.isArray(pin.value) && typeof pin.value.ref === 'string'
          ? pin.value.ref
          : '';
        const match = /^nodes\.([^\.]+)\.output/.exec(ref);
        if (match && match[1] !== node.id) ids.push(match[1]);
      }
      return ids;
    },
    patchers: {
      // 拖动节点：只更新这个节点的 transform 与相邻连线路径，不重建整张画布。
      nodeEdges: (id) => {
        if (state.variableConnect || state.referenceConnect || state.connect) return; // 拖临时连线时数据边本来就要重画
        // 使用当前画布投影而不是原始运行节点：拖动节点组时，组卡本身只存在于投影视图中。
        for (const edge of adjacentEdges(id)) patchEdge(edge.parent, edge.childId, edge.order);
        for (const card of viewInstanceRunCards()) {
          if (card.node.id !== id) continue;
          patchInstanceRunEdge(card);
        }
        patchNodeDataEdges(id);
      },
      // 拖折点：只补这一条边的 `d` 与折点圆心。
      waypointEdge: (parentId, childId) => {
        const parent: any = viewNodeById(parentId);
        if (!parent) return;
        const order = (Array.isArray(parent.children) ? parent.children : []).indexOf(childId);
        patchEdge(parent, childId, order < 0 ? 0 : order);
      },
    },
    beforeEdgeRebuild: () => resetPatchRegistry(),
    // 帧尾贴合：HTML 浮层（就地编辑器）与注释框图层都不参与控制器的增量渲染，
    // 同步帧与合并帧都要跑一次——拖动注释框走的是合并帧，漏掉的话框体只在抬手时跳到位。
    afterRender: () => { refreshInlineEditor(); NodeNameEditor.refresh(); ValueCardEditor.refresh(); Comments.render(); },
    nodeWidth: NODE_W,
    variableCardWidth: VARIABLE_CARD_W, variableCardHeight: VARIABLE_CARD_H,
    runCardWidth: RUN_CARD_W, runCardBaseHeight: RUN_CARD_BASE_H,
  });
  renderPieces = RenderEntry;

  /** 小地图结构签名：只有布局/结构变化时才重建缩略矩形，平移缩放只更新视口框。 */
  let minimapStructureSeen = '';
  function minimapStructureKey(): string {
    const parts: string[] = [];
    for (const node of viewNodes()) {
      const pos = viewPosition(node);
      parts.push(`${node.id}:${pos.x},${pos.y},${viewNodeHeight(node)}`);
    }
    for (const card of viewInstanceRunCards()) parts.push(`r${card.key}:${card.x},${card.y},${card.height}`);
    for (const card of variableCardList()) parts.push(`v${card.id}:${card.x},${card.y}`);
    return parts.join('|');
  }
  const refreshMinimap = (): void => {
    const key = minimapStructureKey();
    const structure = key !== minimapStructureSeen;
    minimapStructureSeen = key;
    renderMinimap({ structure });
  };

  const RunEvents = createRunEvents({
    state, nodes, nodeById, clone, render, patchRunEdgeStates, deleteSelection, removeVariableCards, removeVariableCard,
    removeInstanceRun, removeVariable,
  });
  const { handleRunEvent, deleteCurrentSelection } = RunEvents;

  const EditorCommandDispatch = createEditorCommandDispatch({
    requestWorkflowTest: () => vscode.postMessage({ type: 'openWorkflowTest', text: documentText(state), instanceId: state.instanceId, nodeIds: [...state.selected] }),
    efficiencyCommand: (command, value) => {
      if (command === 'addTestNode') insertTestNode(value);
      else if (command === 'quickCreate') Efficiency.openPicker();
      else if (command === 'openPresets') Efficiency.openPicker({}, 'presets');
      else if (command === 'savePreset') Efficiency.savePreset();
      else if (command === 'replaceParameters') Efficiency.openReplacement(typeof value === 'string' ? value : '');
      else return false;
      return true;
    },
    convertInputToVariable: VariableInspectors.convertInputToVariable,
    requestInspectorRename,
    renameVariable: VariableInspectors.renameVariable,
    state, mutate, nodes, nodeById, selectionNodeById: (id) => viewNodeById(id) || nodeById(id), undo, redo, fitView, autoLayout, copySelection, cutSelection,
    pasteClipboard, deleteSelection, addNode, render: renderGraph, focusNode, searchNodeByName, exportFullCanvasImage,
    // 阶段 5：排列预览、锁定位置、画布位置前进/后退、按状态/类型临时隐藏。
    previewArrange: (scope) => previewAutoLayout(scope),
    confirmArrangePreview: () => confirmArrangePreview(),
    cancelArrangePreview: () => cancelArrangePreview(),
    toggleNodeLock: (id) => toggleNodeLockCommand(id),
    viewportBack: () => viewportBack(),
    viewportForward: () => viewportForward(),
    toggleNodeFilter: (kind, value) => toggleNodeFilterValue(kind, value),
    clearNodeFilter: () => clearNodeFilter(),
    // 阶段 6：保存把关（只拦真正跑不起来的错误）与上一个/下一个问题。
    requestSave: () => requestSave(),
    forceSave: () => commitSave(0, splitBySeverity(documentIssueList()).errors.length),
    gotoIssue: (step) => gotoIssue(step),
    groupIssueSummary: (groupId) => groupIssueSummary(groupId),
    edgeIssues: (parentId, childId) => edgeIssues(parentId, childId),
    // 布局异常时只重建布局（可撤销）。
    repairLayout: (record) => repairLayout(record !== false),
    addVariable, clearVariableCardSelection, deleteCurrentSelection, renderInspector, addVariableCardCommand,
    deleteVariable,
    showVariableReferences: VariableInspectors.showVariableReferences,
    disconnectVariableReference: VariableInspectors.disconnectVariableReference,
    disconnectAllVariableReferences: VariableInspectors.disconnectAllVariableReferences,
    confirmPendingRename: VariableInspectors.confirmPendingRename,
    cancelPendingRename: VariableInspectors.cancelPendingRename,
    VariableSystem,
  });
  const { executeEditorCommand } = EditorCommandDispatch;

  graph.addEventListener('mousedown', onPointerDown);
  graph.addEventListener('mousemove', onPointerMove);
  graph.addEventListener('mouseup', onPointerUp);
  graph.addEventListener('mousemove', (event) => { state.mouse = worldPoint(event); });
  /**
   * 起手在 `pointerdown` 的拖拽（注释框、手工折点）：起手那一下 `preventDefault()` 会让
   * Chromium **整段交互都不再派发兼容 mouse 事件**（mousedown / mousemove / mouseup 全都
   * 没有，实测只剩 pointerdown / pointermove / pointerup）。这类拖拽的「跟手移动」与
   * 「抬手收尾」都必须走 pointer 事件：只认 mousemove 的话它根本拖不动（这正是
   * 「注释框没法像卡片那样拖」的原因），只认 mouseup 的话抬手收不了尾，
   * 之后每次移动都还在拖它（「点一下就一直跟着鼠标走」）。
   * 卡片 / 框选 / 平移是在 `mousedown` 里起手的，照旧走 mouse 事件：两套事件各管各的，
   * 不会把 autoPan 这种逐事件累加的动作跑两遍。
   */
  const pointerDrivenDrag = (): boolean => Boolean(state.drag && state.drag.fromPointer);
  graph.addEventListener('pointermove', (event) => { if (pointerDrivenDrag() || state.connect || state.variableConnect || state.referenceConnect) onPointerMove(event); });
  graph.addEventListener('pointerup', (event) => { if (state.drag || state.connect || state.variableConnect || state.referenceConnect) onPointerUp(event); });
  graph.addEventListener('pointercancel', (event) => {
    cancelConnection(); cancelVariableConnection(); cancelReferenceConnection();
    // 指针被系统取消（触控/笔、浏览器接管手势）也要收尾，否则拖拽状态会一直挂着。
    if (state.drag) onPointerUp(event);
  });
  graph.addEventListener('mouseleave', (event) => { if (state.drag || state.connect || state.variableConnect || state.referenceConnect) onPointerMove(event); });
  // 滚轮缩放：事件可以远高于帧率，累积到本帧只做一次视口更新。
  graph.addEventListener('wheel', (event) => {
    event.preventDefault();
    wheelZoom *= event.deltaY < 0 ? 1.12 : 1 / 1.12;
    wheelPoint = { x: event.clientX, y: event.clientY };
    if (wheelScheduled) return;
    wheelScheduled = true;
    requestAnimationFrame(() => {
      wheelScheduled = false;
      const factor = wheelZoom;
      const point = wheelPoint;
      wheelZoom = 1;
      zoomAt(factor, point?.x, point?.y);
    });
  }, { passive: false });
  graph.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (contextMenuSuppressedByPan()) return;
    const point = worldPoint(event);
    // 空白处右键只有一件事：**在这里加东西**（节点 / 注释框 / 自定义类型），
    // 外加「在光标处粘贴」。复制剪切、自动排列、锁定、视口前进后退、重建布局都各有
    // 唯一入口（菜单栏 / 视口工具条 / 工具栏菜单 / 快捷键），不在这里再抄一遍。
    const items: MenuEntry[] = [
      { label: '＋ Task', run: () => addNode('task', point) }, { label: '＋ Condition（判断）', run: () => addNode('condition', point) },
      { label: '＋ Bool Judge（布尔判断卡片）', run: () => addNode('bool_judge', point) }, { label: '＋ Break（拆分卡片）', run: () => addNode('break', point) }, { label: '＋ Selector', run: () => addNode('selector', point) },
      { label: '＋ Sequence', run: () => addNode('sequence', point) }, { label: '＋ Simple Parallel', run: () => addNode('simple_parallel', point) },
      { label: '＋ Parallel', run: () => addNode('parallel', point) }, { label: '＋ Repeat Until', run: () => addNode('repeat_until', point) },
      { label: '＋ Branch', run: () => addNode('branch', point) }, { label: '＋ Switch', run: () => addNode('switch', point) },
      { label: '＋ State Machine（状态机）', run: () => addNode('state_machine', point) },
      { label: '＋ Instance Parallel', run: () => addNode('instance_parallel', point) },
      'separator',
      { label: '＋ 注释框 (Comment)', run: () => { const comment = Comments.create(point.x, point.y); if (comment) Comments.editText(comment.id); } },
    ];
    // 粘贴落在右键的位置上：这是右键菜单里唯一「用当前位置」的动作，留着最有用。
    if (state.clipboard && state.clipboard.nodes.length > 0) {
      items.push('separator', { label: `粘贴 (Ctrl+V) · ${state.clipboard.nodes.length} 个节点`, run: () => pasteClipboard(point) });
    }
    // 锁定位置只对选中的卡片有意义：没选中时不再摆一个点了只会报错的项。
    if (state.selected.size > 0) {
      const targets = [...state.selected];
      const lockedCount = targets.filter((id) => isNodeLocked(state.raw, id)).length;
      const allLocked = lockedCount === targets.length;
      items.push('separator', {
        label: targets.length > 1
          ? (allLocked ? '解锁所选卡片位置' : '锁定所选卡片位置')
          : (allLocked ? '解锁位置' : '锁定位置'),
        run: () => {
          const unlocking = targets.every((id) => isNodeLocked(state.raw, id));
          mutate(() => { for (const id of targets) if (isNodeLocked(state.raw, id) === unlocking) toggleNodeLock(state.raw, id); });
          render({ graph: true, selection: true, panels: true });
          toast(unlocking ? `已解锁 ${targets.length} 张卡片的位置` : `已锁定 ${targets.length} 张卡片的位置`);
        },
      });
    }
    if (nodeFilterActive()) items.push('separator', { label: '清除按状态/类型隐藏', run: () => clearNodeFilter() });
    showMenu(event.clientX, event.clientY, items);
  });
  window.addEventListener('mousemove', (event) => { if (state.drag || state.connect || state.variableConnect || state.referenceConnect) onPointerMove(event); });
  window.addEventListener('mouseup', onPointerUp);
  // 同上：起手在 pointerdown 的拖拽（注释框 / 折点）收不到兼容 mouse 事件，
  // 拖动与抬手都得走 pointer，指针在画布外（侧栏、详情栏）时也要跟手与收尾。
  window.addEventListener('pointermove', (event) => { if (pointerDrivenDrag()) onPointerMove(event); });
  window.addEventListener('pointerup', (event) => { if (state.drag || state.connect || state.variableConnect || state.referenceConnect) onPointerUp(event); });

  // 右键菜单全局收起（UE 行为）：菜单外的任何按下/右键都会先收起当前菜单，
  // 避免端口密集时旧菜单盖住其它端口导致无法再次右键；菜单空白处右键也立即收起并抑制原生菜单。
  document.addEventListener('mousedown', (event) => {
    if (event.target instanceof Element && event.target.closest('.context-menu')) return;
    hideMenus();
  }, true);
  document.addEventListener('contextmenu', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const inMenu = target?.closest('.context-menu');
    if (inMenu) {
      event.preventDefault();
      if (!target?.closest('.context-menu button')) hideMenus();
      return;
    }
    hideMenus();
  }, true);

  // 从桌面端变量面板拖入变量：允许放置时显示跟随光标的提示，落点吸附兼容端点。
  const InputBridge = createInputBridge({
    openQuickCreate: () => Efficiency.openPicker(), onAssetDrop: (path, point) => Efficiency.dropAsset(path, point),
    state, $, el, wrap, worldPoint, placeVariableCard, variableDragMime: VARIABLE_DRAG_MIME,
    getShortcuts: () => window.StudioShortcuts,
    cancelConnection, cancelVariableConnection, cancelReferenceConnection,
    hideMenus, closeAssetBrowser, closeTemplateCheck,
    render,
    deleteCurrentSelection,
    copySelection, cutSelection, pasteClipboard,
    executeEditorCommand,
    openNodeNameEditor: (node) => {
      closeInlineEditor();
      return NodeNameEditor.open(node);
    },
    undo, redo, fitView, nodeById: viewNodeById, position: viewPosition, nodeHeight: viewNodeHeight, nodeWidth: NODE_W, bounds,
  });
  InputBridge.install();
  const CanvasMessages = createCanvasMessages({
    state, $, mutate, nodeById, normalizeRaw, migrateDocument, repairLayout, clearVariableCardSelection, setDirty, render, fitView, ensureLayout,
    renderInstancePicker, renderWorkflowPicker, renderWorkflowBreadcrumb, renderInspector, renderAssetBrowser,
    renderWorkflowBrowser, resolveWorkflowRef,
    closeAssetBrowser, renderTemplateCheck, restoreAssetBrowserAfterRoi, openRoiPicker, requestAssetInventory,
    normalizedAssetPath, handleRunEvent, patchRunEdgeStates, setExportBusy,
    replaceDocument: (text: string, record?: boolean) => { closeInlineEditor(); NodeNameEditor.close(); ValueCardEditor.close(); replaceDocument(text, record); },
    executeEditorCommand, toast,
  });
  window.addEventListener('message', (event) => CanvasMessages.handleMessage(event.data || {}));
  for (const id of ['lightbox', 'roi-picker', 'asset-browser', 'workflow-browser', 'template-check']) {
    const overlay = el('div', `overlay hidden`); overlay.id = id; document.body.appendChild(overlay);
    if (id === 'asset-browser') overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) closeAssetBrowser(); });
    if (id === 'workflow-browser') overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) closeWorkflowBrowser(); });
    if (id === 'template-check') overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) closeTemplateCheck(); });
  }
  bindToolbar();
  bindViewportTools();
  const benchmark: CanvasBenchmarkApi = {
    stats: () => renderPieces?.stats() ?? null,
    domCounts: () => {
      const layer = renderPieces?.controller.getLayer();
      const count = (parent: any): number => {
        if (!parent) return 0;
        if (Array.isArray(parent.children)) return parent.children.length;
        if (typeof parent.childElementCount === 'number') return parent.childElementCount;
        return 0;
      };
      const nodes = count(layer?.cards);
      const edges = count(layer?.wires);
      const variableEdges = count(layer?.variableEdges) + count(layer?.referenceEdges);
      const variableCards = count(layer?.variableCards);
      return {nodes, edges, variableEdges, variableCards, total: nodes + edges + variableEdges + variableCards};
    },
    panBy: (dx, dy) => { state.panX += dx; state.panY += dy; render({ viewport: true }); },
    zoomBy: (factor) => { zoomAt(factor); },
    selectNode: (id) => {
      const target = id || nodes()[0]?.id || null;
      if (!target || !nodeById(target)) return null;
      state.selected = new Set([target]);
      state.selectedEdge = null;
      state.selectedRun = null;
      state.inspector = 'node';
      render({ selection: true, panels: true });
      return target;
    },
    dragSelected: (dx, dy) => {
      const ids = [...state.selected];
      if (!ids.length) return;
      const origins: Record<string, { x: number; y: number }> = {};
      for (const id of ids) {
        const node = nodeById(id);
        if (!node) continue;
        const pos = position(node);
        origins[id] = { x: pos.x, y: pos.y };
        layout()[id] = { x: Math.round(pos.x + dx), y: Math.round(pos.y + dy) };
      }
      // 与真实拖拽一致：只走视口 + 交互标记，不重建卡片。
      state.drag = { kind: 'nodes', start: { x: 0, y: 0 }, origins, before: '', moved: true };
      render({ viewport: true, interaction: true });
    },
    endDrag: () => { state.drag = null; },
    flushViewport: () => render({ viewport: true }),
    activeNodeCount: () => renderPieces?.controller.activeNodeIds().length ?? 0,
    detailLevel: () => renderPieces?.detailLevel() ?? null,
  };
  const handle: CanvasEditorHandle = {
    state, connect, disconnect, autoLayout, render, exportFullCanvasImage, copySelection, cutSelection, pasteClipboard,
    snapshot: () => JSON.stringify(state.raw), collectExportTemplatePaths, applyInlineThumbnails, placeVariableCard, variableCardList,
    nodeVariablePins, collectNodeCardVariableRefs, connectVariableToPin, referenceFieldsForPin, nodeOutputFields,
    removeVariable, deleteVariable, renderInspector,
    benchmark,
  };
  window.__btEditor = handle;
  vscode.postMessage({ type: 'ready' });
  return handle;

  // ---- 入口局部胶水 ----
  // 以下函数声明（含 render/focusNode）在函数体内提升，可被上方各工厂直接引用；
  // 它们只在**调用期**访问后文才初始化的模块输出（nodeVariablePins 等），构造期不调用。

  /** 按名字找 Action 规格（画布目录快照）。 */
  function catalogByName(name: string): any {
    return state.catalog.find((item) => item.name === name) || null;
  }

  /** 校验器要的目录接口：按名字找 Action 规格。 */
  function catalogLike(): { byName(name: string): any; names(): string[] } {
    return {
      byName: (name: string) => catalogByName(name),
      names: () => state.catalog.map((item) => item.name),
    };
  }

  /** 任务节点对应的动作清单（清单里声明 `card.rows` 时卡片布局固定）。 */
  function nodeActionSpec(node: any): any {
    return (node && node.type === 'task' && node.action ? catalogByName(node.action) : null);
  }

  /**
   * 每个节点自己的参数行高：固定卡片的左右单行控件比普通摘要行略高。
   * nodeHeight、参数行几何、变量端点、连线与命中测试共用这一个公式。
   */
  function nodeRowHeight(node: any): number {
    return (hasCardLayout(nodeActionSpec(node)) ? CARD_ROW_H : RUN_VARIABLE_H);
  }

  /**
   * 字段输出引脚在卡片内的偏移：与左侧「拆分来源」行共用同一套行网格
   * （UE Break 的排法：输入引脚在左、`X / Y / Z` 在同一行的右缘）。
   */
  function breakFieldPinOffset(node: any, field: string): { x: number; y: number } | null {
    const pins = breakFieldPins(node);
    const index = pins.findIndex((item: any) => item && item.field === field);
    if (index < 0) return null;
    const rowHeight = nodeRowHeight(node);
    return { x: NODE_W - 12, y: BASE_H + index * rowHeight + rowHeight / 2 };
  }

  /** 卡片要画几行：拆分卡片的字段引脚也占行（与「拆分来源」行同一套网格）。 */
  function nodeRowCount(node: any, visiblePins: any[]): number {
    if (node && node.type === 'break') return Math.max(visiblePins.length, breakFieldPins(node).length);
    return visiblePins.length;
  }

  function nodeHeight(node: { id?: string; type?: string; decorators?: unknown[] }): number {
    // condition / bool_judge 的 bool 输入口固定在说明区，不占用参数行高度。
    const visiblePins = isBooleanInputNode(node)
      ? []
      : nodeVariablePins(node);
    const height = BASE_H
      + nodeRowCount(node, visiblePins) * nodeRowHeight(node)
      + (Array.isArray(node.decorators) ? node.decorators.length * DECO_H : 0)
      + (node.type === 'condition' ? CONDITION_PORT_H : 0);
    // 固定行（布尔判断的两个操作数格）只占「说明区」，行数里算不到它们：
    // 比较形态的右操作数在 y=88，96 的基准高会把那个框切在卡片底边上。
    return Math.max(height, fixedRowCardHeight(node));
  }

  function svgEl(tag: string, attrs: Record<string, unknown>, parent?: Element): SVGElement {
    const element = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value !== undefined && value !== null) element.setAttribute(key, String(value));
    }
    if (parent) parent.appendChild(element);
    return element;
  }

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K];
  function el(tag: string, className?: string, text?: string): HTMLElement;
  function el(tag: string, className?: string, text?: string): HTMLElement {
    if (tag === 'button') return UI.button({ label: text, className });
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  /** 实例运行项的实例名显示（含回退）。 */
  function runtimeInstanceLabel(instanceId: string, fallback?: string): string {
    return instanceLabel(instanceId, state.instances, fallback);
  }

  /** 卡片错误标记：同一文档版本只校验一次，并按节点和参数分组。 */
  function documentIssues(): Map<string, any> {
    const version = state.docVersion || 0;
    if (issuesCache && issuesCache.version === version && issuesCache.raw === state.raw) return issuesCache.byNode;
    let byNode = new Map<string, any>();
    try {
      byNode = issuesByNode(validationIssues());
    } catch {
      // 校验只是渲染附加信息；坏文档宁可暂时不标红，也不能阻断画布显示。
      byNode = new Map();
    }
    issuesCache = { version, raw: state.raw, byNode };
    return byNode;
  }

  function nodeIssueInfo(node: any): { node: any[]; params: Map<string, any[]> } | null {
    return nodeIssues(documentIssues(), node && node.id);
  }

  /** 文档的完整问题清单：共享校验 + 编辑器侧提醒，同一份缓存。 */
  function documentIssueList(): any[] {
    const version = state.docVersion || 0;
    if (issuesListCache && issuesListCache.version === version && issuesListCache.raw === state.raw) return issuesListCache.list;
    let list: any[] = [];
    try {
      list = validationIssues().slice();
      const raw = state.raw;
      if (raw) {
        list.push(...editorAdvisories(raw, {
          referenceCount: (scope, name) => VariableSystem.references(raw as any, scope as any, name).length,
        }));
      }
    } catch {
      list = [];
    }
    issuesListCache = { version, raw: state.raw, list };
    return list;
  }

  /**
   * 共享校验的原始清单（与 Python 同规则）：`documentIssues` 从这里取错误。
   *
   * 函数声明会提升，因此缓存初始化时可以安全闭包引用。
   */
  function validationIssues(): any[] {
    try {
      return state.raw ? validateWorkflow(state.raw as any, catalogLike()) : [];
    } catch {
      // 校验是渲染路径上的附加信息：目录/文档畸形时宁可不标红，也不能让画布画不出来。
      return [];
    }
  }

  /** 每个节点上的提醒数：卡片画琥珀色小点用（错误点仍是红色）。 */
  function documentWarnings(): Map<string, any[]> {
    const version = state.docVersion || 0;
    if (warningsNodeCache && warningsNodeCache.version === version && warningsNodeCache.raw === state.raw) return warningsNodeCache.byNode;
    const byNode = warningsByNode(documentIssueList());
    warningsNodeCache = { version, raw: state.raw, byNode };
    return byNode;
  }
  function nodeWarningCount(nodeId: string): number {
    return (documentWarnings().get(String(nodeId)) || []).length;
  }

  /** 连线上的问题：按 `${parent}\u0000${child}` 建索引，渲染连线时直接查。 */
  function documentEdgeIssues(): Map<string, any[]> {
    const version = state.docVersion || 0;
    if (edgeIssueCache && edgeIssueCache.version === version && edgeIssueCache.raw === state.raw) return edgeIssueCache.byEdge;
    const byEdge = issuesByEdge(documentIssueList(), state.raw);
    edgeIssueCache = { version, raw: state.raw, byEdge };
    return byEdge;
  }
  function edgeIssues(parentId: string, childId: string): any[] {
    return documentEdgeIssues().get(`${parentId}\u0000${childId}`) || [];
  }

  /**
   * 折叠组内部的问题汇总：计算在 `model/issue-navigation.ts`（纯函数），
   * 这里只负责把「组员 + 两份缓存」喂进去。
   */
  function groupIssueSummary(groupId: string): { errors: number; warnings: number; first: string } {
    return summarizeGroupIssues(state.raw, groupId, groupMemberIdsOf(state.raw, groupId), documentIssues(), documentWarnings());
  }

  /** 问题导航用的扁平清单：排序与路径还原都在 `model/issue-navigation.ts`。 */
  function issueTargets(): IssueTarget[] {
    return computeIssueTargets(state.raw, documentIssueList());
  }

  /** 折叠视图中真实节点不可见；问题导航先找出它所属的扁平节点组。 */
  function issueNodeGroupId(nodeId: string): string {
    if (!nodeId || state.nodeGroupId) return '';
    const groups = state.raw?._nodeGroups;
    if (!groups || typeof groups !== 'object' || Array.isArray(groups)) return '';
    for (const [groupId, group] of Object.entries<any>(groups)) {
      if (Array.isArray(group?.nodeIds) && group.nodeIds.some((id: any) => String(id) === nodeId)) return groupId;
    }
    return '';
  }

  /**
   * 上一个 / 下一个问题：把视野移到出问题的节点（带参数端点就直接闪那一行），
   * 结构问题则选中那条连线；到头会绕回另一端。
   */
  function gotoIssue(step: 1 | -1): boolean {
    const targets = issueTargets();
    if (!targets.length) { toast('当前工作流没有校验问题'); return false; }
    const count = targets.length;
    // 第一次导航（或光标越界）时：向后从第一个开始，向前从最后一个开始。
    if (issueCursor < 0 || issueCursor >= count) issueCursor = step > 0 ? -1 : 0;
    issueCursor = (issueCursor + step + count) % count;
    const target = targets[issueCursor];
    if (target.edgeParent && target.edgeChild) {
      const groupId = issueNodeGroupId(target.edgeParent) || issueNodeGroupId(target.edgeChild);
      if (groupId) enterGroup(groupId, target.edgeChild || target.edgeParent);
      state.selected = new Set();
      state.selectedEdge = { parent: target.edgeParent, child: target.edgeChild };
      state.selectedRun = null;
      state.inspector = 'node';
      requestInspector({ kind: 'edge', parent: target.edgeParent, child: target.edgeChild });
      focusNode(target.edgeChild);
    } else if (target.nodeId) {
      const groupId = issueNodeGroupId(target.nodeId);
      if (groupId) enterGroup(groupId, target.nodeId);
      if (!viewNodeById(target.nodeId)) {
        toast(`问题 ${issueCursor + 1}/${count}：${target.message}`, target.severity === 'error');
        return true;
      }
      state.selected = new Set([target.nodeId]);
      state.selectedEdge = null;
      state.selectedRun = null;
      state.inspector = 'node';
      focusNode(target.nodeId, target.param);
    } else {
      // 定位不到具体卡片（工作流级问题）：只提示，不改变选区。
      toast(`问题 ${issueCursor + 1}/${count}：${target.message}`, target.severity === 'error');
      return true;
    }
    const label = target.severity === 'error' ? '错误' : '提醒';
    toast(`${label} ${issueCursor + 1}/${count}：${target.message}`, target.severity === 'error');
    return true;
  }

  /**
   * 布局体检与修复：坐标缺失/非法/量级异常时**只重建布局**（外加清掉指向不存在节点的残留坐标），
   * 绝不碰节点、参数与连线数据。
   *
   * `record` = true 时整段修复是一条历史（可 Ctrl+Z）；打开文档时的兜底修复不进历史，
   * 因为那一步的历史本来就是空的，用户要撤的是「打开之后做的事」。
   */
  function repairLayout(record = true): boolean {
    const health = inspectLayout(state.raw);
    if (!health.needsRebuild && !health.needsPrune) return false;
    const positions = health.needsRebuild ? autoLayoutPreview('all') : null;
    const apply = (): void => {
      if (positions) applyLayoutPositions(positions);
      pruneOrphanLayout(state.raw);
    };
    if (record) mutate(apply); else apply();
    renderGraph();
    if (record) {
      toast(`布局数据异常（${health.summary}），已只重建布局（Ctrl+Z 可撤销）`);
      setDirty(true);
    } else if (health.needsRebuild) {
      toast(`布局数据异常（${health.summary}），已自动重建布局`);
    } else if (health.needsPrune) {
      // 只清了残留坐标：没必要说「重建布局」，那会让人以为节点位置被动过。
      toast(`已清理 ${health.orphan.length} 条失效的残留坐标（节点位置没动）`);
    }
    return true;
  }

  /**
   * 保存前的把关：只有**运行时会拒绝**的错误才拦（`severity === 'error'`）；
   * 提醒（warning）一律放行。确认「仍然保存」由宿主弹窗回调 `forceSave` 完成。
   */
  function requestSave(): void {
    const { errors, warnings } = splitBySeverity(documentIssueList());
    if (!errors.length) {
      commitSave(warnings.length);
      return;
    }
    // 统一确认界面：画布把待确认内容交给宿主（与「变量改名影响范围」同一条往返）。
    vscode.postMessage({
      type: 'saveBlockedRequested',
      errors: errors.length,
      warnings: warnings.length,
      entries: errors.slice(0, 8).map((issue: any) => ({
        label: String(issue?.message || ''),
        detail: Array.isArray(issue?.path) ? issue.path.join('.') : '',
      })),
    });
  }

  /** 真正写盘：把文档交给宿主保存，并提示提醒数/强行保存的错误数。 */
  function commitSave(warnings = 0, forcedErrors = 0): void {
    vscode.postMessage({ type: 'save', text: documentText(state) });
    setDirty(false);
    if (forcedErrors) toast(`已保存，但仍有 ${forcedErrors} 个错误（运行时可能拒绝执行）`, true);
    else if (warnings) toast(`已保存（${warnings} 个提醒不影响运行）`);
  }

  /** 参数行的折叠状态：清单声明了固定卡片的动作按声明显示全部端点（无折叠）；
   * 其余默认只显示「必填 + 已配置」，箭头展开动作定义里的全部参数。
   */
  function paramRowInfo(node: any): { expanded: boolean; total: number; hidden: number; fixed: boolean; twoLine: boolean } {
    const spec = nodeActionSpec(node);
    if (hasCardLayout(spec)) {
      const total = cardRowParams(spec)?.length ?? 0;
      return { expanded: true, total, hidden: 0, fixed: true, twoLine: false };
    }
    const total = spec && spec.parameters ? Object.keys(spec.parameters).length : 0;
    const expanded = paramRowsExpanded().has(node && node.id);
    const shown = nodeVariablePins(node).length;
    return { expanded, total, hidden: Math.max(0, total - shown), fixed: false, twoLine: false };
  }

  function toggleParamRows(nodeId: string): void {
    const expanded = paramRowsExpanded();
    if (expanded.has(nodeId)) expanded.delete(nodeId);
    else expanded.add(nodeId);
    render();
  }

  /** 参数行右键：保留端口菜单（绑定/提升为变量），再补上字面量与详情栏入口。 */
  function paramRowMenuItems(nodeId: string, pin: any, point: { x: number; y: number }): MenuEntry[] {
    const node = nodeById(nodeId);
    const items: MenuEntry[] = nodeVariablePinMenuItems(nodeId, pin, point);
    items.push('separator');
    if (node && pin && paramRowKindOf(pin, pin.definition) === 'rect') {
      items.push({ label: '在当前画面上框选区域…', run: () => requestRoi(nodeId, String(pin.param), 'rect') });
    }
    if (pin && pin.configured) {
      items.push({ label: '恢复默认值', run: () => { if (node) setParamLiteral(node, String(pin.param), undefined); } });
    }
    items.push({ label: '在详情栏编辑', run: () => requestInspector({ kind: 'node', nodeId }) });
    return items;
  }

  /** 重绘入口占位：RenderEntry 就绪后赋值（模块直接引用 render/focusNode 函数本身）。 */
  function render(flags?: RenderFlags): void {
    // 无标记的 `render()` 是「刷新画面」：卡片内容按内容签名对账，
    // 但平移/缩放等高频路径必须显式传标记，否则会触发多余的连线重建。
    const next: RenderFlags = flags ?? { graph: true, minimap: true, panels: true, selection: true };
    renderPieces?.render(next);
    Comments.render();
    updateArrangePreviewBar();
  }

  /** 排列预览条：只在有预览时出现，文案给出范围与卡片数。 */
  function updateArrangePreviewBar(): void {
    const bar = $('arrange-preview-bar');
    const text = $('arrange-preview-text');
    const preview = state.arrangePreview;
    if (!bar) return;
    bar.classList.toggle('hidden', !preview);
    if (preview && text) {
      const label = (preview.scope === 'selected' ? '选中' : preview.scope === 'group' ? '当前组' : '全部');
      text.textContent = `排列预览 · ${label} · ${Object.keys(preview.nodes).length} 张卡片（尚未应用）`;
    }
  }

  /** 视口工具条现在只显示缩放比例；排列预览的确认条仍在画布上。 */
  function bindViewportTools(): void {
    const applyButton = $('btn-arrange-apply');
    if (applyButton) applyButton.addEventListener('click', () => confirmArrangePreview());
    const cancelButton = $('btn-arrange-cancel');
    if (cancelButton) cancelButton.addEventListener('click', () => cancelArrangePreview());
  }

  function focusNode(id: string, param?: string): void {
    const selected = state.selected.has(id);
    if (!viewNodeById(id)) {
      if (currentGroup()) leaveGroup();
      const groupId = issueNodeGroupId(id);
      if (groupId) enterGroup(groupId, id);
    }
    if (selected) state.selected = new Set([id]);
    renderPieces?.focusNode(id, param);
  }
  /** 双击节点：自动聚焦并放大到完整卡片档。 */
  function focusNodeDetail(id: string): void {
    renderPieces?.focusNodeDetail(id);
  }
  /**
   * 文档结构变化后的重绘：节点/连线与面板都要对账。
   * 历史与命令层走这里，避免它们各自猜标记。
   */
  function renderGraph(): void {
    renderPieces?.render({ graph: true, minimap: true, panels: true, selection: true });
  }
}
