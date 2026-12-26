import type { AppearanceTheme } from './appearance';
import type { SoulSnapshot, SoulFetchProgress } from './souls';
import type { HeroOwnershipSnapshot, HeroOwnershipProgress } from './hero-ownership';
import type { HeroBaseRequest } from './hero-panel';
import type { Panel } from './soul-optimizer';
import type { ActionCardRow } from './parameter-types';
import type { WorkflowTestInit, WorkflowTestRequest, WorkflowTestEvent, TestCommand, TestNodeDraft, TestNodeTransfer, TestNodeAdded } from './workflow-testing';

export interface ParameterInfo {
  type: string;
  display_name?: string;
  required?: boolean;
  default?: unknown;
  description?: string;
  editor?: string;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  enum?: unknown[];
  minItems?: number;
  maxItems?: number;
  items?: ParameterInfo;
  properties?: Record<string, ParameterInfo>;
}

export interface WorkflowDescriptor {
  uri: string;
  name: string;
  rel: string;
  id?: string;
  description?: string;
  source?: 'generated' | 'project';
  validationStatus?: 'valid' | 'invalid' | 'unknown';
  updatedAt?: number;
  reusable?: boolean;
  outputSchema?: Record<string, unknown>;
  inputs?: Array<{
    name: string;
    definition: ParameterInfo;
  }>;
}

export interface WorkflowHistoryEntry {
  id: string;
  at: number;
  bytes: number;
}

export interface RuntimeInstance {
  id: string;
  backend?: string;
  adbSerial?: string;
  mumuIndex?: number;
  displayName?: string;
}

export interface DuelScreenRecognition {
  width: number;
  height: number;
  backend: string;
  screenSide: 'blue' | 'red' | 'unknown';
  items: Array<{ text: string; confidence: number; box: number[][] }>;
  heroMatches: Array<{ x: number; heroId: number; score: number; confidenceGap: number } | null>;
  soulMatches: Array<{ x: number; suitId: number; score: number; confidenceGap: number } | null>;
}

export interface DuelScreenCapture {
  width: number;
  height: number;
  dataUrl: string;
}

