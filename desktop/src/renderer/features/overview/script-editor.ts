import { ChevronDown, ChevronRight, createElement } from 'lucide';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { python } from '@codemirror/lang-python';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection,
  dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine, tooltips, hoverTooltip } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap, indentWithTab, isolateHistory, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { indentUnit, foldGutter, foldKeymap, indentOnInput,
  defaultHighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { setDiagnostics, lintKeymap } from '@codemirror/lint';
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion } from '@codemirror/autocomplete';

import type { ScriptWorkspace } from '../../../shared/contracts';
import type { Completion } from '@codemirror/autocomplete';
import { pythonHighlighting } from './python-highlight';
import { findAssetImageAt, renderAssetHoverTooltip } from './python-asset-hover';
import { completionKindMeta, completionOptionClass, renderCompletionInfo } from './python-autocomplete';
import { pythonAssist, type ScriptFiles } from './python-assist';
import type { SymbolLocation } from './python-symbols';
import { PythonLsp, scriptName } from './python-lsp';
import { showLocations } from './python-peek';
import { sdkStub } from './python-providers';
import { pythonContextMenu } from './python-context-menu';

export function scriptEditor(host: HTMLElement, changed: () => void, save: () => void, check: () => void, files: ScriptFiles) {
  let options: Completion[] = [];
  const language = new PythonLsp();
  const assist = pythonAssist(files, { scriptName, request: language.request.bind(language) });
  const results = document.createElement('div');
  results.className = 'py-locations';
  const bar = document.createElement('div');
  bar.className = 'py-navigation';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const trail: Pick<SymbolLocation, 'file' | 'from' | 'to'>[] = [];
  let navigation: AbortController | undefined;
  let hover: AbortController | undefined;
  let signature: AbortController | undefined;
  let timer: number | undefined;
  function cancelHints() {
    hover?.abort();
    signature?.abort();
    window.clearTimeout(timer);
    hint.hidden = true;
  }
  const hint = document.createElement('div');
  hint.className = 'py-signature';
  hint.hidden = true;
  async function parameters() {
    signature?.abort();
    const controller = signature = new AbortController();
    const { doc, selection } = view.state;
    const text = await assist.hint('signatureHelp', doc.toString(), selection.main.head, controller.signal);
    if (controller.signal.aborted) return;
    hint.textContent = text;
    hint.hidden = !text;
  }
  function clear() {
    navigation?.abort();
    cancelHints();
    results.replaceChildren();
    status.textContent = '';
    dismiss.hidden = true;
  }
  async function go(target: typeof trail[number], returning = false) {
    const file = files.current();
    const { from, to } = view.state.selection.main;
    if (!file || !await files.open(target.file)) {
      status.textContent = '无法打开目标，请确认文件和草稿状态';
      return;
    }
    if (returning) trail.pop();
    else {
      trail.push({ file, from, to });
      if (trail.length > 50) trail.shift();
    }
    back.disabled = !trail.length;
    const anchor = Math.min(target.from, view.state.doc.length);
    view.dispatch({ selection: { anchor, head: Math.min(target.to, view.state.doc.length) },
      effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
    view.focus();
  }
  function previous() {
    if (!trail.length) return false;
    void go(trail[trail.length - 1], true);
    return true;
  }
  async function find(references: boolean, pos = view.state.selection.main.from, peek = false) {
    const file = files.current();
    if (!file) return;
    clear();
    const controller = navigation = new AbortController();
    status.textContent = '正在查找…';
    dismiss.hidden = false;
    const word = view.state.wordAt(pos);
    if (word && word.to === pos) pos = word.from;
    const { result, failures, locations } = await assist.lookup(file, view.state.doc.toString(), pos, references, controller.signal);
    if (controller.signal.aborted || files.current() !== file) return;
    if (!peek && !references && result?.definition && locations.length === 1) {
      clear();
      return go(result.definition);
    }
    const warning = failures ? ` · ${failures} 个文件未索引` : '';
    if (!result) {
      status.textContent = '未找到脚本内定义，请将光标放在名称上' + warning;
      return;
    }
    status.textContent = `${result.name} · ${locations.length} 处${references ? '引用' : '定义'}` + warning;
    showLocations(results, locations, assist.preview, loc => void go(loc));
  }
  const extensions = [
    // Configure the fold gutter directly so its state survives title-to-tooltip conversion.
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(),
    foldGutter({ markerDOM(open) {
      const marker = document.createElement('span');
      marker.className = 'py-fold-marker';
      marker.dataset.folded = String(!open);
      marker.title = open ? '折叠代码块' : '展开代码块';
      marker.append(createElement(open ? ChevronDown : ChevronRight));
      return marker;
    } }),
    drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }), bracketMatching(),
    closeBrackets(),
    tooltips({ tooltipSpace: editorView => editorView.dom.getBoundingClientRect() }),
    hoverTooltip(async (editor, pos, side) => {
      const asset = findAssetImageAt(editor.state, pos, side);
      if (asset && files.readAssetData) {
        hover?.abort();
        const controller = hover = new AbortController();
        let dataUrl: string | undefined;
        try {
          const items = await files.readAssetData([asset.path]);
          dataUrl = items.find(item => item.path === asset.path)?.dataUrl ?? items[0]?.dataUrl;
        } catch {
          dataUrl = undefined;
        }
        if (controller.signal.aborted || asset.to > editor.state.doc.length) return null;
        return {
          pos: asset.from,
          end: asset.to,
          above: true,
          create(view) {
            return { dom: renderAssetHoverTooltip(asset.path, dataUrl, () => view.requestMeasure()) };
          },
        };
      }
      const word = editor.state.wordAt(pos);
      if (!word) return null;
      hover?.abort();
      const controller = hover = new AbortController();
      const text = await assist.hint('hover', editor.state.doc.toString(), word.from, controller.signal);
      if (controller.signal.aborted || !text) return null;
      return { pos: word.from, end: word.to, above: true, create() {
        const dom = document.createElement('div');
        dom.className = 'py-hover';
        dom.textContent = text;
        return { dom };
      } };
    }, { hoverTime: 250, hideOnChange: true }),
    autocompletion({
      override: [context => assist.complete(context, options)],
      activateOnTypingDelay: 80,
      interactionDelay: 0,
      icons: false,
      tooltipClass: () => 'py-autocomplete',
      optionClass: completionOptionClass,
      addToOptions: [
        {
          position: 20,
          render(completion) {
            const meta = completionKindMeta(completion.type);
            const badge = document.createElement('span');
            badge.className = 'py-ac-icon';
            badge.dataset.kind = meta.kind;
            badge.setAttribute('aria-hidden', 'true');
            badge.append(createElement(meta.icon));
            return badge;
          },
        },
        {
          position: 90,
          render(completion) {
            const meta = completionKindMeta(completion.type);
            const tag = document.createElement('span');
            tag.className = 'py-ac-kind';
            tag.textContent = meta.label;
            return tag;
          },
        },
      ],
    }),
    rectangularSelection(), crosshairCursor(),
    highlightActiveLine(), highlightSelectionMatches(),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap,
      ...foldKeymap, ...completionKeymap, ...lintKeymap]),
    python(), indentUnit.of('    '), pythonHighlighting,
    EditorView.contentAttributes.of({ 'aria-label': 'Python 源码', spellcheck: 'false' }),
    Prec.highest(keymap.of([
      { key: 'F12', run: () => { void find(false); return true; } },
      { key: 'Alt-F12', run: () => { void find(false, undefined, true); return true; } },
      { key: 'Mod-Shift-Space', run: () => { void parameters(); return true; } },
      { key: 'Shift-F12', run: () => { void find(true); return true; } },
      { key: 'Alt-ArrowLeft', run: previous },
      { key: 'Tab', run: acceptCompletion },
      { key: 'Mod-s', run: () => { save(); return true; } },
      { key: 'Mod-Enter', run: () => { check(); return true; } },
      indentWithTab,
    ])),
    EditorView.domEventHandlers({ mousedown(event, editor) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      const pos = editor.posAtCoords(event);
      if (pos == null || !editor.state.wordAt(pos)) return false;
      void find(event.shiftKey, pos);
      return true;
    } }),
    keymap.of([{ key: 'Escape', run: () => { if (dismiss.hidden && hint.hidden) return false; clear(); return true; } }]),
    EditorView.updateListener.of(update => {
      if (update.docChanged) {
        clear();
        changed();
        const pos = update.state.selection.main.head;
        if (update.transactions.some(t => t.isUserEvent('input')) && /\([^()]*$/.test(update.state.sliceDoc(Math.max(0, pos - 300), pos))) {
          timer = window.setTimeout(parameters, 140);
        }
      } else if (update.selectionSet) cancelHints();
    }),
  ];
  const view = new EditorView({ parent: host, extensions });
  function action(text: string, shortcut: string, run: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = shortcut;
    button.onclick = () => { view.focus(); run(); };
    bar.append(button);
    return button;
  }
  const back = action('← 返回', 'Alt + ←', previous);
  back.disabled = true;
  action('补全', 'Ctrl + Space', () => startCompletion(view));
  action('转到定义', 'F12 / Ctrl + 单击', () => void find(false));
  action('预览定义', 'Alt + F12', () => void find(false, undefined, true));
  action('查看引用', 'Shift + F12', () => void find(true));
  bar.append(status);
  const dismiss = action('关闭', 'Esc', clear);
  dismiss.hidden = true;
  const menu = pythonContextMenu(host, view, {
    find, previous, cancelHints, canReturn: () => trail.length > 0,
    notify(message) { status.textContent = message; dismiss.hidden = false; },
  });
  host.append(hint, bar, results);
  const lineAt = (n: number) => view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, n)));
  return {
    resetIndex() { clear(); assist.reset(); },
    setApi(api: ScriptWorkspace['api']) {
      language.setSdk(sdkStub(api));
      options = [
        ...Object.entries(api.Game).map(([label, item]) => ({
          label,
          type: 'method',
          info: item.signature || item.doc ? renderCompletionInfo(item.signature, item.doc) : undefined,
          boost: 80,
        })),
        ...Object.entries(api.properties).map(([label, detail]) => ({ label, type: 'property', detail, boost: 80 })),
      ];
    },
    focus: () => view.focus(),
    dispose() { menu.dispose(); clear(); assist.reset(); language.dispose(); hint.remove(); bar.remove(); results.remove(); view.destroy(); },
    read: () => view.state.doc.toString(),
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
    undo: () => undo(view),
    redo: () => redo(view),
    replace(source: string) {
      const previous = view.state.doc.toString();
      if (previous === source) return;
      let from = 0, common = 0;
      while (previous[from] === source[from]) from++;
      while (common < Math.min(previous.length, source.length) - from && previous.at(-common-1) === source.at(-common-1)) common++;
      view.dispatch({ changes: { from, to: previous.length - common, insert: source.slice(from, source.length - common) },
        annotations: isolateHistory.of('full') });
    },
    load(source: string) {
      menu.close();
      navigation?.abort();
      cancelHints();
      assist.reset();
      view.setState(EditorState.create({ doc: source, extensions }));
      view.scrollDOM.scrollTop = 0;
    },
    jump(n: number) {
      const anchor = lineAt(n).from;
      view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
      view.focus();
    },
    diagnostic(message?: string, line = 1, column = 1) {
      const row = lineAt(line);
      const from = Math.min(row.to, row.from + Math.max(0, column - 1));
      view.dispatch(setDiagnostics(view.state, message ? [{ from, to: row.to, severity: 'error', message }] : []));
    },
  };
}
