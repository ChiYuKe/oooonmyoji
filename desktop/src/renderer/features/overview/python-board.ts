import { pythonTree, type PyBlock, type PyField } from './python-tree';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { ArrowUp, ChevronRight, CodeXml, CornerDownLeft, createElement, Database, FileText, GitBranch,
  Import, Layers, ListTree, Play, Plus, Repeat2, SquareFunction, Trash2, TriangleAlert } from 'lucide';
import { changeBlock, editFields, swapBlocks, wholeStatement } from './python-blocks';
import type { scriptEditor } from './script-editor';
import type { LocalScript, StudioApi } from '../../../shared/contracts';
import { captureStep } from './step-capture';
import './python-board.css';

const snippets = new Map([
  ['等待', 'game.sleep(1)'], ['点击坐标', 'game.tap(960, 540)'], ['记录日志', 'game.log("完成")'],
  ['点击文字', 'game.click_text("挑战", timeout=10)'], ['循环', 'for _ in range(3):\n    game.check()'],
  ['条件判断', 'if game.index == 0:\n    pass\nelse:\n    pass'], ['自定义 Python', ''],
]);
function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag);
  node.className = cls; node.textContent = text;
  return node;
}
function button(text: string, run: () => void, title = text) {
  const node = element('button', '', text);
  node.type = 'button'; node.title = title; node.onclick = run;
  return node;
}

function tool(icon: typeof Plus, title: string, run: () => void) {
  const node = button('', run, title);
  node.ariaLabel = title;
  node.append(createElement(icon));
  return node;
}

