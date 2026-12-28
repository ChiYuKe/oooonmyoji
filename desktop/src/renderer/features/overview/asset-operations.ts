import type { AssetImage, MoveContentResult, StudioApi } from '../../../shared/contracts';

interface AssetView {
  loaded(assets: AssetImage[], folders: string[], notice: string): void;
  onAssetRedirect(result: MoveContentResult): void;
  setFooter(message: string): void;
  reportError(error: unknown): void;
}

export function createAssetOperations(api: Pick<StudioApi, 'listAssets' | 'listAssetFolders'>, view: AssetView) {
  async function loadAssets(notice = '') {
    try {
      const [assets, folders] = await Promise.all([
        api.listAssets(),
        typeof api.listAssetFolders === 'function' ? api.listAssetFolders() : Promise.resolve([]),
      ]);
      view.loaded(assets, folders, notice);
    } catch (error) {
      view.setFooter(`读取模板图片失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function runAssetOp(task: () => Promise<string | void>) {
    try {
      const notice = await task();
      await loadAssets(notice || '');
    } catch (error) {
      view.reportError(error);
    }
  }

  async function handleAssetRedirectResult(result: MoveContentResult, label: string) {
    view.onAssetRedirect(result);
    return result.updatedReferences > 0
      ? `${label}（已重定向 ${result.updatedFiles} 个文件 / ${result.updatedReferences} 处引用）`
      : label;
  }

  return { loadAssets, runAssetOp, handleAssetRedirectResult };
}
