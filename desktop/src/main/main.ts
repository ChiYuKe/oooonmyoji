import { isAppearanceTheme, themeColorScheme, themeBackground, type AppearanceTheme } from '../shared/appearance';
import path from 'node:path';
import { ScriptFiles, validateEditableName } from './scriptFiles';
import { SoulService } from './soulService';
import { listCommunityBuilds, uploadCommunityBuild, deleteCommunityBuild, getCommunityAccount, renameCommunityAccount, startCommunityLogin, pollCommunityLogin, cancelCommunityLogin, openCommunityLogin, logoutCommunityAccount, listCommunityOwnedBuilds } from './soulCommunityService';
import { HeroOwnershipService } from './heroOwnershipService';
import { HeroPanelService } from './heroPanelService';
import { copyPngToClipboard } from './clipboardImage';
import { pathToFileURL } from 'node:url';
import { createReadStream, existsSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { createLayoutStore } from './core/layoutStore';
import { spawnSync } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import {
  app,
  Notification,
  dialog,
  BrowserWindow,
  ipcMain,
  net,
  nativeImage,
  clipboard,
  nativeTheme,
  protocol,
  screen,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import type {
  LiveViewFrame,
  LiveViewPollResult,
  McpApprovalDecision,
  McpApprovalRequest,
  RoiCaptureRequest,
  RunScriptRequest,
  RuntimeDebugSettings,
  RuntimeResourceStatus,
  RuntimeResourceVariantId,
  SaveCanvasRequest,
  SaveTemplateRequest,
  TemplateCheckRequest,
  VisionCommand,
  VisionStreamEvent,
} from '../shared/contracts';
import {
  clampLiveViewInterval,
  createLiveViewEnvironment,
  LIVE_VIEW_DEFAULT_INTERVAL_MS,
  LiveViewRequest,
  readLiveViewFrame,
} from './liveView';
import { MCP_APPROVAL_DIRNAME, McpApprovalBridge } from './mcpApproval';
import { ProjectResources } from './projectResources';
import { RuntimeService } from './runtimeService';
import { RuntimeResourceManager, resolveRuntimeManifest } from './runtimeResources';
import { VisionStream } from './visionStream';
import { YoloLiveWorker } from './yoloLiveWorker';
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  parseWindowState,
  resolveWindowGeometry,
  serializeWindowState,
  type WindowState,
} from './windowState';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'onmyoji-resource',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

let mainWindow: BrowserWindow | undefined;
let setupWindow: BrowserWindow | undefined;
let project: ProjectResources;
let runtime: RuntimeService;
let souls: SoulService | undefined;
let heroOwnership: HeroOwnershipService | undefined;
let heroPanels: HeroPanelService | undefined;
let rendererServer: Server | undefined;
let rendererBaseUrl = '';
let visionTestWindow: BrowserWindow | undefined;
let visionTestStream: VisionStream | undefined;
let visionTestInstanceId = '';
let liveViewWindow: BrowserWindow | undefined;
let liveViewInstanceId = '';
let liveViewRequest: LiveViewRequest | undefined;
let liveViewWatching = false;
let liveViewSeq = -1;
let liveViewIntervalMs = LIVE_VIEW_DEFAULT_INTERVAL_MS;
let liveViewYoloMode = false;
let liveViewYoloModelPath = '';
let liveViewYoloWorker: YoloLiveWorker | undefined;
let liveViewYoloLastFailure: { model: string; error: string; at: number } | undefined;
let liveViewYoloStream: VisionStream | undefined;
let liveViewYoloStreamInstance = '';
let liveViewYoloStreamSeq = 0;
let liveViewYoloRawFrame: {
  seq: number; image: string; width: number; height: number; origWidth: number; origHeight: number;
} | undefined;
let liveViewYoloStreamError = '';
let isQuitting = false;
/** MCP 审批通道：轮询 Python 写下的请求，并把用户的选择写回。 */
let mcpApprovalBridge: McpApprovalBridge | undefined;
/** 请求号 → 等待用户答复的 resolver。 */
const approvalAnswers = new Map<string, (decision: McpApprovalDecision) => void>();
let resourceManager: RuntimeResourceManager | undefined;
let runtimeInitialized = false;
const LAYOUT_STORE_FILENAME = 'onmyoji-layouts.json';
const THEME_STORE_KEY = 'onmyoji-studio.appearance';
const LIVE_VIEW_INTERVAL_STORE_KEY = 'onmyoji-studio.live-view.interval-ms';
const LIVE_VIEW_YOLO_MODEL_STORE_KEY = 'onmyoji-studio.live-view.yolo-model';
/** 主窗口几何（位置/尺寸/最大化）与停靠布局同库存放：都是「用户布局」。 */
const WINDOW_STATE_STORE_KEY = 'onmyoji-studio.window-state.v1';
const DEFAULT_WINDOW_WIDTH = 1560;
const DEFAULT_WINDOW_HEIGHT = 940;
const appIconPath = path.join(
  app.getAppPath(),
  app.isPackaged ? 'dist' : 'src',
  'renderer',
  'assets',
  'onmyoji-icon.png',
);
/** 拖动/缩放时的合并窗口：move 事件很多，逐次同步重写整份布局存储不划算。 */
const WINDOW_STATE_WRITE_DELAY_MS = 300;

if (process.platform === 'win32') app.setAppUserModelId('com.oooonmyoji.studio');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
const readyWindows = new WeakSet<BrowserWindow>();
let startupComplete = false;
let secondInstancePending = false;

function showPrimaryWindow(window: BrowserWindow): void {
  if (isQuitting || window.isDestroyed()) return;
  readyWindows.add(window);
  window.show();
  if (secondInstancePending) {
    secondInstancePending = false;
    window.focus();
  }
}

function activatePrimaryWindow(): void {
  if (isQuitting) return;
  secondInstancePending = true;
  if (!startupComplete) return;
  const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow
    : setupWindow && !setupWindow.isDestroyed() ? setupWindow : undefined;
  if (!window) {
    if (runtimeInitialized) mainWindow = createWindow();
    else setupWindow = createSetupWindow();
    return;
  }
  if (!readyWindows.has(window)) return;
  if (window.isMinimized()) window.restore();
  showPrimaryWindow(window);
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => activatePrimaryWindow());
}

