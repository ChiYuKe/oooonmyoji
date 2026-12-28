import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { SyntaxNode, Tree } from '@lezer/common';

export type PythonSemanticKind =
  | 'builtin'
  | 'constant'
  | 'escape'
  | 'meta'
  | 'operator'
  | 'param'
  | 'self'
  | 'type';

export interface PythonSemanticToken {
  from: number;
  to: number;
  kind: PythonSemanticKind;
}

const PYTHON_BUILTINS = new Set([
  'abs', 'aiter', 'all', 'anext', 'any', 'ascii', 'bin', 'bool', 'breakpoint', 'bytearray', 'bytes',
  'callable', 'chr', 'classmethod', 'compile', 'complex', 'delattr', 'dict', 'dir', 'divmod',
  'enumerate', 'eval', 'exec', 'filter', 'float', 'format', 'frozenset', 'getattr', 'globals',
  'hasattr', 'hash', 'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass', 'iter',
  'len', 'list', 'locals', 'map', 'max', 'memoryview', 'min', 'next', 'object', 'oct', 'open',
  'ord', 'pow', 'print', 'property', 'range', 'repr', 'reversed', 'round', 'set', 'setattr',
  'slice', 'sorted', 'staticmethod', 'str', 'sum', 'super', 'tuple', 'type', 'vars', 'zip',
  '__import__',
]);

const PYTHON_BUILTIN_TYPES = new Set([
  'bool', 'bytearray', 'bytes', 'complex', 'dict', 'float', 'frozenset', 'int', 'list',
  'memoryview', 'object', 'set', 'slice', 'str', 'tuple', 'type',
]);

const PYTHON_BUILTIN_CONSTANTS = new Set([
  'Ellipsis', 'NotImplemented', '__all__', '__debug__', '__doc__', '__file__', '__name__',
  '__package__', '__spec__',
]);

const PASCAL_CASE = /^[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*$/;
const ALL_CAPS = /^[A-Z][A-Z0-9_]+$/;
const DUNDER = /^__[a-zA-Z0-9_]+__$/;

export const pythonSyntax = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.modifier,
    ],
    color: 'var(--py-syn-keyword)',
  },
  {
    tag: [
      tags.function(tags.definition(tags.variableName)),
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
    ],
    color: 'var(--py-syn-fn)',
  },
  { tag: [tags.definition(tags.className), tags.className], color: 'var(--py-syn-type)' },
  { tag: tags.propertyName, color: 'var(--py-syn-property)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--py-syn-string)' },
  { tag: tags.escape, color: 'var(--py-syn-escape)' },
  { tag: tags.number, color: 'var(--py-syn-number)' },
  { tag: [tags.bool, tags.null], color: 'var(--py-syn-constant)' },
  { tag: tags.meta, color: 'var(--py-syn-meta)' },
  {
    tag: [
      tags.arithmeticOperator,
      tags.compareOperator,
      tags.bitwiseOperator,
      tags.updateOperator,
      tags.definitionOperator,
    ],
    color: 'var(--py-syn-operator)',
  },
  { tag: [tags.comment, tags.lineComment], color: 'var(--py-syn-comment)', fontStyle: 'italic' },
]);

function inAncestor(node: SyntaxNode, name: string): boolean {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (cur.name === name) return true;
  }
  return false;
}

function isBindingTarget(node: SyntaxNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.name === 'AssignStatement' || parent.name === 'NamedExpression') {
    for (let next = node.nextSibling; next; next = next.nextSibling) {
      if (next.name === 'AssignOp') return true;
    }
    return false;
  }
  if (parent.name === 'ForStatement') {
    for (let next = node.nextSibling; next; next = next.nextSibling) {
      if (next.name === 'in') return true;
    }
    return false;
  }
  if (parent.name === 'ImportStatement') return true;
  if (parent.name === 'TryStatement' && node.prevSibling?.name === 'as') return true;
  return false;
}

