import { pickedCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { globalCompletion, pythonLanguage } from '@codemirror/lang-python';
import { renderCompletionInfo } from './python-autocomplete';
import { PythonSymbols, type SymbolSuggestion } from './python-symbols';
import { hoverText, projectLocations, signatureText, suggestions, type LanguageProvider } from './python-providers';

export interface ScriptFiles {
  current(): string | undefined;
  names(): string[];
  read(name: string): Promise<string>;
  open(name: string): Promise<boolean>;
  readAssetData?(paths: string[]): Promise<Array<{ path: string; dataUrl: string }>>;
}

// Leave the module docstring, encoding declaration and future imports at the top.
export function importOffset(source: string) {
  let offset = 0;
  for (let node = pythonLanguage.parser.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'Comment' && node.name !== 'ImportStatement' &&
        !(node.name === 'ExpressionStatement' && node.firstChild?.name === 'String')) break;
    const end = source.indexOf('\n', node.to);
    if (end < 0) break;
    offset = end + 1;
  }
  return offset;
}

function option(item: SymbolSuggestion): Completion {
  const { label, type, detail, signature, doc, importFrom } = item;
  const result: Completion = {
    label, type, detail: importFrom ? `自动导入 · ${importFrom}` : detail,
    boost: importFrom ? -5 : 35,
    info: signature || doc ? renderCompletionInfo(signature, doc) : undefined,
  };
  if (importFrom) result.apply = (view, completion, from, to) => {
    const at = Math.min(from, importOffset(view.state.doc.toString()));
    const insert = `from ${importFrom} import ${label}\n`;
    view.dispatch({ changes: [{ from: at, insert }, { from, to, insert: label }],
      selection: { anchor: from + insert.length + label.length },
      annotations: pickedCompletion.of(completion), userEvent: 'input.complete', scrollIntoView: true });
  };
  return result;
}

export function pythonAssist(files: ScriptFiles, provider?: LanguageProvider) {
  let symbols = new PythonSymbols();
  let sources = new Map<string, string>();
  let pending: Promise<void> | undefined;
  let failures = 0;
  function index() {
    const target = sources;
    return pending ??= (async () => {
      for (const file of files.names()) {
        if (target !== sources) return;
        if (file === files.current()) continue;
        try {
          const text = (await files.read(file)).replace(/\r\n?/g, '\n');
          if (target !== sources) return;
          target.set(file, text);
          symbols.update(file, text);
        } catch { if (target === sources) failures++; }
      }
    })();
  }
  async function query(method: string, file: string, source: string, pos: number, signal?: AbortSignal) {
    const target = sources;
    await index();
    if (signal?.aborted || target !== sources || file !== files.current()) return;
    sources.set(file, source);
    if (!provider) return;
    try {
      const raw = await provider.request('textDocument/' + method, new Map(sources), file, pos, signal);
      if (!signal?.aborted && target === sources && source === sources.get(file)) return raw;
    } catch (error) {
      if (!signal?.aborted) console.warn('Python 语义服务不可用，使用本地索引', error);
    }
  }
  return {
    reset() { pending = undefined; sources = new Map(); symbols = new PythonSymbols(); failures = 0; },
    preview(file: string) { return sources.get(file); },
    async hint(method: 'hover' | 'signatureHelp', source: string, pos: number, signal: AbortSignal) {
      const file = files.current();
      if (!file) return '';
      const raw = await query(method, file, source, pos, signal);
      return method === 'hover' ? hoverText(raw) : signatureText(raw);
    },
    async lookup(file: string, source: string, pos: number, references?: boolean, signal?: AbortSignal) {
      const target = sources;
      const raw = await query(references ? 'references' : 'definition', file, source, pos, signal);
      const locations = provider ? projectLocations(raw, target, provider.scriptName) : [];
      if (target !== sources || signal?.aborted) return { result: undefined, failures, locations: [] };
      if (locations.length) {
        const name = (source.slice(0, pos).match(/\p{ID_Continue}+$/u)?.[0] ?? '') +
          (source.slice(pos).match(/^\p{ID_Continue}+/u)?.[0] ?? '');
        return { result: { name, references: references ? locations : [], definition: references ? undefined : locations[0] }, failures, locations };
      }
      symbols.update(file, source);
      const result = symbols.lookup(file, pos);
      return { result, failures, locations: references ? result?.references ?? [] : result ? [result.definition] : [] };
    },
    async complete(context: CompletionContext, sdk: Completion[]) {
      const file = files.current();
      const target = sources;
      const { state, pos } = context;
      if (!file || /^(Comment|String|FormatString)$/.test(syntaxTree(state).resolveInner(pos, -1).name)) return null;
      const line = state.sliceDoc(state.doc.lineAt(pos).from, pos);
      const prefix = line.match(/[\p{ID_Continue}]*$/u)![0];
      const before = line.slice(0, line.length - prefix.length);
      if (!prefix && !context.explicit && !before.endsWith('.') && !/^\s*(?:from\s+\S+\s+)?import\s+$/.test(line)) return null;
      const from = pos - prefix.length;
      const validFor = /^[\p{ID_Continue}]*$/u;
      if (/(?:^|[^\p{ID_Continue}.])game\.$/u.test(before)) return { from, validFor, options: sdk };
      const controller = new AbortController();
      context.addEventListener('abort', () => controller.abort(), { onDocChange: true });
      const source = state.doc.toString();
      const raw = await query('completion', file, source, pos, controller.signal);
      if (context.aborted || target !== sources || file !== files.current() || source !== sources.get(file)) return null;
      symbols.update(file, source);
      const items = new Map(suggestions(raw).map(item => [item.label, item]));
      for (const item of symbols.complete(file, pos)) {
        if (!items.has(item.label) || item.signature || item.importFrom) items.set(item.label, option(item));
      }
      // Use the same Unicode replacement range for Python builtins and project symbols.
      if (!before.endsWith('.') && !/^\s*(?:from|import)\s+/.test(line)) {
        const globals = await globalCompletion(context);
        if (globals) for (const item of globals.options) if (!items.has(item.label)) items.set(item.label, item);
      }
      const options = [...items.values()];
      return options.length ? { from, validFor, options } : null;
    },
  };
}