export interface DuelScreenRoi {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Only the soul browser includes offline instances with validated local caches. */
export interface SoulInstance extends RuntimeInstance {
  online: boolean;
  cachedAt?: string;
  cachedCount?: number;
}

export interface ActionSpec {
  name: string;
  version: string;
  entry: string;
  description: string;
  parameters: Record<string, ParameterInfo>;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  outputFields: string[];
  retry: string;
  retrySafe: boolean;
  sideEffect: boolean;
  source: string;
  /** 清单声明的固定卡片端点（有序）；未声明时为空，编辑器退回「必填 + 已配置」卡片。 */
  card?: ActionCardRow[];
}

export interface ValidationIssue {
  path: Array<string | number>;
  message: string;
  severity: 'error' | 'warning' | 'info';
  code?: string;
}

export interface BootstrapData {
  projectRoot: string;
  workflows: WorkflowDescriptor[];
  instances: RuntimeInstance[];
  catalog: ActionSpec[];
  defaultWorkflow?: string;
}

export interface WorkflowEditorInit {
  type: 'init';
  document: {
    uri: string;
    name: string;
    text: string;
  };
  workflows: WorkflowDescriptor[];
  canGoBack: boolean;
  workflowTrail?: Array<{ uri: string; name: string }>;
  catalog: ActionSpec[];
  refs: {
    inputs: string[];
    variables: string[];
    nodes: string[];
  };
  issues: ValidationIssue[];
  projectRoot: string;
  assetsBaseUri: string;
  instances: RuntimeInstance[];
  selectedInstance: string;
}

export interface RuntimeOutputEvent {
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
  timestamp: number;
}

/**
 * 一次 MCP 审批请求的内容，直接交给渲染层的 `createImpactConfirm`。
 *
 * 标题、措辞与影响清单由 Python 侧的 `mcp/approval.py` 成形——风险分类住在那里；
 * 应用只负责用自己的确认弹窗把它显示出来，再把用户的答案写回文件。
 */
export interface McpApprovalDialog {
  title: string;
  summary: string;
  items?: Array<{ label: string; detail?: string }>;
  preview?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 第三个动作（「本会话都允许此类」）；为空时弹窗不显示它。 */
  extraLabel?: string | null;
  danger?: boolean;
}

/** `allow` = 允许一次，`allow_session` = 本会话内同类都允许，`deny` = 拒绝。 */
export type McpApprovalDecision = 'allow' | 'allow_session' | 'deny';

export interface McpApprovalRequest {
  /** 与 Python 侧的请求号一致；回答时原样带回。 */
  id: string;
  dialog: McpApprovalDialog;
}

export interface RuntimeStateEvent {
  /** Existing concurrent logs must be preserved when the source list changes. */
  continuing?: boolean;
  /** State of the launch that changed, while state describes all active launches. */
  sessionState?: RuntimeStateEvent['state'];
  state: 'idle' | 'running' | 'stopping' | 'succeeded' | 'failed';
  label: string;
  script?: string;
  instance?: string;
  exitCode?: number | null;
  startedAt?: number;
  sources?: Array<{
    id: string;
    label: string;
    script: string;
    instance: string;
    startedAt: number;
    status: string;
  }>;
}

export interface AssetImage {
  path: string;
  uri: string;
}

export interface MoveContentRequest {
  /** 要移动的项目相对文件路径（正斜杠）。 */
  sourcePath: string;
  /** 目标文件夹的项目相对路径（不含文件名）。 */
  targetFolder: string;
}

export interface ContentRewriteDetail {
  /** 被改写引用的文件项目相对路径（正斜杠）。 */
  path: string;
  /** 该文件内被替换掉的引用处数。 */
  references: number;
}

export interface MoveContentResult {
  sourcePath: string;
  targetPath: string;
  updatedFiles: number;
  updatedReferences: number;
  /** 被改写引用的文件明细，按引用处数降序；没有引用需要改写时为空数组。 */
  rewritten: ContentRewriteDetail[];
}

export interface CreateContentFolderRequest {
  /** 父文件夹的项目相对路径，只允许位于 assets 或 workflows 下。 */
  parentPath: string;
  /** 新文件夹名称，不包含路径分隔符。 */
  name: string;
}

export interface RenameContentRequest {
  /** 要重命名的文件或文件夹项目相对路径。 */
  sourcePath: string;
  /** 新名称，不包含路径分隔符。 */
  newName: string;
}

export interface RoiCaptureRequest {
  instanceId?: string;
  referenceResolution: [number, number];
}

export interface RoiCaptureResult {
  dataUrl: string;
  width: number;
  height: number;
}

export interface TemplateCheckRequest {
  template: string;
  roi?: [number, number, number, number];
  threshold: number;
  maxResults: number;
  scaleSearch: boolean;
  referenceResolution: [number, number];
  instanceId?: string;
}

export interface TemplateCheckResult extends RoiCaptureResult {
  roi: [number, number, number, number];
  matches: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    confidence: number;
  }>;
}

export interface ScriptDocument { name: string; source: string; hash: string }
export interface ScriptReplay {
  error_location?: {file: string; line: number; function?: string};
  logs?: Record<string, unknown>[];
  traceback?: string;
  status: 'succeeded' | 'failed';
  steps: Record<string, unknown>[];
  taps: number[][];
  elapsed: number;
  error?: string;
  output?: unknown;
}

export interface ScriptWorkspace {
  scripts: LocalScript[];
  api: {
    Game: Record<string, { signature: string; doc: string }>;
    properties: Record<string, string>;
  };
}

export interface LocalScript {
  types?: Record<string, 'int' | 'float' | 'str' | 'bool'>;
  hash?: string;
  line?: number;
  column?: number;
  name: string;
  description?: string;
  defaults?: Record<string, string | number | boolean>;
  error?: string;
}

export interface RunScriptRequest {
  name: string;
  hash: string;
  instances: string[];
  inputs: Record<string, unknown>;
}

export interface RunWorkflowRequest {
  uri: string;
  instanceId: string;
  text: string;
  inputs?: Record<string, unknown>;
  instanceRunIndex?: number;
  detachedInstanceRunId?: string;
}

