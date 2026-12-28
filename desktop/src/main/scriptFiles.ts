import { isHelperModule } from '../shared/scriptNames';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ScriptDocument } from '../shared/contracts';
import { planModuleRename } from './core/pythonModuleRewrite';

const MAX_SIZE = 2 * 1024 * 1024;
const SEGMENT_RE = /^[\p{L}\p{N}][\p{L}\p{N}_ -]*$/u;
const RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function validateSegment(segment: string, errorMessage: string): void {
  if (!SEGMENT_RE.test(segment) || RESERVED_RE.test(segment)) throw new Error(errorMessage);
}

export function validateScriptFolder(folder: string): void {
  if (typeof folder !== 'string' || !folder || folder.includes('\\') || folder.startsWith('/') || folder.endsWith('/')) {
    throw new Error('请输入有效的脚本文件夹路径');
  }
  for (const part of folder.split('/')) {
    validateSegment(part, '请输入有效的脚本文件夹名称');
  }
}

export function validateScriptName(name: string): void {
  if (typeof name !== 'string' || !name.endsWith('.py') || name.includes('\\') || name.startsWith('/') || name.endsWith('/')) {
    throw new Error('请输入有效的 Python 入口文件名');
  }
  const parts = name.split('/');
  for (const folder of parts.slice(0, -1)) {
    validateSegment(folder, '请输入有效的脚本文件夹名称');
  }
  const stem = parts[parts.length - 1].slice(0, -3);
  validateSegment(stem, '请输入有效的 Python 入口文件名');
}

export function validateEditableName(name: string): void {
  if (!isHelperModule(name)) return validateScriptName(name);
  const slash = name.lastIndexOf('/');
  if (slash >= 0) validateScriptFolder(name.slice(0, slash));
}

export class ScriptFiles {
  private readonly dir: string;
  constructor(root: string) { this.dir = path.resolve(root, 'scripts'); }

  // Shared with MCP. Always acquire before mkdir inside scripts or per-file locks.
  private beginWrite() {
    const root = path.dirname(this.dir);
    fs.mkdirSync(root, { recursive: true });
    return this.lock(path.join(root, 'scripts-write'));
  }

  private write<T>(operation: () => T): T {
    const release = this.beginWrite();
    try { return operation(); }
    finally { release(); }
  }

  private ensureSafeDir(relativeFolder = ''): string {
    if (fs.existsSync(this.dir) && fs.lstatSync(this.dir).isSymbolicLink()) throw new Error('脚本目录不能是链接');
    if (!relativeFolder) return this.dir;
    validateScriptFolder(relativeFolder);
    let current = this.dir;
    for (const part of relativeFolder.split('/')) {
      current = path.join(current, part);
      if (fs.existsSync(current)) {
        const meta = fs.lstatSync(current);
        if (!meta.isDirectory() || meta.isSymbolicLink()) throw new Error('脚本文件夹不能是链接或文件');
      }
    }
    return current;
  }

  private resolve(name: string, editable = false): string {
    if (editable) validateEditableName(name);
    else validateScriptName(name);
    const parts = name.split('/');
    const parent = parts.length > 1 ? this.ensureSafeDir(parts.slice(0, -1).join('/')) : this.ensureSafeDir();
    const file = path.join(parent, parts[parts.length - 1]);
    if (fs.existsSync(file)) {
      const meta = fs.lstatSync(file);
      if (!meta.isFile() || meta.isSymbolicLink() || meta.size > MAX_SIZE) throw new Error('仅支持不超过 2 MB 的本地 Python 文件');
    }
    return file;
  }

  listModules(): string[] {
    const folders = this.listFolders();
    if (!fs.existsSync(this.dir)) return [];
    return ['', ...folders].flatMap(folder =>
      fs.readdirSync(this.ensureSafeDir(folder), { withFileTypes: true })
        .filter(entry => entry.isFile() && isHelperModule(entry.name))
        .map(entry => folder ? folder + '/' + entry.name : entry.name));
  }

