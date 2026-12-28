import type { ContentKind } from './contentPaths';

/** 一条需要从旧路径改写为新路径的内容引用。 */
export interface ContentReferenceMapping {
  oldRelative: string;
  newRelative: string;
  kind: ContentKind;
}

/** 单个文件的引用改写计划；写盘前保留原文，便于统一提交。 */
export interface RewritePlan {
  absolute: string;
  original: string;
  updated: string;
  references: number;
}

/**
 * 改写 JSON 旁表中的精确字符串值。
 * 这里保留原序列化格式，只替换 JSON 值位置，避免无意义地重排整个文件。
 */
export function rewriteSerializedReferences(original: string, oldRelative: string, newRelative: string): string {
  const oldRoot = 'assets/';
  const oldWithoutRoot = oldRelative.replace(new RegExp(`^${oldRoot}`, 'i'), '');
  const variants = new Set<string>();
  for (const relative of [oldRelative, oldWithoutRoot]) {
    for (const prefix of ['', './']) {
      for (const separator of ['/', '\\']) {
        variants.add(`${prefix}${relative.replace(/\//g, separator)}`);
      }
    }
  }

  let updated = original;
  for (const variant of variants) {
    const replacement = newRelative.replace(/\//g, variant.includes('\\') ? '\\' : '/');
    const encodedOld = JSON.stringify(variant);
    const encodedNew = JSON.stringify(variant.trim().startsWith('./') ? `./${replacement}` : replacement);
    // JSON 字符串后跟逗号或闭合符时才是值，不能把对象键名也一起改掉。
    updated = updated.replace(new RegExp(`${escapeRegExp(encodedOld)}(?=\\s*[,}\\]])`, 'g'), encodedNew);
  }
  return updated;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
