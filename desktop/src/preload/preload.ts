import type { AppearanceTheme } from '../shared/appearance';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  McpApprovalDecision,
  McpApprovalRequest,
  StudioApi,
  DuelScreenRecognition,
  DuelScreenCapture,
  DuelScreenRoi,
  RoiCaptureRequest,
  RuntimeDebugSettings,
  RuntimeOutputEvent,
  RuntimeStateEvent,
  RuntimeResourceVariantId,
  SaveTemplateRequest,
  TemplateCheckRequest,
  VisionCommand,
  VisionStreamEvent,
} from '../shared/contracts';

const api: StudioApi = {
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke('window:set-always-on-top', flag),
  isAlwaysOnTop: () => ipcRenderer.invoke('window:is-always-on-top'),
  readLayout: (key) => ipcRenderer.sendSync('layout:read', key),
  getTheme: () => ipcRenderer.sendSync('appearance:read'),
  setTheme: (theme) => ipcRenderer.sendSync('appearance:write', theme),
  onThemeChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, theme: AppearanceTheme) => listener(theme);
    ipcRenderer.on('appearance:changed', handler);
    return () => ipcRenderer.removeListener('appearance:changed', handler);
  },
  onMcpApprovalRequest: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, request: McpApprovalRequest) => listener(request);
    ipcRenderer.on('mcp:approval-request', handler);
    return () => ipcRenderer.removeListener('mcp:approval-request', handler);
  },
  answerMcpApproval: (id: string, decision: McpApprovalDecision) => ipcRenderer.send('mcp:approval-answer', id, decision),
  writeLayout: (key, value) => ipcRenderer.send('layout:write', key, value),
  getRuntimeResourceStatus: () => ipcRenderer.invoke('resources:status'),
  installRuntimeResources: (variant: RuntimeResourceVariantId) => ipcRenderer.invoke('resources:install', variant),
  activateRuntimeResources: (variant: RuntimeResourceVariantId | 'auto' | 'directml') => ipcRenderer.invoke('resources:activate', variant),
  removeRuntimeResources: (variant: RuntimeResourceVariantId) => ipcRenderer.invoke('resources:remove', variant),
  onRuntimeResourceProgress: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, value: import('../shared/contracts').RuntimeResourceProgress): void => listener(value);
    ipcRenderer.on('resources:progress', wrapped);
    return () => ipcRenderer.removeListener('resources:progress', wrapped);
  },
  bootstrap: () => ipcRenderer.invoke('project:bootstrap'),
  runScript: request => ipcRenderer.invoke('scripts:run', request),
  stopScripts: () => ipcRenderer.invoke('scripts:stop-all'),
  stopScriptInstance: (sourceId) => ipcRenderer.invoke('scripts:stop-instance', sourceId),
  getDebugSettings: () => ipcRenderer.invoke('runtime:get-debug-settings'),
  updateDebugSettings: (settings: RuntimeDebugSettings) => ipcRenderer.invoke('runtime:update-debug-settings', settings),
  readScript: (name) => ipcRenderer.invoke('scripts:read', name),
  renameScript: (name, next, hash) => ipcRenderer.invoke('scripts:rename', name, next, hash),
  trashScript: (name, hash) => ipcRenderer.invoke('scripts:trash', name, hash),
  listScriptFolders: () => ipcRenderer.invoke('scripts:folders'),
  createScriptFolder: (folder) => ipcRenderer.invoke('scripts:create-folder', folder),
  migrateScript: name => ipcRenderer.invoke('scripts:migrate', name),
  renameScriptFolder: (folder, next) => ipcRenderer.invoke('scripts:rename-folder', folder, next),
  trashScriptFolder: (folder) => ipcRenderer.invoke('scripts:trash-folder', folder),
  saveScript: (name, source, hash) => ipcRenderer.invoke('scripts:save', name, source, hash),
  inspectScript: (name, source) => ipcRenderer.invoke('scripts:inspect', name, source),
  replayScript: (name, hash, inputs) => ipcRenderer.invoke('scripts:replay', name, hash, inputs),
  scriptWorkspace: () => ipcRenderer.invoke('scripts:workspace'),
  listInstances: () => ipcRenderer.invoke('runtime:list-instances'),
  captureDuelScreen: (instanceId: string): Promise<DuelScreenCapture> => ipcRenderer.invoke('duel:capture-screen', instanceId),
  recognizeDuelScreen: (dataUrl: string, roi: DuelScreenRoi): Promise<DuelScreenRecognition> => ipcRenderer.invoke('duel:recognize-screen', dataUrl, roi),
  listSoulInstances: () => ipcRenderer.invoke('souls:list-instances'),
  listCommunityBuilds: (endpoint, query, options) => ipcRenderer.invoke('souls:community-list', endpoint, query, options),
  getCommunityAccount: endpoint => ipcRenderer.invoke('souls:community-account', endpoint),
  renameCommunityAccount: (endpoint, author) => ipcRenderer.invoke('souls:community-rename', endpoint, author),
  startCommunityLogin: (endpoint, legacyToken) => ipcRenderer.invoke('souls:community-login-start', endpoint, legacyToken),
  pollCommunityLogin: endpoint => ipcRenderer.invoke('souls:community-login-poll', endpoint),
  cancelCommunityLogin: endpoint => ipcRenderer.invoke('souls:community-login-cancel', endpoint),
  openCommunityLogin: endpoint => ipcRenderer.invoke('souls:community-login-open', endpoint),
  logoutCommunityAccount: endpoint => ipcRenderer.invoke('souls:community-logout', endpoint),
  listCommunityOwnedBuilds: (endpoint, cursor) => ipcRenderer.invoke('souls:community-owned', endpoint, cursor),
  uploadCommunityBuild: (endpoint, build, deleteToken) => ipcRenderer.invoke('souls:community-upload', endpoint, build, deleteToken),
  deleteCommunityBuild: (endpoint, id, deleteToken) => ipcRenderer.invoke('souls:community-delete', endpoint, id, deleteToken),
  listHeroInstances: () => ipcRenderer.invoke('heroes:list-instances'),
  loadHeroOwnership: (instanceId) => ipcRenderer.invoke('heroes:load', instanceId),
  loadHeroBasePanel: (request) => ipcRenderer.invoke('heroes:base-panel', request),
  detectHeroOwnership: (instanceId) => ipcRenderer.invoke('heroes:detect', instanceId),
  cancelHeroDetection: (instanceId) => ipcRenderer.invoke('heroes:cancel', instanceId),
  onHeroDetectionProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: import('../shared/hero-ownership').HeroOwnershipProgress) => listener(value);
    ipcRenderer.on('heroes:progress', handler);
    return () => ipcRenderer.removeListener('heroes:progress', handler);
  },
  fetchSouls: (instanceId) => ipcRenderer.invoke('souls:fetch', instanceId),
  loadSouls: (instanceId) => ipcRenderer.invoke('souls:load', instanceId),
  cancelSoulFetch: (instanceId) => ipcRenderer.invoke('souls:cancel', instanceId),
  onSoulFetchProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: import('../shared/souls').SoulFetchProgress) => listener(value);
    ipcRenderer.on('souls:progress', handler);
    return () => ipcRenderer.removeListener('souls:progress', handler);
  },
  listAssets: () => ipcRenderer.invoke('project:list-assets'),
  listAssetFolders: () => ipcRenderer.invoke('project:list-asset-folders'),
  createAssetFolder: (parentPath, name) => ipcRenderer.invoke('project:create-asset-folder', parentPath, name),
  moveAsset: (sourcePath, targetFolder) => ipcRenderer.invoke('project:move-asset', sourcePath, targetFolder),
  moveAssetFolder: (sourcePath, targetFolder) => ipcRenderer.invoke('project:move-asset-folder', sourcePath, targetFolder),
  renameAsset: (sourcePath, newName) => ipcRenderer.invoke('project:rename-asset', sourcePath, newName),
  trashAsset: (targetPath) => ipcRenderer.invoke('project:trash-asset', targetPath),
  readAssetData: (paths) => ipcRenderer.invoke('project:read-asset-data', paths),
  saveTemplate: (request: SaveTemplateRequest) => ipcRenderer.invoke('project:save-template', request),
  saveCanvas: request => ipcRenderer.invoke('project:save-image', request),
  copyImageToClipboard: (dataUrl) => ipcRenderer.invoke('project:copy-image', dataUrl),
  captureRoi: (request: RoiCaptureRequest) => ipcRenderer.invoke('runtime:capture-roi', request),
  tapStep: (instanceId, x, y) => ipcRenderer.invoke('scripts:tap-step', instanceId, x, y),
  checkTemplate: (request: TemplateCheckRequest) => ipcRenderer.invoke('runtime:check-template', request),
  openVisionTest: (instanceId: string) => ipcRenderer.invoke('tools:open-vision-test', instanceId),
  openLiveView: (instanceId: string, yoloMode = false) => ipcRenderer.invoke('tools:open-live-view', instanceId, yoloMode),
  liveViewWatch: (watching: boolean) => ipcRenderer.invoke('live-view:watch', watching),
  liveViewSetInterval: (intervalMs: number) => ipcRenderer.invoke('live-view:set-interval', intervalMs),
  liveViewPoll: (confidence?: number) => ipcRenderer.invoke('live-view:poll', confidence),
  liveViewChooseYoloModel: () => ipcRenderer.invoke('live-view:choose-yolo-model'),
  openReadme: () => ipcRenderer.invoke('help:open-readme'),
  visionStart: () => ipcRenderer.invoke('vision:start'),
  visionCommand: (command: VisionCommand) => ipcRenderer.invoke('vision:command', command),
  visionStop: () => ipcRenderer.invoke('vision:stop'),
  onRuntimeOutput: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, value: RuntimeOutputEvent): void => listener(value);
    ipcRenderer.on('runtime:output', wrapped);
    return () => ipcRenderer.removeListener('runtime:output', wrapped);
  },
  onRuntimeState: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, value: RuntimeStateEvent): void => listener(value);
    ipcRenderer.on('runtime:state', wrapped);
    return () => ipcRenderer.removeListener('runtime:state', wrapped);
  },
  onRuntimeLogClear: (listener) => {
    const wrapped = (): void => listener();
    ipcRenderer.on('runtime:log-clear', wrapped);
    return () => ipcRenderer.removeListener('runtime:log-clear', wrapped);
  },
  onRunEvent: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, value: Record<string, unknown>): void => listener(value);
    ipcRenderer.on('runtime:run-event', wrapped);
    return () => ipcRenderer.removeListener('runtime:run-event', wrapped);
  },
  onVisionEvent: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, value: VisionStreamEvent): void => listener(value);
    ipcRenderer.on('vision:event', wrapped);
    return () => ipcRenderer.removeListener('vision:event', wrapped);
  },
  onWindowMaximized: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, maximized: boolean): void => listener(maximized);
    ipcRenderer.on('window:maximized', wrapped);
    return () => ipcRenderer.removeListener('window:maximized', wrapped);
  },
};

contextBridge.exposeInMainWorld('onmyoji', api);
