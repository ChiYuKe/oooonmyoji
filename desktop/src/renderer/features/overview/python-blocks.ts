import { editField, type PyBlock, type PyField } from './python-tree';

// All coordinates belong to one immutable editor snapshot. Work right-to-left
// so a longer replacement never shifts the next range to be written.
export function editFields(source: string, edits: [PyField, string][]) {
  let start = source.length;
  for (const [field, value] of [...edits].sort(([a], [b]) => b.from - a.from)) {
    if (value === field.value) continue;
    if (field.to > start) throw Error('字段范围重叠，请分次修改。');
    source = editField(source, field, value);
    start = field.from;
  }
  return source;
}

export function wholeStatement(source: string, block: PyBlock) {
  const indent = source.slice(source.lastIndexOf('\n', block.from - 1) + 1, block.from);
  return /^[ \t]*$/.test(indent) && /^[ \t]*(?:\n|$)/.test(source.slice(block.to))
    && !/^(?:elif|else|except|finally|case)\b/.test(source.slice(block.from));
}

export function changeBlock(source: string, block: PyBlock, action: 'replace' | 'before' | 'after' | 'delete', text = '') {
  const { from, to } = block;
  if (action === 'replace') {
    if (!text.trim()) throw Error('代码块不能为空。请使用删除，或填入 pass。');
    return source.slice(0, from) + text + source.slice(to);
  }
  if (!wholeStatement(source, block)) throw Error('请在所属代码块中修改此语句。');
  const start = source.lastIndexOf('\n', from - 1) + 1;
  const indent = source.slice(start, from);
  const end = source.indexOf('\n', to);
  if (action === 'delete') return source.slice(0, start) + (end < 0 ? '' : source.slice(end + 1));
  if (!text.trim()) throw Error('请输入要插入的步骤。');
  const insertion = indent + text.replaceAll('\n', '\n' + indent);
  if (action === 'before') return source.slice(0, start) + insertion + '\n' + source.slice(start);
  return end < 0 ? source + '\n' + insertion : source.slice(0, end) + '\n' + insertion + source.slice(end);
}

export function swapBlocks(source: string, first: PyBlock, second: PyBlock) {
  const gap = source.slice(first.to, second.from);
  if (first.to > second.from || !wholeStatement(source, first) || !wholeStatement(source, second)
    || !/^\s+$/.test(gap) || first.from - source.lastIndexOf('\n', first.from - 1) !== second.from - source.lastIndexOf('\n', second.from - 1)) {
    throw Error('只能移动同一缩进层级的相邻完整语句。');
  }
  return source.slice(0, first.from) + source.slice(second.from, second.to) + gap
    + source.slice(first.from, first.to) + source.slice(second.to);
}
