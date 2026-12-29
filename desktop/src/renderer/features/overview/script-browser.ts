import { isHelperModule, newScriptName } from '../../../shared/scriptNames';
import { ChevronDown, ChevronRight, Copy, createElement, Download, Upload, FileCode2, FilePlus2, Folder, FolderOpen, FolderPlus, Image, Layers, Blocks, Pencil, RefreshCw, Search, Trash2 } from 'lucide';
import type { AssetImage, LocalScript, MoveContentResult, StudioApi } from '../../../shared/contracts';
import { scriptIcon } from './script-icons';
import { createAssetOperations } from './asset-operations';
import './script-tree.css';

type MenuOwner = {
  menu: HTMLElement;
  trigger: HTMLElement | null;
  dispose(): void;
};

export type MenuEntry = {
  label: string;
  icon: typeof Pencil;
  shortcut?: string;
  separatorBefore?: boolean;
  disabled?: boolean;
  action(): void;
};

type FilterKind = 'all' | 'scripts' | 'modules' | 'assets';

type FolderNode = {
  name: string;
  path: string;
  count: number;
  children: FolderNode[];
};

type TreeEditState = {
  mode: 'create' | 'rename';
  target: string;
};

const SCRIPT_MIME = 'application/x-onmyoji-script';
const SCRIPT_FOLDER_MIME = 'application/x-onmyoji-script-folder';
const ASSET_MIME = 'application/x-onmyoji-asset';
const ASSET_FOLDER_MIME = 'application/x-onmyoji-asset-folder';

function isInFolder(itemPath: string, folder: string): boolean {
  return itemPath.startsWith(`${folder}/`);
}

function isScriptPath(treePath: string): boolean {
  return treePath === 'scripts' || treePath.startsWith('scripts/');
}

function isAssetPath(treePath: string): boolean {
  return treePath === 'assets' || treePath.startsWith('assets/');
}

function splitRelative(relPath: string): { folder: string; base: string } {
  const index = relPath.lastIndexOf('/');
  if (index === -1) return { folder: '', base: relPath };
  return { folder: relPath.slice(0, index), base: relPath.slice(index + 1) };
}

function splitExt(filename: string): { stem: string; ext: string } {
  const index = filename.lastIndexOf('.');
  if (index <= 0) return { stem: filename, ext: '' };
  return { stem: filename.slice(0, index), ext: filename.slice(index) };
}

function toScriptFolder(treePath: string): string {
  return treePath.startsWith('scripts/') ? treePath.slice('scripts/'.length) : '';
}

export function buildFolderTree(rootPath: string, itemPaths: string[], extraFolders: string[] = []): FolderNode {
  const counts = new Map<string, number>();
  const childrenMap = new Map<string, Set<string>>();
  const ensure = (folderPath: string) => {
    if (!childrenMap.has(folderPath)) childrenMap.set(folderPath, new Set());
    if (!counts.has(folderPath)) counts.set(folderPath, 0);
  };
  ensure(rootPath);

  const registerFolder = (folderPath: string) => {
    if (!folderPath || (folderPath !== rootPath && !isInFolder(folderPath, rootPath))) return;
    const parts = folderPath.split('/');
    let current = '';
    for (const part of parts) {
      const next = current ? `${current}/${part}` : part;
      ensure(next);
      if (current && (current === rootPath || isInFolder(current, rootPath))) {
        childrenMap.get(current)!.add(next);
      }
      current = next;
    }
  };

  for (const folder of extraFolders) registerFolder(folder);

  for (const itemPath of itemPaths) {
    if (!isInFolder(itemPath, rootPath)) continue;
    const parts = itemPath.split('/').slice(0, -1);
    let current = '';
    for (const part of parts) {
      const next = current ? `${current}/${part}` : part;
      ensure(next);
      if (current && (current === rootPath || isInFolder(current, rootPath))) {
        childrenMap.get(current)!.add(next);
      }
      counts.set(next, (counts.get(next) ?? 0) + 1);
      current = next;
    }
  }

  const toNode = (folderPath: string): FolderNode => {
    const kids = [...(childrenMap.get(folderPath) ?? [])]
      .sort((a, b) => a.localeCompare(b, 'zh-CN'))
      .map(toNode);
    const segments = folderPath.split('/');
    return {
      name: segments[segments.length - 1],
      path: folderPath,
      count: counts.get(folderPath) ?? 0,
      children: kids,
    };
  };
  return toNode(rootPath);
}

function findFolderNode(node: FolderNode, targetPath: string): FolderNode | undefined {
  if (node.path === targetPath) return node;
  for (const child of node.children) {
    const hit = findFolderNode(child, targetPath);
    if (hit) return hit;
  }
  return undefined;
}

