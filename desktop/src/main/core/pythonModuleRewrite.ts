import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const FROM_IMPORT_RE = /^([ \t]*from[ \t]+)(scripts(?:\.[\p{L}\p{N}_]+)*)([ \t]+import[ \t]+)(.+)$/u;
const BARE_IMPORT_RE = /^([ \t]*import[ \t]+)(.+)$/u;
const IDENT_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

export function toPythonModulePath(relativePyPath: string): string | null {
  if (!relativePyPath.endsWith('.py')) return null;
  const parts = relativePyPath.slice(0, -3).split('/');
  if (!parts.length || !parts.every(part => IDENT_RE.test(part))) return null;
  return `scripts.${parts.join('.')}`;
}

export function toPythonPackagePath(relativeFolder: string): string | null {
  if (!relativeFolder) return 'scripts';
  const parts = relativeFolder.split('/');
  if (!parts.length || !parts.every(part => IDENT_RE.test(part))) return null;
  return `scripts.${parts.join('.')}`;
}

function splitModulePath(mod: string): { pkg: string; leaf: string } {
  const index = mod.lastIndexOf('.');
  return index === -1 ? { pkg: '', leaf: mod } : { pkg: mod.slice(0, index), leaf: mod.slice(index + 1) };
}

function replaceModulePrefix(target: string, oldMod: string, newMod: string): string | null {
  if (target === oldMod) return newMod;
  if (target.startsWith(`${oldMod}.`)) return `${newMod}${target.slice(oldMod.length)}`;
  return null;
}

function splitComment(rest: string): { code: string; comment: string } {
  const hash = rest.indexOf('#');
  if (hash === -1) return { code: rest, comment: '' };
  return { code: rest.slice(0, hash), comment: rest.slice(hash) };
}

function rewriteFromImport(
  indentFrom: string,
  moduleName: string,
  importKw: string,
  rest: string,
  oldMod: string,
  newMod: string,
): { line: string; count: number } | null {
  const direct = replaceModulePrefix(moduleName, oldMod, newMod);
  if (direct !== null) {
    return { line: `${indentFrom}${direct}${importKw}${rest}`, count: 1 };
  }

  // Handle `from scripts import _souls` / `from scripts.pkg import _mod as alias`
  const oldParts = splitModulePath(oldMod);
  const newParts = splitModulePath(newMod);
  if (moduleName !== oldParts.pkg) return null;
  const { code, comment } = splitComment(rest);
  const trimmed = code.trim();
  if (!trimmed || trimmed.startsWith('(') || trimmed === '*') return null;
  const entries = code.split(',');
  const matching: string[] = [];
  const remaining: string[] = [];
  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    const nameMatch = /^([\p{L}_][\p{L}\p{N}_]*)(\s+as\s+[\p{L}_][\p{L}\p{N}_]*)?$/u.exec(entry);
    if (nameMatch && nameMatch[1] === oldParts.leaf) {
      matching.push(`${newParts.leaf}${nameMatch[2] ?? ''}`);
    } else {
      remaining.push(entry);
    }
  }
  if (!matching.length) return null;
  const indent = /^([ \t]*)/.exec(indentFrom)?.[1] ?? '';
  const trailingWs = /([ \t]*)$/.exec(code)?.[1] ?? '';
  if (!remaining.length) {
    return {
      line: `${indentFrom}${newParts.pkg}${importKw}${matching.join(', ')}${trailingWs}${comment}`,
      count: matching.length,
    };
  }
  if (oldParts.pkg === newParts.pkg) {
    const rebuilt = entries.map(rawEntry => {
      const m = /^([ \t]*)([\p{L}_][\p{L}\p{N}_]*)(\s+as\s+[\p{L}_][\p{L}\p{N}_]*)?([ \t]*)$/u.exec(rawEntry);
      if (m && m[2] === oldParts.leaf) return `${m[1]}${newParts.leaf}${m[3] ?? ''}${m[4]}`;
      return rawEntry;
    }).join(',');
    return { line: `${indentFrom}${moduleName}${importKw}${rebuilt}${comment}`, count: matching.length };
  }
  return {
    line: `${indentFrom}${moduleName}${importKw}${remaining.join(', ')}${trailingWs}${comment}\n${indent}from ${newParts.pkg} import ${matching.join(', ')}`,
    count: matching.length,
  };
}