/** 模拟器画面测试工具：后端推流事件（JSON 行协议透传，附带 type 字段）。 */
export type VisionStreamEvent = {
  type: string;
  [key: string]: unknown;
};

/** 模拟器画面测试工具：发给后端流服务的一条命令。 */
export type VisionCommand = {
  type: string;
  id?: number;
  [key: string]: unknown;
};

/** 实时视觉监视窗口：参考坐标下的一个高亮框。 */
export interface LiveViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveViewRoi {
  label: string;
  box: number[];
}

export interface LiveViewMatch {
  confidence: number;
  box: number[];
  template: string | null;
  threshold: number | null;
  state?: string | null;
}

export interface LiveViewStateCandidate {
  name: string;
  templates: string[];
  texts: string[];
  threshold: number | null;
}

export interface LiveViewOcr {
  text: string;
  confidence: number;
  box: number[];
}

/** 一次点击：参考起点 → 实际落点（都是参考分辨率坐标）。 */
export interface LiveViewClick {
  reference: number[];
  actual: number[];
  hold_ms: number;
}

export interface LiveViewOverlay {
  rois: LiveViewRoi[];
  matches: LiveViewMatch[];
  ocr: LiveViewOcr[];
  clicks: LiveViewClick[];
  states: LiveViewStateCandidate[];
}

export interface LiveViewPlannedStep {
  step_id: string;
  name: string;
  action: string;
  execution_index: number;
}

/** 运行时步骤事件里状态条需要的字段。 */
export interface LiveViewStep {
  step_id?: string | null;
  step_path?: string[] | null;
  name?: string | null;
  action?: string | null;
  node_kind?: string | null;
  status?: string | null;
  workflow_id?: string | null;
  workflow_path?: string[] | null;
  workflow_depth?: number | null;
  duration_ms?: number | null;
  error?: string | null;
  error_category?: string | null;
  /** 「根 → … → 当前节点」的执行路径（节点 id 与显示名）。 */
  node_path?: string[] | null;
  node_path_names?: string[] | null;
  breadcrumb?: string | null;
  /** 失败时的定位面包屑（成功事件没有这两个字段）。 */
  error_path?: string[] | null;
  error_breadcrumb?: string | null;
  /** 当前工作流按树遍历顺序排列的任务步骤；分支可能跳过，循环可能重复。 */
  workflow_steps?: LiveViewPlannedStep[];
}

/** 运行时写给桌面端的一帧“眼中的画面”。 */
export interface LiveViewFrame {
  seq: number;
  ts: number;
  instance_id: string;
  step: LiveViewStep;
  overlay: LiveViewOverlay;
  /** 预览帧自身的像素尺寸。 */
  frame_width: number;
  frame_height: number;
  /** 标注框所在坐标系（参考分辨率）。 */
  reference_width: number;
  reference_height: number;
  /** 预览帧的 JPEG base64。 */
  image: string;
  /** YOLO 独立采集通道可能使用 PNG 帧。 */
  image_mime?: 'image/jpeg' | 'image/png';
  /** YOLO 实时检测结果；仅在「YOLO 实时检测」工具中附加。 */
  yolo?: LiveViewYoloResult;
}

export interface LiveViewYoloResult {
  model?: string;
  device?: string;
  inferenceMs?: number;
  detections?: Array<{
    classId: number;
    label: string;
    confidence: number;
    /** 预览帧像素坐标：x1, y1, x2, y2。 */
    box: [number, number, number, number];
  }>;
  error?: string;
}

export type LiveViewPollResult =
  | { status: 'frame'; frame: LiveViewFrame }
  | { status: 'unchanged'; seq: number }
  | { status: 'idle'; message: string };

export interface RuntimeDebugSettings {
  enabled: boolean;
  annotateScreenshots: boolean;
}

export interface SaveTemplateRequest {
  targetPath?: string;
  filename: string;
  dataUrl: string;
}

export interface SaveCanvasRequest {
  filename: string;
  dataUrl: string;
  purpose?: 'share';
}

/** 引用查看器：引用图中一个节点（工作流 / 模板图片 / 奖励目录 / 其他）。 */
export type ReferenceTargetKind = 'workflow' | 'asset' | 'catalog' | 'other';

