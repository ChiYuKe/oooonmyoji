import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Reads can fall back to defaults. A write must not turn a failed read into an empty store.
function loadForWrite(filename: string): Record<string, string> | undefined {
  let bytes: Buffer;
  try {
    bytes = readFileSync(filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  if (!isUtf8(bytes)) return;
  const parsed: unknown = JSON.parse(bytes.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  if (Object.values(parsed).some(value => typeof value !== 'string')) return;
  return parsed as Record<string, string>;
}

function replaceLayout(filename: string, data: string): void {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  // Create outside the cleanup scope: a collision must never remove someone else's file.
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, data, 'utf8');
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, filename);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Preserve the original failure. */ }
    throw error;
  }
}

export function createLayoutStore(layoutStorePath: () => string) {
  function readLayoutStore(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(readFileSync(layoutStorePath(), 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
    } catch {
      return {};
    }
  }

  function writeLayout(key: unknown, value: unknown): void {
    if (typeof key !== 'string' || key.length === 0 || key.length > 160 || (value !== null && typeof value !== 'string')) return;
    try {
      const filename = layoutStorePath();
      const store = loadForWrite(filename);
      if (!store) return;
      if (value === null) delete store[key];
      else store[key] = value;
      mkdirSync(path.dirname(filename), { recursive: true });
      replaceLayout(filename, JSON.stringify(store));
    } catch {
      // Layout persistence remains best-effort; never retry with an empty snapshot.
    }
  }
  return { readLayoutStore, writeLayout };
}
