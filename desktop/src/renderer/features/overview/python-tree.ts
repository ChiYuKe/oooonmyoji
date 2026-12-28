import { pythonLanguage } from '@codemirror/lang-python';
import type { SyntaxNode } from '@lezer/common';

export type PyField = {
  label: string; from: number; to: number;
  kind: 'number' | 'string' | 'expression' | 'boolean'; value: string;
};
export type PyBlock = {
  label: string; from: number; to: number; line: number; fields: PyField[]; children: PyBlock[];
};

const parser = pythonLanguage.parser;
const randomCall = /^(?:random\.)?(?:uniform|randint)$/;
const statements: Record<string, string> = {
  ImportStatement: '导入', IfStatement: '如果', WhileStatement: '条件循环', ForStatement: '遍历循环',
  WithStatement: '上下文', TryStatement: '尝试', ReturnStatement: '返回', RaiseStatement: '抛出异常',
  BreakStatement: '跳出循环', ContinueStatement: '下一次循环', PassStatement: '占位', Comment: '注释',
  AssertStatement: '断言', MatchStatement: '模式匹配', MatchClause: '匹配分支', DecoratedStatement: '装饰器',
  elif: '否则如果', else: '否则', except: '捕获异常', finally: '最终执行',
};
const calls: Record<string, string[]> = {
  'game.tap': ['点击坐标', 'X', 'Y'], 'game.swipe': ['滑动', '起点 X', '起点 Y', '终点 X', '终点 Y', '时长（毫秒）'],
  'game.sleep': ['等待', '秒数'], 'game.step': ['步骤', '名称'], 'game.log': ['记录日志', '内容'],
  'game.click': ['点击图片', '目标'], 'game.click_text': ['点击文字', '文字'], 'game.wait': ['等待图片', '目标'],
  'game.frame': ['获取画面'], 'game.visible': ['判断可见', '目标'], 'game.load': ['加载资源', '资源名'],
  'game.on_screen': ['监听画面', '目标', '响应动作'], 'game.check': ['检查任务'], 'game.context.key': ['按键', '键名'],
  'frame.find': ['查找图片', '目标'], Image: ['图片模板', '路径', '区域', '阈值', '备用图片'],
  uniform: ['随机小数', '最小值', '最大值'], randint: ['随机整数', '最小值', '最大值'],
  range: ['循环范围', '起点', '终点（不含）', '步长'], sync: ['同步', '实例', '同步点'],
};
const keywords: Record<string, string> = {
  random_offset: '随机偏移（±px）', random_interval: '点击前等待（秒）',
  timeout: '超时（秒）', interval: '间隔（秒）', duration_ms: '时长（毫秒）', page: '整页', limit: '次数上限',
  threshold: '阈值', roi: '区域', until: '直到出现', path: '路径', x: 'X', y: 'Y',
};

function nodes(parent: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let n = parent.firstChild; n; n = n.nextSibling) result.push(n);
  return result;
}