const icons = { definition: SquareFunction, branch: GitBranch, data: Database, note: FileText, action: Play };
function stepTitle(block: PyBlock, sourceLine: string, tree: ReturnType<typeof pythonTree>['tree']) {
  const label = block.label;
  const image = label.endsWith(' · 图片模板') && label.startsWith('赋值 · ');
  const kind = image ? '图片模板' : label.split(' ', 1)[0];
  const tone = /^(导入|函数|类|装饰器)$/.test(kind) ? 'definition'
    : /^(如果|否则|条件|遍历|匹配|模式|断言|尝试|捕获|最终|跳出|下一次)/.test(kind) ? 'branch'
    : /^(图片模板|加载资源|赋值)$/.test(kind) ? 'data'
    : /^(说明|注释|占位|Python)$/.test(kind) ? 'note' : 'action';
  const badge = element('span', 'py-kind', kind);
  const icon = kind === '导入' ? Import : kind === '步骤' ? Layers : kind === '返回' ? CornerDownLeft
    : kind === '抛出异常' ? TriangleAlert : kind.includes('循环') ? Repeat2 : icons[tone];
  badge.prepend(createElement(icon));
  const path = image && block.fields.find(field => field.label === '路径' && field.kind === 'string');
  const summary = path ? `${label.slice('赋值 · '.length, -' · 图片模板'.length)}   ${path.value}`
    : kind === '说明' ? sourceLine.replace(/^[ru]*(?:"""|'''|"|')|(?:"""|'''|"|')$/gi, '') || sourceLine
    : sourceLine;
  const preview = element('small');
  const text = summary.slice(0, 240);
  if (tone === 'note' || path) preview.textContent = text;
  else {
    let cursor = block.from;
    const end = cursor + text.length;
    highlightTree(tree, classHighlighter, (from, to, cls) => {
      preview.append(text.slice(cursor - block.from, from - block.from),
        element('span', cls, text.slice(from - block.from, to - block.from)));
      cursor = to;
    }, cursor, end);
    preview.append(text.slice(cursor - block.from));
  }
  if (summary.length > text.length) preview.append('…');
  return { badge, preview, tone };
}

type BoardActions = {
  helper?: boolean;
  api: StudioApi; device: () => string | undefined; jump: (line: number) => void;
  inspect: (source: string) => Promise<LocalScript>; applied: (meta: LocalScript) => void; report: (message: string) => void;
};
export function pythonBoard(host: HTMLElement, editor: ReturnType<typeof scriptEditor>, locations: Map<number, string>,
  { api, device, jump, inspect, applied, report, helper }: BoardActions) {
  const collapsed = new Set<string>();
  function draw() {
    const source = editor.read();
    const { blocks, errors, tree } = pythonTree(source);
    const scroll = host.scrollTop;
    locations.clear();
    const header = element('header', 'sb-top py-tree-top');
    const undo = button('撤销', () => { editor.undo(); draw(); });
    const redo = button('重做', () => { editor.redo(); draw(); });
    undo.disabled = !editor.canUndo(); redo.disabled = !editor.canRedo();
    const nav = element('select'); nav.ariaLabel = '定位函数'; nav.add(new Option('定位函数…', ''));
    nav.onchange = () => {
      host.querySelector(`[data-step-index="${nav.value}"]`)?.scrollIntoView({block:'start'});
      nav.value = '';
    };
    header.append(createElement(ListTree), element('strong', '', helper ? '模块步骤' : '脚本步骤'), element('small', '', '点击步骤编辑参数 · 点击行号查看源码'), nav, undo, redo);
    host.replaceChildren(header);
    if (errors.length) {
      host.append(element('p', '', `第 ${errors.slice(0,4).join('、')} 行暂时无法解析。原文已保留，请在 Python 中检查。`),
        button('定位到 Python', () => jump(errors[0])));
      return;
    }
    if (!blocks.length) host.append(helper ? button('添加函数', () => {
      editor.replace(source + '\n\ndef 示例函数(game):\n    pass\n');
      draw();
    }) : button('编写 Python 入口', () => jump(1)));
    function edit(block: PyBlock, action: 'fields' | 'replace' | 'insert' | 'delete' | 'swap', prior?: PyBlock) {
      const dialog = element('dialog', 'py-block-edit');
      const form = element('form');
      const original = source.slice(block.from, block.to);
      const inputs: [PyField, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement][] = [];
      const code = element('textarea'); code.spellcheck = false; code.ariaLabel = '代码块';
      const position = element('select'); position.ariaLabel = '插入位置';
      position.add(new Option('在此步骤后', 'after')); position.add(new Option('在此步骤前', 'before'));
      const error = element('output'); error.role = 'alert';
      form.append(element('strong', '', `L${block.line} · ${block.label}`));
      if (action === 'fields') {
        for (const field of block.fields) {
          const row = element('label', '', field.label);
          const input = field.kind === 'boolean' ? element('select') : /[\r\n]/.test(field.value) ? element('textarea') : element('input');
          if (input instanceof HTMLSelectElement) input.append(new Option('是', 'True'), new Option('否', 'False'));
          input.value = field.value; input.spellcheck = false;
          if (field.kind === 'expression') input.title = 'Python 表达式';
          inputs.push([field, input]); row.append(input); form.append(row);
          if (field.kind === 'string' && field.label.endsWith('路径')) {
            const preview = element('div', 'py-template');
            const image = element('img'); image.alt = '目标模板'; image.hidden = true;
            async function refresh() {
              const path = input.value;
              image.hidden = true;
              if (!/^assets\/templates\/.+\.(png|webp|jpe?g)$/i.test(path) || path.includes('..')) return;
              try {
                const data = (await api.readAssetData([path]))[0]?.dataUrl;
                if (data && path === input.value) { image.src = data; image.hidden = false; }
              } catch { /* A missing template must not prevent editing its path. */ }
            }
            input.onchange = refresh; void refresh();
            preview.append(image, button('框选图片', async () => {
              try {
                const picked = await captureStep(api, device(), 'image', host.ownerDocument);
                if (picked?.path && dialog.open) { input.value = picked.path; await refresh(); }
              } catch (reason) { error.textContent = String(reason); }
            }), element('small', '', '只替换模板，保留原识别区域。'));
            form.append(preview);
          }
        }
        form.append(element('pre', '', original));
      } else if (action === 'insert') {
        const choices = element('select'); choices.ariaLabel = '步骤类型';
        const options = helper && blocks.includes(block)
          ? new Map([['函数', 'def 新函数(game):\n    pass'], ['自定义 Python', '']])
          : snippets;
        for (const key of options.keys()) choices.add(new Option(key, key));
        choices.onchange = () => { code.value = options.get(choices.value)!; };
        code.value = options.get(choices.value)!;
        form.append(position, choices, element('small', '', '自动沿用当前缩进。请确认当前作用域中的变量可用。'), code);
      } else if (action === 'replace') {
        code.value = original;
        form.append(element('small', '', '首行缩进由编辑器保留，后续行使用源码中的缩进。'), code);
      } else {
        form.append(element('p', '', action === 'delete' ? '删除整个步骤及其子步骤？若需保留空分支，请改为 pass。' : '将此步骤移至上一步之前？'), element('pre', '', original));
      }
      const footer = element('footer');
      const submit = element('button', 'py-primary', action === 'delete' ? '确认删除' : '应用');
      const cancel = button('取消', () => dialog.close());
      footer.append(cancel, submit); form.append(error, footer); dialog.append(form); host.append(dialog);
      dialog.onclose = () => dialog.remove();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        try {
          const changed = inputs.filter(([field, input]) => input.value !== field.value.replace(/\r\n?/g, '\n'));
          const next = action === 'fields' ? editFields(source, changed.map(([field, input]) => [field, input.value]))
            : action === 'swap' ? swapBlocks(source, prior!, block)
            : changeBlock(source, block, action === 'insert' ? position.value === 'before' ? 'before' : 'after' : action, code.value);
          if (next === source) { dialog.close(); return; }
          const invalid = pythonTree(next).errors;
          if (invalid.length) throw Error(`请检查第 ${invalid[0]} 行的语法与缩进。`);
          submit.disabled = true; error.textContent = '正在检查…';
          const meta = await inspect(next);
          if (!dialog.open || !dialog.isConnected) return;
          if (editor.read() !== source) throw Error('源码已更改，请重新打开步骤。');
          editor.replace(next); applied(meta); dialog.close(); draw();
        } catch (reason) { error.textContent = reason instanceof Error ? reason.message : String(reason); }
        finally { submit.disabled = false; }
      };
      dialog.showModal();
    }
    function list(parent: HTMLElement, items: PyBlock[], prefix = '', depth = 0) {
      items.forEach((block, i) => {
        const path = prefix + (i + 1);
        const card = element('article', 'sb-card py-node'); card.dataset.stepIndex = path;
        const head = element('div', 'sb-head');
        const line = button(String(block.line), () => jump(block.line), '定位 Python 源码'); line.className = 'py-line';
        line.ariaLabel = `定位 Python 源码第 ${block.line} 行`;
        const title = button('', () => edit(block, block.fields.length ? 'fields' : 'replace'), '编辑步骤');
        title.className = 'sb-name';
        const raw = source.slice(block.from, block.to);
        const { badge, preview, tone } = stepTitle(block, raw.split('\n', 1)[0], tree);
        card.dataset.tone = tone;
        card.style.setProperty('--depth', String(depth));
        title.append(badge, preview);
        if (!prefix && /^def |^async def /.test(raw)) nav.add(new Option(block.label, path));
        locations.set(block.line, path);
        card.append(head); parent.append(card);
        if (block.children.length) {
          const nested = element('div', 'sb-list'); card.append(nested);
          const toggle = tool(ChevronRight, '展开或折叠', () => {
            if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
            fold();
          });
          function fold() {
            nested.hidden = collapsed.has(path);
            count.hidden = !nested.hidden;
            toggle.setAttribute('aria-expanded', String(!nested.hidden));
          }
          const count = element('span', 'py-count', `${block.children.length} 个子步骤`);
          title.append(count);
          toggle.className = 'py-fold';
          toggle.ariaLabel = `展开或折叠${block.label}`;
          fold(); head.append(toggle); list(nested, block.children, path + '.', depth + 1);
        }
        head.append(line, title, tool(CodeXml, '编辑代码块', () => edit(block, 'replace')));
        if (wholeStatement(source, block)) {
          const prior = items[i - 1];
          if (prior && wholeStatement(source, prior)) head.append(tool(ArrowUp, '上移', () => edit(block, 'swap', prior)));
          head.append(tool(Plus, '插入步骤', () => edit(block, 'insert')), tool(Trash2, '删除步骤', () => edit(block, 'delete')));
        }
      });
    }
    list(host, blocks); nav.hidden = nav.length === 1;
    host.scrollTop = scroll;
  }
  try { draw(); }
  catch (error) {
    report(`无法生成步骤：${String(error)}。源码未改动。`); jump(1);
  }
}