function readTheme(): AppearanceTheme {
  const value = readLayoutStore()[THEME_STORE_KEY];
  return isAppearanceTheme(value) ? value : 'dark';
}

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function startRendererServer(root: string): Promise<string> {
  const resolvedRoot = path.resolve(root);
  const server = createServer(async (request, response) => {
    try {
      const requestPath = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      const decodedPath = decodeURIComponent(requestPath);
      const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      const filePath = path.resolve(resolvedRoot, relativePath);
      if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${path.sep}`)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      const fileInfo = await stat(filePath);
      if (!fileInfo.isFile()) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      });
      createReadStream(filePath).pipe(response);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('无法启动桌面端本地渲染服务');
  }
  rendererServer = server;
  return `http://127.0.0.1:${address.port}`;
}

function ownerWindow(event: IpcMainInvokeEvent): BrowserWindow {
  const owner = BrowserWindow.fromWebContents(event.sender);
  if (!owner) throw new Error('找不到桌面窗口');
  return owner;
}

function layoutStorePath(): string {
  return path.join(app.getPath('userData'), LAYOUT_STORE_FILENAME);
}

const { readLayoutStore, writeLayout } = createLayoutStore(layoutStorePath);

/** 上一份主窗口几何；没有（首次运行）或存坏了都按 `undefined` 处理。 */
function readWindowState(): WindowState | undefined {
  return parseWindowState(readLayoutStore()[WINDOW_STATE_STORE_KEY]);
}

function stopVisionTestStream(): void {
  const stream = visionTestStream;
  visionTestStream = undefined;
  if (stream) void stream.stop();
}

function openVisionTestWindow(instanceId: string): void {
  if (visionTestWindow && !visionTestWindow.isDestroyed()) {
    visionTestWindow.focus();
    return;
  }
  visionTestInstanceId = instanceId || '';
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    frame: false,
    icon: appIconPath,
    title: '模拟器画面测试工具',
    backgroundColor: themeBackground(readTheme()),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  visionTestWindow = window;
  void window.loadURL(`${rendererBaseUrl}/vision-test.html?instance=${encodeURIComponent(visionTestInstanceId)}`);
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    if (visionTestWindow === window) visionTestWindow = undefined;
    stopVisionTestStream();
  });
}

function startVisionTestStream(): void {  if (visionTestStream?.running) return;
  stopVisionTestStream();
  const stream = new VisionStream(project.projectRoot, visionTestInstanceId);
  visionTestStream = stream;
  stream.on('event', (event: VisionStreamEvent) => {
    if (visionTestWindow && !visionTestWindow.isDestroyed()) {
      visionTestWindow.webContents.send('vision:event', event);
    }
  });
  stream.on('exit', ({ code, fatal }) => {
    if (visionTestStream === stream) visionTestStream = undefined;
    if (!visionTestWindow || visionTestWindow.isDestroyed()) return;
    visionTestWindow.webContents.send('vision:event', {
      type: 'stream_exit',
      code,
      message: fatal || '画面推流已停止',
      error: Boolean(fatal),
    });
  });
  void stream.start().catch((error) => {
    if (visionTestWindow && !visionTestWindow.isDestroyed()) {
      visionTestWindow.webContents.send('vision:event', {
        type: 'stream_exit',
        code: null,
        message: `启动画面推流失败：${(error as Error).message}`,
        error: true,
      });
    }
  });
}

function readLiveViewPoll(): LiveViewPollResult {
  const request = liveViewRequest;
  if (!request) return { status: 'idle', message: '实时视觉监视尚未初始化。' };
  return readLiveViewFrame(request.directory, liveViewInstanceId, liveViewSeq);
}

function stopYoloMonitorStream(): void {
  const stream = liveViewYoloStream;
  liveViewYoloStream = undefined;
  liveViewYoloStreamInstance = '';
  liveViewYoloRawFrame = undefined;
  liveViewYoloStreamError = '';
  if (stream) void stream.stop();
}

function startYoloMonitorStream(instanceId: string): void {
  if (liveViewYoloStream && liveViewYoloStreamInstance === instanceId) return;
  stopYoloMonitorStream();
  liveViewYoloStreamInstance = instanceId;
  liveViewYoloStreamSeq = 0;
  liveViewYoloStreamError = '';
  const stream = new VisionStream(project.projectRoot, instanceId);
  liveViewYoloStream = stream;
  stream.on('event', (event) => {
    if (liveViewYoloStream !== stream) return;
    if (event.type === 'ready') {
      stream.sendCommand({ type: 'interval', ms: liveViewIntervalMs });
      return;
    }
    if (event.type !== 'frame') return;
    const data = event.data;
    const width = Number(event.width);
    const height = Number(event.height);
    const origWidth = Number(event.orig_width);
    const origHeight = Number(event.orig_height);
    if (typeof data !== 'string' || !Number.isFinite(width) || !Number.isFinite(height)
        || !Number.isFinite(origWidth) || !Number.isFinite(origHeight)) return;
    liveViewYoloRawFrame = {
      seq: ++liveViewYoloStreamSeq,
      image: data,
      width,
      height,
      origWidth,
      origHeight,
    };
  });
  stream.on('exit', ({ fatal }) => {
    if (liveViewYoloStream !== stream) return;
    liveViewYoloStreamError = fatal || '模拟器实时画面采集已停止。';
    liveViewYoloStream = undefined;
  });
  void stream.start().catch((error) => {
    if (liveViewYoloStream !== stream) return;
    liveViewYoloStreamError = error instanceof Error ? error.message : String(error);
    liveViewYoloStream = undefined;
  });
}

function createYoloMonitorFrame(raw: NonNullable<typeof liveViewYoloRawFrame>): LiveViewFrame {
  return {
    seq: raw.seq,
    ts: Date.now() / 1000,
    instance_id: liveViewYoloStreamInstance,
    step: { name: 'YOLO 实时检测', action: 'vision.yolo_live', status: 'running' },
    overlay: { rois: [], matches: [], ocr: [], clicks: [], states: [] },
    frame_width: raw.width,
    frame_height: raw.height,
    reference_width: raw.origWidth,
    reference_height: raw.origHeight,
    image: raw.image,
    image_mime: 'image/png',
  };
}

function openLiveViewWindow(instanceId: string, yoloMode = false): void {
  const target = instanceId || '';
  const modeChanged = yoloMode !== liveViewYoloMode;
  liveViewYoloMode = yoloMode;
  if (modeChanged && yoloMode) liveViewYoloLastFailure = undefined;
  if (yoloMode && !liveViewYoloModelPath) {
    const storedModel = readLayoutStore()[LIVE_VIEW_YOLO_MODEL_STORE_KEY];
    liveViewYoloModelPath = typeof storedModel === 'string' && storedModel.trim()
      ? storedModel
      : path.join(project.projectRoot, 'artifacts', 'hyakki-training', 'hyakki-experimental', 'weights', 'best.pt');
  }
  // 刷新率是观看偏好：沿用上次的选择，并让运行时的预览通道按它起步。
  liveViewIntervalMs = clampLiveViewInterval(readLayoutStore()[LIVE_VIEW_INTERVAL_STORE_KEY] ?? LIVE_VIEW_DEFAULT_INTERVAL_MS);
  liveViewRequest?.setInterval(liveViewIntervalMs);
  runtime.liveViewIntervalMs = liveViewIntervalMs;
  if (yoloMode) startYoloMonitorStream(target);
  else stopYoloMonitorStream();
  if (liveViewWindow && !liveViewWindow.isDestroyed()) {
    liveViewWindow.setTitle(yoloMode ? 'YOLO 实时检测' : '实时视觉监视');
    // 换个实例看时同一个窗口直接切过去，避免开出第二个观看窗口互相抢帧。
    if ((target && target !== liveViewInstanceId) || modeChanged) {
      liveViewInstanceId = target;
      liveViewSeq = -1;
      const mode = yoloMode ? '&yolo=1' : '';
      void liveViewWindow.loadURL(`${rendererBaseUrl}/live-view.html?instance=${encodeURIComponent(target)}${mode}`);
    }
    liveViewWindow.focus();
    return;
  }
  liveViewInstanceId = target;
  liveViewSeq = -1;
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 480,
    show: false,
    frame: false,
    icon: appIconPath,
    title: yoloMode ? 'YOLO 实时检测' : '实时视觉监视',
    backgroundColor: themeBackground(readTheme()),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  liveViewWindow = window;
  const mode = yoloMode ? '&yolo=1' : '';
  void window.loadURL(`${rendererBaseUrl}/live-view.html?instance=${encodeURIComponent(target)}${mode}`);
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    if (liveViewWindow === window) liveViewWindow = undefined;
    liveViewWatching = false;
    liveViewYoloMode = false;
    void liveViewYoloWorker?.stop();
    stopYoloMonitorStream();
  });
}

