import type { Completion } from '@codemirror/autocomplete';
import { Text } from '@codemirror/state';
import type { CompletionItem, CompletionList, Hover, Location, LocationLink, SignatureHelp } from 'vscode-languageserver-types';
import { renderCompletionInfo } from './python-autocomplete';
import type { SymbolLocation } from './python-symbols';
import type { ScriptWorkspace } from '../../../shared/contracts';

// Runtime signatures omit self. Build a virtual stub, not executable SDK code.
export function sdkStub(api: ScriptWorkspace['api']) {
  const lines = ['from typing import *', 'class ScreenTimeout(TimeoutError): ...'];
  for (const name of ['Image', 'Match'] as const) {
    const args = api[name]?.match(/^\((.*)\)(?: -> .*)?$/)?.[1];
    lines.push(`class ${name}:`, args ? `    def __init__(self, ${args}) -> None: ...` : '    ...');
  }
  for (const name of ['Frame', 'Game'] as const) {
    lines.push(`class ${name}:`, '    ...');
    if (name === 'Game') lines.push('    index: int', '    count: int');
    for (const { signature, doc } of Object.values(api[name] ?? {})) {
      if (!signature.includes('(')) continue;
      const method = signature.replace('(', signature[signature.indexOf('(') + 1] === ')' ? '(self' : '(self, ');
      lines.push(`    def ${method}:`, `        ${JSON.stringify(doc || '')}`, '        ...');
    }
  }
  lines.push('def sync(game: Game, name: str, timeout: float = 30) -> None: ...');
  return lines.join('\n');
}

export interface LanguageProvider {
  request(method: string, files: ReadonlyMap<string, string>, file: string, pos: number, signal?: AbortSignal): Promise<unknown>;
  scriptName(uri: string): string | undefined;
}

// Like VS Code's ReferencesModel: filter out external resources, then order and
// deduplicate ranges. LSP and CodeMirror both count UTF-16 code units.
export function projectLocations(raw: unknown, sources: ReadonlyMap<string, string>, scriptName: LanguageProvider['scriptName']) {
  const docs = new Map<string, Text>();
  const unique = new Map<string, SymbolLocation>();
  const links: (Location | LocationLink)[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const link of links) {
    const file = scriptName('uri' in link ? link.uri : link.targetUri);
    if (!file || !sources.has(file)) continue;
    const { start, end } = 'range' in link ? link.range : link.targetSelectionRange;
    const doc = docs.get(file) ?? Text.of(sources.get(file)!.split('\n'));
    docs.set(file, doc);
    if (start.line < 0 || end.line < start.line || end.line >= doc.lines) continue;
    const line = doc.line(start.line + 1);
    const from = line.from + start.character, to = doc.line(end.line + 1).from + end.character;
    if (from > line.to || to < from || to > doc.length) continue;
    unique.set(`${file}:${from}:${to}`, { file, from, to, line: line.number, text: line.text });
  }
  return [...unique.values()].sort((a, b) => a.file.localeCompare(b.file) || a.from - b.from || a.to - b.to);
}

const kinds = ['', 'text', 'method', 'function', 'function', 'property', 'variable', 'class', 'interface',
  'module', 'property', 'unit', 'value', 'enum', 'keyword', 'snippet', 'color', 'file', 'reference',
  'folder', 'constant', 'constant', 'class', 'event', 'operator', 'type'];

function plain(value?: string | { value: string }) {
  const text = typeof value === 'string' ? value : value?.value;
  return text?.replace(/^```(?:python)?\s*$/gm, '').trim();
}

export function suggestions(raw: unknown): Completion[] {
  const items: CompletionItem[] = Array.isArray(raw) ? raw : (raw as CompletionList | null)?.items ?? [];
  const options: Completion[] = [];
  for (const item of items) {
    // Imports are handled separately as a single undoable project edit. Never
    // insert a snippet or a completion that requires an unhandled workspace edit.
    if (item.insertTextFormat === 2 || item.additionalTextEdits?.length || item.tags?.includes(1)) continue;
    const doc = plain(item.documentation);
    const insert = item.textEdit?.newText ?? item.insertText;
    options.push({ label: item.label, type: kinds[item.kind ?? 0] || 'text', detail: item.detail,
      apply: insert && insert !== item.label ? insert : undefined,
      info: doc || item.detail ? renderCompletionInfo(item.detail, doc) : undefined,
      boost: item.label.startsWith('__') ? -30 : item.kind === 14 ? 0 : 15 });
  }
  return options;
}

export function hoverText(raw: unknown) {
  const contents = (raw as Hover | null)?.contents;
  return (Array.isArray(contents) ? contents : [contents]).map(plain).filter(Boolean).join('\n');
}

export function signatureText(raw: unknown) {
  const help = raw as SignatureHelp | null;
  const signature = help?.signatures[help.activeSignature ?? 0];
  if (!signature) return '';
  const parameter = signature.parameters?.[signature.activeParameter ?? help?.activeParameter ?? 0];
  const label = parameter?.label;
  const name = Array.isArray(label) ? signature.label.slice(...label) : label;
  return [signature.label, name && `当前参数：${name}`, plain(parameter?.documentation)].filter(Boolean).join('  ·  ');
}
