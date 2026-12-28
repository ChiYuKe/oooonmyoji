import { ChevronRight, Folder, createElement, Copy, Pencil, Trash2, FilePlus2, Blocks, FolderPlus, RefreshCw, FolderOpen } from 'lucide';
import { newScriptName, isHelperModule } from '../../../shared/scriptNames';
import type { LocalScript } from '../../../shared/contracts';
import { buildFolderTree, scriptContextMenu, type ScriptActions, type MenuEntry } from './script-browser';
import { scriptIcon } from './script-icons';

export function scriptExplorer(host: HTMLElement, actions: ScriptActions, list: () => LocalScript[],
  creation: { suggest: (folder: string, helper: boolean) => string; save: (name: string) => void }, open: (name: string) => void) {
  const files = new Map<string, HTMLButtonElement>();
  const directories = new Map<string, HTMLElement>();
  const collapsed = new Set<string>();
  let active: HTMLButtonElement | undefined;
  let endEdit: (() => void) | undefined;

  function select(name: string) {
    active?.removeAttribute('aria-current');
    active = files.get(name);
    if (!active) return;
    active.setAttribute('aria-current', 'true');
    for (let node = active.parentElement; node && node !== host; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    if (host.offsetWidth) active.scrollIntoView({ block: 'nearest' });
  }

  function render(names: string[], folders: string[], current: string) {
    endEdit?.();
    const root = buildFolderTree('scripts', names.map(n => 'scripts/' + n), folders.map(n => 'scripts/' + n));
    const byFolder = new Map<string, string[]>();
    for (const name of names) {
      const path = 'scripts/' + name;
      const folder = path.slice(0, path.lastIndexOf('/'));
      if (!byFolder.has(folder)) byFolder.set(folder, []);
      byFolder.get(folder)!.push(name);
    }
    files.clear();
    directories.clear();
    function branch(node: typeof root, depth: number) {
      const group = document.createElement('details');
      const header = document.createElement('summary');
      header.dataset.folder = node.path.slice('scripts/'.length);
      header.draggable = !!header.dataset.folder;
      directories.set(header.dataset.folder, header);
      header.style.paddingLeft = 10 + depth * 16 + 'px';
      const folderIcon = document.createElement('span');
      folderIcon.className = 'py-folder-icon';
      folderIcon.setAttribute('aria-hidden', 'true');
      const syncFolderIcon = () => {
        folderIcon.replaceChildren(createElement(group.open ? FolderOpen : Folder));
      };
      group.open = !collapsed.has(node.path);
      syncFolderIcon();
      header.append(createElement(ChevronRight), folderIcon, node.name);
      group.append(header);
      group.ontoggle = () => {
        if (group.open) collapsed.delete(node.path);
        else collapsed.add(node.path);
        syncFolderIcon();
      };
      for (const child of node.children) group.append(branch(child, depth + 1));

      const folderFiles = byFolder.get(node.path) ?? [];
      const taskFiles = folderFiles.filter(name => !isHelperModule(name)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
      const moduleFiles = folderFiles.filter(name => isHelperModule(name)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
      const showSections = moduleFiles.length > 0;
      const fileIndent = 42 + depth * 16;
      group.style.setProperty('--file-indent', fileIndent + 'px');

      const appendFiles = (items: string[], kind: 'script' | 'module') => {
        if (!items.length) return;
        if (showSections) {
          const heading = document.createElement('div');
          heading.className = 'py-explorer-group';
          heading.dataset.kind = kind;
          heading.style.paddingLeft = fileIndent + 'px';
          heading.title = kind === 'module' ? '功能模块（仅供其他脚本导入，不能单独运行）' : '任务脚本（可直接运行）';
          const text = document.createElement('span');
          text.textContent = kind === 'module' ? '功能模块' : '任务脚本';
          const count = document.createElement('small');
          count.textContent = String(items.length);
          heading.append(text, count);
          group.append(heading);
        }
        for (const name of items) {
          const spec = scriptIcon(name);
          const file = document.createElement('button');
          file.type = 'button';
          file.dataset.file = name;
          file.dataset.kind = spec.kind;
          file.dataset.tone = spec.tone;
          file.draggable = true;
          file.title = `scripts/${name} · ${spec.kindTitle}`;
          const icon = document.createElement('span');
          icon.className = 'py-file-icon';
          icon.setAttribute('aria-hidden', 'true');
          icon.append(createElement(spec.icon));
          const label = document.createElement('span');
          label.className = 'py-file-label';
          label.textContent = name.slice(name.lastIndexOf('/') + 1);
          file.append(icon, label);
          if (spec.kind === 'module') {
            const tag = document.createElement('em');
            tag.className = 'py-file-kind';
            tag.textContent = '模块';
            file.append(tag);
          }
          file.onclick = () => open(name);
          group.append(file);
          files.set(name, file);
        }
      };

      appendFiles(taskFiles, 'script');
      appendFiles(moduleFiles, 'module');
      return group;
    }
    host.replaceChildren(branch(root, 0));
    select(current);
  }
  const sidebar = host.parentElement!;
  const { showContextMenu, closeContextMenu } = scriptContextMenu(sidebar);
  const message = document.createElement('div');
  message.className = 'py-file-notice';
  message.setAttribute('role', 'status');
  sidebar.append(message);
  let timer = 0;
  function notice(text: string) {
    message.textContent = text;
    clearTimeout(timer);
    timer = window.setTimeout(() => { message.textContent = ''; }, 5000);
  }

  let drag: { path: string; folder: boolean } | undefined;
  let highlighted: HTMLElement | undefined;
  let expandTimer: number | undefined;
  function highlight(row?: HTMLElement) {
    if (row === highlighted) return;
    window.clearTimeout(expandTimer);
    highlighted?.classList.remove('py-drop-target');
    highlighted = row;
    row?.classList.add('py-drop-target');
    const folder = row?.parentElement;
    if (folder instanceof HTMLDetailsElement && !folder.open) {
      expandTimer = window.setTimeout(() => {
        if (drag && !sidebar.inert && folder.isConnected) folder.open = true;
      }, 500);
    }
  }
  host.ondragstart = event => {
    const row = (event.target as Element).closest<HTMLElement>('[draggable=true]');
    const path = row?.dataset.file || row?.dataset.folder;
    if (!path || !event.dataTransfer || host.querySelector('input')) {
      event.preventDefault();
      return;
    }
    drag = { path, folder: !!row?.dataset.folder };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-studio-explorer', path);
  };
  function destination(event: DragEvent) {
    if (!drag || sidebar.inert) return;
    const target = event.target as Element;
    const row = target.closest('details')?.querySelector('summary') ?? directories.get('');
    const folder = row?.dataset.folder;
    if (folder === undefined || !row) return;
    if (drag.folder && (folder === drag.path || folder.startsWith(drag.path + '/'))) return;
    const base = drag.path.slice(drag.path.lastIndexOf('/') + 1);
    const next = folder ? folder + '/' + base : base;
    if (next !== drag.path) return { row, next, folder };
  }
  host.ondragover = event => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    const dest = destination(event);
    highlight(dest?.row);
    if (event.dataTransfer) event.dataTransfer.dropEffect = dest ? 'move' : 'none';
  };
  host.ondragleave = event => {
    if (!host.contains(event.relatedTarget as Node | null)) highlight();
  };
  host.ondragend = () => { drag = undefined; highlight(); };
  host.ondrop = event => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    const source = drag;
    const dest = destination(event);
    drag = undefined;
    highlight();
    if (!dest) return;
    if (directories.has(dest.next) || files.has(dest.next)) {
      notice('目标目录下已有同名文件或文件夹。');
      return;
    }
    collapsed.delete(dest.folder ? 'scripts/' + dest.folder : 'scripts');
    if (source.folder) actions.renameFolder?.(source.path, dest.next);
    else {
      const item = list().find(entry => entry.name === source.path);
      if (item) actions.change(item, dest.next);
    }
  };

  function editName(row: HTMLElement, initial: string, submit: (value: string) => void, creating?: string) {
    endEdit?.();
    const input = document.createElement('input');
    input.className = 'py-name-input';
    input.setAttribute('aria-label', creating ? '新建文件名' : '重命名');
    input.value = initial;
    const file = creating || row.dataset.file;
    const line = document.createElement('div');
    if (file) {
      const spec = scriptIcon(file);
      line.className = 'py-file-edit';
      line.dataset.kind = spec.kind;
      line.dataset.tone = spec.tone;
      const icon = document.createElement('span');
      icon.className = 'py-file-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.append(createElement(spec.icon));
      line.append(icon, input);
      if (creating) row.after(line);
      else row.replaceWith(line);
    } else row.lastChild!.replaceWith(input);
    const doc = input.ownerDocument;
    function outside(event: PointerEvent) {
      if (event.composedPath().includes(input)) return;
      if (!input.isConnected || !creating) finish();
      else commit();
    }
    function finish() {
      if (endEdit !== finish) return;
      endEdit = undefined;
      doc.removeEventListener('pointerdown', outside, true);
      input.onblur = null;
      if (creating) line.remove();
      else if (file) line.replaceWith(row);
      else input.replaceWith(initial);
    }
    function commit() {
      if (endEdit !== finish || !input.onblur) return;
      const value = input.value.trim();
      // 保存会锁定侧栏并触发失焦，先解除监听以免重复创建。
      input.onblur = null;
      try {
        if (!value || /[\\/]/.test(value) || value === '.' || value === '..') {
          throw Error('请输入有效的名称，不含路径分隔符。');
        }
        if (creating || value !== initial) submit(value);
        finish();
      } catch (error) {
        notice(error instanceof Error ? error.message : String(error));
        input.onblur = creating ? commit : finish;
        input.focus();
      }
    }
    endEdit = finish;
    // 编辑器等控件可能阻止默认焦点切换，不能只依赖 blur。
    doc.addEventListener('pointerdown', outside, true);
    input.onblur = creating ? commit : finish;
    input.onkeydown = event => {
      if (event.isComposing) return;
      event.stopPropagation();
      if (event.key === 'Escape') { finish(); row.focus(); return; }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commit();
    };
    input.focus();
    input.setSelectionRange(0, file ? initial.replace(/\.py$/i, '').length : initial.length);
  }

  async function newFolder(parent: string) {
    const prefix = parent ? parent + '/' : '';
    let name = '新建文件夹';
    for (let i = 2; directories.has(prefix + name); i++) name = '新建文件夹' + i;
    const path = prefix + name;
    await actions.createFolder?.(path);
    const row = directories.get(path);
    if (!row || !sidebar.offsetWidth) return;
    for (let node = row.parentElement; node && node !== host; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    row.scrollIntoView({ block: 'nearest' });
    editName(row, name, value => actions.renameFolder?.(path, prefix + value));
  }

  function renameFile(name: string) {
    const row = files.get(name);
    if (!row) return;
    const start = name.lastIndexOf('/') + 1;
    editName(row, name.slice(start), value => {
      const item = list().find(entry => entry.name === name);
      const next = newScriptName(name.slice(0, start) + value, isHelperModule(name));
      if (item && next !== name) actions.change(item, next);
    });
  }

  function newFile(folder: string, helper: boolean) {
    const header = directories.get(folder);
    if (!header) return;
    (header.parentElement as HTMLDetailsElement).open = true;
    const initial = creation.suggest(folder, helper);
    editName(header, initial.slice(initial.lastIndexOf('/') + 1), value => {
      const name = newScriptName((folder ? folder + '/' : '') + value, helper);
      if (files.has(name) || directories.has(name)) throw Error('目标目录下已有同名文件或文件夹。');
      creation.save(name);
    }, initial);
  }

  sidebar.oncontextmenu = event => {
    const target = event.target as HTMLElement;
    if (target.closest('input')) return;
    event.preventDefault();
    event.stopPropagation();
    const row = target.closest<HTMLElement>('[data-file],[data-folder]') ?? host.querySelector('summary');
    if (!row || sidebar.inert) return;
    const file = row.dataset.file;
    const path = file ?? row.dataset.folder ?? '';
    const base = path.slice(path.lastIndexOf('/') + 1);
    const parent = path.slice(0, path.length - base.length);
    const entries: MenuEntry[] = [];
    if (file) {
      entries.push({ label: '打开', icon: scriptIcon(file).icon, action: () => open(file) });
    } else {
      const group = row.parentElement as HTMLDetailsElement;
      if (target.closest('summary')) entries.push({
        label: group.open ? '折叠' : '展开', icon: FolderOpen, action: () => { group.open = !group.open; },
      });
      entries.push(
        { label: '新建任务脚本', icon: FilePlus2, action: () => newFile(path, false) },
        { label: '新建功能模块', icon: Blocks, action: () => newFile(path, true) },
        { label: '新建文件夹', icon: FolderPlus, action: () => newFolder(path) },
        { label: '刷新', icon: RefreshCw, action: actions.refresh },
      );
    }
    if (path) entries.push({ label: '重命名', icon: Pencil, action: () => {
      if (file) renameFile(file);
      else editName(row, base, value => actions.renameFolder?.(path, parent + value));
    } });
    entries.push({ label: '复制路径', icon: Copy, action: async () => {
      const relative = path ? 'scripts/' + path : 'scripts';
      try { await navigator.clipboard.writeText(relative); notice('已复制 ' + relative); }
      catch { notice('无法访问剪贴板'); }
    } });
    if (path) entries.push({ label: '删除', icon: Trash2, action: () => {
      if (!window.confirm('将 scripts/' + path + (file ? '' : ' 及其全部内容') + ' 移到回收站？')) return;
      if (!file) return actions.trashFolder?.(path);
      const item = list().find(entry => entry.name === file);
      if (item) actions.change(item, null);
    } });
    const rect = row.getBoundingClientRect();
    showContextMenu(event.clientX || rect.left + 12, event.clientY || rect.bottom, (base || 'scripts') + '操作', entries, row);
  };
  return { render, select, notice, closeContextMenu };
}
