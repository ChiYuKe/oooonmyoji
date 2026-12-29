export type Kind = 'tap' | 'sleep' | 'click' | 'wait' | 'if' | 'repeat' | 'stop' | 'log' | 'instance'
  | 'ocr' | 'swipe' | 'popup' | 'sync' | 'group' | 'set' | 'add' | 'compare';
export type Step = {
  kind: Kind; disabled?: boolean; x?: number; y?: number; seconds?: number;
  path?: string; threshold?: number; timeout?: number; count?: number; text?: string;
  children?: Step[]; otherwise?: Step[];
  slot?: number; roi?: [number, number, number, number];
  endX?: number; endY?: number; durationMs?: number;
  variable?: string; operator?: string; retries?: number; delay?: number;
  randomOffset?: number; randomMin?: number; randomMax?: number;
};

export const clickDefaults = { randomOffset: 8, randomMin: .2, randomMax: .6 };
export const clickKinds: Kind[] = ['click', 'tap', 'ocr'];

export const labels: Record<Kind, string> = {
  set: '设置变量', add: '数值增减', compare: '条件判断',
  ocr: '文字点击', swipe: '滑动', popup: '自动关弹窗', sync: '等待所有实例', group: '动作组合',
  instance: '指定实例',
  tap: '点击坐标', sleep: '等待时间', click: '识图点击', wait: '等待图片出现',
  if: '判断图片是否出现', repeat: '重复执行', stop: '结束任务', log: '记录日志',
};
const prefix = '# AutoFlow Steps v1: ';

// Metadata is untrusted input. In particular, never emit arbitrary strings as Python numbers.
function isSteps(value: unknown, depth = 0): value is Step[] {
  return depth <= 32 && Array.isArray(value) && value.every(step => {
    if (!step || typeof step !== 'object' || typeof step.kind !== 'string'
      || !Object.prototype.hasOwnProperty.call(labels, step.kind)) return false;
    return Object.entries(step).every(([key, field]) => {
      if (field === undefined) return true;
      switch (key) {
        case 'kind': return true;
        case 'disabled': return typeof field === 'boolean';
        case 'variable': case 'operator': case 'text': case 'path': return typeof field === 'string';
        case 'randomOffset': case 'randomMin': case 'randomMax': return clickKinds.includes(step.kind) && Number.isFinite(field);
        case 'retries': case 'delay': return Number.isFinite(field);
        case 'slot': case 'endX': case 'endY': case 'durationMs': return Number.isSafeInteger(field);
        case 'roi': return Array.isArray(field) && field.length === 4 && field.every(Number.isSafeInteger);
        case 'x': case 'y': case 'seconds': case 'count': case 'threshold': case 'timeout': return Number.isFinite(field);
        case 'children': case 'otherwise': return isSteps(field, depth + 1);
        default: return false;
      }
    });
  });
}

