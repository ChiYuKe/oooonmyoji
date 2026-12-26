export interface DetachedInstanceRun {
  run: { instance?: string; workflow?: string; inputs?: Record<string, unknown> };
  at: { x: number; y: number };
  links: Record<string, string>;
}

export function detachedInstanceRuns(raw: any): Record<string, DetachedInstanceRun> {
  const cards = raw?._detachedInstanceRuns;
  return cards && typeof cards === 'object' && !Array.isArray(cards) ? cards : {};
}

export function instanceRunAt(raw: any, node: any, nodeId: string, index: number) {
  return index === 0 && Object.hasOwn(detachedInstanceRuns(raw), nodeId)
    ? detachedInstanceRuns(raw)[nodeId].run
    : node?.runs?.[index];
}

export function detachInstanceRun(raw: any, node: any, index: number, id: string, at: DetachedInstanceRun['at']): boolean {
  const run = node?.runs?.[index];
  if (!run) return false;
  const cards = detachedInstanceRuns(raw);
  const links: Record<string, string> = Object.create(null);
  const prefix = `${node.id}:runs.`;
  const shifted: Record<string, string> = {};
  for (const [key, cardId] of Object.entries<string>(raw._variableLinks || {})) {
    if (!key.startsWith(prefix)) continue;
    const match = /^(\d+)\.inputs\.(.+)$/.exec(key.slice(prefix.length));
    if (!match || Number(match[1]) < index) continue;
    delete raw._variableLinks[key];
    if (Number(match[1]) === index) links[match[2]] = cardId;
    else shifted[`${prefix}${Number(match[1]) - 1}.inputs.${match[2]}`] = cardId;
  }
  if (raw._variableLinks) Object.assign(raw._variableLinks, shifted);
  node.runs.splice(index, 1);
  cards[id] = { run, at, links };
  raw._detachedInstanceRuns = cards;
  return true;
}

export function attachInstanceRun(raw: any, id: string, parent: any): boolean {
  const cards = detachedInstanceRuns(raw);
  if (!Object.hasOwn(cards, id) || parent?.type !== 'instance_parallel') return false;
  const { run, links } = cards[id];
  const index = (parent.runs ||= []).length;
  parent.runs.push(run);
  for (const [param, cardId] of Object.entries(links)) {
    (raw._variableLinks ||= {})[`${parent.id}:runs.${index}.inputs.${param}`] = cardId;
  }
  delete cards[id];
  if (!Object.keys(cards).length) delete raw._detachedInstanceRuns;
  return true;
}
