import { ArrowLeft, Clipboard, Copy, FileSearch, ListFilter, ListTree, MessageSquareCode,
  MousePointerSquareDashed, Redo2, Scissors, Search, SquareFunction, Undo2 } from 'lucide';
import { closeCompletion, startCompletion } from '@codemirror/autocomplete';
import { undo, redo, undoDepth, redoDepth, selectAll, toggleComment } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import type { EditorView } from '@codemirror/view';
import { scriptContextMenu, type MenuEntry } from './script-browser';

interface Commands {
  find(references: boolean, pos: number, peek?: boolean): void;
  previous(): void;
  canReturn(): boolean;
  cancelHints(): void;
  notify(message: string): void;
}

export function pythonContextMenu(host: HTMLElement, view: EditorView, commands: Commands) {
  const menu = scriptContextMenu(host, true);
  const doc = host.ownerDocument;
  async function paste() {
    const { doc: original, selection } = view.state;
    try {
      const text = await doc.defaultView!.navigator.clipboard.readText();
      if (!text || !view.hasFocus || host.closest('[inert],[hidden]') || view.state.doc !== original ||
          !view.state.selection.eq(selection) || view.state.readOnly) return;
      view.dispatch({ ...view.state.replaceSelection(text), userEvent: 'input.paste', scrollIntoView: true });
    } catch { commands.notify('无法读取剪贴板，请按 Ctrl+V 粘贴'); }
  }
  function show(pos: number, x: number, y: number) {
    if (host.closest('[hidden],[inert]')) return;
    view.focus();
    closeCompletion(view);
    commands.cancelHints();
    if (!view.state.selection.ranges.some(range => range.from <= pos && pos <= range.to)) {
      view.dispatch({ selection: { anchor: pos } });
    }
    const { state } = view;
    const noWord = !state.wordAt(pos);
    const run = (fn: () => void) => () => {
      if (host.closest('[inert],[hidden]') || view.state.doc !== state.doc) return;
      view.focus();
      fn();
    };
    const entries: MenuEntry[] = [
      { label: '转到定义', shortcut: 'F12', icon: SquareFunction, disabled: noWord, action: run(() => commands.find(false, pos)) },
      { label: '预览定义', shortcut: 'Alt+F12', icon: FileSearch, disabled: noWord, action: run(() => commands.find(false, pos, true)) },
      { label: '查找所有引用', shortcut: 'Shift+F12', icon: ListTree, disabled: noWord, action: run(() => commands.find(true, pos)) },
      { label: '返回', shortcut: 'Alt+←', icon: ArrowLeft, disabled: !commands.canReturn(), action: run(commands.previous) },
      { label: '触发建议', shortcut: 'Ctrl+Space', icon: ListFilter, separatorBefore: true, action: run(() => startCompletion(view)) },
      { label: '切换行注释', shortcut: 'Ctrl+/', icon: MessageSquareCode, disabled: state.readOnly, action: run(() => toggleComment(view)) },
      { label: '查找', shortcut: 'Ctrl+F', icon: Search, action: run(() => openSearchPanel(view)) },
      { label: '撤销', shortcut: 'Ctrl+Z', icon: Undo2, separatorBefore: true, disabled: state.readOnly || !undoDepth(state), action: run(() => undo(view)) },
      { label: '重做', shortcut: 'Ctrl+Y', icon: Redo2, disabled: state.readOnly || !redoDepth(state), action: run(() => redo(view)) },
      { label: '剪切', shortcut: 'Ctrl+X', icon: Scissors, separatorBefore: true, disabled: state.readOnly, action: run(() => doc.execCommand('cut')) },
      { label: '复制', shortcut: 'Ctrl+C', icon: Copy, action: run(() => doc.execCommand('copy')) },
      { label: '粘贴', shortcut: 'Ctrl+V', icon: Clipboard, disabled: state.readOnly, action: run(paste) },
      { label: '全选', shortcut: 'Ctrl+A', icon: MousePointerSquareDashed, action: run(() => selectAll(view)) },
    ];
    menu.showContextMenu(x, y, 'Python 编辑器', entries, view.contentDOM);
  }
  function context(event: MouseEvent) {
    if (event.target !== view.scrollDOM && !view.contentDOM.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    const pos = view.posAtCoords(event, false);
    show(pos, event.clientX, event.clientY);
  }
  function keyboard(event: KeyboardEvent) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    event.stopPropagation();
    const pos = view.state.selection.main.head;
    const rect = view.coordsAtPos(pos) ?? view.dom.getBoundingClientRect();
    show(pos, rect.left, rect.bottom);
  }
  view.scrollDOM.addEventListener('contextmenu', context, true);
  view.contentDOM.addEventListener('keydown', keyboard, true);
  return {
    close: menu.closeContextMenu,
    dispose() {
      menu.closeContextMenu();
      view.scrollDOM.removeEventListener('contextmenu', context, true);
      view.contentDOM.removeEventListener('keydown', keyboard, true);
    },
  };
}