  listFolders(): string[] {
    const folders: string[] = [];
    this.ensureSafeDir();
    if (!fs.existsSync(this.dir)) return folders;
    const visit = (dir: string, prefix: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
        try {
          validateSegment(entry.name, '无效文件夹名');
        } catch {
          continue;
        }
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        folders.push(rel);
        visit(path.join(dir, entry.name), rel);
      }
    };
    visit(this.dir, '');
    return folders.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }

  createFolder(folder: string): void {
    this.write(() => {
      const target = this.ensureSafeDir(folder);
      if (fs.existsSync(target)) throw new Error('同名文件夹已存在');
      fs.mkdirSync(target, { recursive: true });
    });
  }

  renameFolder(folder: string, next: string): void {
    this.write(() => this.moveFolder(folder, next));
  }

  private moveFolder(folder: string, next: string): void {
    validateScriptFolder(folder);
    validateScriptFolder(next);
    const source = this.ensureSafeDir(folder);
    if (!fs.existsSync(source) || !fs.lstatSync(source).isDirectory()) throw new Error('文件夹不存在');
    const target = this.ensureSafeDir(next);
    if (next === folder) return;
    const relative = path.relative(source, target);
    if (relative && relative !== '..' && !relative.startsWith(`..${path.sep}`)) throw new Error('不能将文件夹移动到自身内部');
    if (fs.existsSync(target)) throw new Error('同名文件夹已存在');
    this.moveWithImports(folder, next, source, target);
  }

  private checkChildLocks(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (/^\..+\.py\.lock$/i.test(entry.name)) throw Error('文件夹内有脚本正在保存');
      if (entry.isDirectory() && !entry.isSymbolicLink()) this.checkChildLocks(path.join(dir, entry.name));
    }
  }

  async trashFolder(folder: string, recycle: (dir: string) => Promise<void>): Promise<void> {
    const release = this.beginWrite();
    try {
      const target = this.ensureSafeDir(folder);
      if (!fs.existsSync(target) || !fs.lstatSync(target).isDirectory()) throw new Error('文件夹不存在');
      await recycle(target);
    } finally { release(); }
  }

  read(name: string): ScriptDocument {
    const bytes = fs.readFileSync(this.resolve(name, true));
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { name, source, hash: createHash('sha256').update(bytes).digest('hex') };
  }

  save(name: string, source: string, hash: string | null): ScriptDocument {
    return this.write(() => this.saveFile(name, source, hash));
  }

  private saveFile(name: string, source: string, hash: string | null): ScriptDocument {
    const file = this.resolve(name, true);
    if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_SIZE) throw new Error('脚本不能超过 2 MB');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const release = this.lock(file);
    try { return this.saveLocked(name, source, hash, file); }
    finally { release(); }
  }

  private lock(file: string) {
    // Same atomic directory lock as MCP; never remove another writer's lock.
    const lock = path.join(path.dirname(file), `.${path.basename(file)}.lock`);
    try {
      fs.mkdirSync(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('脚本正在保存，请稍后重试');
      throw error;
    }
    return () => {
      try { fs.rmdirSync(lock); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    };
  }

  private checked(name: string, hash: string) {
    const file = this.resolve(name, true);
    if (this.read(name).hash !== hash) throw Error('磁盘脚本已更改，请刷新后重试');
    return file;
  }

  rename(name: string, next: string, hash: string): void {
    this.write(() => this.moveFile(name, next, hash));
  }

  private moveFile(name: string, next: string, hash: string): void {
    const sourceFile = this.resolve(name, true);
    const target = this.resolve(next, true);
    if (name === next) return;
    if (isHelperModule(name) !== isHelperModule(next)) {
      throw Error(isHelperModule(name) ? '功能模块文件名需保留 _ 前缀' : '任务脚本文件名不能以 _ 开头');
    }
    if (fs.existsSync(target)) throw Error('同名文件已存在，请换个名字');
    if (isHelperModule(name)) return this.moveWithImports(name, next, sourceFile, target, hash);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const release = this.lock(sourceFile);
    try {
      const unlockTarget = this.lock(target);
      try {
        const file = this.checked(name, hash);
        if (fs.existsSync(target)) throw Error('同名文件已存在，请换个名字');
        fs.renameSync(file, target);
      } finally { unlockTarget(); }
    } finally { release(); }
  }

  private moveWithImports(name: string, next: string, source: string, target: string, hash?: string): void {
    const releases: (() => void)[] = [];
    const temps = new Set<string>();
    const cleanupErrors: string[] = [];
    const message = (error: unknown) => error instanceof Error ? error.message : String(error);
    let moved = false;
    let completed = 0;
    let paths: string[] = [];
    let failure: Error | undefined;
    try {
      const folder = hash === undefined;
      const identity = fs.lstatSync(source, { bigint: true });
      const checkPaths = () => {
        if (folder) {
          const current = fs.lstatSync(this.ensureSafeDir(name), { bigint: true });
          if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) throw Error('源目录已改变');
          if (fs.existsSync(this.ensureSafeDir(next))) throw Error('同名文件夹已存在');
          this.checkChildLocks(source);
        } else {
          this.checked(name, hash);
          if (fs.existsSync(this.resolve(next, true))) throw Error('同名文件已存在，请换个名字');
        }
      };
      checkPaths();
      const edits = planModuleRename(this.dir, name, next, MAX_SIZE, folder).map(edit => {
        const relative = path.relative(source, edit.file);
        const internal = folder && relative !== '..' && !relative.startsWith(`..${path.sep}`);
        const dest = internal ? path.join(target, relative) : !relative ? target : edit.file;
        // Staging and locks must not move with the source directory.
        const temp = path.join(internal ? this.dir : path.dirname(dest), `.${randomUUID()}.tmp`);
        return { ...edit, dest, temp, internal };
      });
      paths = edits.map(edit => path.relative(this.dir, edit.dest));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const locks = new Set([source, target, ...edits.filter(edit => !edit.internal).map(edit => edit.dest)]);
      for (const file of [...locks].sort()) releases.push(this.lock(file));

      const verify = (file: string, original: Buffer) => {
        const relative = path.relative(this.dir, file);
        let current = this.ensureSafeDir();
        for (const part of relative.split(path.sep)) {
          current = path.join(current, part);
          if (fs.lstatSync(current).isSymbolicLink()) throw Error(`${relative} 不能是链接`);
        }
        if (!fs.readFileSync(file).equals(original)) throw Error(`${relative} 已改变`);
      };
      const checkMove = () => {
        checkPaths();
        for (const edit of edits) verify(edit.file, edit.original);
      };
      checkMove();
      for (const { temp, updated } of edits) {
        const fd = fs.openSync(temp, 'wx');
        temps.add(temp);
        try { fs.writeFileSync(fd, updated); }
        catch (error) {
          try { fs.closeSync(fd); } catch (closeError) { cleanupErrors.push(message(closeError)); }
          throw error;
        }
        fs.closeSync(fd);
      }
      checkMove();
      fs.renameSync(source, target);
      moved = true;
      for (const { dest, temp, original } of edits) {
        verify(dest, original);
        fs.renameSync(temp, dest);
        temps.delete(temp);
        completed++;
      }
    } catch (cause) {
      failure = Error(message(cause), { cause });
    } finally {
      for (const temp of temps) {
        try { fs.unlinkSync(temp); } catch (error) { cleanupErrors.push(message(error)); }
      }
      for (const release of releases.reverse()) {
        try { release(); } catch (error) { cleanupErrors.push(message(error)); }
      }
    }
    if (!failure && !cleanupErrors.length) return;
    const state = !moved ? '未移动' : completed === paths.length ? '已移动，引用更新完成' : '已移动，引用更新中断';
    const progress = moved ? `，已完成：${paths.slice(0, completed).join('、') || '无'}，待核对：${paths.slice(completed).join('、') || '无'}` : '';
    const cleanup = cleanupErrors.length ? `；清理失败：${cleanupErrors.join('；')}` : '';
    throw Error(`${state} ${name} → ${next}${progress}。${failure?.message ?? ''}${cleanup}`, { cause: failure });
  }

  async trash(name: string, hash: string, recycle: (file: string) => Promise<void>): Promise<void> {
    const finish = this.beginWrite();
    try {
      const release = this.lock(this.resolve(name, true));
      try { await recycle(this.checked(name, hash)); }
      finally { release(); }
    } finally { finish(); }
  }

  private saveLocked(name: string, source: string, hash: string | null, file: string): ScriptDocument {
    if (hash === null) {
      if (fs.existsSync(file)) throw new Error('同名文件已存在，请换个名字');
      fs.writeFileSync(file, source, { flag: 'wx' });
    } else {
      const previous = this.read(name);
      if (previous.hash !== hash) throw new Error('磁盘文件已更新。当前编辑内容已保留，请另存为新文件或重新载入。');
      const newline = previous.source.includes('\r\n') ? '\r\n' : '\n';
      const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
      try {
        const normalized = source.replace(/\r?\n/g, newline);
        if (Buffer.byteLength(normalized) > MAX_SIZE) throw new Error('脚本不能超过 2 MB');
        fs.writeFileSync(temp, normalized, { flag: 'wx' });
        if (this.read(name).hash !== hash) throw new Error('保存期间磁盘文件已改变');
        fs.renameSync(temp, file);
      } finally { fs.rmSync(temp, { force: true }); }
    }
    return this.read(name);
  }
}