export interface ReferenceNode {
  kind: ReferenceTargetKind;
  /** 项目相对路径（正斜杠）。 */
  path: string;
  /** 显示名（文件基名）。 */
  name: string;
  workflowId?: string;
  description?: string;
  /** 目标文件当前是否存在于磁盘。 */
  exists: boolean;
}

/** 一次具体引用发生的位置 / 方式。 */
export type ReferenceContextKind = 'workflow.run' | 'workflow.select' | 'workflow.sequence' | 'instance_parallel' | 'template' | 'template-binding' | 'asset-default' | 'catalog-entry';

export interface ReferenceContext {
  kind: ReferenceContextKind;
  /** 人类可读说明（节点名 / 变量名 / 目录条目名）。 */
  label: string;
  nodeId?: string;
  nodeName?: string;
  variable?: string;
  /** 引用原文。 */
  reference: string;
}

/** 引用图中一个条目：某个被引用 / 引用方节点 + 它身上的若干处引用。 */
export interface ReferenceItem {
  target: ReferenceNode;
  contexts: ReferenceContext[];
}

/** 引用图：目标节点 + 谁引用了我（incoming）+ 我引用了谁（outgoing）。 */
export interface ReferenceGraph {
  target: ReferenceNode;
  referencedBy: ReferenceItem[];
  references: ReferenceItem[];
}

/**
 * 引用查看器悬停浮窗要显示的内容。
 * 图片给可直接加载的资源 URL（`onmyoji-resource:`），文本直接回传（超长已按字节截断）。
 */
export type ContentPreview =
  | { kind: 'image'; path: string; uri: string }
  | { kind: 'text'; path: string; text: string; truncated: boolean }
  | { kind: 'missing'; path: string; message: string };

export type RuntimeResourceVariantId = 'cpu' | 'gpu';

export interface RuntimeResourceVariantStatus {
  id: RuntimeResourceVariantId;
  label: string;
  description: string;
  version: string;
  installedVersion?: string;
  downloadBytes: number;
  installed: boolean;
  ready: boolean;
  supported: boolean;
  supportMessage?: string;
}

export interface RuntimeResourceStatus {
  ready: boolean;
  activeVariant?: RuntimeResourceVariantId;
  variants: RuntimeResourceVariantStatus[];
}

export interface RuntimeResourceProgress {
  variant: RuntimeResourceVariantId;
  phase: 'checking' | 'downloading' | 'verifying' | 'extracting' | 'ready' | 'failed';
  receivedBytes: number;
  totalBytes: number;
  message: string;
}

