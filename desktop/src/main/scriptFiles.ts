import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ScriptDocument } from '../shared/contracts';

const MAX_SIZE = 2 * 1024 * 1024;

export function validateScriptName(name: string): void {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_ -]*\.py$/u.test(name)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\.py$/i.test(name)) throw new Error('请输入有效的 Python 入口文件名');
}

export class ScriptFiles {
  private readonly dir: string;
  constructor(root: string) { this.dir = path.resolve(root, 'scripts'); }

  private resolve(name: string): string {
    validateScriptName(name);
    if (fs.existsSync(this.dir) && fs.lstatSync(this.dir).isSymbolicLink()) throw new Error('脚本目录不能是链接');
    const file = path.join(this.dir, name);
    if (fs.existsSync(file)) {
      const meta = fs.lstatSync(file);
      if (!meta.isFile() || meta.isSymbolicLink() || meta.size > MAX_SIZE) throw new Error('仅支持不超过 2 MB 的本地 Python 文件');
    }
    return file;
  }

  read(name: string): ScriptDocument {
    const bytes = fs.readFileSync(this.resolve(name));
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { name, source, hash: createHash('sha256').update(bytes).digest('hex') };
  }

  save(name: string, source: string, hash: string | null): ScriptDocument {
    const file = this.resolve(name);
    if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_SIZE) throw new Error('脚本不能超过 2 MB');
    fs.mkdirSync(this.dir, { recursive: true });
    // Same atomic directory lock as MCP; never remove another writer's lock.
    const lock = path.join(this.dir, `.${name}.lock`);
    try {
      fs.mkdirSync(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('脚本正在保存，请稍后重试');
      throw error;
    }
    try {
      return this.saveLocked(name, source, hash, file);
    } finally {
      try { fs.rmdirSync(lock); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }

  private saveLocked(name: string, source: string, hash: string | null, file: string): ScriptDocument {
    if (hash === null) {
      if (fs.existsSync(file)) throw new Error('同名文件已存在，请换个名字');
      fs.writeFileSync(file, source, { flag: 'wx' });
    } else {
      const previous = this.read(name);
      if (previous.hash !== hash) throw new Error('磁盘文件已更新。当前编辑内容已保留，请另存为新文件或重新载入。');
      const newline = previous.source.includes('\r\n') ? '\r\n' : '\n';
      const temp = path.join(this.dir, '.' + randomUUID() + '.tmp');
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