export const comparisons = new Map([['==','等于'],['!=','不等于'],['>','大于'],['>=','大于等于'],['<','小于'],['<=','小于等于'],['in','包含']]);
export function literal(text = ''): number | string {
  return /^-?(?:0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text;
}
function problem(step: Step): string | undefined {
  const { kind, x, y, seconds, path, threshold = 0.85, timeout = 10, count } = step;
  const { randomOffset = clickDefaults.randomOffset, randomMin = clickDefaults.randomMin, randomMax = clickDefaults.randomMax } = step;
  if (!Number.isInteger(randomOffset) || randomOffset < 0 || randomOffset > 1920) return '随机偏移应为 0 到 1920 的整数像素';
  if (randomMin < 0 || randomMax > 60 || randomMin > randomMax) return '随机等待应满足 0 ≤ 最短 ≤ 最长 ≤ 60 秒';
  if (['set','add','compare'].includes(kind)) {
    if (!/^[\p{L}_][\p{L}\p{N}_]{0,39}$/u.test(step.variable ?? '')) return '变量名应以汉字、字母或下划线开头，不能有空格';
    if (kind === 'compare' && !comparisons.has(step.operator ?? '')) return '请选择比较方式';
    if ((kind === 'add' || (kind === 'compare' && !['==','!=','in'].includes(step.operator!))) && typeof literal(step.text) !== 'number') return '请输入整数，例如 1 或 -1';
  }
  if (step.retries !== undefined && (!Number.isInteger(step.retries) || step.retries < 0 || step.retries > 10)) return '重试次数为 0 到 10';
  if (step.delay !== undefined && (step.delay < 0 || step.delay > 60)) return '重试间隔为 0 到 60 秒';
  if (kind === 'swipe') {
    const point = (a?: number, b?: number) => a !== undefined && b !== undefined && Number.isInteger(a) && Number.isInteger(b)
      && a >= 0 && a < 1920 && b >= 0 && b < 1080;
    if (!point(x,y) || !point(step.endX,step.endY)) return '请在画面内选择滑动起点和终点';
    if (x === step.endX && y === step.endY) return '滑动起点和终点不能相同';
    if (!step.durationMs || step.durationMs < 100 || step.durationMs > 5000) return '滑动时长应在 100 到 5000 毫秒之间';
  }
  if (kind === 'ocr' && !step.text?.trim()) return '请输入要点击的完整文字';
  if (kind === 'ocr' && (timeout < .1 || timeout > 300)) return '文字识别超时应在 0.1 到 300 秒之间';
  if (kind === 'sync' || kind === 'group') {
    if (!step.text?.trim() || [...step.text.trim()].length > 40) return '请输入 1 到 40 个字符的名称';
    if (kind === 'sync' && (timeout < 1 || timeout > 300)) return '同步超时应在 1 到 300 秒之间';
  }
  if (kind === 'popup' && (!Number.isInteger(count) || !count || count < 1 || count > 10)) return '连续处理次数应为 1 到 10 次';
  if (kind === 'instance' && (step.slot === undefined || step.slot < 0 || step.slot > 99)) return '请选择实例序号';
  if (step.roi) {
    const [left, top, width, height] = step.roi;
    if (left < 0 || top < 0 || width <= 0 || height <= 0 || left + width > 1920 || top + height > 1080) return '识别区域超出画面';
  }
  if (kind === 'tap' && ![x, y].every(n => n !== undefined && Number.isSafeInteger(n) && n >= 0)) return '请输入非负整数坐标';
  if (kind === 'sleep' && (seconds === undefined || seconds < 0)) return '请输入非负等待秒数';
  if (kind === 'repeat' && (count === undefined || !Number.isSafeInteger(count) || count < 1)) return '重复次数应为正整数';
  if (kind === 'click' || kind === 'wait' || kind === 'if' || kind === 'popup') {
    if (!path?.trim()) return '请选择目标图片';
    if (/^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)|\0/i.test(path)) return '请使用项目内的相对图片路径';
    if (threshold < 0 || threshold > 1) return '识别阈值应在 0 到 1 之间';
    if (kind !== 'if' && timeout < 0) return '超时秒数不能为负数';
  }
  return undefined;
}

export const containers: Kind[] = ['repeat', 'if', 'instance', 'popup', 'group','compare'];

function validateList(steps: Step[], parent = '', shared = true): string | undefined {
  for (const [index, step] of steps.entries()) {
    if (step.disabled) continue;
    const label = `${parent}第 ${index + 1} 步「${labels[step.kind]}」`;
    const message = problem(step);
    if (message) return `${label}：${message}`;
    if (step.kind === 'sync' && !shared) return `${label}：同步点不能放在指定实例或条件分支内`;
    if (containers.includes(step.kind)) {
      const common = shared && !['instance','if','compare'].includes(step.kind);
      const error = validateList(step.children ?? [], `${label} → `, common)
        ?? (step.kind === 'if' || step.kind === 'compare' ? validateList(step.otherwise ?? [], `${label} → 否则 → `, false) : undefined);
      if (error) return error;
    }
  }
  return undefined;
}

