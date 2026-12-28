import type { ScriptDocument } from '../../../shared/contracts';

type Move = {
  from: string;
  to: string;
  publish(): Promise<void>;
  redirect(): string[];
  refresh(): Promise<void>;
  document(): ScriptDocument | undefined;
  read(name: string): Promise<ScriptDocument>;
  protected(): boolean;
  replace(file: ScriptDocument): Promise<void>;
  markConflict(): void;
};

// A rejected IPC call may have moved files. Never infer permission to redirect
// drafts or plans from an error string or from the presence of a target path.
export async function reconcileScriptMove(move: Move): Promise<string[]> {
  const errors: string[] = [];
  const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
  let confirmed = false;
  let notes: string[] = [];
  try {
    await move.publish();
    confirmed = true;
    notes = move.redirect();
  } catch (reason) { errors.push(message(reason)); }

  const doc = move.document();
  if (doc) {
    try {
      const latest = await move.read(doc.name);
      if (latest.hash !== doc.hash) {
        if (!confirmed || move.protected()) {
          move.markConflict();
          errors.push(`当前文档 ${doc.name} 与磁盘版本不同，保留编辑内容，请另存为或核对后重新载入。`);
        } else await move.replace(latest);
      }
    } catch (reason) {
      move.markConflict();
      errors.push(`无法核对当前文档 ${doc.name}，请保留编辑内容：${message(reason)}`);
    }
  }
  try { await move.refresh(); }
  catch (reason) { errors.push(`目录刷新失败，列表可能过期：${message(reason)}`); }
  if (errors.length) {
    const state = confirmed ? '磁盘移动已完成，界面同步未完成' : '未确认移动结果，未自动重定向草稿和计划';
    throw Error(`${errors.join('；')}。${state}（${move.from} → ${move.to}）。请核对新旧路径、导入、草稿和计划，勿直接重试。`);
  }
  return notes;
}
