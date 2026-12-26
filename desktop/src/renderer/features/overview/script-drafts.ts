import type { ScriptDocument } from '../../../shared/contracts';

type Cache = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Restored = { source: string; hash: string; conflict: boolean };

export function createScriptDrafts(root: string, storage: Cache, warn: (message: string) => void) {
  const last = 'python-last:' + root;
  const key = (name: string) => 'python-draft:' + root + ':' + name;

  function read(name: string) {
    try { return storage.getItem(name); }
    catch { warn('无法读取本地缓存'); return null; }
  }

  function write(name: string, value: string | null) {
    try {
      if (value === null) storage.removeItem(name);
      else storage.setItem(name, value);
      return true;
    } catch { warn('无法更新本地缓存，请及时保存脚本'); return false; }
  }

  function restore(file: ScriptDocument): Restored | undefined {
    const raw = read(key(file.name));
    if (raw === null) return;
    try {
      const draft = JSON.parse(raw);
      if (typeof draft?.source === 'string' && typeof draft.hash === 'string' && /^[a-f0-9]{64}$/.test(draft.hash)) {
        if (draft.source === file.source.replace(/\r\n?/g, '\n')) {
          write(key(file.name), null);
          return;
        }
        return { source: draft.source, hash: draft.hash, conflict: draft.hash !== file.hash };
      }
    } catch { /* Warn below and keep the disk version available. */ }
    warn('本地草稿格式无效，已打开磁盘版本');
  }

  return {
    last: () => read(last),
    remember: (name: string) => write(last, name),
    save: (file: ScriptDocument, source: string) => write(key(file.name), JSON.stringify({ source, hash: file.hash })),
    clear: (name: string) => write(key(name), null),
    restore,
  };
}
