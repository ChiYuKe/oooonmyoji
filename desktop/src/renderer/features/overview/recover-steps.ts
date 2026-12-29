import { compileSteps, normalizeStepSource, type Step } from './step-model';

function locate(steps: Step[], path: string): Step | undefined {
  let step: Step | undefined;
  for (const part of path.split('.')) {
    step = steps[parseInt(part, 10) - 1];
    if (!step) return;
    steps = (part.endsWith('b') ? step.otherwise : step.children) ?? [];
  }
  return step;
}

// Only read literal arguments. The compiler, not these patterns, decides whether
// the complete edit is representable, including derived deadlines and guards.
function update(step: Step, line: string): void {
  if (/^game\.(tap|click|click_text)\(/.test(line)) {
    const random = /, random_offset=(\d+), random_interval=\(([\d.e+-]+), ([\d.e+-]+)\)\)$/.exec(line);
    if (random) {
      [step.randomOffset, step.randomMin, step.randomMax] = random.slice(1).map(Number);
      line = line.slice(0, random.index) + ')';
    } else {
      delete step.randomOffset; delete step.randomMin; delete step.randomMax;
    }
  }
  const image = /Image\(("(?:[^"\\]|\\.)*")(?:, roi=\(([\d, ]+)\))?, threshold=([\d.e+-]+)\)/.exec(line);
  if (image && ['click', 'wait', 'if', 'popup'].includes(step.kind)) {
    step.path = JSON.parse(image[1]);
    if (image[2]) step.roi = image[2].split(', ').map(Number) as Step['roi'];
    else delete step.roi;
    if (Number(image[3]) !== (step.threshold ?? 0.85)) step.threshold = Number(image[3]);
  }
  const timeout = /, timeout=([\d.e+-]+)(?:, page=True)?\)$/.exec(line);
  if (timeout && Number(timeout[1]) !== (step.timeout ?? 10)) step.timeout = Number(timeout[1]);
  let m: RegExpExecArray | null;
  if ((m = /^game\.tap\((\d+), (\d+)\)$/.exec(line))) {
    step.x = Number(m[1]); step.y = Number(m[2]);
  } else if ((m = /^game\.sleep\(([\d.e+-]+)\)$/.exec(line))) {
    if (step.kind === 'sleep') step.seconds = Number(m[1]);
    else step.delay = Number(m[1]);
  } else if ((m = /^game\.swipe\((\d+), (\d+), (\d+), (\d+), duration_ms=(\d+)\)$/.exec(line))) {
    [step.x, step.y, step.endX, step.endY, step.durationMs] = m.slice(1).map(Number);
  } else if ((m = /^for _ in range\((\d+)\):$/.exec(line))) {
    step.count = Number(m[1]);
  } else if ((m = /^for attempt in range\((\d+)\):$/.exec(line))) {
    step.retries = Number(m[1]) - 1;
  } else if (step.kind === 'popup' && (m = /, limit=(\d+)\)$/.exec(line))) {
    step.count = Number(m[1]);
  } else if ((m = /^if game\.index == (\d+):$/.exec(line))) {
    step.slot = Number(m[1]) + 1;
  } else if (line === 'if game.index > 0:') {
    step.slot = 0;
  } else if ((m = /^(?:game\.click_text\(|sync\(game, )("(?:[^"\\]|\\.)*"), timeout=/.exec(line))) {
    const text: string = JSON.parse(m[1]);
    if (text !== step.text?.trim()) step.text = text;
  } else if ((step.kind === 'log' || step.kind === 'group') && (m = /^game\.log\((.*)\)$/.exec(line))) {
    const text: string = JSON.parse(m[1]);
    step.text = step.kind === 'group' ? text.slice('动作组合：'.length) : text;
  } else if ((m = /^匹配 = variables\["([^"]+)"\] (==|!=|>=|<=|>|<) (.+)$/.exec(line))) {
    step.variable = m[1]; step.operator = m[2]; step.text = String(JSON.parse(m[3]));
  } else if ((m = /^匹配 = str\((.+)\) in str\(variables\["([^"]+)"\]\)$/.exec(line))) {
    step.variable = m[2]; step.operator = 'in'; step.text = String(JSON.parse(m[1]));
  } else if ((m = /^variables\["([^"]+)"\] = (?:variables\.get\("[^"]+", 0\) \+ )?(.+)$/.exec(line))) {
    step.variable = m[1]; step.text = String(JSON.parse(m[2]));
  }
}

export function recoverSteps(source: string): Step[] | undefined {
  const lines = normalizeStepSource(source).split('\n');
  const prefix = '# AutoFlow Steps v1: ';
  if (!lines[0].startsWith(prefix)) return;
  try {
    const steps: Step[] = JSON.parse(lines[0].slice(prefix.length));
    const locations = new Map<number, string>();
    // compileSteps validates untrusted metadata before traversing the tree.
    const original = compileSteps(steps, locations).split('\n');
    if (original.length !== lines.length) return;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === original[i]) continue;
      const path = locations.get(i + 1);
      const step = path && locate(steps, path);
      if (!step) return;
      update(step, lines[i].trimStart());
    }
    const compiled = compileSteps(steps);
    return compiled.slice(compiled.indexOf('\n') + 1) === lines.slice(1).join('\n') ? steps : undefined;
  } catch {
    return undefined;
  }
}