export function scriptContextMenu(panel: HTMLElement, editor = false) {
  const doc = panel.ownerDocument;
  let contextMenu: MenuOwner | null = null;
  function closeContextMenu(restoreFocus = false) {
    if (!contextMenu) return;
    const { menu, trigger, dispose } = contextMenu;
    contextMenu = null;
    dispose();
    menu.remove();
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  function showContextMenu(x: number, y: number, label: string, entries: MenuEntry[], trigger: HTMLElement | null) {
    if (!entries.length) return;
    closeContextMenu();
    if (!panel.isConnected || panel.closest('[hidden],[inert]')) return;
    const menu = doc.createElement('div');
    menu.className = 'content-context-menu script-browser-context-menu';
    if (editor) {
      // The floating editor itself lives in the top layer, above ordinary body children.
      menu.classList.add('py-editor-menu');
      menu.popover = 'manual';
    }
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);

    const items: HTMLButtonElement[] = [];
    for (const def of entries) {
      if (def.separatorBefore) menu.append(doc.createElement('hr'));
      const entry = doc.createElement('button');
      entry.type = 'button';
      entry.disabled = !!def.disabled;
      entry.setAttribute('role', 'menuitem');
      entry.append(createElement(def.icon, { width: '13', height: '13', 'aria-hidden': 'true' }), doc.createTextNode(def.label));
      if (def.shortcut) {
        const key = doc.createElement('kbd');
        key.textContent = def.shortcut;
        entry.append(key);
      }
      entry.onclick = () => {
        closeContextMenu();
        def.action();
      };
      menu.append(entry);
      if (!entry.disabled) items.push(entry);
    }

    doc.body.append(menu);
    if (editor) menu.showPopover();
    const rect = menu.getBoundingClientRect();
    const viewport = doc.documentElement;
    menu.style.left = `${Math.max(6, Math.min(x, viewport.clientWidth - rect.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, viewport.clientHeight - rect.height - 6))}px`;

    const onPointerDown = (event: Event) => {
      if (!menu.contains(event.target as Node)) closeContextMenu();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!menu.contains(event.target as Node)) closeContextMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeContextMenu(true);
        return;
      }
      if (event.key === 'Tab') {
        closeContextMenu(true);
        return;
      }
      const index = items.indexOf(doc.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(index + 1) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[(index - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    const onViewportChange = (event: Event) => {
      if (event.target !== menu) closeContextMenu();
    };
    const visibilityObserver = new MutationObserver(() => {
      if (!panel.isConnected || panel.closest('[hidden],[inert]')) closeContextMenu();
    });
    for (let parent: HTMLElement | null = panel; parent; parent = parent.parentElement) {
      visibilityObserver.observe(parent, { attributes: true, attributeFilter: ['hidden', 'inert'] });
    }
    const popup = panel.closest('[popover]');
    popup?.addEventListener('beforetoggle', onViewportChange);

    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('focusin', onFocusIn, true);
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('scroll', onViewportChange, true);
    doc.defaultView?.addEventListener('resize', onViewportChange);
    doc.defaultView?.addEventListener('blur', onViewportChange);

    contextMenu = {
      menu,
      trigger,
      dispose() {
        visibilityObserver.disconnect();
        popup?.removeEventListener('beforetoggle', onViewportChange);
        doc.removeEventListener('pointerdown', onPointerDown, true);
        doc.removeEventListener('focusin', onFocusIn, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        doc.removeEventListener('scroll', onViewportChange, true);
        doc.defaultView?.removeEventListener('resize', onViewportChange);
        doc.defaultView?.removeEventListener('blur', onViewportChange);
      },
    };
    items[0]?.focus({ preventScroll: true });
  }

  return { showContextMenu, closeContextMenu };
}

export type ScriptActions = {
  open(name: string): void;
  create(folder?: string, helper?: boolean): void;
  refresh(): void;
  change(item: LocalScript, next: string | null): void;
  createFolder?(folder: string): void;
  renameFolder?(folder: string, next: string): void;
  trashFolder?(folder: string): void;
  onAssetRedirect?(result: MoveContentResult): void;
};

export function mountScriptBrowser(panel: HTMLElement, api: StudioApi, actions: ScriptActions) {
  const doc = panel.ownerDocument;
  panel.innerHTML = `
    <section class="script-browser" aria-label="内容浏览器">
      <div class="script-browser-body">
        <aside class="script-browser-tree-pane" aria-label="文件树">
          <div class="script-browser-pane-header"><span>文件树</span><button type="button" class="script-browser-pane-action" title="新建文件夹" aria-label="新建文件夹"></button></div>
          <div class="script-browser-tree" role="tree" aria-label="目录结构"></div>
        </aside>
        <aside class="script-browser-filter-pane" aria-label="分类标签">
          <div class="script-browser-pane-header">分类标签</div>
          <nav class="script-browser-filters" role="tablist" aria-orientation="vertical" aria-label="内容分类">
            <button type="button" role="tab" data-filter="all" aria-selected="true"><span class="script-browser-filter-label">全部</span><em class="script-browser-filter-count"></em></button>
            <button type="button" role="tab" data-filter="scripts" aria-selected="false"><span class="script-browser-filter-label">任务脚本</span><em class="script-browser-filter-count"></em></button>
            <button type="button" role="tab" data-filter="modules" aria-selected="false"><span class="script-browser-filter-label">功能模块</span><em class="script-browser-filter-count"></em></button>
            <button type="button" role="tab" data-filter="assets" aria-selected="false"><span class="script-browser-filter-label">模板图片</span><em class="script-browser-filter-count"></em></button>
          </nav>
        </aside>
        <div class="script-browser-main">
          <header class="script-browser-toolbar">
            <nav class="script-browser-breadcrumb" aria-label="当前目录"></nav>
            <label class="script-browser-search"><input type="search" placeholder="搜索脚本" aria-label="搜索内容"></label>
            <div class="script-browser-actions"><button type="button">＋ 新建</button><button type="button" title="从 .afpack 还原脚本、模块和素材">导入</button><button type="button">刷新</button></div>
          </header>
          <div class="script-browser-list" data-view="scripts"></div>
        </div>
      </div>
      <footer class="script-browser-footer" role="status"></footer>
    </section>`;

  const browser = panel.querySelector<HTMLElement>('.script-browser')!;
  for (const pane of panel.querySelectorAll<HTMLElement>('.script-browser-body > aside')) {
    const divider = doc.createElement('div');
    divider.className = 'script-browser-divider';
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    divider.setAttribute('aria-label', '调整' + pane.getAttribute('aria-label') + '宽度');
    pane.after(divider);
    let offset = 0;
    divider.onpointerdown = event => {
      if (event.button || !event.isPrimary) return;
      event.preventDefault();
      offset = event.clientX - pane.getBoundingClientRect().width;
      divider.setPointerCapture(event.pointerId);
    };
    divider.onpointermove = event => {
      if (!divider.hasPointerCapture(event.pointerId)) return;
      pane.style.setProperty('--pane-width', Math.max(0, event.clientX - offset) + 'px');
    };
    divider.ondblclick = () => pane.style.removeProperty('--pane-width');
  }
  const tree = panel.querySelector<HTMLElement>('.script-browser-tree')!;
  const treeAddFolder = panel.querySelector<HTMLButtonElement>('.script-browser-pane-action')!;
  treeAddFolder.append(createElement(FolderPlus, { width: '13', height: '13', 'aria-hidden': 'true' }));
  const filterButtons = [...panel.querySelectorAll<HTMLButtonElement>('.script-browser-filters button')];
  const filterIcons = { all: Layers, scripts: FileCode2, modules: Blocks, assets: Image };
  for (const button of filterButtons) {
    const kind = button.dataset.filter as FilterKind;
    button.prepend(createElement(filterIcons[kind], { width: '13', height: '13', 'aria-hidden': 'true' }));
    button.onclick = () => selectFilter(kind);
  }
  const filterCounts = filterButtons.map(button => button.querySelector<HTMLElement>('.script-browser-filter-count')!);
  const breadcrumb = panel.querySelector<HTMLElement>('.script-browser-breadcrumb')!;
  const searchWrap = panel.querySelector<HTMLLabelElement>('.script-browser-search')!;
  searchWrap.prepend(createElement(Search, { width: '13', height: '13', 'aria-hidden': 'true' }));
  const search = panel.querySelector('input')!;
  const list = panel.querySelector<HTMLElement>('.script-browser-list')!;
  const footer = panel.querySelector<HTMLElement>('footer')!;
  footer.hidden = Boolean(panel.ownerDocument.querySelector('#studio-content-status'));
  const [create, importPack, refresh] = panel.querySelectorAll<HTMLButtonElement>('.script-browser-actions button');

  let scripts: LocalScript[] = [];
  let scriptFolders: string[] = [];
  let assets: AssetImage[] = [];
  let assetFolders: string[] = [];
  let assetsLoaded = false;
  let editing = false;
  let selectedFolder = 'scripts';
  let selectedKey = '';
  const filterKey = 'onmyoji-studio.browser-filter';
  const savedFilter = api.readLayout(filterKey);
  let filter: FilterKind = savedFilter === 'scripts' || savedFilter === 'assets' || savedFilter === 'modules' ? savedFilter : 'all';
  if (filter === 'assets') selectedFolder = 'assets';
  let active = '';
  let statusNotice = '';
  const { showContextMenu, closeContextMenu } = scriptContextMenu(panel);
  let treeEdit: TreeEditState | null = null;
  let draggingScript: LocalScript | null = null;
  let draggingFolder: string | null = null;
  let draggingAsset: AssetImage | null = null;
  let draggingAssetFolder: string | null = null;
  let scriptTreeRoot: FolderNode = { name: 'scripts', path: 'scripts', count: 0, children: [] };
  let assetTreeRoot: FolderNode = { name: 'assets', path: 'assets', count: 0, children: [] };
  const expanded = new Set<string>(['', 'scripts', 'assets']);
  const files = new Map<string, Array<LocalScript | AssetImage>>();
  let compact = false;

  const canCreateFolderIn = (treePath: string) => {
    if (!treePath) return false;
    return isAssetPath(treePath) ? typeof api.createAssetFolder === 'function' : Boolean(actions.createFolder);
  };

  function setFooter(message: string) {
    const external = panel.ownerDocument.querySelector<HTMLElement>('#studio-content-status');
    footer.hidden = Boolean(external);
    if (external) {
      external.textContent = message;
      external.title = message;
      footer.textContent = '';
    } else {
      footer.textContent = message;
    }
  }

  function showStatus(message: string) {
    statusNotice = message;
    setFooter(message);
  }

  function reportError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    showStatus(message);
  }

  async function migrate(name?: string) {
    try {
      const notice = await api.migrateScript(name);
      if (!notice) return;
      if (!name) {
        actions.refresh();
        await loadAssets();
      }
      showStatus(notice);
    } catch (error) { reportError(error); }
  }

  async function copyPath(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showStatus(`已复制路径：${value}`);
    } catch {
      const textarea = doc.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      doc.body.append(textarea);
      textarea.select();
      const ok = doc.execCommand('copy');
      textarea.remove();
      showStatus(ok ? `已复制路径：${value}` : `复制失败：${value}`);
    }
  }

  const { loadAssets, runAssetOp, handleAssetRedirectResult } = createAssetOperations(api, {
    loaded(nextAssets, nextFolders, notice) {
      assets = nextAssets;
      assetFolders = nextFolders;
      assetsLoaded = true;
      statusNotice = notice;
      render();
    },
    onAssetRedirect: result => actions.onAssetRedirect?.(result),
    setFooter,
    reportError,
  });

  function selectCard(key: string, target: HTMLElement) {
    selectedKey = key;
    for (const el of browser.querySelectorAll<HTMLElement>('.selected')) {
      el.classList.remove('selected');
      el.setAttribute('aria-pressed', 'false');
      el.querySelector('.script-browser-item')?.setAttribute('aria-pressed', 'false');
    }
    target.classList.add('selected');
    const pressTarget = target.matches('button') ? target : target.querySelector('.script-browser-item');
    pressTarget?.setAttribute('aria-pressed', 'true');
  }

  function startRenameScript(row: HTMLElement, item: LocalScript, displayName: string) {
    closeContextMenu();
    row.classList.add('editing');
    const { folder } = splitRelative(item.name);
    const form = doc.createElement('form');
    form.className = 'script-browser-rename';
    form.innerHTML = '<input required aria-label="新脚本名"><div class="script-browser-rename-actions"><button type="submit">确定</button><button type="button">取消</button></div>';
    const input = form.querySelector('input')!;
    input.value = displayName;
    form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = render;
    form.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        render();
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      const helper = isHelperModule(item.name);
      const raw = input.value.trim().replace(/\\/g, '/').replace(/\.py$/i, '');
      if (!raw) return;
      const candidate = raw.includes('/') ? raw : (folder ? `${folder}/${raw}` : raw);
      let next: string;
      try {
        next = newScriptName(candidate, helper);
      } catch (error) {
        reportError(error);
        input.focus();
        input.select();
        return;
      }
      if (next === item.name) return render();
      actions.change(item, next);
    };
    row.replaceChildren(form);
    input.focus();
    input.select();
  }

  function startRenameAsset(card: HTMLElement, item: AssetImage) {
    closeContextMenu();
    const { base } = splitRelative(item.path);
    const { stem, ext } = splitExt(base);
    card.classList.add('editing');
    card.draggable = false;
    const form = doc.createElement('form');
    form.className = 'script-browser-rename';
    form.innerHTML = '<input required aria-label="新图片名"><div class="script-browser-rename-actions"><button type="submit">确定</button><button type="button">取消</button></div>';
    const input = form.querySelector('input')!;
    input.value = stem;
    form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = render;
    form.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        render();
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      const raw = input.value.trim();
      if (!raw) return render();
      const nextName = ext && raw.toLowerCase().endsWith(ext.toLowerCase()) ? raw : `${raw}${ext}`;
      if (nextName === base) return render();
      void runAssetOp(async () => {
        const result = await api.renameAsset(item.path, nextName);
        selectedKey = `asset:${result.targetPath}`;
        return handleAssetRedirectResult(result, `已重命名 ${base} → ${nextName}`);
      });
    };
    card.replaceChildren(form);
    input.focus();
    input.select();
  }

  function startFolderCreate(parentTreePath: string) {
    if (!canCreateFolderIn(parentTreePath)) return;
    if (compact) search.value = '';
    expandPath(parentTreePath);
    treeEdit = { mode: 'create', target: parentTreePath };
    render();
  }

  function startFolderRename(treePath: string) {
    if (!treePath || treePath === 'scripts' || treePath === 'assets') return;
    if (isScriptPath(treePath) && !actions.renameFolder) return;
    treeEdit = { mode: 'rename', target: treePath };
    renderTree();
  }

  function updateSearchPlaceholder() {
    if (compact) {
      search.placeholder = '搜索文件';
    } else if (filter === 'assets' || (filter === 'all' && isAssetPath(selectedFolder))) {
      search.placeholder = '搜索模板图片';
    } else if (filter === 'modules') {
      search.placeholder = '搜索功能模块';
    } else if (filter === 'scripts' || isScriptPath(selectedFolder)) {
      search.placeholder = '搜索脚本';
    } else {
      search.placeholder = '搜索内容';
    }
  }

  function selectFolder(folderPath: string) {
    selectedFolder = folderPath;
    selectedKey = '';
    statusNotice = '';
    if (isScriptPath(folderPath) && filter === 'assets') filter = 'all';
    if (isAssetPath(folderPath) && (filter === 'scripts' || filter === 'modules')) filter = 'all';
    api.writeLayout(filterKey, filter);
    if (isAssetPath(folderPath) && !assetsLoaded) void loadAssets();
    updateSearchPlaceholder();
    render();
  }

  function selectFilter(next: FilterKind) {
    filter = next;
    api.writeLayout(filterKey, filter);
    selectedKey = '';
    statusNotice = '';
    if (next === 'assets' && isScriptPath(selectedFolder)) {
      selectedFolder = 'assets';
      if (!assetsLoaded) void loadAssets();
    } else if ((next === 'scripts' || next === 'modules') && isAssetPath(selectedFolder)) {
      selectedFolder = 'scripts';
    }
    updateSearchPlaceholder();
    render();
  }

  function renderTreeInput(depth: number, initial: string, ariaLabel: string, onCommit: (value: string) => void) {
    const form = doc.createElement('form');
    form.className = 'script-browser-tree-input';
    form.style.paddingLeft = `${24 + depth * 14}px`;
    const input = doc.createElement('input');
    input.type = 'text';
    input.required = true;
    input.value = initial;
    input.placeholder = '文件夹名';
    input.setAttribute('aria-label', ariaLabel);
    form.append(input);
    let done = false;
    const cancel = () => {
      if (done) return;
      done = true;
      treeEdit = null;
      renderTree();
    };
    const commit = () => {
      if (done) return;
      const value = input.value.trim();
      if (!value) return cancel();
      done = true;
      treeEdit = null;
      onCommit(value);
    };
    form.onsubmit = event => {
      event.preventDefault();
      commit();
    };
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    input.onblur = commit;
    tree.append(form);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  }

  function clearDropTargets() {
    for (const el of panel.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
  }

  function clearDraggingState() {
    draggingScript = null;
    draggingFolder = null;
    draggingAsset = null;
    draggingAssetFolder = null;
    clearDropTargets();
  }

  function isValidDrop(treePath: string, dataTransfer: DataTransfer | null): boolean {
    const types = dataTransfer?.types;
    if (isScriptPath(treePath)) {
      if (draggingScript) return true;
      if (draggingFolder) {
        const dest = toScriptFolder(treePath);
        return dest !== draggingFolder && !dest.startsWith(`${draggingFolder}/`);
      }
      return Boolean(types && (types.includes(SCRIPT_MIME) || types.includes(SCRIPT_FOLDER_MIME)));
    }
    if (isAssetPath(treePath)) {
      if (draggingAsset) return true;
      if (draggingAssetFolder) {
        return treePath !== draggingAssetFolder && !treePath.startsWith(`${draggingAssetFolder}/`);
      }
      return Boolean(types && (types.includes(ASSET_MIME) || types.includes(ASSET_FOLDER_MIME)));
    }
    return false;
  }

  function attachFolderDrop(target: HTMLElement, treePath: string) {
    if (!isScriptPath(treePath) && !isAssetPath(treePath)) return;
    target.addEventListener('dragover', event => {
      if (!isValidDrop(treePath, event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      target.classList.add('drop-target');
    });
    target.addEventListener('dragleave', event => {
      event.stopPropagation();
      const related = event.relatedTarget;
      if (!(related instanceof Node) || !target.contains(related)) {
        target.classList.remove('drop-target');
      }
    });
    target.addEventListener('drop', event => {
      event.stopPropagation();
      target.classList.remove('drop-target');
      if (!isValidDrop(treePath, event.dataTransfer)) return;
      event.preventDefault();

      if (isScriptPath(treePath)) {
        const destFolder = toScriptFolder(treePath);
        const scriptName = draggingScript?.name || event.dataTransfer?.getData(SCRIPT_MIME) || '';
        const scriptItem = draggingScript || scripts.find(entry => entry.name === scriptName) || null;
        const folderSource = draggingFolder || event.dataTransfer?.getData(SCRIPT_FOLDER_MIME) || '';
        clearDraggingState();

        if (scriptItem) {
          const { base } = splitRelative(scriptItem.name);
          const next = destFolder ? `${destFolder}/${base}` : base;
          if (next === scriptItem.name) return;
          expanded.add(treePath);
          actions.change(scriptItem, next);
          return;
        }

        if (folderSource && actions.renameFolder) {
          if (destFolder === folderSource || destFolder.startsWith(`${folderSource}/`)) return;
          const { base } = splitRelative(folderSource);
          const next = destFolder ? `${destFolder}/${base}` : base;
          if (next === folderSource) return;
          expanded.add(treePath);
          const oldTreePath = `scripts/${folderSource}`;
          const newTreePath = `scripts/${next}`;
          if (selectedFolder === oldTreePath) selectedFolder = newTreePath;
          else if (selectedFolder.startsWith(`${oldTreePath}/`)) {
            selectedFolder = newTreePath + selectedFolder.slice(oldTreePath.length);
          }
          actions.renameFolder(folderSource, next);
        }
        return;
      }

      const assetPath = draggingAsset?.path || event.dataTransfer?.getData(ASSET_MIME) || '';
      const assetItem = draggingAsset || assets.find(entry => entry.path === assetPath) || null;
      const assetFolderSource = draggingAssetFolder || event.dataTransfer?.getData(ASSET_FOLDER_MIME) || '';
      clearDraggingState();

      if (assetItem) {
        const { folder, base } = splitRelative(assetItem.path);
        if (folder === treePath) return;
        expanded.add(treePath);
        void runAssetOp(async () => {
          const result = await api.moveAsset(assetItem.path, treePath);
          selectedKey = `asset:${result.targetPath}`;
          return handleAssetRedirectResult(result, `已移动 ${base} → ${treePath}/`);
        });
        return;
      }

      if (assetFolderSource) {
        if (treePath === assetFolderSource || treePath.startsWith(`${assetFolderSource}/`)) return;
        const { folder, base } = splitRelative(assetFolderSource);
        if (folder === treePath) return;
        expanded.add(treePath);
        void runAssetOp(async () => {
          const result = await api.moveAssetFolder(assetFolderSource, treePath);
          if (selectedFolder === assetFolderSource) selectedFolder = result.targetPath;
          else if (selectedFolder.startsWith(`${assetFolderSource}/`)) {
            selectedFolder = result.targetPath + selectedFolder.slice(assetFolderSource.length);
          }
          return handleAssetRedirectResult(result, `已移动文件夹 ${base} → ${treePath}/`);
        });
      }
    });
  }

  function folderMenuEntries(node: FolderNode, enterFolder: () => void, includeOpen: boolean): MenuEntry[] {
    const entries: MenuEntry[] = [];
    if (includeOpen) entries.push({ label: '打开', icon: FolderOpen, action: enterFolder });
    if (canCreateFolderIn(node.path)) {
      entries.push({ label: '新建文件夹', icon: FolderPlus, action: () => startFolderCreate(node.path) });
    }
    if (isScriptPath(node.path) && node.path !== 'scripts') {
      const relFolder = toScriptFolder(node.path);
      if (actions.renameFolder) entries.push({ label: '重命名', icon: Pencil, action: () => startFolderRename(node.path) });
      if (actions.trashFolder) {
        entries.push({
          label: '删除',
          icon: Trash2,
          action: () => {
            if (selectedFolder === node.path || selectedFolder.startsWith(`${node.path}/`)) selectedFolder = 'scripts';
            actions.trashFolder?.(relFolder);
          },
        });
      }
    } else if (isAssetPath(node.path) && node.path !== 'assets') {
      entries.push({ label: '重命名', icon: Pencil, action: () => startFolderRename(node.path) });
      entries.push({
        label: '删除',
        icon: Trash2,
        action: () => {
          void runAssetOp(async () => {
            await api.trashAsset(node.path);
            if (selectedFolder === node.path || selectedFolder.startsWith(`${node.path}/`)) selectedFolder = 'assets';
            return `已删除文件夹 ${node.name}`;
          });
        },
      });
    }
    if (node.path) {
      entries.push({ label: '复制路径', icon: Copy, action: () => void copyPath(node.path) });
    }
    return entries;
  }

  function bindFolderDrag(el: HTMLButtonElement, container: HTMLElement, node: FolderNode) {
    if (!node.path || node.path === 'scripts' || node.path === 'assets') return;
    el.draggable = true;
    el.addEventListener('dragstart', event => {
      if (isScriptPath(node.path)) {
        const relFolder = toScriptFolder(node.path);
        draggingFolder = relFolder;
        draggingScript = null;
        draggingAsset = null;
        draggingAssetFolder = null;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(SCRIPT_FOLDER_MIME, relFolder);
          event.dataTransfer.setData('text/plain', node.path);
        }
      } else {
        draggingAssetFolder = node.path;
        draggingAsset = null;
        draggingScript = null;
        draggingFolder = null;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(ASSET_FOLDER_MIME, node.path);
          event.dataTransfer.setData('text/plain', node.path);
        }
      }
      container.classList.add('dragging');
    });
    el.addEventListener('dragend', () => {
      container.classList.remove('dragging');
      clearDraggingState();
    });
  }

  function expandPath(path: string) {
    expanded.add('');
    while (path) {
      expanded.add(path);
      path = splitRelative(path).folder;
    }
  }

  function renderTreeNode(node: FolderNode, depth: number) {
    const entries = files.get(node.path);
    const hasKids = node.children.length > 0 || !!entries || (treeEdit?.mode === 'create' && treeEdit.target === node.path);
    const isExpanded = expanded.has(node.path);
    const isSelected = selectedFolder === node.path;

    if (treeEdit?.mode === 'rename' && treeEdit.target === node.path) {
      renderTreeInput(depth, node.name, '新文件夹名', value => {
        if (isScriptPath(node.path)) {
          const current = toScriptFolder(node.path);
          const { folder } = splitRelative(current);
          const next = folder ? `${folder}/${value}` : value;
          if (next === current) return renderTree();
          if (selectedFolder === node.path) selectedFolder = `scripts/${next}`;
          else if (selectedFolder.startsWith(`${node.path}/`)) {
            selectedFolder = `scripts/${next}${selectedFolder.slice(node.path.length)}`;
          }
          actions.renameFolder?.(current, next);
        } else {
          if (value === node.name) return renderTree();
          void runAssetOp(async () => {
            const result = await api.renameAsset(node.path, value);
            if (selectedFolder === node.path) selectedFolder = result.targetPath;
            else if (selectedFolder.startsWith(`${node.path}/`)) {
              selectedFolder = result.targetPath + selectedFolder.slice(node.path.length);
            }
            return handleAssetRedirectResult(result, `已重命名文件夹 ${node.name} → ${value}`);
          });
        }
      });
      if (node.children.length > 0 && isExpanded) {
        for (const child of node.children) renderTreeNode(child, depth + 1);
      }
      return;
    }

    const item = doc.createElement('div');
    item.className = 'script-browser-tree-row';
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(depth + 1));
    item.setAttribute('aria-selected', String(isSelected));
    if (hasKids) item.setAttribute('aria-expanded', String(isExpanded));
    item.style.paddingLeft = `${6 + depth * 14}px`;
    item.title = node.path || '项目根目录';

    const chevron = doc.createElement(hasKids ? 'button' : 'span');
    chevron.className = 'script-browser-tree-chevron';
    if (hasKids) {
      (chevron as HTMLButtonElement).type = 'button';
      chevron.setAttribute('aria-label', isExpanded ? `折叠 ${node.name}` : `展开 ${node.name}`);
      chevron.append(createElement(isExpanded ? ChevronDown : ChevronRight, { width: '12', height: '12', 'aria-hidden': 'true' }));
      chevron.onclick = event => {
        event.stopPropagation();
        if (expanded.has(node.path)) expanded.delete(node.path);
        else expanded.add(node.path);
        renderTree();
      };
    }

    const pick = doc.createElement('button');
    pick.type = 'button';
    pick.className = 'script-browser-tree-pick';
    bindFolderDrag(pick, item, node);
    const icon = createElement(isSelected || (node.children.length > 0 && isExpanded) ? FolderOpen : Folder, { width: '14', height: '14', 'aria-hidden': 'true' });
    const label = doc.createElement('span');
    label.className = 'script-browser-tree-label';
    label.textContent = node.name;
    const count = doc.createElement('em');
    count.className = 'script-browser-tree-count';
    count.textContent = (node.path === 'assets' && !assetsLoaded) ? '' : String(node.count);

    pick.append(icon, label, count);
    pick.onclick = () => {
      if (compact && hasKids) {
        if (isExpanded) expanded.delete(node.path);
        else expanded.add(node.path);
      }
      selectFolder(node.path);
    };
    item.append(chevron, pick);
    attachFolderDrop(item, node.path);

    item.oncontextmenu = event => {
      event.preventDefault();
      event.stopPropagation();
      const entries = folderMenuEntries(node, () => selectFolder(node.path), false);
      const rect = item.getBoundingClientRect();
      showContextMenu(event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + rect.height / 2, `${node.name}操作`, entries, pick);
    };

    tree.append(item);

    if (treeEdit?.mode === 'create' && treeEdit.target === node.path) {
      renderTreeInput(depth + 1, '', '新文件夹名', value => {
        expanded.add(node.path);
        if (isScriptPath(node.path)) {
          const parentRel = toScriptFolder(node.path);
          const next = parentRel ? `${parentRel}/${value}` : value;
          actions.createFolder?.(next);
        } else {
          void runAssetOp(async () => {
            await api.createAssetFolder(node.path, value);
            return `已创建文件夹 ${node.path}/${value}`;
          });
        }
      });
    }

    if (!isExpanded) return;
    for (const child of node.children) renderTreeNode(child, depth + 1);
    const appendRow = (row: HTMLElement) => {
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(depth + 2));
      row.style.setProperty('--tree-indent', `${27 + depth * 15}px`);
      tree.append(row);
    };
    if (entries && isScriptPath(node.path)) {
      scriptGroups(tree, entries.filter((f): f is LocalScript => !('uri' in f)), 27 + depth * 15,
        file => appendRow(scriptRow(file, false)));
    } else {
      for (const file of entries ?? []) {
        if ('uri' in file) appendRow(assetRow(file, splitRelative(file.path).base));
      }
    }
  }

  function scriptGroups(parent: HTMLElement, items: LocalScript[], indent: number, append: (item: LocalScript) => void) {
    for (const helper of [false, true]) {
      const group = items.filter(item => isHelperModule(item.name) === helper);
      if (!group.length) continue;
      const heading = doc.createElement('div');
      heading.className = 'script-file-category';
      heading.style.paddingLeft = indent + 'px';
      heading.textContent = helper ? '功能模块' : '任务脚本';
      heading.title = helper ? '供任务导入，可编辑，不能单独运行' : '可在运行任务中选择';
      const count = doc.createElement('span');
      count.textContent = String(group.length);
      heading.append(count);
      parent.append(heading);
      group.forEach(append);
    }
  }

  function renderTree() {
    tree.replaceChildren();
    files.clear();
    if (compact) {
      if (search.value.trim()) return;
      for (const file of [...scripts, ...assets]) {
        const { folder } = splitRelative('uri' in file ? file.path : `scripts/${file.name}`);
        const entries = files.get(folder) ?? [];
        entries.push(file);
        files.set(folder, entries);
      }
    }
    const scriptPaths = scripts.map(item => `scripts/${item.name}`);
    const extraScriptFolders = scriptFolders.map(folder => `scripts/${folder}`);
    scriptTreeRoot = buildFolderTree('scripts', scriptPaths, extraScriptFolders);
    assetTreeRoot = buildFolderTree('assets', assets.map(item => item.path), assetFolders);
    const rootNode: FolderNode = {
      name: '项目',
      path: '',
      count: scriptTreeRoot.count + assetTreeRoot.count,
      children: [scriptTreeRoot, assetTreeRoot],
    };
    renderTreeNode(rootNode, 0);
  }

  function renderBreadcrumb(searching: boolean) {
    breadcrumb.replaceChildren();
    if (searching) {
      const label = doc.createElement('span');
      label.className = 'script-browser-crumb-current';
      label.textContent = '搜索结果';
      breadcrumb.append(label);
      return;
    }
    const rootBtn = doc.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = selectedFolder ? 'script-browser-crumb' : 'script-browser-crumb script-browser-crumb-current';
    rootBtn.textContent = '项目';
    rootBtn.onclick = () => selectFolder('');
    breadcrumb.append(rootBtn);
    if (!selectedFolder) return;
    const parts = selectedFolder.split('/');
    let current = '';
    parts.forEach((part, index) => {
      current = current ? `${current}/${part}` : part;
      const target = current;
      const sep = doc.createElement('span');
      sep.className = 'script-browser-crumb-sep';
      sep.textContent = '/';
      breadcrumb.append(sep);
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = index === parts.length - 1 ? 'script-browser-crumb script-browser-crumb-current' : 'script-browser-crumb';
      button.textContent = part;
      button.onclick = () => selectFolder(target);
      attachFolderDrop(button, target);
      breadcrumb.append(button);
    });
  }

  function renderEmpty(text: string) {
    const empty = doc.createElement('div');
    empty.className = 'script-browser-empty';
    empty.textContent = text;
    list.append(empty);
  }

  function render() {
    closeContextMenu();
    renderTree();
    treeAddFolder.hidden = !canCreateFolderIn(selectedFolder);

    const query = search.value.trim().toLowerCase();
    const searching = query.length > 0;
    browser.classList.toggle('is-searching', searching);
    create.hidden = !isScriptPath(selectedFolder);
    if (compact && !searching) {
      list.replaceChildren();
      setFooter(statusNotice || `${scripts.length} 个脚本 · ${assets.length} 张模板图片`);
      return;
    }
    renderBreadcrumb(searching);

    const isRoot = selectedFolder === '';
    const scriptFolderPrefix = toScriptFolder(selectedFolder);
    const folderScripts = isRoot || selectedFolder === 'scripts'
      ? scripts
      : isScriptPath(selectedFolder)
        ? scripts.filter(item => isInFolder(item.name, scriptFolderPrefix))
        : [];
    const folderAssets = isRoot
      ? assets
      : isAssetPath(selectedFolder)
        ? assets.filter(item => isInFolder(item.path, selectedFolder))
        : [];

    const scope = isAssetPath(selectedFolder) || searching ? scripts : folderScripts;
    const modules = scope.filter(item => isHelperModule(item.name)).length;
    const counts = {
      all: folderScripts.length + folderAssets.length,
      scripts: scope.length - modules,
      modules,
      assets: assetsLoaded ? (isScriptPath(selectedFolder) || searching ? assets : folderAssets).length : '',
    };
    filterButtons.forEach((button, index) => {
      const kind = button.dataset.filter as FilterKind;
      button.setAttribute('aria-selected', String(filter === kind));
      filterCounts[index].textContent = String(counts[kind]);
    });

    const scriptFilter = !compact && (filter === 'scripts' || filter === 'modules');
    const allowScripts = compact || filter !== 'assets';
    const allowAssets = compact || filter === 'all' || filter === 'assets';

    const childFolders = searching || filter !== 'all'
      ? []
      : isRoot
        ? [scriptTreeRoot, assetTreeRoot]
        : isScriptPath(selectedFolder)
          ? (findFolderNode(scriptTreeRoot, selectedFolder)?.children ?? [])
          : isAssetPath(selectedFolder)
            ? (findFolderNode(assetTreeRoot, selectedFolder)?.children ?? [])
            : [];

    const directFolderScripts = scriptFilter
      ? folderScripts
      : isRoot
        ? []
        : folderScripts.filter(item => splitRelative(item.name).folder === scriptFolderPrefix);
    const directFolderAssets = filter === 'assets'
      ? folderAssets
      : isRoot
        ? []
        : folderAssets.filter(item => splitRelative(item.path).folder === selectedFolder);

    const visibleScripts = allowScripts
      ? (searching ? scripts : directFolderScripts).filter(item =>
          (!scriptFilter || isHelperModule(item.name) === (filter === 'modules')) &&
          item.name.toLowerCase().includes(query))
      : [];
    const visibleAssets = allowAssets
      ? (searching ? assets : directFolderAssets).filter(item => item.path.toLowerCase().includes(query))
      : [];

    const hasFolders = childFolders.length > 0;
    const hasScripts = visibleScripts.length > 0;
    const hasAssets = visibleAssets.length > 0;
    list.dataset.view = hasScripts && hasAssets ? 'all' : hasAssets ? 'assets' : 'scripts';
    list.replaceChildren();

    if (!hasFolders && !hasScripts && !hasAssets) {
      if (scriptFilter) {
        const label = filter === 'modules' ? '功能模块' : '任务脚本';
        renderEmpty(searching ? '没有匹配的' + label : '暂无' + label);
        setFooter(statusNotice || `0 / ${filter === 'modules' ? counts.modules : counts.scripts} 个${label}`);
      } else if (filter === 'assets' || (isAssetPath(selectedFolder) && filter === 'all')) {
        renderEmpty(assets.length ? '没有匹配的模板图片（右键可新建文件夹）' : '暂无模板图片（右键可新建文件夹）');
        setFooter(statusNotice || `0 / ${assets.length} 张模板图片`);
      } else {
        renderEmpty(scripts.length ? '没有匹配的脚本（右键可新建文件夹）' : '暂无脚本（右键可新建文件夹）');
        setFooter(statusNotice || `0 / ${scripts.length} 个脚本`);
      }
      return;
    }

    for (const folderNode of childFolders) {
      const cardKey = `folder:${folderNode.path}`;
      const isAssetFolder = isAssetPath(folderNode.path);
      const unitLabel = isAssetFolder ? '张模板图片' : '个脚本';
      const card = doc.createElement('div');
      card.className = 'script-browser-row script-browser-folder-card';
      if (selectedKey === cardKey) card.classList.add('selected');
      const open = doc.createElement('button');
      open.type = 'button';
      open.className = 'script-browser-item';
      open.setAttribute('aria-pressed', String(selectedKey === cardKey));
      open.title = `${folderNode.path}\n${folderNode.count} ${unitLabel}（双击打开）`;
      bindFolderDrag(open, card, folderNode);
      const head = doc.createElement('div');
      head.className = 'script-browser-item-head';
      const icon = doc.createElement('span');
      icon.className = 'script-browser-item-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.append(createElement(Folder, { width: '14', height: '14' }));
      const name = doc.createElement('strong');
      name.textContent = folderNode.name;
      head.append(icon, name);
      const hint = doc.createElement('span');
      hint.className = 'script-browser-item-desc';
      hint.textContent = `${folderNode.count} ${unitLabel}`;
      open.append(head, hint);
      const enterFolder = () => {
        expanded.add(selectedFolder);
        selectFolder(folderNode.path);
      };
      open.onclick = () => selectCard(cardKey, card);
      open.ondblclick = enterFolder;
      open.onkeydown = event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          enterFolder();
        }
      };
      attachFolderDrop(card, folderNode.path);
      card.oncontextmenu = event => {
        event.preventDefault();
        event.stopPropagation();
        selectCard(cardKey, card);
        const entries = folderMenuEntries(folderNode, enterFolder, true);
        const rect = card.getBoundingClientRect();
        showContextMenu(event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + rect.height / 2, `${folderNode.name}操作`, entries, open);
      };
      card.append(open);
      list.append(card);
    }

    scriptGroups(list, visibleScripts, 0, item => {
      list.append(scriptRow(item, searching || scriptFilter || splitRelative(item.name).folder !== scriptFolderPrefix));
    });
    for (const item of visibleAssets) {
      const relative = searching || isRoot
        ? item.path.replace(/^assets\//, '')
        : filter === 'assets' && isAssetPath(selectedFolder)
          ? item.path.slice(selectedFolder.length + 1)
          : splitRelative(item.path).base;
      list.append(assetRow(item, relative));
    }

    if (statusNotice) {
      setFooter(statusNotice);
    } else if (scriptFilter) {
      setFooter(filter === 'modules'
        ? `${visibleScripts.length} / ${counts.modules} 个功能模块`
        : `${visibleScripts.length} / ${counts.scripts} 个任务脚本`);
    } else if (hasScripts && hasAssets) {
      setFooter(`${visibleScripts.length + visibleAssets.length} 项（${visibleScripts.length} 个脚本 · ${visibleAssets.length} 张模板图片）`);
    } else if (hasAssets) {
      setFooter(hasFolders
        ? `${childFolders.length} 个文件夹 · ${visibleAssets.length} 张模板图片（共 ${assets.length}）`
        : `${visibleAssets.length} / ${assets.length} 张模板图片`);
    } else if (isRoot && hasFolders) {
      setFooter(`${childFolders.length} 个目录（${scripts.length} 个脚本 · ${assets.length} 张模板图片）`);
    } else if (isAssetPath(selectedFolder) && hasFolders) {
      setFooter(`${childFolders.length} 个文件夹 · 0 张模板图片（共 ${assets.length}）`);
    } else if (hasFolders) {
      setFooter(`${childFolders.length} 个文件夹 · ${visibleScripts.length} 个脚本（共 ${scripts.length}）`);
    } else {
      setFooter(`${visibleScripts.length} / ${scripts.length} 个脚本`);
    }
  }

  function scriptRow(item: LocalScript, showSubfolder: boolean) {
      const { folder, base } = splitRelative(item.name);
      const spec = scriptIcon(item.name);
      const displayName = base.replace(/\.py$/i, '');
      const hintText = item.error ? `需要检查 · ${item.error}` : item.description || (spec.kind === 'module' ? '辅助模块，仅供其他脚本导入' : 'Python 脚本');
      const cardKey = `script:${item.name}`;
      const row = doc.createElement('div');
      row.className = 'script-browser-row';
      row.dataset.kind = spec.kind;
      row.dataset.tone = spec.tone;
      if (item.error) row.classList.add('has-error');
      if (selectedKey === cardKey) row.classList.add('selected');
      const open = doc.createElement('button');
      open.type = 'button';
      open.className = 'script-browser-item';
      open.setAttribute('aria-pressed', String(selectedKey === cardKey));
      open.setAttribute('aria-current', String(item.name === active));
      open.title = `${item.name} · ${spec.kindLabel}\n${hintText}${compact ? '' : '（双击打开）'}`;
      open.draggable = true;
      open.addEventListener('dragstart', event => {
        if (row.classList.contains('editing')) {
          event.preventDefault();
          return;
        }
        draggingScript = item;
        draggingFolder = null;
        draggingAsset = null;
        draggingAssetFolder = null;
        row.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(SCRIPT_MIME, item.name);
          event.dataTransfer.setData('text/plain', item.name);
        }
      });
      open.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        clearDraggingState();
      });
      const head = doc.createElement('div');
      head.className = 'script-browser-item-head';
      const icon = doc.createElement('span');
      icon.className = 'script-browser-item-icon';
      icon.dataset.kind = spec.kind;
      icon.dataset.tone = spec.tone;
      icon.setAttribute('aria-hidden', 'true');
      icon.append(createElement(spec.icon, { width: '14', height: '14' }));
      const name = doc.createElement('strong');
      name.textContent = compact ? base : displayName;
      head.append(icon, name);
      if (folder && showSubfolder) {
        const badge = doc.createElement('em');
        badge.className = 'script-browser-item-folder';
        badge.textContent = folder;
        head.append(badge);
      }
      const hint = doc.createElement('span');
      hint.className = 'script-browser-item-desc';
      hint.textContent = hintText;
      open.append(head, hint);
      open.onclick = () => {
        selectCard(cardKey, row);
        if (compact) actions.open(item.name);
      };
      if (!compact) open.ondblclick = () => actions.open(item.name);
      const openMenu = (x: number, y: number) => {
        showContextMenu(x, y, `${displayName}操作`, [
          { label: '打开', icon: spec.icon, action: () => actions.open(item.name) },
          { label: '导出脚本及依赖…', icon: Download, action: () => void migrate(item.name) },
          { label: '重命名', icon: Pencil, action: () => startRenameScript(row, item, displayName) },
          { label: '复制路径', icon: Copy, action: () => void copyPath(`scripts/${item.name}`) },
          { label: '删除', icon: Trash2, action: () => actions.change(item, null) },
        ], open);
      };
      open.onkeydown = event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          actions.open(item.name);
          return;
        }
        if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
        selectCard(cardKey, row);
        const rect = row.getBoundingClientRect();
        openMenu(rect.left + rect.width / 2, rect.top + rect.height / 2);
      };
      row.oncontextmenu = event => {
        if (row.classList.contains('editing')) return;
        event.preventDefault();
        event.stopPropagation();
        selectCard(cardKey, row);
        const rect = row.getBoundingClientRect();
        openMenu(event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + rect.height / 2);
      };
      row.append(open);
      return row;
  }

  function assetRow(item: AssetImage, relative: string) {
      const cardKey = `asset:${item.path}`;
      const { base } = splitRelative(item.path);
      const card = doc.createElement('div');
      card.className = 'script-browser-asset';
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      if (selectedKey === cardKey) card.classList.add('selected');
      card.setAttribute('aria-pressed', String(selectedKey === cardKey));
      card.title = `${item.path}（双击预览）`;
      card.draggable = true;
      card.addEventListener('dragstart', event => {
        if (card.classList.contains('editing')) {
          event.preventDefault();
          return;
        }
        draggingAsset = item;
        draggingAssetFolder = null;
        draggingScript = null;
        draggingFolder = null;
        card.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(ASSET_MIME, item.path);
          event.dataTransfer.setData('text/plain', item.path);
        }
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        clearDraggingState();
      });
      const image = doc.createElement('img');
      image.src = item.uri;
      image.alt = item.path;
      image.draggable = false;
      const label = doc.createElement('span');
      label.textContent = relative;
      card.append(image, label);
      card.onclick = () => { if (!card.classList.contains('editing')) selectCard(cardKey, card); };
      card.ondblclick = () => { if (!card.classList.contains('editing')) openAsset(item); };
      const openAssetMenu = (x: number, y: number) => {
        showContextMenu(x, y, `${base}操作`, [
          { label: '预览', icon: Image, action: () => openAsset(item) },
          { label: '重命名', icon: Pencil, action: () => startRenameAsset(card, item) },
          { label: '复制路径', icon: Copy, action: () => void copyPath(item.path) },
          {
            label: '删除',
            icon: Trash2,
            action: () => {
              void runAssetOp(async () => {
                await api.trashAsset(item.path);
                if (selectedKey === cardKey) selectedKey = '';
                return `已删除模板 ${base}`;
              });
            },
          },
        ], card);
      };
      card.onkeydown = event => {
        if (card.classList.contains('editing')) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          openAsset(item);
          return;
        }
        if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
        selectCard(cardKey, card);
        const rect = card.getBoundingClientRect();
        openAssetMenu(rect.left + rect.width / 2, rect.top + rect.height / 2);
      };
      card.oncontextmenu = event => {
        if (card.classList.contains('editing')) return;
        event.preventDefault();
        event.stopPropagation();
        selectCard(cardKey, card);
        const rect = card.getBoundingClientRect();
        openAssetMenu(event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + rect.height / 2);
      };
      return card;
  }

  treeAddFolder.onclick = () => {
    closeContextMenu();
    startFolderCreate(selectedFolder);
  };

  tree.oncontextmenu = event => {
    const target = event.target as Element | null;
    if (target?.closest('.script-browser-tree-row, .script-browser-tree-input')) return;
    if (!canCreateFolderIn(selectedFolder)) return;
    event.preventDefault();
    event.stopPropagation();
    showContextMenu(event.clientX, event.clientY, '文件树操作', [
      { label: '新建文件夹', icon: FolderPlus, action: () => startFolderCreate(selectedFolder) },
    ], null);
  };

  list.onclick = event => {
    const target = event.target as Element | null;
    if (target?.closest('.script-browser-row, .script-browser-asset')) return;
    selectedKey = '';
    for (const el of list.querySelectorAll<HTMLElement>('.selected')) {
      el.classList.remove('selected');
      el.setAttribute('aria-pressed', 'false');
      el.querySelector('.script-browser-item')?.setAttribute('aria-pressed', 'false');
    }
  };

  list.oncontextmenu = event => {
    const target = event.target as Element | null;
    if (target?.closest('.script-browser-row, .script-browser-asset')) return;
    event.preventDefault();
    event.stopPropagation();
    const entries: MenuEntry[] = [];
    if (canCreateFolderIn(selectedFolder)) {
      entries.push({ label: '新建文件夹', icon: FolderPlus, action: () => startFolderCreate(selectedFolder) });
    }
    if (isScriptPath(selectedFolder)) {
      entries.push({ label: '新建脚本或模块', icon: FilePlus2, action: () => actions.create(toScriptFolder(selectedFolder), filter === 'modules') });
    }
    entries.push({ label: '导入脚本迁移包…', icon: Upload, action: () => void migrate() });
    entries.push({ label: '刷新', icon: RefreshCw, action: () => { statusNotice = ''; actions.refresh(); void loadAssets(); } });
    showContextMenu(event.clientX, event.clientY, '目录操作', entries, null);
  };

  create.onclick = () => {
    closeContextMenu();
    actions.create(toScriptFolder(selectedFolder), filter === 'modules');
  };
  importPack.onclick = () => { closeContextMenu(); void migrate(); };
  refresh.onclick = () => { closeContextMenu(); statusNotice = ''; actions.refresh(); void loadAssets(); };
  search.oninput = () => { statusNotice = ''; render(); };

  function openAsset(item: AssetImage) {
    const dialog = doc.createElement('dialog');
    dialog.className = 'script-browser-preview';
    dialog.innerHTML = '<form method="dialog"><button>关闭</button></form><img><p></p>';
    dialog.querySelector<HTMLImageElement>('img')!.src = item.uri;
    dialog.querySelector<HTMLParagraphElement>('p')!.textContent = item.path;
    dialog.addEventListener('close', () => dialog.remove());
    doc.body.append(dialog);
    dialog.showModal();
  }

  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (!width || compact === (width <= 480)) return;
    compact = width <= 480;
    browser.classList.toggle('is-tree', compact);
    if (compact && active) expandPath(splitRelative(`scripts/${active}`).folder);
    updateSearchPlaceholder();
    render();
  }).observe(browser);
  updateSearchPlaceholder();
  void loadAssets();
  return {
    update(items: LocalScript[], current = '', folders?: string[]) {
      scripts = items;
      if (folders) scriptFolders = folders;
      if (compact && current && current !== active) {
        selectedFolder = splitRelative(`scripts/${current}`).folder;
        selectedKey = '';
        expandPath(selectedFolder);
      }
      active = current;
      render();
    },
    moduleFilterActive: () => filter === 'modules',
    error(message: string) { showStatus(message); },
    setEditing(value: boolean) {
      editing = value;
      treeEdit = null;
      closeContextMenu();
      updateSearchPlaceholder();
      render();
    },
    lock(value: boolean) {
      if (value) closeContextMenu();
      panel.inert = value;
    },
  };
}
