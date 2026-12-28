import type { SymbolLocation } from './python-symbols';

/** Keep the preview tied to the snapshot that produced the locations. */
export function showLocations(host: HTMLElement, locations: SymbolLocation[], source: (file: string) => string | undefined,
  open: (location: SymbolLocation) => void) {
  const list = document.createElement('div');
  const code = document.createElement('pre');
  const groups = new Map<string, SymbolLocation[]>();
  for (const loc of locations) {
    if (!groups.has(loc.file)) groups.set(loc.file, []);
    groups.get(loc.file)!.push(loc);
  }
  let active: HTMLButtonElement | undefined;
  for (const [file, entries] of groups) {
    const group = document.createElement('details');
    group.open = true;
    const heading = document.createElement('summary');
    heading.textContent = `${file}  (${entries.length})`;
    group.append(heading);
    list.append(group);
    const text = source(file) ?? '';
    const lines = text.split('\n');
    for (const loc of entries) {
      const row = document.createElement('button');
      row.type = 'button';
      const label = document.createElement('span');
      label.textContent = `${loc.line}`;
      row.append(label, loc.text.trim());
      row.onclick = () => open(loc);
      group.append(row);
      function preview() {
        if (active === row) return;
        active?.removeAttribute('aria-current');
        active = row;
        row.setAttribute('aria-current', 'true');
        code.replaceChildren();
        for (let n = Math.max(1, loc.line - 3); n <= Math.min(lines.length, loc.line + 3); n++) {
          const line = document.createElement('div');
          const number = document.createElement('span');
          number.textContent = String(n);
          line.append(number);
          const value = lines[n - 1];
          if (n !== loc.line) line.append(value);
          else {
            const start = loc.from - (text.lastIndexOf('\n', loc.from - 1) + 1);
            const end = start + loc.to - loc.from;
            const mark = document.createElement('mark');
            mark.textContent = value.slice(start, end);
            line.append(value.slice(0, start), mark, value.slice(end));
          }
          code.append(line);
        }
      }
      row.onmouseenter = row.onfocus = preview;
      if (!active) preview();
    }
  }
  if (locations.length) host.replaceChildren(list, code);
}
