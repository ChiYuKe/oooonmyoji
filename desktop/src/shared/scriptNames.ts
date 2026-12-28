export function isHelperModule(name = ''): boolean {
  return /(?:^|\/)_[\p{L}\p{N}][\p{L}\p{N}_]*\.py$/u.test(name);
}

export function newScriptName(input: string, helper: boolean): string {
  const path = input.trim().replace(/\\/g, '/').replace(/\.py$/i, '');
  const start = path.lastIndexOf('/') + 1;
  const stem = path.slice(start);
  if (!helper) {
    if (stem.startsWith('_')) throw Error('下划线开头的文件请选「功能模块」。');
    return path + '.py';
  }
  const name = path.slice(0, start) + '_' + stem.replace(/^_/, '') + '.py';
  if (!isHelperModule(name)) throw Error('模块名可用中文、字母、数字和下划线，例如 _party。');
  return name;
}
