import fs from 'node:fs';
import path from 'node:path';
import type { AssetImage, SaveTemplateRequest } from '../shared/contracts';
import { encodeResourcePath, isPathInside, normalizeProjectRelative } from './core/contentPaths';
import { iconResourcePath, isIconSourcePath } from './iconResources';

const IMAGE_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.bmp', 'image/bmp'],
]);

export class ProjectResources {
  readonly assetsRoot: string;
  constructor(readonly projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
    this.assetsRoot = path.join(this.projectRoot, 'assets');
  }

  resourceUrl(candidate: string): string {
    const absolutePath = path.resolve(candidate);
    if (!isPathInside(this.projectRoot, absolutePath)) return '';
    const relative = path.relative(this.projectRoot, absolutePath);
    return `onmyoji-resource://project/${encodeResourcePath(relative)}`;
  }

  resolveResourceUrl(rawUrl: string): string | undefined {
    try {
      const resource = new URL(rawUrl);
      if (resource.protocol !== 'onmyoji-resource:' || resource.hostname !== 'project') return undefined;
      const relative = decodeURIComponent(resource.pathname).replace(/^[/\\]+/, '');
      const absolutePath = path.resolve(this.projectRoot, relative);
      return isPathInside(this.projectRoot, absolutePath) ? iconResourcePath(this.projectRoot, relative) ?? absolutePath : undefined;
    } catch {
      return undefined;
    }
  }

  async listAssets(): Promise<AssetImage[]> {
    const images: AssetImage[] = [];
    const visit = async (directory: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      entries.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
      for (const entry of entries) {
        const absolutePath = path.join(directory, entry.name);
        if (isIconSourcePath(path.relative(this.projectRoot, absolutePath))) continue;
        if (entry.isDirectory()) await visit(absolutePath);
        else if (entry.isFile() && IMAGE_MIME.has(path.extname(entry.name).toLowerCase())) {
          images.push({
            path: path.relative(this.projectRoot, absolutePath).split(path.sep).join('/'),
            uri: this.resourceUrl(absolutePath),
          });
        }
      }
    };
    await visit(this.assetsRoot);
    return images;
  }

  /** 构建引用图：给定项目相对路径（工作流或模板图片），返回谁引用了它、它引用了谁。 */
  async readAssetData(paths: string[]): Promise<Array<{ path: string; dataUrl: string }>> {
    const items: Array<{ path: string; dataUrl: string }> = [];
    for (const raw of paths.slice(0, 64)) {
      const relative = raw.replace(/\\/g, '/').trim();
      const absolutePath = path.resolve(this.projectRoot, relative);
      const extension = path.extname(absolutePath).toLowerCase();
      if (!relative.startsWith('assets/') || !isPathInside(this.assetsRoot, absolutePath) || !IMAGE_MIME.has(extension)) continue;
      try {
        const resource = iconResourcePath(this.projectRoot, relative) ?? absolutePath;
        const stat = await fs.promises.stat(resource);
        if (stat.size > 8 * 1024 * 1024) continue;
        const bytes = await fs.promises.readFile(resource);
        items.push({ path: relative, dataUrl: `data:${IMAGE_MIME.get(extension)};base64,${bytes.toString('base64')}` });
      } catch {
        // A missing thumbnail should not fail the complete canvas export.
      }
    }
    return items;
  }

  async saveTemplate(request: SaveTemplateRequest): Promise<string> {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(request.dataUrl);
    if (!match) throw new Error('模板图片数据无效');
    const requestedTarget = request.targetPath?.replace(/\\/g, '/').trim();
    let filename = request.filename
      .replace(/\\/g, '/')
      .replace(/[\x00-\x1f<>:"|?*]/g, '_')
      .replace(/^\/+/, '')
      .trim();
    filename = path.posix.normalize(filename);
    if (!filename || filename === '.' || filename === '..' || filename.startsWith('../') || filename.includes('/../')) filename = 'template.png';
    if (!/\.png$/i.test(filename)) filename += '.png';

    let relativePath = path.posix.join('assets/templates', filename);
    if (requestedTarget) {
      const normalized = path.posix.normalize(requestedTarget);
      if (!normalized.startsWith('assets/') || normalized.includes('..')) throw new Error('模板覆盖路径无效');
      const expectedMime = new Map([['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.webp', 'webp']]).get(path.posix.extname(normalized).toLowerCase());
      if (!expectedMime || expectedMime !== match[1]) throw new Error('模板图片格式与原文件扩展名不一致');
      relativePath = normalized;
    } else if (match[1] !== 'png') {
      throw new Error('新模板必须使用 PNG 格式');
    }
    const outputPath = path.resolve(this.projectRoot, relativePath);
    if (!isPathInside(this.assetsRoot, outputPath)) throw new Error('模板路径无效');
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.promises.writeFile(outputPath, Buffer.from(match[2], 'base64'));
    return relativePath;
  }
}
