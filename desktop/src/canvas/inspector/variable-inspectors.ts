/**
 * 工作流/变量详情渲染：连线上限、工作流设置、变量列表与定义/引用控件。
 * 原 `workflow-editor.js` 的 renderEdgeInspector 至 valueBindingMenu 区间。
 *
 * 渲染函数只读取文档与状态，编辑通过注入命令回调完成。
 */
import type { Ui } from '../ui/elements';
import type { CanvasState } from '../state/canvas-state';
import { detachedInstanceRuns } from '../model/instance-runs';
import {
  COLOR_PATTERN, KEY_NAMES, KEY_PATTERN, NUMERIC_TYPES, PARAMETER_TYPES, STRING_TYPES,
  keyOptionLabel, parameterTypeLabel,
} from '../../shared/parameter-types';
import { paramColorSwatch, paramPointParts } from '../render/param-rows';

type UiNode = any;

/**
 * 数组元素卡的折叠状态：键是「变量键 + 元素路径」，值是折叠的下标集合。
 * 放在模块级是因为详情栏每次编辑都会重建 DOM，折叠状态不能随 DOM 一起丢。
 */
const collapsedArrayItems = new Map<string, Set<number>>();

export interface VariableInspectorsDeps {
  state: Omit<CanvasState, 'raw'> & { raw: any };
  mutate(fn: () => void): void;
  UI: Ui;
  el(tag: string, className?: string, text?: string): UiNode;
  $(id: string): HTMLElement;
  nodeById(id: string): any;
  clone<T>(value: T): T;
  toast(message: string, isError?: boolean): void;
  defaultValue(definition: any): any;
  allRefs(node: any, definition?: any, includePossible?: boolean): string[];
  referenceLabel(ref: string): string;
  fieldLabel(name: string): string;
  /** 动作显示名：面板的节点分组头用它说明「这是个什么节点」。 */
  actionLabel?(name: string): string;
  disconnect(nodeId: string, childId: string): void;
  bindAssetPreview(input: UiNode): void;
  openAssetBrowser(...args: any[]): void;
  openWorkflowBrowser(...args: any[]): void;
  variableCards(): Record<string, any>;
  variableLinks(): Record<string, any>;
  clearVariableCardSelection(): void;
  renameVariable?(scope: string, oldName: string, name: string): void;
  removeVariable?(scope: string, name: string): void;
  /** 观看端确认后的强制删除：引用一并清掉。 */
  deleteVariable?(scope: string, name: string): void;
  variableReferenceCount?(scope: string, name: string): number;
  /** 与壳层通信：把引用清单交给「变量引用」面板。 */
  vscode: { postMessage(message: unknown): void };
  VariableSystem: Record<string, any>;
  selectInput(value: unknown, options: Array<{ value: string; label: string }>, onChange: (value: string) => void, className?: string): UiNode;
  textInput(value: unknown, onChange: (value: string) => void, options?: Record<string, unknown>): UiNode;
  checkbox(value: boolean, onChange: (value: boolean) => void): UiNode;
  field(body: UiNode, label: string, hint?: string): UiNode;
  section(body: UiNode, title: string, action?: UiNode): UiNode;
  clearInspector(title: string): UiNode;
}

