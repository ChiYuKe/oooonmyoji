import type { Completion } from '@codemirror/autocomplete';
import { Text } from '@codemirror/state';
import type { CompletionItem, CompletionList, Hover, Location, LocationLink, SignatureHelp } from 'vscode-languageserver-types';
import { renderCompletionInfo } from './python-autocomplete';
import type { SymbolLocation } from './python-symbols';
import type { ScriptWorkspace } from '../../../shared/contracts';

// Runtime signatures omit self. Build a virtual stub, not executable SDK code.
export function sdkStub(api: ScriptWorkspace['api']) {
  const lines = ['"AutoFlow 脚本接口，用于识别画面、操作设备和同步实例。"', 'from typing import *', 'from pathlib import Path',
    'Box = tuple[int, int, int, int]', '"矩形区域，依次为左上角横坐标、纵坐标、宽度和高度。"',
    'class ScreenTimeout(TimeoutError):', '    "等待画面超时或无法确认点击结果时抛出的异常。"'];
  const descriptions = {
    Image: '图像模板。template 为图片路径，roi 为搜索区域，threshold 为最低匹配度，alternatives 为备用模板路径。',
    Match: '匹配结果。target 为目标，x 和 y 为中心坐标，confidence 为匹配度。',
    Game: '当前实例的操作接口，可识别画面、点击、滑动和记录运行步骤。',
    Frame: '一次截图的识别结果。可在同一画面中多次查找目标，无需重复截图。',
  };
  for (const name of ['Image', 'Match'] as const) {
    const args = api[name]?.match(/^\((.*)\)(?: -> .*)?$/)?.[1];
    lines.push(`class ${name}:`, `    "${descriptions[name]}"`);
    if (args) lines.push(`    def __init__(self, ${args}) -> None:`, `        "${descriptions[name]}"`);
    if (name === 'Match') lines.push('    target: Target', '    "匹配到的目标。"', '    x: int', '    "中心点横坐标。"',
      '    y: int', '    "中心点纵坐标。"', '    confidence: float', '    "目标与模板的匹配度。"');
    else lines.push('    template: str', '    "模板图片路径。"', '    roi: Box | None', '    "搜索区域，依次为左边、上边、宽度和高度。"',
      '    threshold: float', '    "最低匹配度。"', '    alternatives: tuple[str, ...]', '    "备用模板路径。"');
  }
  lines.push(
    'class OcrResult:',
    '    "OCR 识别结果。text 为识别文字，confidence 为置信度，box 为文字区域的四个顶点坐标。"',
    '    text: str',
    '    "识别出的文字内容。"',
    '    confidence: float',
    '    "识别置信度（0 到 1）。"',
    '    box: tuple[tuple[int, int], tuple[int, int], tuple[int, int], tuple[int, int]]',
    '    "文字区域的四个顶点坐标。"',
  );
  lines.push('Target = str | Image', '"用于识别画面的目标名称或图像模板。"');
  for (const name of ['Frame', 'Game'] as const) {
    lines.push(`class ${name}:`, `    "${descriptions[name]}"`);
    if (name === 'Game') lines.push('    index: int', '    "当前实例的序号，按勾选顺序从 0 开始。"',
      '    count: int', '    "本次运行的实例总数。"',
      '    group_id: str', '    "当前多开任务分组标识，单开或未分组时为空字符串。"');
    for (const { signature, doc } of Object.values(api[name] ?? {})) {
      if (!signature.includes('(')) continue;
      const method = signature.replace('(', signature[signature.indexOf('(') + 1] === ')' ? '(self' : '(self, ');
      lines.push(`    def ${method}:`, `        ${JSON.stringify(doc || '')}`, '        ...');
    }
  }
  lines.push('_Entry = TypeVar("_Entry", bound=Callable[..., Any])',
    'def multi_instance(*, independent: bool) -> Callable[[_Entry], _Entry]:',
    `    ${JSON.stringify(api.multi_instance ?? '')}`, '    ...');
  lines.push('def sync(game: Game, name: str, timeout: float = 30) -> None:',
    '    "等待本次运行的所有实例按相同顺序到达同步点。单实例直接通过。timeout 为超时秒数，范围为 1 至 300。"');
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

// Match documentation text so a project method with the same name keeps its own help.
const pythonDocs = new Map<string, string>([
  ['Return a copy of the string with leading and trailing whitespace removed.',
    '返回去掉首尾空白字符后的字符串。\n\n如果指定了 chars 且其值不是 None，则从两端连续移除属于 chars 的字符。'],
  ['Return a copy of the string with leading whitespace removed.', '去掉开头的空白字符。指定非 None 的 chars 时，改为从开头连续移除属于 chars 的字符。'],
  ['Return a copy of the string with trailing whitespace removed.', '去掉末尾的空白字符。指定非 None 的 chars 时，改为从末尾连续移除属于 chars 的字符。'],
  ['Return a copy of the string converted to lowercase.', '返回将字母转为小写后的字符串。'],
  ['Return a copy of the string converted to uppercase.', '返回将字母转为大写后的字符串。'],
  ['Return a capitalized version of the string.', '将首字符转为标题形式，其余字符转为小写。'],
  ['Return a version of the string suitable for caseless comparisons.', '返回适合忽略大小写进行比较的字符串。'],
  ['Return a copy with all occurrences of substring old replaced by new.', '将子串 old 替换为 new。默认全部替换，count 为非负数时最多替换 count 次。'],
  ['Return a str with the given prefix string removed if present.', '如果字符串以指定前缀开头，移除一次该前缀，否则返回原字符串。'],
  ['Return a str with the given suffix string removed if present.', '如果字符串以指定后缀结尾，移除一次该后缀，否则返回原字符串。'],
  ['Return True if the string starts with the specified prefix, False otherwise.', '判断字符串是否以指定前缀开头。可用 start 和 end 限定范围，也可传入多个前缀组成的元组。'],
  ['Return True if the string ends with the specified suffix, False otherwise.', '判断字符串是否以指定后缀结尾。可用 start 和 end 限定范围，也可传入多个后缀组成的元组。'],
  ['Return a list of the substrings in the string, using sep as the separator string.', '按 sep 分隔字符串并返回列表。默认按连续空白字符分隔。maxsplit 限制拆分次数，rsplit 从右侧开始拆分。'],
  ['Concatenate any number of strings.', '用当前字符串作为分隔符，将可迭代对象中的字符串连接成一个字符串。'],
  ['Return the number of non-overlapping occurrences of substring sub in string S[start:end].', '统计子串 sub 在 S[start:end] 中出现的次数，重叠部分不重复计数。'],
  ['Return a formatted version of the string, using substitutions from args and kwargs.', '用位置参数和关键字参数替换花括号中的占位符，返回格式化后的字符串。'],
  ['Return True if the string is a digit string, False otherwise.', '字符串非空且所有字符都是数字字符时返回 True。'],
  ['Return True if the string is a whitespace string, False otherwise.', '字符串非空且所有字符都是空白字符时返回 True。'],
  ['Return the number of items in a container.', '返回容器中的元素个数。'],
  ['Append object to the end of the list.', '将一个元素添加到列表末尾。'],
  ['Extend list by appending elements from the iterable.', '将可迭代对象中的元素逐个追加到列表末尾。'],
  ['Insert object before index.', '在指定索引前插入一个元素。'],
  ['Remove first occurrence of value.', '删除第一个等于指定值的元素。如果找不到，抛出 ValueError。'],
  ['Return the value for key if key is in the dictionary, else default.', '返回字典中键 key 对应的值。键不存在时返回 default，默认为 None。'],
]);

function chineseHelp(text: string) {
  return text.replace(/^(Return [^\n]+|Concatenate [^\n]+|Append [^\n]+|Extend [^\n]+|Insert [^\n]+|Remove [^\n]+)[\s\S]*$/m,
    (original, first: string) => pythonDocs.get(first.trim()) ?? original);
}

export function suggestions(raw: unknown): Completion[] {
  const items: CompletionItem[] = Array.isArray(raw) ? raw : (raw as CompletionList | null)?.items ?? [];
  const options: Completion[] = [];
  for (const item of items) {
    // Imports are handled separately as a single undoable project edit. Never
    // insert a snippet or a completion that requires an unhandled workspace edit.
    if (item.insertTextFormat === 2 || item.additionalTextEdits?.length || item.tags?.includes(1)) continue;
    const documentation = plain(item.documentation);
    const doc = documentation && chineseHelp(documentation);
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
  const text = (Array.isArray(contents) ? contents : [contents]).map(plain).filter(Boolean).join('\n');
  return chineseHelp(text).replace(/^\((method|function|class|parameter|variable|property|module)\)/,
    (_, kind: string) => '(' + ({ method: '方法', function: '函数', class: '类', parameter: '参数',
      variable: '变量', property: '属性', module: '模块' } as Record<string, string>)[kind] + ')');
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