export interface StudioApi {
  bootstrap(): Promise<{projectRoot: string}>;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<boolean>;
  closeWindow(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  /** 独立弹窗「顶置」：让当前 BrowserWindow 总在最前。 */
  setAlwaysOnTop(flag: boolean): Promise<void>;
  isAlwaysOnTop(): Promise<boolean>;
  readLayout(key: string): string | null;
  getTheme(): AppearanceTheme;
  setTheme(theme: AppearanceTheme): AppearanceTheme;
  onThemeChanged(listener: (theme: AppearanceTheme) => void): () => void;
  writeLayout(key: string, value: string | null): void;
  getRuntimeResourceStatus(): Promise<RuntimeResourceStatus>;
  installRuntimeResources(variant: RuntimeResourceVariantId): Promise<void>;
  activateRuntimeResources(variant: RuntimeResourceVariantId): Promise<RuntimeResourceStatus>;
  removeRuntimeResources(variant: RuntimeResourceVariantId): Promise<RuntimeResourceStatus>;
  onRuntimeResourceProgress(listener: (event: RuntimeResourceProgress) => void): () => void;
  runScript(request: RunScriptRequest): Promise<void>;
  stopScripts(): Promise<void>;
  stopScriptInstance(sourceId: string): Promise<void>;
  getDebugSettings(): Promise<RuntimeDebugSettings>;
  updateDebugSettings(settings: RuntimeDebugSettings): Promise<RuntimeDebugSettings>;
  scriptWorkspace(): Promise<ScriptWorkspace>;
  readScript(name: string): Promise<ScriptDocument>;
  saveScript(name: string, source: string, hash: string | null): Promise<ScriptDocument>;
  inspectScript(name: string, source: string): Promise<LocalScript>;
  replayScript(name: string, hash: string, inputs: Record<string, unknown>): Promise<ScriptReplay | null>;
  listInstances(): Promise<RuntimeInstance[]>;
  captureDuelScreen(instanceId: string): Promise<DuelScreenCapture>;
  recognizeDuelScreen(dataUrl: string, roi: DuelScreenRoi): Promise<DuelScreenRecognition>;
  listSoulInstances(): Promise<SoulInstance[]>;
  listCommunityBuilds(endpoint: string, query: import('./soul-community').CommunityQuery, options?: import('./soul-community').CommunityListOptions): Promise<import('./soul-community').CommunityPage>;
  getCommunityAccount(endpoint: string): Promise<import('./soul-community').CommunityAccountState>;
  renameCommunityAccount(endpoint: string, author: string): Promise<import('./soul-community').CommunityAccountState>;
  startCommunityLogin(endpoint: string, legacyToken: string): Promise<import('./soul-community').CommunityLoginPrompt>;
  pollCommunityLogin(endpoint: string): Promise<import('./soul-community').CommunityLoginResult>;
  cancelCommunityLogin(endpoint: string): Promise<void>;
  openCommunityLogin(endpoint: string): Promise<void>;
  logoutCommunityAccount(endpoint: string): Promise<void>;
  listCommunityOwnedBuilds(endpoint: string, cursor?: string): Promise<import('./soul-community').CommunityOwnedPage>;
  uploadCommunityBuild(endpoint: string, build: import('./soul-community').CommunityBuild, deleteToken: string): Promise<{ id: string; createdAt: string; author: string }>;
  deleteCommunityBuild(endpoint: string, id: string, deleteToken: string): Promise<void>;
  listHeroInstances(): Promise<SoulInstance[]>;
  loadHeroOwnership(instanceId: string): Promise<HeroOwnershipSnapshot | null>;
  loadHeroBasePanel(request: HeroBaseRequest): Promise<Panel | null>;
  detectHeroOwnership(instanceId: string): Promise<HeroOwnershipSnapshot | null>;
  cancelHeroDetection(instanceId: string): Promise<void>;
  onHeroDetectionProgress(listener: (progress: HeroOwnershipProgress) => void): () => void;
  fetchSouls(instanceId: string): Promise<SoulSnapshot | null>;
  loadSouls(instanceId: string): Promise<SoulSnapshot | null>;
  cancelSoulFetch(instanceId: string): Promise<void>;
  onSoulFetchProgress(listener: (progress: SoulFetchProgress) => void): () => void;
  listAssets(): Promise<AssetImage[]>;
  readAssetData(paths: string[]): Promise<Array<{ path: string; dataUrl: string }>>;
  saveTemplate(request: SaveTemplateRequest): Promise<string>;
  copyImageToClipboard(dataUrl: string): Promise<void>;
  captureRoi(request: RoiCaptureRequest): Promise<RoiCaptureResult>;
  checkTemplate(request: TemplateCheckRequest): Promise<TemplateCheckResult>;
  /** 打开（或聚焦）独立的模拟器画面测试工具窗口。 */
  openVisionTest(instanceId: string): Promise<void>;
  /** 打开（或聚焦）独立的实时视觉监视窗口。 */
  openLiveView(instanceId: string, yoloMode?: boolean): Promise<void>;
  /** 实时视觉窗口内调用：开启/关闭对运行时预览帧的轮询。 */
  liveViewWatch(watching: boolean): Promise<void>;
  /** 实时视觉窗口内调用：设置刷新间隔（毫秒），会下发给正在运行的预览通道。 */
  liveViewSetInterval(intervalMs: number): Promise<number>;
  /** 实时视觉窗口内调用：取一帧最新画面（无新帧时返回 unchanged）。 */
  liveViewPoll(confidence?: number): Promise<LiveViewPollResult>;
  /** 打开模型选择器，返回所选 YOLO 权重路径；取消时返回 null。 */
  liveViewChooseYoloModel(): Promise<string | null>;
  /** 用系统默认程序打开项目 README 使用说明。 */
  openReadme(): Promise<void>;
  /** 工具窗口页面内调用：开始画面推流并订阅事件。 */
  visionStart(): Promise<void>;
  /** 工具窗口页面内调用：向推流服务发送一条命令。 */
  visionCommand(command: VisionCommand): Promise<void>;
  /** 工具窗口页面内调用：停止画面推流。 */
  visionStop(): Promise<void>;
  onVisionEvent(listener: (event: VisionStreamEvent) => void): () => void;
  onRuntimeOutput(listener: (event: RuntimeOutputEvent) => void): () => void;
  onRuntimeState(listener: (event: RuntimeStateEvent) => void): () => void;
  onRuntimeLogClear(listener: () => void): () => void;
  onRunEvent(listener: (event: Record<string, unknown>) => void): () => void;
  onWindowMaximized(listener: (maximized: boolean) => void): () => void;
  /** MCP 门控操作请求用户确认：应用用自己的确认弹窗提问。 */
  onMcpApprovalRequest(listener: (request: McpApprovalRequest) => void): () => void;
  /** 把用户在弹窗里的选择写回审批通道；每个请求恰好回答一次。 */
  answerMcpApproval(id: string, decision: McpApprovalDecision): void;
}

/** Types only for standalone editor source outside the shipping renderer. */
export interface OnmyojiDesktopApi extends StudioApi {
  getAiSettings(): Promise<import('./ai-assistant').AiSettings>;
  saveAiSettings(value: import('./ai-assistant').AiSettingsUpdate): Promise<import('./ai-assistant').AiSettings>;
  testAiConnection(): Promise<void>;
  getAiSuggestions(value: import('./ai-assistant').AiSuggestionRequest): Promise<import('./ai-assistant').AiSuggestionResult>;
  bootstrap(): Promise<BootstrapData>;
  getWorkflowInit(uri: string, selectedInstance: string, canGoBack: boolean): Promise<WorkflowEditorInit>;
  getEditingLibrary(): Promise<import('./editing-library').EditingLibrary>;
  updateEditingLibrary(change: import('./editing-library').EditingLibraryChange): Promise<import('./editing-library').EditingLibrary>;
  saveWorkflow(uri: string, text: string): Promise<void>;
  listWorkflowHistory(uri: string): Promise<WorkflowHistoryEntry[]>;
  readWorkflowHistory(uri: string, id: string): Promise<string>;
  createWorkflow(parentPath?: string): Promise<string>;
  createReusableFunction(name: string, text: string): Promise<string>;
  openWorkflowFile(uri: string): Promise<void>;
  openContentItem(path: string): Promise<void>;
  moveContent(request: MoveContentRequest): Promise<MoveContentResult>;
  copyContent(request: MoveContentRequest): Promise<string>;
  listContentFolders(): Promise<string[]>;
  createContentFolder(request: CreateContentFolderRequest): Promise<string>;
  renameContent(request: RenameContentRequest): Promise<MoveContentResult>;
  deleteContent(path: string): Promise<void>;
  getReferenceGraph(target: string): Promise<ReferenceGraph>;
  /** 引用查看器悬停浮窗：按项目相对路径取一份可预览的内容。 */
  readContentPreview(path: string): Promise<ContentPreview>;
  runWorkflow(request: RunWorkflowRequest): Promise<void>;
  openWorkflowTest(init: WorkflowTestInit): Promise<void>;
  workflowTestInit(): Promise<WorkflowTestInit>;
  workflowTestImages(): Promise<string[]>;
  workflowTestStart(request: WorkflowTestRequest): Promise<void>;
  workflowTestCommand(command: TestCommand): Promise<void>;
  workflowTestReport(): Promise<void>;
  workflowTestTemplate(): Promise<string | undefined>;
  workflowTestAddNode(node: TestNodeDraft): Promise<string>;
  onWorkflowTestAddNode(listener: (request: TestNodeTransfer) => void): () => void;
  workflowTestNodeAdded(result: TestNodeAdded): Promise<void>;
  onWorkflowTestEvent(listener: (event: WorkflowTestEvent) => void): () => void;
  saveCanvas(request: SaveCanvasRequest): Promise<string | undefined>;
}
