import fs from 'node:fs';
import path from 'node:path';
import type { ContentRewriteDetail } from '../../shared/contracts';
import {
  rewriteSerializedReferences,
  type ContentReferenceMapping,
  type RewritePlan,
} from './contentReferences';

export interface AssetFolderMapping {
  oldRelative: string;
  newRelative: string;
}

const STRING_LITERAL_RE = /(["'])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;

function applyPathStyle(original: string, target: string): string {
  if (original.includes('\\\\') && !original.includes('/')) {
    const normalized = target.replace(/\//g, '\\\\');
    return original.startsWith('.\\\\') ? `.\\\\${normalized}` : normalized;
  }
  const sep = original.includes('\\') && !original.includes('/') ? '\\' : '/';
  const normalized = target.replace(/\//g, sep);
  return original.startsWith('./') ? `./${normalized}` : normalized;
}

function matchAssetLiteral(
  rawLiteral: string,
  mappings: ContentReferenceMapping[],
  folderMapping?: AssetFolderMapping,
): string | undefined {
  const normalized = rawLiteral.replace(/\\\\/g, '/').replace(/\\/g, '/');
  const stripped = normalized.replace(/^\.\//, '');
  const lower = stripped.toLowerCase();

  for (const mapping of mappings) {
    const fullOld = mapping.oldRelative.toLowerCase();
    const rootlessOld = mapping.oldRelative.replace(/^assets\//i, '').toLowerCase();
    if (lower === fullOld) {
      return applyPathStyle(rawLiteral, mapping.newRelative);
    }
    if (lower === rootlessOld) {
      return applyPathStyle(rawLiteral, mapping.newRelative.replace(/^assets\//i, ''));
    }
  }

  if (folderMapping) {
    const fullOld = folderMapping.oldRelative.toLowerCase();
    const rootlessOld = folderMapping.oldRelative.replace(/^assets\//i, '').toLowerCase();
    if (lower === fullOld) {
      return applyPathStyle(rawLiteral, folderMapping.newRelative);
    }
    if (lower.startsWith(`${fullOld}/`)) {
      return applyPathStyle(rawLiteral, `${folderMapping.newRelative}${stripped.slice(folderMapping.oldRelative.length)}`);
    }
    if (rootlessOld && lower === rootlessOld) {
      return applyPathStyle(rawLiteral, folderMapping.newRelative.replace(/^assets\//i, ''));
    }
    if (rootlessOld && lower.startsWith(`${rootlessOld}/`)) {
      const prefixLen = folderMapping.oldRelative.replace(/^assets\//i, '').length;
      return applyPathStyle(rawLiteral, `${folderMapping.newRelative.replace(/^assets\//i, '')}${stripped.slice(prefixLen)}`);
    }
  }
  return undefined;
}

export function rewritePythonAssetPaths(
  source: string,
  mappings: ContentReferenceMapping[],
  folderMapping?: AssetFolderMapping,
): { updated: string; references: number } {
  if (!mappings.length && !folderMapping) return { updated: source, references: 0 };
  let references = 0;
  const updated = source.replace(STRING_LITERAL_RE, (full, quote: string, body: string) => {
    const replaced = matchAssetLiteral(body, mappings, folderMapping);
    if (replaced === undefined || replaced === body) return full;
    references += 1;
    return `${quote}${replaced}${quote}`;
  });
  return { updated, references };
}

async function collectFiles(root: string, predicate: (filePath: string) => boolean): Promise<string[]> {
  const result: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name === '__pycache__' || entry.name === '.git' || entry.name === 'node_modules') continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (entry.isFile() && predicate(absolute)) {
        result.push(absolute);
      }
    }
  };
  await visit(root);
  return result;
}

export async function buildPythonAssetRewritePlans(
  scriptsRoot: string,
  mappings: ContentReferenceMapping[],
  folderMapping?: AssetFolderMapping,
): Promise<RewritePlan[]> {
  if (!mappings.length && !folderMapping) return [];
  const files = await collectFiles(scriptsRoot, (file) => file.toLowerCase().endsWith('.py'));
  const plans: RewritePlan[] = [];
  for (const absolute of files) {
    let original: string;
    try {
      original = await fs.promises.readFile(absolute, 'utf8');
    } catch {
      continue;
    }
    const { updated, references } = rewritePythonAssetPaths(original, mappings, folderMapping);
    if (references > 0) {
      plans.push({ absolute, original, updated, references });
    }
  }
  return plans;
}

export async function buildCatalogAssetRewritePlans(
  projectRoot: string,
  mappings: ContentReferenceMapping[],
): Promise<RewritePlan[]> {
  if (!mappings.length) return [];
  const catalogRelative = 'assets/templates/rewards/catalog.json';
  const catalogAbsolute = path.join(projectRoot, ...catalogRelative.split('/'));
  const catalogDir = path.dirname(catalogAbsolute);
  try {
    const original = await fs.promises.readFile(catalogAbsolute, 'utf8');
    const parsed = JSON.parse(original) as unknown;
    const templates = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as { templates?: unknown }).templates
      : undefined;
    let references = 0;
    let updated = original;
    if (Array.isArray(templates)) {
      const byAbsolute = new Map(mappings.map((mapping) => [
        path.resolve(projectRoot, ...mapping.oldRelative.split('/')).toLowerCase(),
        mapping,
      ]));
      for (const entry of templates) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const template = (entry as { template?: unknown }).template;
        if (typeof template !== 'string') continue;
        const referencedAbsolute = path.resolve(catalogDir, ...template.replace(/\\/g, '/').split('/'));
        const mapping = byAbsolute.get(referencedAbsolute.toLowerCase());
        if (!mapping) continue;
        const nextRelative = path.relative(catalogDir, path.resolve(projectRoot, ...mapping.newRelative.split('/'))).split(path.sep).join('/');
        (entry as { template: string }).template = nextRelative;
        references += 1;
        updated = rewriteSerializedReferences(updated, template, nextRelative);
      }
    }
    if (references > 0) {
      return [{
        absolute: catalogAbsolute,
        original,
        updated: updated === original ? `${JSON.stringify(parsed, null, 2)}\n` : updated,
        references,
      }];
    }
  } catch {
    // catalog.json 可选，缺失或无效时不影响模板移动。
  }
  return [];
}

export function summarizeRewritePlans(projectRoot: string, plans: RewritePlan[]): ContentRewriteDetail[] {
  return plans
    .map((plan) => ({
      path: path.relative(projectRoot, plan.absolute).split(path.sep).join('/'),
      references: plan.references,
    }))
    .sort((left, right) => right.references - left.references || left.path.localeCompare(right.path, 'zh-CN'));
}
