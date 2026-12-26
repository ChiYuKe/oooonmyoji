import { basicSetup } from 'codemirror';
import { python, pythonLanguage } from '@codemirror/lang-python';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { setDiagnostics } from '@codemirror/lint';
import type { CompletionContext } from '@codemirror/autocomplete';

import type { ScriptWorkspace } from '../../../shared/contracts';
import type { Completion } from '@codemirror/autocomplete';

const syntax = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword], color: 'var(--py-keyword)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--py-call)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--green)' },
  { tag: [tags.number, tags.bool, tags.className], color: 'var(--yellow)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
]);

export function scriptEditor(host: HTMLElement, changed: () => void, save: () => void, check: () => void) {
  let options: Completion[] = [];
  const sdk = pythonLanguage.data.of({ autocomplete(context: CompletionContext) {
    const token = context.matchBefore(/\bgame\.\w*/);
    return token ? { from: token.from + 5, options, validFor: /^\w*$/ } : null;
  } });
  const extensions = [
    basicSetup, python(), sdk, indentUnit.of('    '), syntaxHighlighting(syntax),
    EditorView.contentAttributes.of({ 'aria-label': 'Python 源码', spellcheck: 'false' }),
    Prec.highest(keymap.of([
      { key: 'Mod-s', run: () => { save(); return true; } },
      { key: 'Mod-Enter', run: () => { check(); return true; } },
      indentWithTab,
    ])),
    EditorView.updateListener.of(update => { if (update.docChanged) changed(); }),
  ];
  const view = new EditorView({ parent: host, extensions });
  const lineAt = (n: number) => view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, n)));
  return {
    setApi(api: ScriptWorkspace['api']) {
      options = [
        ...Object.entries(api.Game).map(([label, item]) => ({
          label, type: 'method', info: [item.signature, item.doc].filter(Boolean).join('\n'), boost: 80,
        })),
        ...Object.entries(api.properties).map(([label, detail]) => ({ label, type: 'property', detail, boost: 80 })),
      ];
    },
    dispose: () => view.destroy(),
    read: () => view.state.doc.toString(),
    load(source: string) {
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