// Keep bytes, formatted strings and unsupported escapes as Python expressions.
function decode(text: string): string | undefined {
  const match = /^([ur]?)("""|'''|"|')([\s\S]*)\2$/i.exec(text);
  if (!match) return;
  const body = match[3].replace(/\r\n?/g, '\n');
  if (match[1].toLowerCase() === 'r') return body;
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', f: '\f', v: '\v', '\n': '', '\\': '\\', '"': '"', "'": "'" };
  let valid = true;
  const decoded = body.replace(/\\([0-7]{1,3}|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[\s\S])/g, (raw, code: string) => {
    if (code in simple) return simple[code];
    if (/^[0-7]/.test(code)) return String.fromCharCode(parseInt(code, 8));
    if (code.length > 1 && parseInt(code.slice(1), 16) <= 0x10ffff) return String.fromCodePoint(parseInt(code.slice(1), 16));
    if (/^[xuUN]/.test(code)) valid = false;
    return raw;
  });
  return valid ? decoded : undefined;
}

function numeric(node: SyntaxNode, text: string): boolean {
  return node.name === 'Number' || (node.name === 'UnaryExpression' && /^[+-]/.test(text) && node.lastChild?.name === 'Number');
}

export function pythonTree(source: string) {
  const tree = parser.parse(source);
  const text = (n: SyntaxNode) => source.slice(n.from, n.to);
  const lines = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lines.push(i + 1);
  function line(pos: number) {
    let lo = 0, hi = lines.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (lines[mid] <= pos) lo = mid; else hi = mid;
    }
    return lo + 1;
  }
  const errors = new Set<number>();
  const comments: number[] = [];
  tree.iterate({ enter(n) {
    if (n.type.isError) errors.add(line(n.from));
    if (n.name === 'Comment') comments.push(n.from);
  } });

  function block(start: SyntaxNode, end = start): PyBlock {
    const from = start.from;
    let to = end.to;
    while (to > from && /[\r\n]/.test(source[to - 1])) to--;
    const fields: PyField[] = [], children: PyBlock[] = [];
    let label = statements[start.name] ?? 'Python 语句';
    function field(n: SyntaxNode | null | undefined, title: string) {
      if (!n || n.type.isError || n.from === n.to || comments.some(p => p >= n.from && p < n.to)) return;
      // Coordinate jitter often appears as x + randint(-dx, dx). Preserve the
      // base coordinate and operator when changing either endpoint.
      if (n.name === 'BinaryExpression' && n.lastChild?.name === 'CallExpression' && randomCall.test(text(n.lastChild.firstChild!))) {
        call(n.lastChild, `${title} · `);
        return;
      }
      const raw = text(n);
      const decoded = n.name === 'String' ? decode(raw) : undefined;
      const kind = decoded !== undefined ? 'string' : numeric(n, raw) ? 'number' : n.name === 'Boolean' ? 'boolean' : 'expression';
      fields.push({ label: title, from: n.from, to: n.to, kind, value: decoded ?? raw });
    }
    function call(n: SyntaxNode, prefix = '') {
      const name = text(n.firstChild!).replace(/^random\./, '');
      const spec = Object.hasOwn(calls, name) ? calls[name] : [`调用 ${name}`];
      const args = n.getChild('ArgList');
      if (!args) return spec[0];
      const parts = nodes(args).filter(a => !['(', ')', ',', 'Comment'].includes(a.name));
      let index = 0;
      for (let i = 0; i < parts.length; i++) {
        let arg = parts[i];
        let title: string;
        if (parts[i + 1]?.name === 'AssignOp') {
          const key = text(arg);
          title = Object.hasOwn(keywords, key) ? keywords[key] : key;
          arg = parts[i += 2];
          if (!arg) break;
        } else {
          if (['*', '**'].includes(text(arg))) continue;
          index++;
          title = name === 'range' && parts.length === 1 ? '次数' : spec[index] ?? `参数 ${index}`;
        }
        if (title === '点击前等待（秒）' && ['TupleExpression', 'ArrayExpression'].includes(arg.name)) {
          nodes(arg).filter(c => !['(', ')', '[', ']', ',', 'Comment'].includes(c.name))
            .forEach((c, j) => field(c, j === 0 ? '点击前最短（秒）' : '最长（秒）'));
        } else if (title === '区域' && ['TupleExpression', 'ArrayExpression'].includes(arg.name)) {
          const coords = nodes(arg).filter(c => !['(', ')', '[', ']', ',', 'Comment'].includes(c.name));
          coords.forEach((c, j) => field(c, ['区域 X', '区域 Y', '宽度', '高度'][j] ?? `区域 ${j + 1}`));
        } else if (arg.name === 'CallExpression' && (text(arg.firstChild!) === 'Image' || randomCall.test(text(arg.firstChild!)))) {
          call(arg, `${title} · `);
        } else field(arg, prefix + title);
      }
      return spec[0];
    }
    const parts = nodes(start);
    const first = parts[0];
    switch (start.name) {
      case 'FunctionDefinition': case 'ClassDefinition': {
        const name = start.getChild('VariableName');
        label = `${start.name === 'FunctionDefinition' ? '函数' : '类'} ${name ? text(name) : ''}`;
        const params = start.getChild('ParamList');
        let key = '';
        if (params) for (const part of nodes(params)) {
          if (part.name === 'VariableName') key = text(part);
          if (part.name === 'AssignOp') field(part.nextSibling, key);
        }
        break;
      }
      case 'IfStatement': case 'WhileStatement': field(parts[1], '条件'); break;
      case 'elif': field(start.nextSibling, '条件'); break;
      case 'except': if (start.nextSibling?.name !== 'Body') field(start.nextSibling, '异常类型'); break;
      case 'ForStatement': {
        const op = start.getChild('in');
        if (op) label += ` · ${source.slice(first.to, op.from).trim()}`;
        const seq = op?.nextSibling;
        if (seq?.name === 'CallExpression' && text(seq.firstChild!) === 'range') call(seq);
        else field(seq, '迭代对象');
        break;
      }
      case 'WithStatement': case 'ExpressionStatement': case 'ReturnStatement': case 'RaiseStatement': {
        const expr = start.name === 'ExpressionStatement' ? first : parts[1];
        if (expr?.name === 'CallExpression') {
          const title = call(expr);
          label = ['ReturnStatement', 'RaiseStatement'].includes(start.name) ? `${label} · ${title}` : title;
        } else if (expr) {
          if (expr.name === 'String') label = '说明';
          field(expr, start.name === 'ReturnStatement' ? '返回值' : '内容');
        }
        break;
      }
      case 'AssignStatement': case 'UpdateStatement': {
        let op = parts.length - 1;
        while (op >= 0 && !['AssignOp', 'UpdateOp'].includes(parts[op].name)) op--;
        if (op < 0) break;
        label = `赋值 · ${source.slice(from, parts[op].from).trim()}`;
        const targets = parts.slice(0, op).filter(p => p.name === 'VariableName');
        let i = 0;
        for (const rhs of parts.slice(op + 1)) {
          if (rhs.name === 'CallExpression') label += ` · ${call(rhs)}`;
          else if (rhs.name === ',') i++;
          else field(rhs, targets.length > 1 && targets[i] ? text(targets[i]) : '值');
        }
        break;
      }
      case 'DecoratedStatement': if (start.lastChild) children.push(block(start.lastChild)); break;
    }
    if (start !== end) children.push(...suite(end));
    else {
      let branch: SyntaxNode | undefined;
      for (const part of parts) {
        if (['elif', 'else', 'except', 'finally'].includes(part.name)) branch = part;
        if (part.name === 'Body' || part.name === 'MatchBody') {
          if (branch) children.push(block(branch, part)); else children.push(...suite(part));
          branch = undefined;
        }
      }
    }
    return { label, from, to, line: line(from), fields, children };
  }
  function suite(parent: SyntaxNode): PyBlock[] {
    const result: PyBlock[] = [];
    for (const part of nodes(parent)) {
      if (part.name === ':' || part.name === ';' || part.from === part.to) continue;
      if (part.name === 'StatementGroup') result.push(...suite(part));
      else if (part.name === 'Comment') {
        const previous = result.at(-1);
        if (previous && line(part.from) === line(previous.to)) previous.to = part.to;
        else if (parent.name === 'Script' || line(part.from) !== line(parent.from)) result.push(block(part));
      } else result.push(block(part));
    }
    return result;
  }
  return { blocks: suite(tree.topNode), errors: [...errors], tree };
}

export function editField(source: string, field: PyField, value: string): string {
  const { from, to, kind } = field;
  const pending = pythonTree(source).blocks;
  let found = false;
  while (pending.length && !found) {
    const current = pending.pop()!;
    found = current.fields.some(f => f.from === from && f.to === to && f.kind === kind && f.value === field.value);
    pending.push(...current.children);
  }
  if (!found) throw new Error('字段已变化，请重新选择');
  if (value === field.value) return source;
  const replacement = kind === 'string' ? JSON.stringify(value) : value.trim();
  if (!replacement || /[\r\n\x00]/.test(replacement)) throw new Error('请输入单行表达式');
  // A condition must contain exactly one expression. A statement, extra argument,
  // closing delimiter or comment cannot escape into the surrounding source.
  const probe = parser.parse(`if ${replacement}: pass`);
  const stmt = probe.topNode.firstChild;
  const expr = stmt?.firstChild?.nextSibling;
  let invalid = false;
  probe.iterate({ enter(n) { if (n.type.isError || n.name === 'Comment') invalid = true; } });
  if (invalid || !expr || expr.from !== 3 || expr.to !== 3 + replacement.length || stmt?.nextSibling ||
    (kind === 'number' && (!numeric(expr, replacement) || /[jJ]$/.test(replacement) || !Number.isFinite(Number(replacement.replace(/^[+-]|_/g, ''))))) ||
    (kind === 'boolean' && !['True', 'False'].includes(replacement))) {
    throw new Error('字段值不合法');
  }
  const updated = source.slice(0, from) + replacement + source.slice(to);
  const result = parser.parse(updated);
  result.iterate({ enter(n) { if (n.type.isError) throw new Error('修改后存在语法错误'); } });
  return updated;
}
