import path from 'node:path';
import { iconResourcePath } from '../iconResources';
import { encodeResourcePath, isPathInside } from './contentPaths';

export function resourceUrl(projectRoot: string, candidate: string): string {
  const absolutePath = path.resolve(candidate);
  if (!isPathInside(projectRoot, absolutePath)) return '';
  const relative = path.relative(projectRoot, absolutePath);
  return `onmyoji-resource://project/${encodeResourcePath(relative)}`;
}

export function resolveResourceUrl(projectRoot: string, rawUrl: string): string | undefined {
  try {
    const resource = new URL(rawUrl);
    if (resource.protocol !== 'onmyoji-resource:' || resource.hostname !== 'project') return undefined;
    const relative = decodeURIComponent(resource.pathname).replace(/^[/\\]+/, '');
    const absolutePath = path.resolve(projectRoot, relative);
    return isPathInside(projectRoot, absolutePath) ? iconResourcePath(projectRoot, relative) ?? absolutePath : undefined;
  } catch {
    return undefined;
  }
}