export function validateSteps(steps: Step[]): string | undefined {
  return isSteps(steps) ? validateList(steps) : '步骤格式无效，或嵌套超过 32 层';
}

export function compileSteps(steps: Step[], locations?: Map<number,string>): string {
  if (!isSteps(steps)) throw new Error('步骤格式无效，或嵌套超过 32 层');
  const lines = [prefix + JSON.stringify(steps), 'from autoflow import Game, Image', '', '',
    'def run(game: Game, 轮数: int = 1):', '    if 轮数 < 1:', '        raise ValueError("轮数应为正整数")'];
  // Keep unfinished drafts editable, but do not partially execute them outside the editor.
  const error = validateList(steps);
  if (error) lines.push(`    raise ValueError(${JSON.stringify(error)})`);
  const variables = lines[0].includes('"variable":');
  if (variables) lines.push('    variables = {}');
  lines.push('    for _ in range(轮数):');
  let handler = 0;
  function emit(list: Step[], indent: string, parent = ''): void {
    lines.push(`${indent}game.check()`);
    for (const [index, step] of list.entries()) {
      if (step.disabled) continue;
      const { kind, x, y, seconds = 0, timeout = 10, threshold = 0.85, count = 1 } = step;
      const roi = step.roi ? `, roi=(${step.roi.join(', ')})` : '';
      const image = `Image(${JSON.stringify(step.path ?? '')}${roi}, threshold=${threshold})`;
      const title = `${index + 1}. ${labels[kind]}`;
      const path = parent + (index + 1);
      const start = lines.length;
      const key = JSON.stringify(step.variable ?? '');
      const value = JSON.stringify(literal(step.text));
      let body = indent + '    ';
      // Do not impose Game.step's default five-minute deadline on a whole nested workflow.
      if (kind === 'group') {
        lines.push(`${indent}game.log(${JSON.stringify('动作组合：' + (step.text ?? ''))})`);
        emit(step.children ?? [], indent, path + '.');
      } else if (kind === 'popup') {
        const remove = `_remove_${handler++}`;
        lines.push(`${indent}${remove} = game.on_screen(${image}, lambda hit: game.tap(hit.x, hit.y), limit=${count})`,
          `${indent}try:`, `${body}game.frame()`);
        emit(step.children ?? [], body, path + '.');
        lines.push(`${indent}finally:`, `${body}${remove}()`);
      } else if (kind === 'instance') {
        const condition = step.slot === 0 ? 'game.index > 0' : `game.index == ${(step.slot ?? 1) - 1}`;
        lines.push(`${indent}if ${condition}:`);
        emit(step.children ?? [], body, path + '.');
      } else if (kind === 'repeat') {
        lines.push(`${indent}for _ in range(${count}):`, `${body}with game.step("${title}"):`, `${body}    game.check()`);
        emit(step.children ?? [], body, path + '.');
      } else if (kind === 'if' || kind === 'compare') {
        const op = comparisons.has(step.operator ?? '') ? step.operator : '==';
        const expression = kind === 'if' ? `game.visible(${image})` : op === 'in' ? `str(${value}) in str(variables[${key}])` : `variables[${key}] ${op} ${value}`;
        lines.push(`${indent}with game.step("${title}"):`);
        if (kind === 'compare') lines.push(`${body}if ${key} not in variables: raise ValueError(${JSON.stringify('请先设置变量：' + step.variable)})`);
        lines.push(`${body}匹配 = ${expression}`, `${indent}if 匹配:`);
        emit(step.children ?? [], body, path + '.');
        if (step.otherwise?.length) {
          lines.push(`${indent}else:`);
          emit(step.otherwise, body, path + 'b.');
        }
      } else {
        const retries = ['click','ocr','wait'].includes(kind) ? step.retries ?? 0 : 0;
        const random = step.randomOffset === undefined && step.randomMin === undefined && step.randomMax === undefined
          ? '' : `, random_offset=${step.randomOffset ?? clickDefaults.randomOffset}, random_interval=(${step.randomMin ?? clickDefaults.randomMin}, ${step.randomMax ?? clickDefaults.randomMax})`;
        const duration = kind === 'sleep' ? seconds : timeout + retries * (timeout + (step.delay ?? 1)) + (step.randomMax ?? 0);
        lines.push(`${indent}with game.step("${title}", timeout=${Math.max(300, duration + 10)}):`);
        const base = body;
        if (retries) {
          lines.push(`${base}from autoflow import ScreenTimeout`, `${base}for attempt in range(${retries + 1}):`, `${base}    try:`);
          body += '        ';
        }
        switch (kind) {
          case 'set': lines.push(`${body}variables[${key}] = ${value}`); break;
          case 'add': lines.push(`${body}if type(variables.get(${key}, 0)) is not int: raise ValueError(${JSON.stringify('变量不是整数：' + step.variable)})`,`${body}variables[${key}] = variables.get(${key}, 0) + ${value}`); break;
          case 'ocr': lines.push(`${body}game.click_text(${JSON.stringify(step.text?.trim() ?? '')}, timeout=${timeout}${random})`); break;
          case 'swipe': lines.push(`${body}game.swipe(${x ?? 0}, ${y ?? 0}, ${step.endX ?? 0}, ${step.endY ?? 0}, duration_ms=${step.durationMs ?? 500})`); break;
          case 'sync': lines.push(`${body}from autoflow import sync`, `${body}sync(game, ${JSON.stringify(step.text?.trim() ?? '')}, timeout=${timeout})`); break;
          case 'tap': lines.push(`${body}game.tap(${x ?? 0}, ${y ?? 0}${random})`); break;
          case 'sleep': lines.push(`${body}game.sleep(${seconds})`); break;
          case 'click': lines.push(`${body}game.click(${image}, timeout=${timeout}, page=True${random})`); break;
          case 'wait': lines.push(`${body}game.wait(${image}, timeout=${timeout})`); break;
          case 'log': {
            const text = step.text ?? '';
            const parts = variables ? text.split(/(\{[\p{L}_][\p{L}\p{N}_]*\})/u) : [text];
            lines.push(`${body}game.log(${parts.map((s,i) => i % 2 ? `str(variables[${JSON.stringify(s.slice(1,-1))}])` : JSON.stringify(s)).join(' + ')})`); break;
          }
          case 'stop': lines.push(`${body}return`); break;
        }
        if (retries) lines.push(`${body}break`,`${base}    except ScreenTimeout:`,`${body}if attempt >= ${retries}: raise`,`${body}game.log(f"未找到目标，重试 {attempt + 1}/${retries}")`,`${body}game.sleep(${step.delay ?? 1})`);
      }
      if (locations) for (let line = start + 1; line <= lines.length; line++) if (!locations.has(line)) locations.set(line, path);
    }
  }
  emit(steps, '        ');
  return lines.join('\n') + '\n';
}

// Only migrate complete import lines emitted by the original v1 compiler.
// The full body must still round-trip before we allow visual editing.
export function normalizeStepSource(source: string): string {
  const text = source.replace(/\r\n/g, '\n');
  if (!text.startsWith(prefix)) return text;
  return text.replace(/^from src\.oooonmyoji\.sdk import Game, Image$/gm, 'from autoflow import Game, Image')
    .replace(/^( +)from src\.oooonmyoji\.sdk import ScreenTimeout$/gm, '$1from autoflow import ScreenTimeout')
    .replace(/^( +)from src\.oooonmyoji\.sdk\.barrier import sync$/gm, '$1from autoflow import sync');
}

export function parseSteps(source: string): Step[] | undefined {
  const normalized = normalizeStepSource(source);
  if (!normalized.startsWith(prefix)) return undefined;
  try {
    const steps: unknown = JSON.parse(normalized.slice(prefix.length, normalized.indexOf('\n')));
    return isSteps(steps) && compileSteps(steps) === normalized ? steps : undefined;
  } catch {
    return undefined;
  }
}