function rewriteBareImport(
  indentImport: string,
  rest: string,
  oldMod: string,
  newMod: string,
): { line: string; count: number } | null {
  const { code, comment } = splitComment(rest);
  let count = 0;
  const updated = code.split(',').map(part => {
    const m = /^([ \t]*)(scripts(?:\.[\p{L}\p{N}_]+)*)(\s+as\s+[\p{L}_][\p{L}\p{N}_]*)?([ \t]*)$/u.exec(part);
    if (!m) return part;
    const replaced = replaceModulePrefix(m[2], oldMod, newMod);
    if (replaced === null) return part;
    count += 1;
    return `${m[1]}${replaced}${m[3] ?? ''}${m[4]}`;
  }).join(',');
  if (!count) return null;
  return { line: `${indentImport}${updated}${comment}`, count };
}

export function rewritePythonModuleImports(
  source: string,
  oldMod: string,
  newMod: string,
): { updated: string; references: number } {
  if (!oldMod || !newMod || oldMod === newMod) return { updated: source, references: 0 };
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  let references = 0;
  let changed = false;
  const out = lines.map(line => {
    const fromMatch = FROM_IMPORT_RE.exec(line);
    if (fromMatch) {
      const hit = rewriteFromImport(fromMatch[1], fromMatch[2], fromMatch[3], fromMatch[4], oldMod, newMod);
      if (hit) {
        references += hit.count;
        changed = true;
        return hit.line.replace(/\n/g, eol);
      }
      return line;
    }
    const importMatch = BARE_IMPORT_RE.exec(line);
    if (importMatch) {
      const hit = rewriteBareImport(importMatch[1], importMatch[2], oldMod, newMod);
      if (hit) {
        references += hit.count;
        changed = true;
        return hit.line;
      }
    }
    return line;
  });
  return { updated: changed ? out.join(eol) : source, references };
}

function collectPythonFiles(root: string): string[] {
  const result: string[] = [];
  if (!fs.existsSync(root)) return result;
  const visit = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name === '__pycache__' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && entry.name.endsWith('.py')) result.push(full);
    }
  };
  visit(root);
  return result;
}

// A non-importable folder can still hold ordinary tasks. Only refuse a new
// non-importable folder name if a recognized import would need redirecting.
export function planModuleRename(root: string, oldPath: string, newPath: string, maxSize: number, folder = false) {
  const convert = folder ? toPythonPackagePath : toPythonModulePath;
  const oldMod = convert(oldPath);
  const newMod = convert(newPath);
  const edits: { file: string; original: Buffer; updated: Buffer }[] = [];
  if (!folder && (!oldMod || !newMod)) throw Error('模块路径不是有效的 Python 导入路径，无法安全更新引用');
  if (!oldMod) return edits;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const file of collectPythonFiles(root).sort()) {
    try {
      const original = fs.readFileSync(file);
      let source: string;
      try { source = decoder.decode(original); }
      catch (cause) { throw Error('无法按 UTF-8 解码', { cause }); }
      const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
      const parts = source.slice(bom.length).split(/(\r?\n)/);
      let changed = false;
      for (let i = 0; i < parts.length; i += 2) {
        if (!parts[i].includes('scripts')) continue;
        const result = rewritePythonModuleImports(parts[i], oldMod, newMod ?? `${oldMod}.__check`);
        if (!result.references) continue;
        if (!newMod) throw Error('目标文件夹不是有效的 Python 导入路径，无法安全更新引用');
        changed = true;
        parts[i] = result.updated.replaceAll('\n', parts[i + 1] ?? parts[i - 1] ?? '\n');
      }
      if (!changed) continue;
      const updated = Buffer.from(bom + parts.join(''));
      if (original.length > maxSize || updated.length > maxSize) throw Error('引用文件超过 2 MB');
      edits.push({ file, original, updated });
    } catch (cause) {
      throw Error(`${path.relative(root, file)}：${cause instanceof Error ? cause.message : cause}`, { cause });
    }
  }
  return edits;
}

export function redirectPythonImportsInDir(
  scriptsRoot: string,
  oldMod: string | null,
  newMod: string | null,
): { files: number; references: number } {
  if (!oldMod || !newMod || oldMod === newMod) return { files: 0, references: 0 };
  let files = 0;
  let references = 0;
  for (const file of collectPythonFiles(scriptsRoot)) {
    let original: string;
    try {
      original = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const result = rewritePythonModuleImports(original, oldMod, newMod);
    if (!result.references) continue;
    const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, result.updated, 'utf8');
      fs.renameSync(temp, file);
      files += 1;
      references += result.references;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  return { files, references };
}