function registerIpc(): void {
  ipcMain.on('layout:read', (event, key: unknown) => {
    event.returnValue = typeof key === 'string' ? readLayoutStore()[key] ?? null : null;
  });
  ipcMain.on('layout:write', (_event, key: unknown, value: unknown) => {
    writeLayout(key, value);
  });
  // 用户在 MCP 确认弹窗里的选择：只应答一次，未知请求号直接忽略。
  ipcMain.on('mcp:approval-answer', (_event, requestId: unknown, decision: unknown) => {
    if (typeof requestId !== 'string') return;
    if (decision !== 'allow' && decision !== 'allow_session' && decision !== 'deny') return;
    const resolve = approvalAnswers.get(requestId);
    if (!resolve) return;
    approvalAnswers.delete(requestId);
    resolve(decision);
  });

  ipcMain.handle('project:bootstrap', async () => ({
    projectRoot: project.projectRoot,
  }));
  ipcMain.handle('project:list-assets', () => project.listAssets());
  ipcMain.handle('project:list-asset-folders', () => project.listAssetFolders());
  ipcMain.handle('project:create-asset-folder', (event, parentPath: string, name: string) => {
    scriptOwner(event);
    return project.createAssetFolder(parentPath, name);
  });
  ipcMain.handle('project:move-asset', (event, sourcePath: string, targetFolder: string) => {
    scriptOwner(event);
    if (runtime.running) throw new Error('请先停止运行中的脚本');
    return project.moveAsset(sourcePath, targetFolder);
  });
  ipcMain.handle('project:move-asset-folder', (event, sourcePath: string, targetFolder: string) => {
    scriptOwner(event);
    if (runtime.running) throw new Error('请先停止运行中的脚本');
    return project.moveAssetFolder(sourcePath, targetFolder);
  });
  ipcMain.handle('project:rename-asset', (event, sourcePath: string, newName: string) => {
    scriptOwner(event);
    if (runtime.running) throw new Error('请先停止运行中的脚本');
    return project.renameAsset(sourcePath, newName);
  });
  ipcMain.handle('project:trash-asset', async (event, targetPath: string) => {
    scriptOwner(event);
    if (runtime.running) throw new Error('请先停止运行中的脚本');
    await project.trashAsset(targetPath, target => shell.trashItem(target));
    return true;
  });
  ipcMain.handle('project:read-asset-data', (_event, paths: string[]) => project.readAssetData(paths));
  ipcMain.handle('project:save-template', (_event, request: SaveTemplateRequest) => project.saveTemplate(request));
  ipcMain.handle('project:save-image', async (event, request: SaveCanvasRequest) => {
    const owner = ownerWindow(event);
    const { filename, dataUrl } = request;
    if (typeof dataUrl !== 'string' || dataUrl.length > 64 * 1024 * 1024
      || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) throw new Error('图片数据无效');
    const image = nativeImage.createFromDataURL(dataUrl);
    const { width, height } = image.getSize();
    if (image.isEmpty() || width * height > 64_000_000) throw new Error('图片无法读取或尺寸过大');
    const name = path.basename(filename).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\.png$/i, '').trim() || 'image';
    const result = await dialog.showSaveDialog(owner, {
      title: '保存图片', defaultPath: path.join(app.getPath('pictures'), name + '.png'),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return undefined;
    await writeFile(result.filePath, image.toPNG());
    return result.filePath;
  });
  ipcMain.handle('project:copy-image', (event, dataUrl: unknown) => {
    ownerWindow(event);
    return copyPngToClipboard(dataUrl, items => clipboard.write(items), nativeImage.createFromDataURL);
  });

  ipcMain.handle('runtime:list-instances', () => runtime.listInstances());
  ipcMain.handle('duel:capture-screen', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !(await runtime.listInstances()).some(item => item.id === id)) {
      throw new Error('所选实例已离线，请启动模拟器后重试');
    }
    if (runtime.running || souls?.running || heroOwnership?.running) {
      throw new Error('请先停止脚本或数据读取，再读取模拟器画面');
    }
    return runtime.captureDuelScreen(id);
  });
  ipcMain.handle('duel:recognize-screen', (_event, dataUrl: unknown, roi: unknown) => {
    if (typeof dataUrl !== 'string' || !roi || typeof roi !== 'object') throw new Error('请先选择截图区域');
    if (runtime.running || souls?.running || heroOwnership?.running) {
      throw new Error('请先停止脚本或数据读取，再识别画面区域');
    }
    return runtime.recognizeDuelScreen(dataUrl, roi as import('../shared/contracts').DuelScreenRoi);
  });
  ipcMain.handle('souls:list-instances', async () => souls!.listInstances(await runtime.listInstances()));
  ipcMain.handle('souls:community-list', (_event, endpoint: unknown, query: unknown, options: unknown) => listCommunityBuilds(endpoint, query, options));
  ipcMain.handle('souls:community-account', (_event, endpoint: unknown) => getCommunityAccount(endpoint));
  ipcMain.handle('souls:community-rename', (_event, endpoint: unknown, author: unknown) => renameCommunityAccount(endpoint, author));
  ipcMain.handle('souls:community-login-start', (_event, endpoint: unknown, token: unknown) => startCommunityLogin(endpoint, token));
  ipcMain.handle('souls:community-login-poll', (_event, endpoint: unknown) => pollCommunityLogin(endpoint));
  ipcMain.handle('souls:community-login-cancel', (_event, endpoint: unknown) => cancelCommunityLogin(endpoint));
  ipcMain.handle('souls:community-login-open', (_event, endpoint: unknown) => openCommunityLogin(endpoint));
  ipcMain.handle('souls:community-logout', (_event, endpoint: unknown) => logoutCommunityAccount(endpoint));
  ipcMain.handle('souls:community-owned', (_event, endpoint: unknown, cursor: unknown) => listCommunityOwnedBuilds(endpoint, cursor));
  ipcMain.handle('souls:community-upload', (_event, endpoint: unknown, build: unknown, token: unknown) => uploadCommunityBuild(endpoint, build, token));
  ipcMain.handle('souls:community-delete', (_event, endpoint: unknown, id: unknown, token: unknown) => deleteCommunityBuild(endpoint, id, token));
  ipcMain.handle('heroes:list-instances', async () => heroOwnership!.listInstances(await souls!.listInstances(await runtime.listInstances())));
  ipcMain.handle('heroes:load', (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('请选择有效的模拟器实例');
    return heroOwnership!.load(id);
  });
  ipcMain.handle('heroes:base-panel', (_event, request: unknown) => heroPanels!.load(request));
  ipcMain.handle('heroes:detect', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !(await runtime.listInstances()).some(item => item.id === id)) throw new Error('所选实例已离线，请启动模拟器后刷新实例');
    if (runtime.running || runtime.recognizingDuelScreen || souls?.running) throw new Error('请先停止脚本、画面识别或御魂获取，再检测仓库');
    return heroOwnership!.fetch(id);
  });
  ipcMain.handle('heroes:cancel', (_event, id: unknown) => typeof id === 'string' ? heroOwnership?.cancel(id) : undefined);
  ipcMain.handle('souls:fetch', async (_event, instanceId: unknown) => {
    if (typeof instanceId !== 'string' || !(await runtime.listInstances()).some((item) => item.id === instanceId)) {
      throw new Error('所选实例已离线，请刷新实例列表');
    }
    if (runtime.running || runtime.recognizingDuelScreen || heroOwnership?.running) throw new Error('请先停止脚本、画面识别或仓库检测，再获取御魂');
    return souls!.fetch(instanceId);
  });
  // 载入上次保存的快照：实例可以已经离线，所以这里不校验在线状态。
  ipcMain.handle('souls:load', (_event, instanceId: unknown) => {
    if (typeof instanceId !== 'string' || !instanceId) throw new Error('请选择有效的模拟器实例');
    return souls!.load(instanceId);
  });
  ipcMain.handle('souls:cancel', (_event, instanceId: unknown) => typeof instanceId === 'string' ? souls?.cancel(instanceId) : undefined);
  const scriptFiles = new ScriptFiles(project.projectRoot);
  function scriptOwner(event: IpcMainInvokeEvent): void {
    if (ownerWindow(event) !== mainWindow || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('请从主窗口操作 Python 脚本');
    }
  }
  ipcMain.handle('scripts:migrate', async (event, name?: string) => {
    scriptOwner(event);
    const owner = ownerWindow(event);
    const filters = [{ name: 'AutoFlow 脚本迁移包', extensions: ['afpack'] }];
    if (name !== undefined) {
      validateEditableName(name);
      const save = await dialog.showSaveDialog(owner, {
        title: '导出脚本及依赖（使用已保存版本）', filters,
        defaultPath: path.join(app.getPath('documents'), path.basename(name, '.py') + '.afpack'),
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
      if (save.canceled || !save.filePath) return;
      const pack = await runtime.scriptPack(save.filePath, { script: name });
      return `已导出 ${pack.files.length} 个文件至 ${save.filePath}`;
    }
    const open = await dialog.showOpenDialog(owner, { title: '导入脚本迁移包', filters, properties: ['openFile'] });
    if (open.canceled || !open.filePaths.length) return;
    const archive = open.filePaths[0];
    const plan = await runtime.scriptPack(archive, {});
    const conflict = plan.conflicts.length > 0;
    const changes = Object.entries(plan.redirects).map(([from, to]) => `${from} → ${to}`);
    const renamed = new Set(Object.values(plan.redirects));
    const paths = conflict ? plan.conflicts : [...changes, ...plan.files.filter(file => !renamed.has(file))];
    const preview = paths.slice(0, 12).join('\n') + (paths.length > 12 ? `\n… 共 ${paths.length} 个文件` : '');
    const choice = await dialog.showMessageBox(owner, {
      type: 'warning', title: '导入脚本迁移包',
      message: conflict ? '以下同名文件内容不同，已停止导入' : `将 ${plan.entry} 还原到当前项目？`,
      detail: conflict ? preview : [
        `新增 ${plan.added} 个文件，复用 ${plan.files.length - plan.added} 个相同文件，自动重命名并重定向 ${changes.length} 个模块。`,
        '导入不会执行脚本。运行时脚本可执行本地 Python 代码，请先检查来源和内容。',
        preview,
      ].join('\n\n'),
      buttons: conflict ? ['关闭'] : ['取消', '导入'], defaultId: 0, cancelId: 0,
    });
    if (conflict || choice.response !== 1) return;
    if (runtime.running) throw Error('请先停止运行中的脚本，再导入迁移包');
    const result = await runtime.scriptPack(archive, { approval: plan.token });
    return `已导入 ${result.entry}，新增 ${result.added} 个文件，复用 ${result.files.length - result.added} 个文件，重定向 ${Object.keys(result.redirects).length} 个模块`;
  });
  ipcMain.handle('scripts:read', (event, name: string) => {
    scriptOwner(event);
    return scriptFiles.read(name);
  });
  ipcMain.handle('scripts:save', (event, name: string, source: string, hash: string | null) => {
    scriptOwner(event);
    return scriptFiles.save(name, source, hash);
  });
  ipcMain.handle('scripts:rename', (event, name: string, next: string, hash: string) => {
    scriptOwner(event);
    if (runtime.running) throw Error('请先停止运行中的脚本');
    scriptFiles.rename(name, next, hash);
  });
  ipcMain.handle('scripts:folders', (event) => {
    scriptOwner(event);
    return scriptFiles.listFolders();
  });
  ipcMain.handle('scripts:create-folder', (event, folder: string) => {
    scriptOwner(event);
    scriptFiles.createFolder(folder);
  });
  ipcMain.handle('scripts:rename-folder', (event, folder: string, next: string) => {
    scriptOwner(event);
    if (runtime.running) throw Error('请先停止运行中的脚本');
    scriptFiles.renameFolder(folder, next);
  });
  ipcMain.handle('scripts:trash-folder', async (event, folder: string) => {
    scriptOwner(event);
    if (runtime.running) throw Error('请先停止运行中的脚本');
    await scriptFiles.trashFolder(folder, dir => shell.trashItem(dir));
    return true;
  });
  ipcMain.handle('scripts:trash', async (event, name: string, hash: string) => {
    scriptOwner(event);
    validateEditableName(name);
    if (runtime.running) throw Error('请先停止运行中的脚本');
    await scriptFiles.trash(name, hash, file => shell.trashItem(file));
    return true;
  });
  ipcMain.handle('scripts:inspect', (event, name: string, source: string) => {
    scriptOwner(event);
    return runtime.inspectScript(name, source);
  });
  ipcMain.handle('scripts:replay', async (event, name: string, hash: string, inputs: Record<string, unknown>) => {
    scriptOwner(event);
    const result = await dialog.showOpenDialog(ownerWindow(event), { title: '选择离线回放 PNG 目录', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return runtime.replayScript(name, hash, inputs, result.filePaths[0]);
  });
  ipcMain.handle('scripts:workspace', (event) => { scriptOwner(event); return runtime.scriptWorkspace(); });
  ipcMain.handle('scripts:tap-step', (event, instanceId: string, x: number, y: number) => {
    scriptOwner(event);
    if (souls?.running || heroOwnership?.running || visionTestStream?.running) {
      throw new Error('请先停止游戏数据读取或画面测试，再录制点击');
    }
    return runtime.tapStep(instanceId, x, y);
  });
  function prepareDeviceRun(instance: string): void {
    if (runtime.tappingStep) throw new Error('正在录制点击，请稍后再运行');
    if (souls?.running || heroOwnership?.running) throw new Error('正在读取游戏数据，请等待完成或取消后再运行');
    liveViewRequest?.begin(instance);
  }
  ipcMain.handle('scripts:run', (event, request: RunScriptRequest) => {
    scriptOwner(event);
    prepareDeviceRun(request.instances[0]);
    return runtime.runScript(request);
  });
  ipcMain.handle('scripts:stop-all', async () => {
    liveViewRequest?.stop();
    await runtime.stopScripts();
  });
  ipcMain.handle('scripts:stop-instance', (_event, sourceId: string) =>
    runtime.stopScriptInstance(sourceId));
  ipcMain.handle('runtime:get-debug-settings', () => runtime.getDebugSettings());
  ipcMain.handle('runtime:update-debug-settings', (_event, settings: RuntimeDebugSettings) => runtime.updateDebugSettings(settings));
  ipcMain.handle('runtime:capture-roi', (_event, request: RoiCaptureRequest) => runtime.captureRoi(request));
  ipcMain.handle('runtime:check-template', (_event, request: TemplateCheckRequest) => runtime.checkTemplate(request));

  ipcMain.handle('tools:open-vision-test', (_event, instanceId: string) => {
    openVisionTestWindow(typeof instanceId === 'string' ? instanceId : '');
  });
  ipcMain.handle('tools:open-live-view', (_event, instanceId: string, yoloMode: unknown) => {
    openLiveViewWindow(typeof instanceId === 'string' ? instanceId : '', yoloMode === true);
  });
  ipcMain.handle('live-view:watch', (event, watching: unknown) => {
    if (ownerWindow(event) !== liveViewWindow) return;
    liveViewWatching = watching === true;
    // 重新开始观看时先取一次最新帧，避免继续显示上次看过的旧序号。
    if (liveViewWatching) {
      liveViewSeq = -1;
      if (liveViewYoloMode) startYoloMonitorStream(liveViewInstanceId);
    } else if (liveViewYoloMode) {
      stopYoloMonitorStream();
    }
  });
  ipcMain.handle('live-view:set-interval', (event, intervalMs: unknown) => {
    if (ownerWindow(event) !== liveViewWindow) return liveViewIntervalMs;
    const applied = liveViewRequest?.setInterval(intervalMs) ?? liveViewIntervalMs;
    liveViewIntervalMs = applied;
    runtime.liveViewIntervalMs = applied;
    // 记住选择：下次打开窗口时运行时按同一个刷新率起步。
    writeLayout(LIVE_VIEW_INTERVAL_STORE_KEY, String(applied));
    if (liveViewYoloMode) liveViewYoloStream?.sendCommand({ type: 'interval', ms: applied });
    return applied;
  });
  ipcMain.handle('live-view:poll', async (event, confidenceValue: unknown) => {
    if (ownerWindow(event) !== liveViewWindow) return { status: 'idle', message: '窗口已关闭。' } satisfies LiveViewPollResult;
    if (!liveViewWatching) return { status: 'idle', message: '未开始观看。' } satisfies LiveViewPollResult;
    if (liveViewYoloMode) {
      if (!liveViewYoloStream && !liveViewYoloStreamError) startYoloMonitorStream(liveViewInstanceId);
      const raw = liveViewYoloRawFrame;
      if (!raw) return { status: 'idle', message: liveViewYoloStreamError || '正在连接模拟器并读取实时画面…' } satisfies LiveViewPollResult;
      if (raw.seq === liveViewSeq) return { status: 'unchanged', seq: raw.seq } satisfies LiveViewPollResult;
      liveViewSeq = raw.seq;
      const frame = createYoloMonitorFrame(raw);
      const confidence = typeof confidenceValue === 'number' && Number.isFinite(confidenceValue)
        ? Math.min(0.95, Math.max(0.05, confidenceValue))
        : 0.25;
      const modelPath = liveViewYoloModelPath || path.join(project.projectRoot, 'artifacts', 'hyakki-training', 'hyakki-experimental', 'weights', 'best.pt');
      liveViewYoloModelPath = modelPath;
      try {
        if (liveViewYoloLastFailure?.model === modelPath && Date.now() - liveViewYoloLastFailure.at < 5_000) {
          frame.yolo = { error: liveViewYoloLastFailure.error };
        } else {
          liveViewYoloWorker ??= new YoloLiveWorker(project.projectRoot);
          frame.yolo = await liveViewYoloWorker.detect(modelPath, frame.image, confidence);
          liveViewYoloLastFailure = undefined;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        liveViewYoloLastFailure = { model: modelPath, error: message, at: Date.now() };
        frame.yolo = { error: message };
      }
      return { status: 'frame', frame } satisfies LiveViewPollResult;
    }
    const result = readLiveViewPoll();
    if (result.status === 'frame') {
      liveViewSeq = result.frame.seq;
      // 确实取到了新帧，说明有运行在写：续一次观看心跳。
      liveViewRequest?.touch();
      if (liveViewYoloMode) {
        const confidence = typeof confidenceValue === 'number' && Number.isFinite(confidenceValue)
          ? Math.min(0.95, Math.max(0.05, confidenceValue))
          : 0.25;
        const modelPath = liveViewYoloModelPath || path.join(project.projectRoot, 'artifacts', 'hyakki-training', 'hyakki-experimental', 'weights', 'best.pt');
        liveViewYoloModelPath = modelPath;
        try {
          if (liveViewYoloLastFailure?.model === modelPath && Date.now() - liveViewYoloLastFailure.at < 5_000) {
            result.frame.yolo = { error: liveViewYoloLastFailure.error };
          } else {
            liveViewYoloWorker ??= new YoloLiveWorker(project.projectRoot);
            result.frame.yolo = await liveViewYoloWorker.detect(modelPath, result.frame.image, confidence);
            liveViewYoloLastFailure = undefined;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          liveViewYoloLastFailure = { model: modelPath, error: message, at: Date.now() };
          result.frame.yolo = { error: message };
        }
      }
    }
    return result;
  });
  ipcMain.handle('live-view:choose-yolo-model', async (event) => {
    if (ownerWindow(event) !== liveViewWindow) return null;
    const result = await dialog.showOpenDialog(liveViewWindow, {
      title: '选择 YOLO 权重',
      defaultPath: liveViewYoloModelPath || path.join(project.projectRoot, 'artifacts', 'hyakki-training'),
      properties: ['openFile'],
      filters: [{ name: 'YOLO 权重', extensions: ['pt'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    liveViewYoloModelPath = result.filePaths[0];
    writeLayout(LIVE_VIEW_YOLO_MODEL_STORE_KEY, liveViewYoloModelPath);
    liveViewYoloLastFailure = undefined;
    liveViewSeq = -1;
    void liveViewYoloWorker?.stop();
    return liveViewYoloModelPath;
  });
  ipcMain.handle('help:open-readme', async () => {
    const readmePath = path.join(project.projectRoot, 'README.md');
    const error = await shell.openPath(readmePath);
    if (error) throw new Error(`打开使用说明失败：${error}`);
  });
  ipcMain.handle('vision:start', (event) => {
    if (ownerWindow(event) !== visionTestWindow) return;
    startVisionTestStream();
  });
  ipcMain.handle('vision:command', (event, command: VisionCommand) => {
    if (ownerWindow(event) !== visionTestWindow) return;
    if (!visionTestStream || !visionTestStream.sendCommand(command)) throw new Error('画面推流未连接');
  });
  ipcMain.handle('vision:stop', (event) => {
    if (ownerWindow(event) !== visionTestWindow) return;
    stopVisionTestStream();
  });
}

function registerShellIpc(): void {
  ipcMain.handle('window:minimize', (event) => ownerWindow(event).minimize());
  ipcMain.handle('window:toggle-maximize', (event) => {
    const window = ownerWindow(event);
    const wasMaximized = window.isMaximized();
    if (wasMaximized) window.unmaximize();
    else window.maximize();
    return !wasMaximized;
  });
  ipcMain.handle('window:close', (event) => ownerWindow(event).close());
  ipcMain.handle('window:is-maximized', (event) => ownerWindow(event).isMaximized());
  ipcMain.handle('window:set-always-on-top', (event, flag: unknown) => { ownerWindow(event).setAlwaysOnTop(Boolean(flag)); });
  ipcMain.handle('window:is-always-on-top', (event) => ownerWindow(event).isAlwaysOnTop());
  ipcMain.on('appearance:read', (event) => { event.returnValue = readTheme(); });
  ipcMain.on('appearance:write', (event, value: unknown) => {
    if (isAppearanceTheme(value)) writeLayout(THEME_STORE_KEY, value);
    const theme = readTheme();
    nativeTheme.themeSource = themeColorScheme(theme);
    for (const window of BrowserWindow.getAllWindows()) {
      window.setBackgroundColor(themeBackground(theme));
      window.webContents.send('appearance:changed', theme);
    }
    event.returnValue = theme;
  });
}

function isRendererUrl(url: string): boolean {
  try {
    return new URL(url).origin === new URL(rendererBaseUrl).origin;
  } catch {
    return false;
  }
}

function createWindow(): BrowserWindow {
  // 用户布局：窗口位置、尺寸与最大化状态一并恢复。上一份几何落不到任何显示器
  // 工作区里（换屏/改分辨率）时退回默认窗口，交给系统居中。
  const geometry = resolveWindowGeometry(
    readWindowState(),
    screen.getAllDisplays().map((display) => display.workArea),
    { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT },
  );
  const window = new BrowserWindow({
    width: geometry.width,
    height: geometry.height,
    ...(geometry.x === undefined || geometry.y === undefined ? {} : { x: geometry.x, y: geometry.y }),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    frame: false,
    icon: appIconPath,
    title: 'AutoFlow Studio',
    backgroundColor: themeBackground(readTheme()),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  // 在 show 之前最大化：窗口第一次出现就是最大化状态，不会先闪一个窗口化的尺寸。
  if (geometry.maximized) window.maximize();

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const base = new URL(rendererBaseUrl);
      const isPopout = parsed.origin === base.origin && parsed.pathname === '/popout.html';
      return isPopout ? {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: parsed.searchParams.get('panel') === 'soulCalculator' ? 1100 : 720,
          height: parsed.searchParams.get('panel') === 'soulCalculator' ? 800 : 520,
          minWidth: 320,
          minHeight: 220,
          frame: false,
          icon: appIconPath,
          title: 'AutoFlow Studio',
          backgroundColor: themeBackground(readTheme()),
          autoHideMenuBar: true,
          webPreferences: {
            preload: path.join(__dirname, '..', 'preload', 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
          },
        },
      } : { action: 'deny' };
    } catch {
      return { action: 'deny' };
    }
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!isRendererUrl(url)) event.preventDefault();
  });
  window.webContents.on('did-create-window', (childWindow) => {
    childWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    childWindow.webContents.on('will-navigate', (event, url) => {
      if (!isRendererUrl(url)) event.preventDefault();
    });
  });
  window.once('ready-to-show', () => showPrimaryWindow(window));
  const sendMaximizedState = (): void => window.webContents.send('window:maximized', window.isMaximized());
  // 拖动/缩放按合并窗口写入，最大化状态与关闭前各补一次；最大化时记的是还原后的
  // 几何（`getNormalBounds`），所以取消最大化仍能回到原来的位置与尺寸。
  const rememberWindowState = (): void => {
    if (window.isDestroyed()) return;
    writeLayout(WINDOW_STATE_STORE_KEY, serializeWindowState({
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
    }));
  };
  let windowStateTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRememberWindowState = (): void => {
    if (windowStateTimer !== undefined) clearTimeout(windowStateTimer);
    windowStateTimer = setTimeout(() => {
      windowStateTimer = undefined;
      rememberWindowState();
    }, WINDOW_STATE_WRITE_DELAY_MS);
  };
  window.on('resize', scheduleRememberWindowState);
  window.on('move', scheduleRememberWindowState);
  window.on('maximize', () => { sendMaximizedState(); scheduleRememberWindowState(); });
  window.on('unmaximize', () => { sendMaximizedState(); scheduleRememberWindowState(); });
  window.on('close', () => {
    if (windowStateTimer !== undefined) {
      clearTimeout(windowStateTimer);
      windowStateTimer = undefined;
    }
    rememberWindowState();
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = undefined;
  });

  const devUrl = process.env.ONMYOJI_DESKTOP_DEV_URL;
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadURL(`${rendererBaseUrl}/index.html`);
  return window;
}

function createSetupWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 700,
    height: 460,
    minWidth: 620,
    minHeight: 400,
    show: false,
    frame: false,
    icon: appIconPath,
    title: 'AutoFlow Studio 初始化',
    backgroundColor: '#151515',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  window.once('ready-to-show', () => showPrimaryWindow(window));
  window.on('closed', () => { if (setupWindow === window) setupWindow = undefined; });
  void window.loadURL(`${rendererBaseUrl}/setup.html`);
  return window;
}

async function initializeRuntimeServices(projectRoot: string): Promise<void> {
  if (runtimeInitialized) return;
  runtimeInitialized = true;
  project = new ProjectResources(projectRoot);
  runtime = new RuntimeService(project);
  souls = new SoulService(projectRoot);
  heroOwnership = new HeroOwnershipService(projectRoot);
  heroPanels = new HeroPanelService(projectRoot, net.fetch.bind(net));
  heroOwnership.on('progress', progress => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('heroes:progress', progress);
  });
  souls.on('progress', (progress) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('souls:progress', progress);
    }
  });
  liveViewRequest = new LiveViewRequest(runtime.liveViewDirectory);
  await protocol.handle('onmyoji-resource', (request) => {
    const file = project.resolveResourceUrl(request.url);
    if (!file) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  registerIpc();
  runtime.on('output', (event) => mainWindow?.webContents.send('runtime:output', event));
  runtime.on('state', (event) => mainWindow?.webContents.send('runtime:state', event));
  runtime.on('runEvent', (event) => {
    mainWindow?.webContents.send('runtime:run-event', event);
    if (event.type !== 'script_log') return;
    const kind = (event.fields as Record<string, unknown> | undefined)?.notify;
    const guild = event.script === '寮突破.py' && kind === 'guild_finished';
    const realm = event.script === '结界突破.py' && kind === 'realm_exhausted';
    if ((!guild && !realm) || !Notification.isSupported()) return;
    const notice = new Notification({
      title: `${guild ? '寮突破已结束' : '结界突破已停止'} · ${event.instance_label || event.instance_id}`,
      body: String(event.message),
    });
    notice.on('failed', (_, error) => console.warn('系统通知发送失败', error));
    notice.show();
  });
  startMcpApprovalBridge(projectRoot);
}

/**
 * MCP 门控操作的确认弹窗：Python 侧把请求写进 `artifacts/mcp-approvals/pending/`，
 * 这里把它交给渲染层已有的确认弹窗，再把用户的答案写回文件。
 *
 * 回答集合按请求号保存，`mcp:approval-answer` 只应答一次；窗口没了就按拒绝回答，
 * 免得 Python 侧一直等到超时。
 */
function startMcpApprovalBridge(projectRoot: string): void {
  if (mcpApprovalBridge) return;
  mcpApprovalBridge = new McpApprovalBridge({
    directory: path.join(projectRoot, 'artifacts', MCP_APPROVAL_DIRNAME),
    ask: (request) => askRendererForApproval(request),
  });
  mcpApprovalBridge.start();
}

function askRendererForApproval(request: McpApprovalRequest): Promise<McpApprovalDecision> {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return Promise.resolve('deny');
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  // 任务栏闪一下：弹窗在后台窗口里，用户不一定马上看到。
  window.flashFrame(true);
  return new Promise<McpApprovalDecision>((resolve) => {
    approvalAnswers.set(request.id, (decision) => {
      if (!window.isDestroyed()) window.flashFrame(false);
      resolve(decision);
    });
    window.webContents.send('mcp:approval-request', request);
  });
}

function localRuntimeResourceStatus(projectRoot: string): RuntimeResourceStatus {
  const configPath = path.join(projectRoot, 'config', 'config.json');
  let useGpu = false;
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as { ocr?: { use_gpu?: unknown } };
    useGpu = config.ocr?.use_gpu === true;
  } catch {
    // 配置无法读取时按 CPU 显示；真正启动运行时仍会给出配置错误。
  }

  const sitePackages = path.join(projectRoot, '.venv', 'Lib', 'site-packages');
  const hasPaddle = existsSync(path.join(sitePackages, 'paddle', '__init__.py'));
  let gpuVersion: string | undefined;
  try {
    const gpuPackage = readdirSync(sitePackages).find((name) => /^paddlepaddle_gpu-(.+)\.dist-info$/i.test(name));
    gpuVersion = gpuPackage?.match(/^paddlepaddle_gpu-(.+)\.dist-info$/i)?.[1];
  } catch {
    // 发布版 / 首次配置前可能没有项目虚拟环境。
  }
  const gpuProbe = spawnSync('nvidia-smi', ['--query-gpu=name,driver_version', '--format=csv,noheader'], {
    encoding: 'utf8', windowsHide: true, timeout: 4000,
  });
  const gpuName = typeof gpuProbe.stdout === 'string' ? gpuProbe.stdout.trim().split(/\r?\n/)[0] : '';
  const gpuReady = Boolean(hasPaddle && gpuVersion && gpuName && existsSync(path.join(sitePackages, 'paddleocr', '__init__.py')));
  const activeVariant: RuntimeResourceVariantId = useGpu && gpuReady ? 'gpu' : 'cpu';
  const localVersion = gpuVersion || app.getVersion();
  const variants: RuntimeResourceStatus['variants'] = hasPaddle ? [
    {
      id: 'cpu', label: 'CPU 通用版', description: '使用项目本地 Paddle OCR 环境。',
      version: localVersion, installedVersion: localVersion, downloadBytes: 0,
      installed: true, ready: true, supported: true, supportMessage: '项目本地环境',
    },
    ...(gpuVersion ? [{
      id: 'gpu' as const, label: 'NVIDIA GPU 加速版', description: '使用项目本地 Paddle GPU 环境。',
      version: gpuVersion, installedVersion: gpuVersion, downloadBytes: 0,
      installed: true, ready: gpuReady, supported: Boolean(gpuName),
      supportMessage: gpuName || '未检测到 NVIDIA 显卡或驱动',
    }] : []),
  ] : [{
    id: 'cpu', label: '内置运行环境', description: '此版本已内置运行资源。', version: app.getVersion(),
    installedVersion: app.getVersion(), downloadBytes: 0, installed: true, ready: true,
    supported: true, supportMessage: '已内置',
  }];
  if (!gpuVersion) variants.push({id:'gpu', label:'NVIDIA GPU 加速版', description:'需要 PaddlePaddle GPU 和 PaddleOCR。', version:'', installed:false, ready:false, supported:false, downloadBytes:0, supportMessage: gpuName ? `${gpuName} · 未安装 GPU 推理环境` : '未检测到 NVIDIA 显卡或驱动'});
  const directmlReady = hasDirectML(projectRoot);
  return { ready: true, activeVariant, variants, directmlReady };
}

function hasDirectML(root: string): boolean {
  const site = path.join(root, '.venv', 'Lib', 'site-packages');
  return process.platform === 'win32' && existsSync(path.join(site, 'onnxruntime', 'capi', 'DirectML.dll'))
    && existsSync(path.join(site, 'rapidocr', '__init__.py'));
}

type OcrMode = NonNullable<RuntimeResourceStatus['mode']>;
const ocrModePath = () => path.join(app.getPath('userData'), 'ocr-mode.json');
function readOcrMode(): OcrMode {
  try {
    const mode = JSON.parse(readFileSync(ocrModePath(), 'utf8')).mode;
    if (mode === 'auto' || mode === 'cpu' || mode === 'gpu' || mode === 'directml') return mode;
  } catch { /* First launch. */ }
  return 'auto';
}
function ocrStatus(projectRoot: string): RuntimeResourceStatus {
  if (!resourceManager) return localRuntimeResourceStatus(projectRoot);
  const status = resourceManager.status();
  return { ...status, directmlReady: status.ready && hasDirectML(resourceManager.runtimeRoot) };
}

function selectOcr(status: RuntimeResourceStatus, mode: OcrMode): RuntimeResourceStatus {
  const available = (id: RuntimeResourceVariantId) => status.variants.some(v => v.id === id && v.ready && v.supported);
  const id = mode === 'auto' ? (available('gpu') ? 'gpu' : status.directmlReady ? 'directml' : 'cpu') : mode;
  if (id === 'directml' ? !status.directmlReady : !available(id)) throw Error(`${id.toUpperCase()} OCR 环境不可用，请检查安装和驱动`);
  if (resourceManager) {
    if (id !== 'directml' && status.activeVariant !== id) status = resourceManager.activate(id);
    process.env.ONMYOJI_RUNTIME_ROOT = resourceManager.runtimeRoot;
    status.directmlReady = hasDirectML(resourceManager.runtimeRoot);
  }
  process.env.ONMYOJI_OCR_BACKEND = id;
  process.env.ONMYOJI_OCR_DIRECTML = status.directmlReady ? '1' : '0';
  process.env.ONMYOJI_OCR_USE_GPU = id === 'cpu' ? '0' : '1';
  process.env.ONMYOJI_OCR_AUTO = mode === 'auto' ? '1' : '0';
  return { ...status, mode, backend:id, activeVariant:id === 'directml' ? status.activeVariant : id };
}

function registerResourceIpc(projectRoot: string): void {
  ipcMain.handle('resources:status', () => {
    const status = ocrStatus(projectRoot);
    if (!status.ready) return status;
    return { ...status, mode:readOcrMode(), backend:process.env.ONMYOJI_OCR_BACKEND };
  });
  const variantId = (value: unknown): RuntimeResourceVariantId => {
    if (value !== 'cpu' && value !== 'gpu') throw new Error('未知的运行环境类型');
    return value;
  };
  ipcMain.handle('resources:install', async (event, value: unknown) => {
    if (!resourceManager) return;
    const id = variantId(value);
    await resourceManager.install(
      id,
      (url, init) => net.fetch(url, init),
      (progress) => { if (!event.sender.isDestroyed()) event.sender.send('resources:progress', progress); },
    );
  });
  ipcMain.handle('resources:activate', async (_event, value: unknown) => {
    if (runtime?.running || visionTestStream?.running) throw new Error('有任务或测试正在运行，请先停止后再切换');
    const mode = value === 'auto' || value === 'directml' ? value : variantId(value);
    const result = selectOcr(ocrStatus(projectRoot), mode);
    writeFileSync(ocrModePath(), JSON.stringify({ mode }), 'utf8');
    await initializeRuntimeServices(projectRoot);
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
    setupWindow?.close();
    return result;
  });
  ipcMain.handle('resources:remove', (_event, value: unknown) => {
    if (!resourceManager) throw new Error('当前版本使用内置运行环境，无法删除');
    if (runtime?.running || visionTestStream?.running) throw new Error('有任务或测试正在运行，请先停止后再管理运行环境');
    return resourceManager.remove(variantId(value));
  });
}

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  nativeTheme.themeSource = themeColorScheme(readTheme());
  const configuredRoot = process.env.ONMYOJI_PROJECT_ROOT;
  const projectRoot = configuredRoot ? path.resolve(configuredRoot) : path.resolve(app.getAppPath(), '..');
  const devUrl = process.env.ONMYOJI_DESKTOP_DEV_URL;
  rendererBaseUrl = devUrl ? new URL(devUrl).origin : await startRendererServer(path.join(app.getAppPath(), 'dist', 'renderer'));
  registerShellIpc();
  const manifestPath = resolveRuntimeManifest(projectRoot, app.getAppPath(), app.getVersion(), app.isPackaged);
  if (manifestPath) {
    resourceManager = new RuntimeResourceManager(projectRoot, app.getPath('userData'), manifestPath);
  }
  registerResourceIpc(projectRoot);
  const resourceStatus = ocrStatus(projectRoot);
  if (resourceStatus.directmlReady || resourceStatus.variants.some(v => v.ready && v.supported)) {
    const mode = readOcrMode();
    const supported = mode === 'directml' ? resourceStatus.directmlReady : resourceStatus.variants.some(v => v.id === mode && v.ready && v.supported);
    selectOcr(resourceStatus, supported ? mode : 'auto');
  }
  if (!resourceManager || resourceManager.status().ready) await initializeRuntimeServices(projectRoot);
  if (runtimeInitialized) {
    mainWindow = createWindow();
  } else {
    setupWindow = createSetupWindow();
  }
  startupComplete = true;

  app.on('activate', () => {
    if (!isQuitting && BrowserWindow.getAllWindows().length === 0) {
      if (runtimeInitialized) mainWindow = createWindow();
      else setupWindow = createSetupWindow();
    }
  });
});

if (hasSingleInstanceLock) app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

if (hasSingleInstanceLock) app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void (async () => {
    try {
      await souls?.dispose();
      await heroOwnership?.dispose();
      await runtime?.dispose();
      await liveViewYoloWorker?.stop();
      await liveViewYoloStream?.stop();
    } finally {
      stopVisionTestStream();
      liveViewRequest?.stop();
      mcpApprovalBridge?.stop();
      // 还没答复的审批请求一律按拒绝收尾，避免 Python 侧等到超时。
      for (const [requestId, resolve] of approvalAnswers) {
        approvalAnswers.delete(requestId);
        resolve('deny');
      }
      rendererServer?.close();
      rendererServer = undefined;
      app.quit();
    }
  })();
});
