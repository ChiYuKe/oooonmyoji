/**
 * 画布历史与命令包装：快照语义、一次用户操作的历史边界、撤销重做与文档替换。
 * 原 `workflow-editor.js` 的 snapshot/mutate/restore/replaceDocument/undo/redo。
 *
 * 保留既有快照语义（不引入事件溯源）；连续拖拽等由调用方合并为一次 mutate。
 */
import type { CanvasState } from './canvas-state';
import { normalizeRaw as defaultNormalizeRaw } from './normalize';
import { parseDocument } from '../../shared/workflow/graph-dsl';
import { toCanvasDocument } from '../../shared/workflow/graph-document';

export interface HistoryDeps {
  state: CanvasState;
  /** 变量公开输入的最后引用解除后清理（VariableSystem.cleanupReleased）。 */
  cleanupReleased(raw: Record<string, any> | null, before: Record<string, any>): string[];
  clearVariableCardSelection(): void;
  nodeById(id: string): any;
  /** 载入/外部变更时的工作流规范化；缺省用 `state/normalize` 的默认实现。 */
  normalizeRaw?(raw: unknown): Record<string, any>;
  setDirty(value?: boolean): void;
  render(): void;
  /**
   * 文档结构变化后的重绘：节点/参数/连线都要对账。
   * 缺省退化为 `render()`，但画布入口会传更精确的标记，避免高频路径跟着重建连线。
   */
  renderGraph?(): void;
  /** 文档整体替换（载入、外部同步）：整层重建，放弃所有元素缓存。 */
  renderAll?(): void;
}

export interface EditorHistory {
  snapshot(): string;
  mutate(fn: () => void, options?: { render?: boolean }): void;
  restore(text: string): void;
  replaceDocument(text: string, recordHistory?: boolean): void;
  undo(): void;
  redo(): void;
}

const MAX_HISTORY = 80;

export function createEditorHistory(deps: HistoryDeps): EditorHistory {
  const { state, cleanupReleased, clearVariableCardSelection, nodeById, setDirty, render } = deps;
  const normalizeRaw = deps.normalizeRaw ?? defaultNormalizeRaw;
  const renderAfterDocumentChange = deps.renderGraph ?? render;

  function snapshot(): string {
    return JSON.stringify(state.raw);
  }

  function pushUndo(before: string): void {
    state.undo.push(before);
    if (state.undo.length > MAX_HISTORY) state.undo.shift();
    state.redo = [];
  }

  function mutate(fn: () => void, options: { render?: boolean } = {}): void {
    const before = snapshot();
    fn();
    cleanupReleased(state.raw, JSON.parse(before));
    if (snapshot() === before) return;
    pushUndo(before);
    state.docVersion = (state.docVersion || 0) + 1;
    setDirty();
    if (options.render !== false) renderAfterDocumentChange();
  }

  function restore(text: string): void {
    state.raw = JSON.parse(text);
    state.docVersion = (state.docVersion || 0) + 1;
    state.selected.clear();
    state.selectedEdge = null;
    state.selectedRun = null;
    clearVariableCardSelection();
    renderAfterDocumentChange();
  }

  /**
   * 整份替换正文。
   *
   * 输入有两种形态，都要认：
   * - **`.owf` 文本**：壳层把「详细信息镜像」里改出来的正文回推给真画布时用的就是它
   *   （见 `renderer/editor-host.ts` 的 `documentStateChanged` 分支，正文来自
   *   `state/document-text.ts` 的 `emitRuntimeDocument`）。以前这里只 `JSON.parse`，
   *   于是镜像里的改动（改颜色、改字号、改参数…）到真画布这一步被静默丢掉——
   *   表现就是「面板里改了没反应」。
   * - **JSON**：内部快照/撤销恢复与部分测试直接给编辑形态。
   */
  function replaceDocument(text: string, recordHistory = false): void {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      try {
        parsed = toCanvasDocument(parseDocument(text));
      } catch {
        return;
      }
    }
    const before = snapshot();
    const next = normalizeRaw(parsed);
    if (JSON.stringify(next) === before) return;
    if (recordHistory) pushUndo(before);
    state.raw = next;
    state.docVersion = (state.docVersion || 0) + 1;
    state.selected = new Set([...state.selected].filter((id) => nodeById(id)));
    if (state.selectedEdge) {
      const parent = nodeById(state.selectedEdge.parent);
      if (!parent || !Array.isArray(parent.children) || !parent.children.includes(state.selectedEdge.child)) state.selectedEdge = null;
    }
    if (state.selectedRun) {
      const node = nodeById(state.selectedRun.nodeId);
      if (!node?.runs?.[state.selectedRun.index] && !state.raw?._detachedInstanceRuns?.[state.selectedRun.nodeId]) state.selectedRun = null;
    }
    if (state.inspector === 'variables' && !Object.prototype.hasOwnProperty.call(state.raw?.[state.selectedVariableScope] || {}, state.selectedVariable)) {
      state.selectedVariable = '';
    }
    // 注释框被删掉（多半是详情栏镜像删的）时别让面板停在一条不存在的注释上。
    if (state.inspector === 'comment') {
      const comments = Array.isArray(state.raw?.comments) ? state.raw.comments : [];
      if (!comments.some((item: any) => item && item.id === state.selectedCommentId)) {
        state.selectedCommentId = '';
        state.inspector = 'node';
      }
    }
    // 整份替换：节点集合可能整体变化，按整层重绘处理。
    deps.renderAll?.();
    renderAfterDocumentChange();
  }

  function undo(): void {
    const value = state.undo.pop();
    if (!value) return;
    state.redo.push(snapshot());
    restore(value);
    setDirty();
  }

  function redo(): void {
    const value = state.redo.pop();
    if (!value) return;
    state.undo.push(snapshot());
    restore(value);
    setDirty();
  }

  return { snapshot, mutate, restore, replaceDocument, undo, redo };
}
