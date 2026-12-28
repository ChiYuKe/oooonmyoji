import { pythonLanguage } from '@codemirror/lang-python';
import { Text } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { isHelperModule } from '../../../shared/scriptNames';

export interface SymbolLocation { file: string; from: number; to: number; line: number; text: string }
export interface SymbolSuggestion {
  label: string; type: string; detail?: string; signature?: string; doc?: string; importFrom?: string;
}

interface Binding {
  item: SymbolSuggestion;
  location: SymbolLocation;
  path?: string;
  members?: Scope;
}
interface Scope { from: number; to: number; parent?: Scope; names: Map<string, Binding> }
interface Use { location: SymbolLocation; scope: Scope; name: string; target?: Binding }

function* children(node: SyntaxNode) {
  for (let n = node.firstChild; n; n = n.nextSibling) yield n;
}

function local(scope: Scope | undefined, name: string): Binding | undefined {
  for (let s = scope; s; s = s.parent) {
    const binding = s.names.get(name);
    if (binding) return binding;
  }
}

// Keep imports symbolic. The other document may arrive later, or be replaced by a draft.
function indexFile(file: string, source: string) {
  const doc = Text.of(source.split('\n'));
  const root: Scope = { from: 0, to: source.length, names: new Map() };
  const scopes = [root];
  const uses: Use[] = [];
  const text = (n: SyntaxNode) => source.slice(n.from, n.to);
  function location({ from, to }: { from: number; to: number }): SymbolLocation {
    const line = doc.lineAt(from);
    return { file, from, to, line: line.number, text: line.text };
  }
  const path = 'scripts.' + file.replace(/\.py$/, '').replaceAll('/', '.');
  const module: Binding = {
    item: { label: path.split('.').at(-1)!, type: 'module', detail: file },
    location: location({ from: 0, to: 0 }), members: root,
  };

  function bind(scope: Scope, node: SyntaxNode, type = 'variable', path?: string): Binding {
    const name = text(node);
    const binding: Binding = { location: location(node), item: { label: name, type }, path };
    if (type !== 'variable' || !scope.names.has(name)) scope.names.set(name, binding);
    uses.push({ location: binding.location, scope, name });
    return binding;
  }

  function imports(node: SyntaxNode, scope: Scope) {
    let prefix = '', names: SyntaxNode[] = [], alias = false;
    function finish(as?: SyntaxNode) {
      if (!names.length) return;
      const path = [prefix, ...names.map(text)].filter(Boolean).join('.');
      const last = names.at(-1)!;
      const target = bind(scope, as ?? names[0], prefix ? 'variable' : 'module',
        !prefix && !as ? text(names[0]) : path);
      if (as || names.length > 1) uses.push({ location: location(last), scope, name: text(last),
        target: as ? target : { ...target, path } });
      names = [];
      alias = false;
    }
    for (const n of children(node)) {
      if (n.name === 'import' && names.length) {
        prefix = names.map(text).join('.');
        const last = names.at(-1)!;
        const loc = location(last);
        uses.push({ location: loc, scope, name: text(last), target: {
          location: loc, item: { type: 'module', label: text(last) }, path: prefix,
        } });
        names = [];
      } else if (n.name === 'as') alias = true;
      else if (n.name === ',') finish();
      else if (n.name === 'VariableName') {
        if (alias) finish(n);
        else names.push(n);
      }
    }
    finish();
  }

  function visit(node: SyntaxNode, scope: Scope) {
    if (node.name === 'ImportStatement') return imports(node, scope);
    if (node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') {
      const name = node.getChild('VariableName'), body = node.getChild('Body');
      if (!name) return;
      const isClass = node.name === 'ClassDefinition';
      const binding = bind(scope, name, isClass ? 'class' : 'function');
      binding.item.signature = source.slice(node.from, body?.from ?? node.to).trim();
      const first = body?.firstChild?.nextSibling;
      const docstring = first?.name === 'ExpressionStatement' && first.getChild('String');
      if (docstring) binding.item.doc = text(docstring).replace(/^['"]{1,3}|['"]{1,3}$/g, '').trim();
      const inner: Scope = { parent: scope, names: new Map(), from: name.to, to: node.to };
      scopes.push(inner);
      if (isClass) binding.members = inner;
      const params = node.getChild('ParamList');
      if (params) for (const p of children(params)) {
        if (p.name === 'VariableName' && p.prevSibling?.name !== 'AssignOp') bind(inner, p);
        else visit(p, scope);
      }
      if (body) visit(body, inner);
      return;
    }
    if (node.name === 'VariableName' || node.name === 'PropertyName') {
      const parent = node.parent!;
      if (parent.name === 'ArgList' && node.nextSibling?.name === 'AssignOp') return;
      const before = (token: string) => node.from < (parent.getChild(token)?.from ?? parent.to);
      if ((parent.name === 'AssignStatement' && before('AssignOp')) ||
          (parent.name === 'ForStatement' && before('in')) || node.prevSibling?.name === 'as') {
        bind(scope, node);
      } else {
        const name = node.name === 'VariableName' ? text(node) : text(parent).replace(/\s/g, '');
        uses.push({ location: location(node), scope, name });
      }
      return;
    }
    for (const child of children(node)) visit(child, scope);
  }
  visit(pythonLanguage.parser.parse(source).topNode, root);
  return { source, path, module, scopes, uses };
}

export class PythonSymbols {
  private files = new Map<string, ReturnType<typeof indexFile>>();

  update(file: string, source: string) {
    if (this.files.get(file)?.source !== source) this.files.set(file, indexFile(file, source));
  }
  remove(file: string) { this.files.delete(file); }

  private resolve(binding?: Binding, depth = 0): Binding | undefined {
    if (!binding?.path || depth > 12) return binding;
    return this.path(binding.path, depth + 1) ?? binding;
  }

  private path(path: string, depth = 0): Binding | undefined {
    if (!path.startsWith('scripts.')) return;
    const file = (p: string) => this.files.get(p.slice(8).replaceAll('.', '/') + '.py')?.module;
    const dot = path.lastIndexOf('.');
    return file(path) ?? this.resolve(file(path.slice(0, dot))?.members?.names.get(path.slice(dot + 1)), depth);
  }

  private symbol(scope: Scope, name: string) {
    const [head, ...rest] = name.split('.');
    const base = local(scope, head);
    if (base?.path && rest.length) return this.path([base.path, ...rest].join('.'));
    let current = this.resolve(base);
    for (const key of rest) current = this.resolve(current?.members?.names.get(key));
    return current;
  }

  lookup(file: string, pos: number) {
    const use = this.files.get(file)?.uses.find(u => u.location.from <= pos && pos <= u.location.to);
    if (!use) return;
    const resolve = (u: Use) => u.target ? this.resolve(u.target) : this.symbol(u.scope, u.name);
    const binding = resolve(use);
    if (!binding) return;
    const references: SymbolLocation[] = [];
    for (const doc of this.files.values()) for (const u of doc.uses) {
      if (u.location !== binding.location && resolve(u) === binding) references.push(u.location);
    }
    return { name: binding.item.label, definition: binding.location, references };
  }

  complete(file: string, pos: number): SymbolSuggestion[] {
    const doc = this.files.get(file);
    if (!doc) return [];
    const line = doc.source.slice(doc.source.lastIndexOf('\n', pos - 1) + 1, pos);
    const scope = [...doc.scopes].reverse().find(s => s.from <= pos && (pos < s.to ||
      (pos === s.to && line.length) || (/^\s+$/.test(line) && s.to < pos && !doc.source.slice(s.to, pos).trim()))) ?? doc.scopes[0];
    const options = new Map<string, SymbolSuggestion>();
    const add = (scope?: Scope) => scope?.names.forEach((binding, label) => {
      if (!options.has(label)) options.set(label, { ...this.resolve(binding)!.item, label });
    });
    const from = line.match(/^\s*from\s+([\p{ID_Continue}.]+)\s+import\s+[^#]*$/u);
    const member = line.match(/([\p{ID_Continue}.]+)\.[\p{ID_Continue}]*$/u);
    const importing = /^\s*(?:from|import)\s+/.test(line);
    if (from || member || importing) {
      const base = from?.[1] ?? member?.[1] ?? '';
      const target = importing ? this.path(base) : this.symbol(scope, base);
      add(target?.members);
      const prefix = importing ? base : target?.path;
      if (prefix !== undefined) for (const entry of this.files.values()) {
        const start = prefix ? prefix + '.' : '';
        if (entry === doc || !entry.path.startsWith(start)) continue;
        const label = entry.path.slice(start.length).split('.')[0];
        options.set(label, { label, type: 'module' });
      }
    } else {
      for (let current: Scope | undefined = scope; current; current = current.parent) add(current);
      for (const [other, entry] of this.files) {
        if (other === file || !isHelperModule(other) || !entry.path.split('.').every(p => /^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(p))) continue;
        entry.module.members!.names.forEach(({ item }) => {
          if (!item.label.startsWith('_') && !options.has(item.label) && ['function', 'class'].includes(item.type)) {
            options.set(item.label, { ...item, importFrom: entry.path, detail: entry.path });
          }
        });
      }
    }
    return [...options.values()];
  }
}
