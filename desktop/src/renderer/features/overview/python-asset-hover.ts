import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';

export interface AssetImageMatch {
  from: number;
  to: number;
  path: string;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const STRING_LITERAL = /^([ur]?)("""|'''|"|')([\s\S]*)\2$/i;
const SIMPLE_ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  a: '\x07',
  b: '\b',
  f: '\f',
  v: '\v',
  '\n': '',
  '\\': '\\',
  '"': '"',
  "'": "'",
};

export function decodePythonStringLiteral(raw: string): string | null {
  const match = STRING_LITERAL.exec(raw);
  if (!match) return null;
  const body = match[3].replace(/\r\n?/g, '\n');
  if (match[1].toLowerCase() === 'r') return body;
  let valid = true;
  const decoded = body.replace(
    /\\([0-7]{1,3}|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[\s\S])/g,
    (escaped, code: string) => {
      if (code in SIMPLE_ESCAPES) return SIMPLE_ESCAPES[code];
      if (/^[0-7]/.test(code)) return String.fromCharCode(parseInt(code, 8));
      if (code.length > 1) {
        const point = parseInt(code.slice(1), 16);
        if (point <= 0x10ffff) return String.fromCodePoint(point);
      }
      if (/^[xuUN]/.test(code)) valid = false;
      return escaped;
    },
  );
  return valid ? decoded : null;
}

export function normalizeAssetImagePath(raw: string): string | null {
  if (!raw || /[\r\n\0]/.test(raw)) return null;
  const normalized = raw.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const parts = normalized.split('/');
  if (parts[0] !== 'assets' || parts.length < 2) return null;
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  const filename = parts[parts.length - 1];
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = filename.slice(dot).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(extension)) return null;
  return normalized;
}

function enclosingString(tree: Tree, pos: number, side: -1 | 1): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(pos, side);
  while (node) {
    if (node.name === 'String') return node;
    node = node.parent;
  }
  return null;
}

export function findAssetImageAt(
  state: EditorState,
  pos: number,
  side: -1 | 0 | 1 = 1,
): AssetImageMatch | null {
  if (pos < 0 || pos > state.doc.length) return null;
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, pos + 256), 50) ?? syntaxTree(state);
  const node = side === 0
    ? enclosingString(tree, pos, 1) ?? enclosingString(tree, pos, -1)
    : enclosingString(tree, pos, side);
  if (!node || node.from >= node.to) return null;
  const decoded = decodePythonStringLiteral(state.doc.sliceString(node.from, node.to));
  if (decoded === null) return null;
  const assetPath = normalizeAssetImagePath(decoded);
  if (!assetPath) return null;
  return { from: node.from, to: node.to, path: assetPath };
}

export function renderAssetHoverTooltip(
  assetPath: string,
  dataUrl: string | undefined,
  onLayout?: () => void,
): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'py-asset-hover';
  dom.setAttribute('role', 'tooltip');

  const stage = document.createElement('div');
  stage.className = 'py-asset-hover-stage';

  const meta = document.createElement('div');
  meta.className = 'py-asset-hover-meta';

  const label = document.createElement('span');
  label.className = 'py-asset-hover-path';
  label.textContent = assetPath;

  const size = document.createElement('span');
  size.className = 'py-asset-hover-size';
  size.hidden = true;

  const showMissing = (message: string) => {
    const missing = document.createElement('div');
    missing.className = 'py-asset-hover-missing';
    missing.textContent = message;
    stage.replaceChildren(missing);
    size.hidden = true;
  };

  if (dataUrl) {
    const img = document.createElement('img');
    img.className = 'py-asset-hover-img';
    img.src = dataUrl;
    img.alt = assetPath;
    img.decoding = 'async';
    img.addEventListener('load', () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        size.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
        size.hidden = false;
      }
      onLayout?.();
    }, { once: true });
    img.addEventListener('error', () => {
      showMissing('图片无法预览');
      onLayout?.();
    }, { once: true });
    stage.append(img);
  } else {
    showMissing('未找到图片文件');
  }

  meta.append(label, size);
  dom.append(stage, meta);
  return dom;
}
