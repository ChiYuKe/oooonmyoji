import fs from 'node:fs';
import path from 'node:path';
import type { AssetImage, MoveContentResult, SaveTemplateRequest } from '../shared/contracts';
import { isPathInside, normalizeContentName, normalizeProjectRelative } from './core/contentPaths';
import type { ContentReferenceMapping, RewritePlan } from './core/contentReferences';
import {
  buildCatalogAssetRewritePlans,
  buildPythonAssetRewritePlans,
  summarizeRewritePlans,
  type AssetFolderMapping,
} from './core/pythonAssetRewrite';
import { resourceUrl, resolveResourceUrl } from './core/resourceUrl';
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
    return resourceUrl(this.projectRoot, candidate);
  }

  resolveResourceUrl(rawUrl: string): string | undefined {
    return resolveResourceUrl(this.projectRoot, rawUrl);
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

  private resolveAssetEntry(rawPath: string): { relative: string; absolute: string } {
    const relative = normalizeProjectRelative(rawPath);
    if (relative !== 'assets' && !relative.startsWith('assets/')) {
      throw new Error('只能管理 assets 目录下的资源');
    }
    if (isIconSourcePath(relative)) throw new Error('内置图标目录不支持修改');
    const absolute = path.resolve(this.projectRoot, ...relative.split('/'));
    if (!isPathInside(this.assetsRoot, absolute)) throw new Error('资源路径无效');
    return { relative, absolute };
  }

  private async collectAssetFiles(directory: string): Promise<string[]> {
    const files: string[] = [];
    const visit = async (dir: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const absolute = path.join(dir, entry.name);
        if (isIconSourcePath(path.relative(this.projectRoot, absolute))) continue;
        if (entry.isDirectory()) await visit(absolute);
        else if (entry.isFile() && IMAGE_MIME.has(path.extname(entry.name).toLowerCase())) {
          files.push(path.relative(this.projectRoot, absolute).split(path.sep).join('/'));
        }
      }
    };
    await visit(directory);
    return files;
  }

  private async buildAssetRewritePlans(
    mappings: ContentReferenceMapping[],
    folderMapping?: AssetFolderMapping,
  ): Promise<RewritePlan[]> {
    const [pythonPlans, catalogPlans] = await Promise.all([
      buildPythonAssetRewritePlans(path.join(this.projectRoot, 'scripts'), mappings, folderMapping),
      buildCatalogAssetRewritePlans(this.projectRoot, mappings),
    ]);
    return [...pythonPlans, ...catalogPlans];
  }

  private async commitAssetMoveWithRewrites(
    sourceRelative: string,
    sourceAbsolute: string,
    targetRelative: string,
    targetAbsolute: string,
    mappings: ContentReferenceMapping[],
    folderMapping?: AssetFolderMapping,
  ): Promise<MoveContentResult> {
    const plans = await this.buildAssetRewritePlans(mappings, folderMapping);
    const written: RewritePlan[] = [];
    let moved = false;
    try {
      await fs.promises.mkdir(path.dirname(targetAbsolute), { recursive: true });
      await fs.promises.rename(sourceAbsolute, targetAbsolute);
      moved = true;
      for (const plan of plans) {
        await fs.promises.writeFile(plan.absolute, plan.updated, 'utf8');
        written.push(plan);
      }
    } catch (error) {
      for (const plan of written.reverse()) {
        try { await fs.promises.writeFile(plan.absolute, plan.original, 'utf8'); } catch { /* 尽力回滚 */ }
      }
      if (moved) {
        try { await fs.promises.rename(targetAbsolute, sourceAbsolute); } catch { /* 尽力回滚 */ }
      }
      throw error;
    }
    return {
      sourcePath: sourceRelative,
      targetPath: targetRelative,
      updatedFiles: plans.length,
      updatedReferences: plans.reduce((sum, plan) => sum + plan.references, 0),
      rewritten: summarizeRewritePlans(this.projectRoot, plans),
    };
  }

  async listAssetFolders(): Promise<string[]> {
    const folders: string[] = [];
    const visit = async (dir: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const absolute = path.join(dir, entry.name);
        const relative = path.relative(this.projectRoot, absolute).split(path.sep).join('/');
        if (isIconSourcePath(relative)) continue;
        folders.push(relative);
        await visit(absolute);
      }
    };
    await visit(this.assetsRoot);
    return folders.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }

  async createAssetFolder(parentPath: string, name: string): Promise<string> {
    const parent = this.resolveAssetEntry(parentPath || 'assets');
    const folderName = normalizeContentName(name);
    const targetRelative = path.posix.join(parent.relative, folderName);
    const target = this.resolveAssetEntry(targetRelative);
    if (await fs.promises.stat(target.absolute).then(() => true).catch(() => false)) {
      throw new Error('同名文件夹已存在');
    }
    await fs.promises.mkdir(target.absolute, { recursive: true });
    return target.relative;
  }

  async moveAsset(sourcePath: string, targetFolder: string): Promise<MoveContentResult> {
    const source = this.resolveAssetEntry(sourcePath);
    if (source.relative === 'assets') throw new Error('不能移动 assets 根目录');
    const stat = await fs.promises.lstat(source.absolute);
    if (!stat.isFile() || stat.isSymbolicLink() || !IMAGE_MIME.has(path.extname(source.relative).toLowerCase())) {
      throw new Error('仅支持移动模板图片文件');
    }
    const folder = this.resolveAssetEntry(targetFolder || 'assets');
    const folderStat = await fs.promises.lstat(folder.absolute).catch(() => undefined);
    if (!folderStat?.isDirectory() || folderStat.isSymbolicLink()) throw new Error('目标文件夹不存在');
    const targetRelative = path.posix.join(folder.relative, path.posix.basename(source.relative));
    const target = this.resolveAssetEntry(targetRelative);
    if (target.relative.toLowerCase() === source.relative.toLowerCase()) {
      return { sourcePath: source.relative, targetPath: target.relative, updatedFiles: 0, updatedReferences: 0, rewritten: [] };
    }
    if (await fs.promises.stat(target.absolute).then(() => true).catch(() => false)) {
      throw new Error('目标位置已存在同名图片');
    }
    const mappings: ContentReferenceMapping[] = [{ oldRelative: source.relative, newRelative: target.relative, kind: 'asset' }];
    return this.commitAssetMoveWithRewrites(source.relative, source.absolute, target.relative, target.absolute, mappings);
  }

  async moveAssetFolder(sourcePath: string, targetFolder: string): Promise<MoveContentResult> {
    const source = this.resolveAssetEntry(sourcePath);
    if (source.relative === 'assets') throw new Error('不能移动 assets 根目录');
    const stat = await fs.promises.lstat(source.absolute);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('源文件夹无效');
    const folder = this.resolveAssetEntry(targetFolder || 'assets');
    const folderStat = await fs.promises.lstat(folder.absolute).catch(() => undefined);
    if (!folderStat?.isDirectory() || folderStat.isSymbolicLink()) throw new Error('目标文件夹不存在');
    if (folder.relative === source.relative || folder.relative.startsWith(`${source.relative}/`)) {
      throw new Error('不能将文件夹移动到自身内部');
    }
    const targetRelative = path.posix.join(folder.relative, path.posix.basename(source.relative));
    const target = this.resolveAssetEntry(targetRelative);
    if (target.relative.toLowerCase() === source.relative.toLowerCase()) {
      return { sourcePath: source.relative, targetPath: target.relative, updatedFiles: 0, updatedReferences: 0, rewritten: [] };
    }
    if (await fs.promises.stat(target.absolute).then(() => true).catch(() => false)) {
      throw new Error('目标位置已存在同名文件夹');
    }
    const files = await this.collectAssetFiles(source.absolute);
    const mappings: ContentReferenceMapping[] = files.map((oldRelative) => ({
      oldRelative,
      newRelative: path.posix.join(target.relative, oldRelative.slice(source.relative.length + 1)),
      kind: 'asset',
    }));
    return this.commitAssetMoveWithRewrites(
      source.relative,
      source.absolute,
      target.relative,
      target.absolute,
      mappings,
      { oldRelative: source.relative, newRelative: target.relative },
    );
  }

  async renameAsset(sourcePath: string, newName: string): Promise<MoveContentResult> {
    const source = this.resolveAssetEntry(sourcePath);
    if (source.relative === 'assets') throw new Error('不能重命名 assets 根目录');
    const stat = await fs.promises.lstat(source.absolute);
    if (stat.isSymbolicLink()) throw new Error('不能重命名链接');
    const cleanName = normalizeContentName(newName);
    const parentRelative = path.posix.dirname(source.relative);
    const targetRelative = path.posix.join(parentRelative, cleanName);
    const target = this.resolveAssetEntry(targetRelative);
    if (source.relative === target.relative) {
      return { sourcePath: source.relative, targetPath: target.relative, updatedFiles: 0, updatedReferences: 0, rewritten: [] };
    }
    if (source.relative.toLowerCase() !== target.relative.toLowerCase()
      && await fs.promises.stat(target.absolute).then(() => true).catch(() => false)) {
      throw new Error('目标位置已存在同名内容');
    }
    if (stat.isFile()) {
      const ext = path.extname(source.relative).toLowerCase();
      if (path.extname(cleanName).toLowerCase() !== ext) throw new Error('不能修改文件扩展名');
      const mappings: ContentReferenceMapping[] = [{ oldRelative: source.relative, newRelative: target.relative, kind: 'asset' }];
      return this.commitAssetMoveWithRewrites(source.relative, source.absolute, target.relative, target.absolute, mappings);
    }
    const files = await this.collectAssetFiles(source.absolute);
    const mappings: ContentReferenceMapping[] = files.map((oldRelative) => ({
      oldRelative,
      newRelative: path.posix.join(target.relative, oldRelative.slice(source.relative.length + 1)),
      kind: 'asset',
    }));
    return this.commitAssetMoveWithRewrites(
      source.relative,
      source.absolute,
      target.relative,
      target.absolute,
      mappings,
      { oldRelative: source.relative, newRelative: target.relative },
    );
  }

  async trashAsset(relativePath: string, recycle: (target: string) => Promise<void>): Promise<void> {
    const target = this.resolveAssetEntry(relativePath);
    if (target.relative === 'assets') throw new Error('不能删除 assets 根目录');
    const stat = await fs.promises.lstat(target.absolute);
    if (stat.isSymbolicLink()) throw new Error('不能删除链接');
    await recycle(target.absolute);
  }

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
