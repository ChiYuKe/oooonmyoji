import { validateSteps, type Step } from './step-model';

// A saved combination is a snapshot. Editing a task never mutates other tasks.
export function combinationLibrary(project: string, storage: Pick<Storage, 'getItem' | 'setItem'>) {
  const key = 'autoflow:step-library:1:' + project.slice(-110) + ':' +
    Array.from(project).reduce((n, char) => (Math.imul(n, 31) + char.codePointAt(0)!) >>> 0, 0);
  function read(): Step[] {
    const data: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(data) || validateSteps(data) || data.some(item => item.kind !== 'group' || !item.text || item.disabled)) {
      throw new Error('无法读取本项目的动作组合，原数据已保留。');
    }
    return data;
  }
  function save(group: Step, replace = false) {
    const error = validateSteps([{...group, disabled:false}]);
    if (error) throw new Error(error);
    if (group.kind !== 'group' || !group.text || !group.children?.some(s => !s.disabled)) throw new Error('请先给组合添加可执行的步骤');
    const text = group.text.trim();
    const entries = read();
    const index = entries.findIndex(item => item.text === text);
    if (index >= 0 && !replace) return false;
    const copy: Step = {kind:'group', text, children:group.children};
    if (index >= 0) entries[index] = copy;
    else entries.push(copy);
    storage.setItem(key, JSON.stringify(entries));
    return true;
  }
  return { read, save, remove(name: string) {
    storage.setItem(key, JSON.stringify(read().filter(item => item.text !== name)));
  }};
}
