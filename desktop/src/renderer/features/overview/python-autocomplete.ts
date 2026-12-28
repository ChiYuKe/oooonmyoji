import {
  Blocks,
  Box,
  Braces,
  Code2,
  Hash,
  Hexagon,
  KeyRound,
  SlidersHorizontal,
  SquareFunction,
  Type,
  Variable,
  type IconNode,
} from 'lucide';
import type { Completion } from '@codemirror/autocomplete';

export interface CompletionKindMeta {
  kind: string;
  label: string;
  icon: IconNode;
}

const COMPLETION_KINDS: Record<string, CompletionKindMeta> = {
  method: { kind: 'method', label: '方法', icon: Braces },
  function: { kind: 'function', label: '函数', icon: SquareFunction },
  class: { kind: 'class', label: '类', icon: Box },
  type: { kind: 'type', label: '类型', icon: Type },
  interface: { kind: 'interface', label: '接口', icon: Hexagon },
  keyword: { kind: 'keyword', label: '关键字', icon: KeyRound },
  property: { kind: 'property', label: '属性', icon: SlidersHorizontal },
  variable: { kind: 'variable', label: '变量', icon: Variable },
  constant: { kind: 'constant', label: '常量', icon: Hash },
  namespace: { kind: 'namespace', label: '模块', icon: Blocks },
  module: { kind: 'namespace', label: '模块', icon: Blocks },
};

const FALLBACK_KIND: CompletionKindMeta = { kind: 'text', label: '补全', icon: Code2 };

export function completionKindMeta(type?: string): CompletionKindMeta {
  const key = (type || '').split(/\s+/)[0]?.toLowerCase() ?? '';
  return COMPLETION_KINDS[key] ?? FALLBACK_KIND;
}

export function renderCompletionInfo(signature?: string, doc?: string): () => HTMLElement {
  return () => {
    const box = document.createElement('div');
    box.className = 'py-ac-info';
    if (signature) {
      const code = document.createElement('code');
      code.className = 'py-ac-sig';
      code.textContent = signature;
      box.append(code);
    }
    if (doc) {
      const text = document.createElement('p');
      text.className = 'py-ac-doc';
      text.textContent = doc;
      box.append(text);
    }
    return box;
  };
}

export function completionOptionClass(completion: Completion): string {
  return `py-ac-option py-ac-kind-${completionKindMeta(completion.type).kind}`;
}