export function createVariableInspectors(deps: VariableInspectorsDeps) {
  const {
    state, mutate, UI, el, $, nodeById, clone, toast, defaultValue, allRefs, referenceLabel, fieldLabel,
    disconnect, bindAssetPreview, openAssetBrowser, openWorkflowBrowser, variableCards, variableLinks, clearVariableCardSelection, VariableSystem,
    vscode,
    selectInput, textInput, checkbox, field, section, clearInspector,
  } = deps;
  /** 改名影响范围待确认：壳层弹确认框期间暂存，确认后按它真正改名。 */
  let pendingRename: { scope: 'inputs' | 'variables'; oldName: string; name: string } | undefined;
  function renderEdgeInspector(): void {
    const edge = state.selectedEdge;
    const body = clearInspector('连接');
    if (!edge) return;
    section(body, '父子关系');
    const from = field(body, '父节点'); from.appendChild(el('div', 'readonly-value', edge.parent));
    const to = field(body, '子节点'); to.appendChild(el('div', 'readonly-value', edge.child));
    const parent = nodeById(edge.parent); const index = parent && parent.children ? parent.children.indexOf(edge.child) : -1;
    const order = field(body, '执行顺序'); order.appendChild(el('div', 'readonly-value', index >= 0 ? String(index + 1) : '—'));
    const remove = el('button', 'danger full-command', '断开连接'); remove.addEventListener('click', () => { mutate(() => disconnect(edge.parent, edge.child)); state.selectedEdge = null; }); body.appendChild(remove);
  }

  function renderLimitControl(body: UiNode, label: string, key: string, fallback: any, parse: (value: string) => any, options?: any): void {
    const limits = state.raw.limits && typeof state.raw.limits === 'object' && !Array.isArray(state.raw.limits) ? state.raw.limits : null;
    const enabled = Boolean(limits) && typeof limits[key] === 'number';
    const row = field(body, label);
    const shell = el('div', 'inline-control');
    const toggle = el('label', 'check-label');
    toggle.appendChild(checkbox(enabled, (value) => mutate(() => {
      const target = state.raw.limits && typeof state.raw.limits === 'object' && !Array.isArray(state.raw.limits) ? state.raw.limits : (state.raw.limits = {});
      if (value) target[key] = fallback;
      else {
        delete target[key];
        if (!Object.keys(target).length) delete state.raw.limits;
      }
    })));
    toggle.appendChild(el('span', '', '启用'));
    shell.appendChild(toggle);
    const input = textInput(enabled ? limits[key] : fallback, (value) => mutate(() => {
      const target = state.raw.limits && typeof state.raw.limits === 'object' && !Array.isArray(state.raw.limits) ? state.raw.limits : (state.raw.limits = {});
      if (typeof target[key] === 'number') target[key] = parse(value);
    }), options);
    input.disabled = !enabled;
    shell.appendChild(input);
    row.appendChild(shell);
  }

  function renderWorkflowInspector(): void {
    const body = clearInspector('工作流设置');
    section(body, '标识');
    field(body, 'ID').appendChild(textInput(state.raw.id || '', (value) => mutate(() => { state.raw.id = value.trim(); })));
    field(body, '版本').appendChild(textInput(state.raw.version || '4.0.0', (value) => mutate(() => { state.raw.version = value.trim(); })));
    const descriptionRow = field(body, '描述', '用于说明脚本用途，并显示在子工作流选择器中');
    const description = el('textarea', 'workflow-description-input');
    description.value = typeof state.raw.description === 'string' ? state.raw.description : '';
    description.placeholder = '说明这个工作流的用途';
    description.addEventListener('change', () => mutate(() => { state.raw.description = description.value.trim(); }));
    descriptionRow.appendChild(description);
    section(body, '运行限制');
    body.appendChild(el('div', 'field-hint', '默认不开启；开启后按设定值终止运行。'));
    renderLimitControl(body, '总超时（秒）', 'timeout_seconds', 300, (value) => Math.max(0.001, parseFloat(value || '300')), { type: 'number', min: 0.001 });
    renderLimitControl(body, '最大节点执行数', 'max_steps', 1000, (value) => Math.max(1, parseInt(value || '1000', 10)), { type: 'number', min: 1, step: 1 });
    const resolution = Array.isArray(state.raw.resolution) ? state.raw.resolution : [1920, 1080];
    const resolutionRow = field(body, '参考分辨率'); const inline = el('div', 'inline-control');
    inline.appendChild(textInput(resolution[0], (value) => mutate(() => { state.raw.resolution[0] = Math.max(1, parseInt(value || '1', 10)); }), { type: 'number', min: 1 }));
    inline.appendChild(textInput(resolution[1], (value) => mutate(() => { state.raw.resolution[1] = Math.max(1, parseInt(value || '1', 10)); }), { type: 'number', min: 1 })); resolutionRow.appendChild(inline);
  }

  const DEFINITION_TYPES: readonly string[] = PARAMETER_TYPES;

  function sameDefinitionValue(left: any, right: any): boolean {
    try { return JSON.stringify(left) === JSON.stringify(right); } catch { return left === right; }
  }

  function definitionAcceptsValue(type: string, value: any): boolean {
    if (type === 'any') return true;
    if (type === 'string' || type === 'asset' || type === 'path' || type === 'workflow') return typeof value === 'string';
    if (type === 'enum') return typeof value === 'string';
    if (type === 'key') return typeof value === 'string' && new RegExp(KEY_PATTERN).test(value);
    if (type === 'color') return typeof value === 'string' && new RegExp(COLOR_PATTERN).test(value);
    if (type === 'number' || type === 'duration') return typeof value === 'number' && Number.isFinite(value);
    if (type === 'integer') return Number.isInteger(value);
    if (type === 'boolean') return typeof value === 'boolean';
    if (type === 'point') {
      if (Array.isArray(value)) return value.length === 2 && value.every((item) => Number.isFinite(Number(item)));
      return value !== null && typeof value === 'object'
        && Number.isFinite(Number((value as any).x)) && Number.isFinite(Number((value as any).y));
    }
    if (type === 'rect') return Array.isArray(value) && value.length === 4 && value.every(Number.isInteger);
    if (type === 'array') return Array.isArray(value);
    if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
    return false;
  }

  function changeDefinitionType(definition: any, type: string): void {
    definition.type = type;
    if (!(NUMERIC_TYPES as readonly string[]).includes(type)) { delete definition.min; delete definition.max; }
    if (!(STRING_TYPES as readonly string[]).includes(type)) { delete definition.min_length; delete definition.max_length; }
    if (type !== 'array') { delete definition.min_items; delete definition.max_items; delete definition.items; }
    if (type !== 'object') delete definition.properties;
    if (type === 'enum' && (!Array.isArray(definition.enum) || !definition.enum.length)) definition.enum = ['选项 1'];
    if (Object.prototype.hasOwnProperty.call(definition, 'default') && !definitionAcceptsValue(type, definition.default)) delete definition.default;
    if (Array.isArray(definition.enum)) {
      definition.enum = definition.enum.filter((value: any) => definitionAcceptsValue(type, value));
      if (!definition.enum.length) {
        if (type === 'enum') definition.enum = ['选项 1'];
        else delete definition.enum;
      }
    }
  }

  function initialDefinitionValue(definition: any): any {
    if (Array.isArray(definition.enum) && definition.enum.length) return clone(definition.enum[0]);
    return defaultValue({ type: definition.type, enum: definition.enum });
  }

  /** 坐标点：两个整数输入（X/Y），改动一个轴时保留另一个轴当前输入的值。 */
  function pointValueControl(value: any, set: (value: any) => void): UiNode {
    const shell = el('div', 'definition-point-control');
    const parts = paramPointParts(value);
    const inputs: Record<string, UiNode> = {};
    const axisChange = (axis: 'x' | 'y', next: unknown): any => {
      const other: 'x' | 'y' = axis === 'x' ? 'y' : 'x';
      const sibling = inputs[other];
      const siblingRaw = sibling && sibling.value !== undefined && sibling.value !== '' ? sibling.value : parts[other];
      const number = Number(next);
      const siblingNumber = Number(siblingRaw);
      return {
        ...parts,
        [axis]: Number.isFinite(number) ? Math.round(number) : 0,
        [other]: Number.isFinite(siblingNumber) ? Math.round(siblingNumber) : parts[other],
      };
    };
    (['x', 'y'] as const).forEach((axis) => {
      const input = textInput(parts[axis], (next) => set(axisChange(axis, next)), { type: 'number', step: 1, 'aria-label': axis.toUpperCase() });
      inputs[axis] = input;
      shell.appendChild(input);
    });
    return shell;
  }

  /** 颜色：文本 + 原生取色器，两边同步。 */
  function colorValueControl(value: any, set: (value: any) => void): UiNode {
    const shell = el('div', 'inline-control');
    const input = textInput(value ?? '', set, { placeholder: '#rrggbb' });
    shell.appendChild(input);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'definition-color-picker';
    picker.value = paramColorSwatch(value) || '#000000';
    picker.title = '选择颜色';
    picker.addEventListener('input', () => { input.value = picker.value; set(picker.value); });
    shell.appendChild(picker);
    return shell;
  }

  /** 按键：文本 + 常用按键选择器（选中后回填文本）。 */
  function keyValueControl(value: any, set: (value: any) => void): UiNode {
    const shell = el('div', 'inline-control');
    const input = textInput(value ?? '', set, { placeholder: 'BACK' });
    const picker = el('select', 'ui-select definition-key-picker') as HTMLSelectElement;
    const blank = el('option', '', '常用按键') as HTMLOptionElement;
    blank.value = '';
    picker.appendChild(blank);
    for (const name of KEY_NAMES) {
      const option = el('option', '', keyOptionLabel(name)) as HTMLOptionElement;
      option.value = name;
      picker.appendChild(option);
    }
    picker.value = (KEY_NAMES as readonly string[]).includes(String(value)) ? String(value) : '';
    picker.addEventListener('change', () => {
      if (!picker.value) return;
      input.value = picker.value;
      set(picker.value);
    });
    shell.appendChild(input);
    shell.appendChild(picker);
    return shell;
  }

  /** 时长：数值 + 秒单位。 */
  function durationValueControl(definition: any, value: any, set: (value: any) => void): UiNode {
    const shell = el('div', 'inline-control');
    shell.appendChild(textInput(value, (next) => set(parseFloat(next || '0')), {
      type: 'number', min: definition.min, max: definition.max, step: 'any',
    }));
    shell.appendChild(el('span', 'definition-unit', '秒'));
    return shell;
  }

  /** 枚举选项编辑：新增/删除/改名，并保持默认值合法。 */
  function enumOptionsControl(definition: any, after: () => void): UiNode {
    const shell = el('div', 'definition-enum-options');
    const options: any[] = Array.isArray(definition.enum) ? definition.enum : [];
    options.forEach((option, index) => {
      const row = el('div', 'definition-enum-row');
      row.appendChild(textInput(String(option), (next) => mutate(() => {
        definition.enum[index] = next;
        if (sameDefinitionValue(definition.default, option)) definition.default = next;
        after();
      }), { placeholder: '选项值' }));
      row.appendChild(UI.button({
        label: '删除',
        onClick: () => mutate(() => {
          definition.enum.splice(index, 1);
          if (!definition.enum.length) definition.enum = ['选项 1'];
          if (!definition.enum.some((item: any) => sameDefinitionValue(item, definition.default))) definition.default = clone(definition.enum[0]);
          after();
        }),
      }));
      shell.appendChild(row);
    });
    shell.appendChild(UI.button({
      label: '添加选项',
      onClick: () => mutate(() => {
        definition.enum = [...options, `选项 ${options.length + 1}`];
        after();
      }),
    }));
    return shell;
  }

  /** 从当前值推断结构：清单/旧文档没写 items、properties 时也给出结构化控件，而不是原始 JSON。 */
  function inferredDefinition(value: any): any {
    if (Array.isArray(value)) return { type: 'array', items: inferredDefinition(value[0]) };
    if (value !== null && typeof value === 'object') {
      const properties: Record<string, any> = {};
      for (const [key, item] of Object.entries(value)) properties[key] = inferredDefinition(item);
      return { type: 'object', properties };
    }
    if (typeof value === 'number') return { type: 'number' };
    if (typeof value === 'boolean') return { type: 'boolean' };
    return { type: 'string' };
  }

  /** 固定长度数组（如随机间隔的 [min, max]）：正好给 N 个元素输入框，不提供增删。 */
  function fixedArrayLength(definition: any): number | null {
    const min = definition.min_items;
    const max = definition.max_items;
    if (!Number.isInteger(min) || min !== max) return null;
    return min >= 1 && min <= 8 ? min : null;
  }

  /** 数组元素定义：优先用清单声明，其次按默认值推断，最差也按字符串给一行输入。 */
  function arrayItemDefinition(definition: any, value: any): any {
    const declared = definition.items;
    if (declared && typeof declared === 'object' && !Array.isArray(declared)) return declared;
    const sample = Array.isArray(value) && value.length ? value[0] : definition.default;
    if (Array.isArray(sample) && sample.length) return inferredDefinition(sample[0]);
    if (sample !== undefined && sample !== null && typeof sample !== 'object') return inferredDefinition(sample);
    return { type: 'string' };
  }

  /** 对象字段定义：只认清单声明；没有声明就走动态字段行（键名可由用户增删）。 */
  function objectProperties(definition: any): Record<string, any> | null {
    const declared = definition.properties;
    return declared && typeof declared === 'object' && Object.keys(declared).length ? declared : null;
  }

  /** 无字段定义的 object/any：按「字段名 + 值」行编辑，可增删，避免用户直接写 JSON。 */
  function dynamicObjectControl(definition: any, value: any, assign: (value: any) => void, options: any): UiNode {
    const shell = el('div', 'variable-map-value');
    // 每次编辑都基于最新值重建（同一屏内连续编辑不会互相覆盖）。
    let current: Record<string, any> = value !== null && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
    // 字段控件自身的 mutate 已经记过撤销；按钮要自己记一次。
    const commit = (next: Record<string, any>): void => { current = next; assign(next); };
    const apply = (next: Record<string, any>): void => { current = next; mutate(() => assign(next)); };
    const rename = (from: string, to: string): boolean => {
      const next = String(to || '').trim();
      if (!next || next === from) return false;
      if (Object.prototype.hasOwnProperty.call(current, next)) { toast(`字段「${next}」已存在`, true); return false; }
      const updated: Record<string, any> = {};
      for (const [key, item] of Object.entries(current)) updated[key === from ? next : key] = item;
      apply(updated);
      return true;
    };
    Object.entries(current).forEach(([key, item]) => {
      const row = el('div', 'variable-map-row');
      row.appendChild(textInput(key, (next) => rename(key, next), { placeholder: '字段名' }));
      row.appendChild(definitionValueControl(inferredDefinition(item), item, (next) => commit({ ...current, [key]: next }), options));
      row.appendChild(UI.button({ label: '删除', onClick: () => {
        const updated: Record<string, any> = { ...current };
        delete updated[key];
        apply(updated);
      } }));
      shell.appendChild(row);
    });
    shell.appendChild(UI.button({ label: '添加字段', onClick: () => {
      let index = Object.keys(current).length + 1;
      let key = `字段 ${index}`;
      while (Object.prototype.hasOwnProperty.call(current, key)) { index += 1; key = `字段 ${index}`; }
      apply({ ...current, [key]: '' });
    } }));
    return shell;
  }

  function definitionValueControl(definition: any, value: any, assign: (value: any) => void, options: any = {}): UiNode {
    const set = (next: any) => mutate(() => assign(next));
    const type = definition.type || 'any';
    if (type === 'object') {
      const properties = objectProperties(definition);
      if (!properties) return dynamicObjectControl(definition, value, assign, options);
      const shell = el('div', 'variable-struct-value');
      let current: Record<string, any> = value !== null && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
      const commit = (next: Record<string, any>): void => { current = next; assign(next); };
      for (const [key, child] of Object.entries<any>(properties)) {
        const row = field(shell, child.display_name || fieldLabel(key));
        const item = current[key] === undefined ? initialDefinitionValue(child) : current[key];
        // 带上字段路径，嵌套数组的折叠状态才互不串味。
        row.appendChild(definitionValueControl(child, item, next => commit({ ...current, [key]: next }), { ...options, path: `${options.path ?? ''}/${key}` }));
      }
      return shell;
    }
    if (type === 'array') {
      const itemDefinition = arrayItemDefinition(definition, value);
      let items: any[] = Array.isArray(value) ? value.slice() : [];
      // 元素控件自己记撤销；增删按钮要自己记一次。
      const commit = (next: any[]): void => { items = next; assign(next); };
      const apply = (next: any[]): void => { items = next; set(next); };
      const shell = el('div', 'variable-array-value');
      const path = typeof options.path === 'string' ? options.path : '';
      const collapseKey = `${typeof options.key === 'string' ? options.key : ''}${path}`;
      let collapsed = collapseKey ? collapsedArrayItems.get(collapseKey) : undefined;
      if (!collapsed) {
        collapsed = new Set<number>();
        if (collapseKey) collapsedArrayItems.set(collapseKey, collapsed);
      }
      /** 元素卡：标题行（序号 + 可折叠 + 可选删除）在上，元素控件在下；折叠只切 class，不重渲染。 */
      const buildItem = (index: number, control: UiNode | null, removable: boolean): UiNode => {
        const row = el('div', 'variable-array-item');
        if (control) row.appendChild(control);
        const head = el('div', 'variable-array-item-head');
        const toggle = el('button', 'variable-array-item-toggle');
        const sync = (): void => {
          const folded = collapsed!.has(index);
          toggle.textContent = `${folded ? '▸' : '▾'} 元素 ${index + 1}`;
          row.className = folded ? 'variable-array-item collapsed' : 'variable-array-item';
        };
        toggle.addEventListener('click', () => {
          if (collapsed!.has(index)) collapsed!.delete(index); else collapsed!.add(index);
          sync();
        });
        sync();
        head.appendChild(toggle);
        if (removable) head.appendChild(UI.button({ label: '删除', onClick: () => apply(items.filter((_: any, i: number) => i !== index)) }));
        row.appendChild(head);
        return row;
      };
      const fixed = fixedArrayLength(definition);
      if (fixed !== null) {
        while (items.length < fixed) items.push(initialDefinitionValue(itemDefinition));
        for (let index = 0; index < fixed; index += 1) {
          shell.appendChild(buildItem(index, definitionValueControl(itemDefinition, items[index], next => {
            const updated = items.slice();
            updated[index] = next;
            commit(updated);
          }, { ...options, path: `${path}/${index}` }), false));
        }
        return shell;
      }
      items.forEach((item: any, index: number) => {
        shell.appendChild(buildItem(index, definitionValueControl(itemDefinition, item, next => {
          const updated = items.slice();
          updated[index] = next;
          commit(updated);
        }, { ...options, path: `${path}/${index}` }), true));
      });
      shell.appendChild(UI.button({ label: '添加元素', onClick: () => apply([...items, initialDefinitionValue(itemDefinition)]) }));
      return shell;
    }
    if (options.useEnum !== false && Array.isArray(definition.enum) && definition.enum.length) {
      const values = definition.enum.slice();
      if (!values.some((item: any) => sameDefinitionValue(item, value))) values.unshift(value);
      return selectInput(JSON.stringify(value), values.map((item: any) => ({ value: JSON.stringify(item), label: String(item) })), (next: string) => set(JSON.parse(next)), 'full');
    }
    if (type === 'boolean') return checkbox(!!value, set);
    if (type === 'number' || type === 'integer') {
      return textInput(value, (next) => set(type === 'integer' ? parseInt(next || '0', 10) : parseFloat(next || '0')), {
        type: 'number', min: definition.min, max: definition.max, step: type === 'integer' ? 1 : 'any',
      });
    }
    if (type === 'duration') return durationValueControl(definition, value, set);
    if (type === 'point') return pointValueControl(value, set);
    if (type === 'color') return colorValueControl(value, set);
    if (type === 'key') return keyValueControl(value, set);
    if (type === 'rect') {
      const shell = el('div', 'definition-rect-control');
      const values = Array.isArray(value) && value.length === 4 ? value : [0, 0, 100, 100];
      values.forEach((item, index) => shell.appendChild(textInput(item, (next) => {
        const updated = values.slice(); updated[index] = parseInt(next || '0', 10); set(updated);
      }, { type: 'number' })));
      return shell;
    }
    if (type === 'asset') {
      const shell = el('div', 'inline-control');
      const input = textInput(value ?? '', set, { placeholder: 'assets/templates/...' });
      bindAssetPreview(input);
      shell.appendChild(input);
      const browse = el('button', '', '浏览'); browse.title = '从 assets 中选择模板';
      browse.addEventListener('click', () => openAssetBrowser(options.nodeId || '', options.key || '', value, assign));
      shell.appendChild(browse);
      return shell;
    }
    if (type === 'workflow') {
      const shell = el('div', 'inline-control');
      const input = textInput(value ?? '', set, { placeholder: 'entrypoints/example.json' });
      shell.appendChild(input);
      const browse = el('button', '', '浏览');
      browse.title = '浏览 workflows 中的工作流';
      browse.addEventListener('click', () => openWorkflowBrowser('', options.key || '', value, assign));
      shell.appendChild(browse);
      return shell;
    }
    // 任意类型也按值本身给控件：对象走字段行、数组走元素行、标量走文本输入，绝不退化成 JSON。
    if (type === 'any' && value !== null && typeof value === 'object') {
      return Array.isArray(value)
        ? definitionValueControl({ type: 'array', items: inferredDefinition(value[0]) }, value, assign, options)
        : dynamicObjectControl(definition, value, assign, options);
    }
    return textInput(value === undefined || value === null ? '' : String(value), set);
  }

  function variableReferenceCountDefault(scope: string, name: string): number {
    return VariableSystem.references(state.raw,scope,name).length;
  }

  /** 取消输入的公开：转为运行变量，并同步改写节点绑定与变量卡片。 */
  function convertInputToVariable(name: string): void {
    if (!state.raw.inputs || !state.raw.inputs[name]) return;
    mutate(() => {
      const definition = state.raw.inputs[name];
      const newId = VariableSystem.create(state.raw, 'variables', VariableSystem.label(state.raw, 'inputs', name), definition, definition.default);
      const prefix = `inputs.${name}`, target = `variables.${newId}`;
      const rewrite = (value: any) => {
        if (!value || typeof value !== 'object') return;
        if (typeof value.ref === 'string' && (value.ref === prefix || value.ref.startsWith(`${prefix}.`))) value.ref = target + value.ref.slice(prefix.length);
        for (const child of Object.values(value)) rewrite(child);
      };
      for (const node of state.raw.nodes || []) rewrite(node);
      for (const {run} of Object.values(detachedInstanceRuns(state.raw))) rewrite(run);
      for (const card of Object.values(variableCards())) {
        if (card && typeof card === 'object' && card.scope !== 'variables' && card.name === name) { card.scope = 'variables'; card.name = newId; }
      }
      for (const variable of Object.values<any>(state.raw.variables || {})) {
        if (variable && variable.initial_from === name) delete variable.initial_from;
      }
      delete state.raw.inputs[name];
      state.selectedVariable = newId;
      state.selectedVariableScope = 'variables';
    });
  }

  function removeVariableDefault(scope: string, name: string): void {
    const references = VariableSystem.references(state.raw, scope, name);
    if (references.length) {
      // 有引用时不再只丢一句「不能删除」：把引用清单交给「变量引用」面板，
      // 那边可以逐个跳过去断开，也可以直接删除变量并让引用回落默认值。
      showVariableReferences(scope, name, references);
      return;
    }
    deleteVariableDefinition(scope, name);
  }

  /** 主动查看变量引用：即使没有引用也打开面板，让用户得到明确的空结果。 */
  function showVariableReferences(scope: string, name: string, knownReferences?: any[]): void {
    if (scope !== 'inputs' && scope !== 'variables') return;
    if (!name || !state.raw?.[scope] || !Object.prototype.hasOwnProperty.call(state.raw[scope], name)) return;
    const references = knownReferences ?? VariableSystem.references(state.raw, scope, name);
    const definition = state.raw[scope][name];
    vscode.postMessage({
      type: 'variableReferencesRequested',
      scope,
      name,
      displayName: VariableSystem.label(state.raw, scope, name),
      variableType: definition && typeof definition.type === 'string' ? definition.type : '',
      defaultText: compactVariableText(definition ? definition.default : undefined),
      entries: variableReferenceEntries(scope, name, references),
    });
  }

  /** 把 VariableSystem 的引用记录补成面板能直接渲染的条目。 */
  function variableReferenceEntries(scope: string, name: string, references: any[]): any[] {
    // 面板按节点分组并显示序号，所以先把「节点 id → 工作流里的位置 / 动作 / 父节点」算好：
    // 序号与「结构」面板的遍历顺序一致，用户在画布上一眼就能对上号。
    const workflowNodes: any[] = Array.isArray(state.raw?.nodes) ? state.raw.nodes : [];
    const nodeOrder = new Map<string, number>();
    const nodeParents = new Map<string, string>();
    workflowNodes.forEach((node: any, index: number) => {
      const id = node && typeof node.id === 'string' ? node.id : '';
      if (!id) return;
      nodeOrder.set(id, index + 1);
      for (const child of Array.isArray(node.children) ? node.children : []) {
        if (typeof child !== 'string' || nodeParents.has(child)) continue;
        nodeParents.set(child, typeof node.name === 'string' && node.name ? node.name : id);
      }
    });
    const actionName = (node: any): string => (node && typeof node.action === 'string' ? node.action : '');
    const actionTitle = deps.actionLabel ?? ((value: string): string => value);
    // 组接口端点：成员参数一旦被显式暴露到组边界（`_nodeGroups[*].pins`），
    // 它在组外的组卡/接口卡上就有对应端点，引用会跨组边界可见——面板据此给「组接口」筛选。
    const groupExposedPins = new Set<string>();
    for (const group of Object.values<any>(state.raw?._nodeGroups || {})) {
      if (!group || !Array.isArray(group.pins)) continue;
      for (const pin of group.pins) {
        if (pin && typeof pin.nodeId === 'string' && typeof pin.param === 'string') {
          groupExposedPins.add(`${pin.nodeId}\u0000${pin.param}`);
        }
      }
    }
    return references.map((reference: any) => {
      const path = typeof reference.path === 'string' ? reference.path : '';
      const initializer = reference.initializer === true;
      const nodeId = typeof reference.nodeId === 'string' ? reference.nodeId : '';
      const node = nodeId ? nodeById(nodeId) : null;
      // 参数路径有两类：`nodes.<id>.params.inputs.超时` 与
      // `nodes.<id>.runs.0.inputs.超时`（实例子输入），取 `params` / `runs` 之后的部分。
      const parts = path.split('.');
      const start = parts.findIndex((part: string) => part === 'params' || part === 'runs');
      const param = start >= 0 ? parts.slice(start + (parts[start] === 'params' ? 1 : 0)).join('.') : '';
      const key = nodeId && param ? `${nodeId}:${param}` : '';
      const cardId = key ? variableLinks()[key] : undefined;
      // 初始化引用来自 `variables.<id>.initial_from`：报出被初始化的那个变量，比一句
      // 「变量由这个输入初始化」更知道该去哪里看。
      const initializerName = initializer && parts[1] ? VariableSystem.label(state.raw, 'variables', parts[1]) : '';
      const action = actionName(node);
      return {
        nodeId,
        nodeName: node && typeof node.name === 'string' ? node.name : nodeId,
        nodeAction: action ? actionTitle(action) : '',
        nodeIndex: nodeOrder.get(nodeId),
        parentName: nodeParents.get(nodeId) || '',
        param,
        ref: typeof reference.ref === 'string' ? reference.ref : '',
        label: initializer
          ? initializerName
            ? `变量「${initializerName}」的初始化输入`
            : '变量由这个输入初始化'
          : param
            ? `参数「${fieldLabel(param)}」`
            : '参数引用',
        linked: Boolean(cardId),
        initializer,
        // 初始化引用指向的变量 id：`variables.<id>.initial_from` 的 `<id>`，断开时按它定位。
        initializerId: initializer && parts[1] ? parts[1] : '',
        groupInterface: Boolean(nodeId && param && groupExposedPins.has(`${nodeId}\u0000${param}`)),
      };
    });
  }

  /** 变量类型与默认值的紧凑写法：面板头部与删除提示用，不追求完整 JSON。 */
  function compactVariableText(value: unknown): string {
    if (value === undefined) return '';
    const text = typeof value === 'string' ? value : (() => {
      try {
        const encoded = JSON.stringify(value);
        return typeof encoded === 'string' ? encoded : String(value);
      } catch {
        return String(value);
      }
    })();
    return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  }

  /** 强制删除：先清掉所有引用（参数回落到动作默认值），再删定义与变量卡片。 */
  function deleteVariableDefinition(scope: string, name: string, force = false): void {
    mutate(() => {
      if (force) clearVariableReferences(scope, name);
      clearVariableCardSelection();
      const definitions = state.raw[scope];
      const names = Object.keys(definitions);
      const index = names.indexOf(name);
      delete definitions[name];
      for (const [id, card] of Object.entries(variableCards())) {
        const cardName = card && typeof card.name === 'string' ? card.name : id;
        const cardScope = card && card.scope === 'variables' ? 'variables' : 'inputs';
        if (cardScope === scope && cardName === name) delete variableCards()[id];
      }
      for (const [key, cardId] of Object.entries(variableLinks())) {
        if (!Object.prototype.hasOwnProperty.call(variableCards(), cardId)) delete variableLinks()[key];
      }
      const remaining = Object.keys(definitions);
      state.selectedVariable = remaining[Math.min(Math.max(0, index), remaining.length - 1)] || '';
    });
  }

  /**
   * 清掉指向该变量的所有参数引用，并移除与之对应的连线映射。
   * 参数回到动作默认值（与画布上断开连线同义），缓存里的绑定前字面量仍然生效。
   */
  function clearVariableReferences(scope: string, name: string): void {
    const prefix = `${scope}.${name}`;
    const matches = (value: any): boolean => Boolean(value)
      && typeof value === 'object'
      && !Array.isArray(value)
      && typeof value.ref === 'string'
      && (value.ref === prefix || value.ref.startsWith(`${prefix}.`));
    for (const {run, links} of Object.values(detachedInstanceRuns(state.raw))) {
      for (const [key, value] of Object.entries(run.inputs || {})) {
        if (!matches(value)) continue;
        delete run.inputs![key];
        delete links[key];
      }
    }
    for (const node of state.raw.nodes || []) {
      if (!node) continue;
      const params = node.params;
      // 注意 params 可能不存在而 runs 存在（子工作流实例节点）：两者互不依赖，
      // 不能因为缺 params 就跳过 runs 里的引用清理。
      if (params && typeof params === 'object' && !Array.isArray(params)) {
        for (const [key, value] of Object.entries(params)) {
          if (matches(value)) {
            delete params[key];
            delete variableLinks()[`${node.id}:${key}`];
          }
        }
        const nested = params.inputs;
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          for (const [key, value] of Object.entries(nested)) {
            if (matches(value)) {
              delete nested[key];
              delete variableLinks()[`${node.id}:inputs.${key}`];
            }
          }
        }
      }
      if (!Array.isArray(node.runs)) continue;
      node.runs.forEach((run: any, index: number) => {
        if (!run || !run.inputs || typeof run.inputs !== 'object' || Array.isArray(run.inputs)) return;
        for (const [key, value] of Object.entries(run.inputs)) {
          if (matches(value)) {
            delete run.inputs[key];
            delete variableLinks()[`${node.id}:runs.${index}.inputs.${key}`];
          }
        }
      });
    }
    if (scope === 'inputs') {
      for (const variable of Object.values<any>(state.raw.variables || {})) {
        if (variable && variable.initial_from === name) delete variable.initial_from;
      }
    }
  }

  /** 断开单条引用的变更体：参数引用/实例输入引用删除绑定，初始化绑定解除。 */
  function disconnectEntry(entry: any): void {
    if (!entry || typeof entry !== 'object') return;
    if (entry.initializer === true) {
      // 初始化引用来自 `variables.<id>.initial_from`：优先用条目里带出的 id，
      // 面板直传的旧载荷（只有 ref 路径）再按路径解析。
      let variableId = String(entry.initializerId || '');
      if (!variableId && typeof entry.ref === 'string') {
        const parts = entry.ref.split('.');
        if (parts[0] === 'variables' && parts[1]) variableId = parts[1];
      }
      const definition = variableId && state.raw.variables ? state.raw.variables[variableId] : null;
      if (definition && typeof definition === 'object') delete definition.initial_from;
      return;
    }
    const nodeId = String(entry.nodeId || '');
    const param = String(entry.param || '');
    if (!nodeId || !param) return;
    const node = nodeById(nodeId);
    if (!node) return;
    const segments = param.split('.');
    if (segments[0] === 'runs') {
      const run = Array.isArray(node.runs) ? node.runs[Number(segments[1])] : null;
      const key = segments.slice(3).join('.');
      if (run && run.inputs && typeof run.inputs === 'object' && !Array.isArray(run.inputs) && key) delete run.inputs[key];
    } else if (segments[0] === 'inputs') {
      const key = segments.slice(1).join('.');
      if (node.params && node.params.inputs && typeof node.params.inputs === 'object' && !Array.isArray(node.params.inputs) && key) {
        delete node.params.inputs[key];
      }
    } else if (node.params && typeof node.params === 'object') {
      delete node.params[param];
    }
    delete variableLinks()[`${nodeId}:${param}`];
  }

  /** 「变量引用」面板的单条断开：一次历史记录，Ctrl+Z 可撤销。 */
  function disconnectVariableReference(entry: any): void {
    if (!entry || typeof entry !== 'object') return;
    const wasInitializer = entry.initializer === true;
    mutate(() => disconnectEntry(entry));
    toast(wasInitializer ? '已解除初始化绑定' : `已断开参数 ${entry.param || ''}`);
  }

  /** 批量断开全部引用：合并为一次历史记录，可整体撤销；返回断开处数。 */
  function disconnectAllVariableReferences(scope: string, name: string): number {
    if (scope !== 'inputs' && scope !== 'variables') return 0;
    const entries = variableReferenceEntries(scope, name, VariableSystem.references(state.raw, scope, name));
    if (!entries.length) return 0;
    mutate(() => { for (const entry of entries) disconnectEntry(entry); });
    return entries.length;
  }

  function addVariable(scope: string = 'variables'): void {
    mutate(() => {
      const normalizedScope: 'inputs' | 'variables' = scope === 'inputs' ? 'inputs' : 'variables';
      if (!state.raw[normalizedScope] || typeof state.raw[normalizedScope] !== 'object' || Array.isArray(state.raw[normalizedScope])) state.raw[normalizedScope] = {};
      const name = VariableSystem.create(state.raw,normalizedScope,'新变量',{type:'string'},'');
      state.selectedVariable = name;
      state.selectedVariableScope = normalizedScope;
      clearVariableCardSelection();
      state.inspector = 'variables';
      state.selected.clear();
      state.selectedEdge = null;
      state.selectedRun = null;
    });
  }

  function renderVariablesInspector(): void {
    const name = state.selectedVariable;
    const scope = state.selectedVariableScope === 'variables' ? 'variables' : 'inputs';
    const scopeLabel = '变量';
    const body = clearInspector(name ? `${scopeLabel} · ${name}` : scopeLabel);
    if (!state.raw[scope] || typeof state.raw[scope] !== 'object' || Array.isArray(state.raw[scope])) state.raw[scope] = {};
    const rawDefinition = name ? state.raw[scope][name] : null;
    if (!rawDefinition) {
      body.appendChild(el('div', 'variable-inspector-empty', '从左侧变量列表选择一个变量'));
      return;
    }
    const definition = rawDefinition && typeof rawDefinition === 'object' && !Array.isArray(rawDefinition)
      ? rawDefinition
      : { type: 'any' };
    if (scope === 'variables' && !Object.prototype.hasOwnProperty.call(definition, 'default')) definition.default = initialDefinitionValue(definition);
    if (definition !== rawDefinition) state.raw[scope][name] = definition;
    const details = el('div', 'variable-details');
    section(details, '变量');
    const nameInput = textInput(variableDisplayName(scope, name), (value) => renameVariable(scope, name, value.trim())) as HTMLInputElement;
    // 固定 id：F2 重命名（editor.rename → renameSelection）靠它聚焦「变量命名」。
    nameInput.id = 'inspector-variable-name';
    field(details, '变量命名').appendChild(nameInput);
    field(details, '变量类型').appendChild(selectInput(definition.type || 'string', DEFINITION_TYPES.map((value) => ({ value, label: parameterTypeLabel(value) })), (value) => {
      if (variableReferenceCount(scope, name)) { toast('变量已有引用，请先解除引用再修改类型', true); return; }
      mutate(() => { changeDefinitionType(definition, value); syncExposedInput(definition, name); });
    }));
    field(details, '描述').appendChild(textInput(definition.description || '', (value) => mutate(() => {
      if (value.trim()) definition.description = value.trim(); else delete definition.description;
      syncExposedInput(definition, name);
    }), { placeholder: '说明这个变量的用途' }));
    field(details, '分组').appendChild(textInput(definition.group || '', (value) => mutate(() => {
      if (value.trim()) definition.group = value.trim(); else delete definition.group;
      syncExposedInput(definition, name);
    }), { placeholder: '例如：战斗设置；留空为未分组' }));
    if (scope === 'variables') {
      field(details, '公开').appendChild(checkbox(!!definition.initial_from, (value) => mutate(() => {
        if (value) VariableSystem.expose(state.raw, name);
        else delete definition.initial_from;
      })));
    } else {
      const auto = definition._autoPublished === true;
      const initializers = Object.entries<any>(state.raw.variables || {})
        .filter(([, item]) => item && item.initial_from === name)
        .map(([key]) => key);
      const publicBox = checkbox(true, (value) => {
        if (value) return;
        if (auto) {
          mutate(() => {
            for (const key of initializers) delete state.raw.variables[key].initial_from;
            delete state.raw.inputs[name];
          });
          return;
        }
        convertInputToVariable(name);
      });
      publicBox.title = auto ? '取消公开会移除自动输入，并解除变量的初始化绑定' : '取消公开后转为运行变量，引用它的地方会同步改写';
      field(details, '公开').appendChild(publicBox);
    }
    section(details, '默认值');
    field(details, '默认值').appendChild(definitionValueControl(definition, definition.default, (value) => {
      const workflowChanged = definition.type === 'workflow' && definition.default !== value;
      definition.default = value;
      syncExposedInput(definition, name);
      if (workflowChanged) clearBoundWorkflowInputs(scope, name);
    }, { key: name }));
    if (definition.type === 'enum') {
      section(details, '枚举选项');
      field(details, '选项').appendChild(enumOptionsControl(definition, () => syncExposedInput(definition, name)));
    }
    body.appendChild(details);
    const remove = UI.button({ label: `删除${scopeLabel}`, variant: 'danger', className: 'variable-delete', onClick: () => removeVariable(scope, name) });
    body.appendChild(remove);
  }

  function renameVariableDefault(scope: string, oldName: string, name: string, force = false): void {
    if (!name || name === variableDisplayName(scope, oldName)) return;
    const refs = VariableSystem.references(state.raw, scope, oldName);
    if (refs.length && !force) {
      // 改名会改写多处引用：先把影响范围交给壳层确认（弹出影响清单），确认后才真正改名。
      pendingRename = { scope: scope === 'variables' ? 'variables' : 'inputs', oldName, name };
      vscode.postMessage({
        type: 'variableRenameImpactRequested',
        scope, oldName, name,
        count: refs.length,
        entries: variableReferenceEntries(scope, oldName, refs),
      });
      return;
    }
    pendingRename = undefined;
    try { mutate(()=>{VariableSystem.rename(state.raw,scope,oldName,name);syncExposedInput(state.raw[scope][oldName],oldName);}); } catch(error: any) { toast(error.message,true); }
  }

  /** 影响范围确认后真正改名：绕过确认，直接按暂存的名字执行。 */
  function confirmPendingRename(): void {
    const pending = pendingRename;
    pendingRename = undefined;
    if (pending) renameVariableDefault(pending.scope, pending.oldName, pending.name, true);
  }

  /** 影响范围被取消：丢弃暂存的改名请求。 */
  function cancelPendingRename(): void {
    pendingRename = undefined;
  }

  function variableDisplayName(scope: string, name: string): string { return state.raw?.[scope]?.[name]?.display_name || name; }

  /** 工作流变量改指其他脚本后，旧脚本的输入键不能继续挂在 workflow.run 上。 */
  function clearBoundWorkflowInputs(scope: string, name: string): void {
    const reference = `${scope}.${name}`;
    for (const node of state.raw.nodes || []) {
      if (node?.type !== 'task' || node.action !== 'workflow.run') continue;
      if (node.params?.workflow?.ref === reference) node.params.inputs = {};
    }
  }

  /** 公开变量的自动输入是它的镜像：改名、改类型、改说明、改默认值时同步过去。 */
  function syncExposedInput(definition: any, name: string): void {
    const twin = definition && definition.initial_from && state.raw.inputs ? state.raw.inputs[definition.initial_from] : null;
    if (!twin || !twin._autoPublished) return;
    for (const key of ['type', 'description', 'group']) {
      if (definition[key] === undefined) delete twin[key]; else twin[key] = clone(definition[key]);
    }
    if (Object.prototype.hasOwnProperty.call(definition, 'default')) twin.default = clone(definition.default); else delete twin.default;
    twin.display_name = VariableSystem.label(state.raw, 'variables', name);
  }

  function valueBindingMenu(node: any, definition: any, getValue: () => any, assign: (value: any) => void, label: string): UiNode {
    const refs = allRefs(node,definition);
    return UI.dropdown({value:'',label:'绑定',options:[
      {value:'',label:'绑定',disabled:true},
      ...refs.map(ref=>({value:ref,label:referenceLabel(ref)})),
      {value:'$variable',label:'提升为变量'},
    ],searchable:true,placeholder:'搜索兼容变量或节点输出',onChange:choice=>{
      if(!choice)return;
      if(choice.startsWith('$')) {
        const current=getValue();
        if(VariableSystem.containsBinding(current)){toast('请先恢复固定值，或选择已有引用',true);return;}
        mutate(()=>{const id=VariableSystem.create(state.raw,'variables',label,{...definition},current===undefined?initialDefinitionValue(definition):current);assign({ref:`variables.${id}`});});
      } else mutate(()=>assign({ref:choice}));
    }});
  }

  /** 测试或外部集成可覆盖删除/改名实现；默认使用下方本地实现。 */
  const removeVariable = deps.removeVariable ?? removeVariableDefault;
  const renameVariable = deps.renameVariable ?? renameVariableDefault;
  const variableReferenceCount = deps.variableReferenceCount ?? variableReferenceCountDefault;
  /** 观看端（「变量引用」面板）确认后的强制删除：引用一并清掉。 */
  const deleteVariable = deps.deleteVariable ?? ((scope: string, name: string) => deleteVariableDefinition(scope, name, true));

  return {
    renderEdgeInspector, renderLimitControl, renderWorkflowInspector, sameDefinitionValue, definitionAcceptsValue,
    changeDefinitionType, initialDefinitionValue, definitionValueControl, variableReferenceCount, convertInputToVariable,
    removeVariable, deleteVariable, showVariableReferences, addVariable, renderVariablesInspector, renameVariable, variableDisplayName, syncExposedInput,
    disconnectVariableReference, disconnectAllVariableReferences, variableReferenceEntries,
    confirmPendingRename, cancelPendingRename,
    valueBindingMenu,
  };
}