function classifyVariable(node: SyntaxNode, text: string): PythonSemanticKind | null {
  const parent = node.parent;
  if (!parent) return null;

  if (parent.name === 'Decorator') return 'meta';
  if (inAncestor(node, 'TypeDef')) return 'type';

  if (parent.name === 'ParamList' && node.prevSibling?.name !== 'AssignOp') {
    return text === 'self' || text === 'cls' ? 'self' : 'param';
  }
  if (parent.name === 'ArgList' && node.nextSibling?.name === 'AssignOp') {
    return 'param';
  }
  if (parent.name === 'FunctionDefinition') {
    return DUNDER.test(text) ? 'builtin' : null;
  }
  if (parent.name === 'ClassDefinition') {
    return null;
  }

  if (text === 'self' || text === 'cls') return 'self';
  if (PYTHON_BUILTIN_CONSTANTS.has(text)) return 'constant';
  if (PASCAL_CASE.test(text)) return 'type';
  if (ALL_CAPS.test(text)) return 'constant';

  if (parent.name === 'CallExpression' && node.from === parent.from) {
    if (PYTHON_BUILTINS.has(text) || DUNDER.test(text)) return 'builtin';
    return null;
  }
  if (PYTHON_BUILTIN_TYPES.has(text) && !isBindingTarget(node)) {
    return 'type';
  }
  return null;
}

function classifyProperty(node: SyntaxNode, text: string): PythonSemanticKind | null {
  if (inAncestor(node, 'TypeDef')) return 'type';
  if (DUNDER.test(text)) return 'builtin';
  const parent = node.parent;
  const isMethodCall = parent?.name === 'MemberExpression'
    && parent.parent?.name === 'CallExpression'
    && parent.from === parent.parent.from;
  if (!isMethodCall && ALL_CAPS.test(text)) return 'constant';
  return null;
}

export function collectPythonSemantics(
  tree: Tree,
  slice: (from: number, to: number) => string,
  ranges: readonly { from: number; to: number }[],
): PythonSemanticToken[] {
  const tokens: PythonSemanticToken[] = [];
  let lastEnd = -1;

  const push = (from: number, to: number, kind: PythonSemanticKind) => {
    if (from < to && from >= lastEnd) {
      tokens.push({ from, to, kind });
      lastEnd = to;
    }
  };

  for (const { from: rangeFrom, to: rangeTo } of ranges) {
    tree.iterate({
      from: rangeFrom,
      to: rangeTo,
      enter(ref) {
        const { name, from, to } = ref;
        if (to <= lastEnd) return false;

        if (name === 'TypeDef') {
          if (slice(from, from + 2) === '->') push(from, from + 2, 'operator');
          return;
        }
        if (name === 'FormatSpec') {
          if (!slice(from, to).includes('{')) {
            push(from, to, 'escape');
            return false;
          }
          return;
        }
        if (name === 'FormatConversion') {
          push(from, to, 'escape');
          return false;
        }
        if ((name === '{' || name === '}') && ref.node.parent?.name === 'FormatReplacement') {
          push(from, to, 'escape');
          return false;
        }
        if (name === '*' || name === '**') {
          push(from, to, 'operator');
          return false;
        }
        if (name === 'Ellipsis') {
          push(from, to, 'constant');
          return false;
        }
        if (name === 'VariableName') {
          const kind = classifyVariable(ref.node, slice(from, to));
          if (kind) push(from, to, kind);
          return false;
        }
        if (name === 'PropertyName') {
          const kind = classifyProperty(ref.node, slice(from, to));
          if (kind) push(from, to, kind);
          return false;
        }
      },
    });
  }
  return tokens;
}

const marks: Record<PythonSemanticKind, Decoration> = {
  builtin: Decoration.mark({ class: 'py-syn-builtin' }),
  constant: Decoration.mark({ class: 'py-syn-constant' }),
  escape: Decoration.mark({ class: 'py-syn-escape' }),
  meta: Decoration.mark({ class: 'py-syn-meta' }),
  operator: Decoration.mark({ class: 'py-syn-operator' }),
  param: Decoration.mark({ class: 'py-syn-param' }),
  self: Decoration.mark({ class: 'py-syn-self' }),
  type: Decoration.mark({ class: 'py-syn-type' }),
};

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { state } = view;
  const tokens = collectPythonSemantics(
    syntaxTree(state),
    (from, to) => state.doc.sliceString(from, to),
    view.visibleRanges,
  );
  for (const token of tokens) {
    builder.add(token.from, token.to, marks[token.kind]);
  }
  return builder.finish();
}

export const pythonSemanticHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged
        || update.viewportChanged
        || syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: plugin => plugin.decorations },
);

export const pythonHighlighting = [
  syntaxHighlighting(pythonSyntax),
  pythonSemanticHighlight,
];
