import { createElement, FileCode2, ChevronDown, Square, Copy, X, Workflow, CodeXml,
  FilePlus2, RotateCw, Save, SaveAll, ListChecks, Images } from 'lucide';

export function editorWindow(host: HTMLElement, dismiss: () => void) {
  const caption = host.querySelector<HTMLElement>('.py-caption')!;
  caption.querySelector('strong')!.prepend(createElement(FileCode2));
  caption.querySelector('label')!.append(createElement(ChevronDown));
  const icons = { visual: Workflow, code: CodeXml, new: FilePlus2, reload: RotateCw,
    save: Save, copy: SaveAll, check: ListChecks, replay: Images };
  for (const [action, icon] of Object.entries(icons)) {
    const tool = host.querySelector<HTMLButtonElement>(`[data-act="${action}"]`)!;
    const label = tool.textContent!.trim();
    tool.title = tool.title ? label + ' · ' + tool.title : label;
    tool.setAttribute('aria-label', label);
    tool.innerHTML = '<span></span>';
    tool.firstElementChild!.textContent = label;
    tool.prepend(createElement(icon));
  }
  const close = caption.querySelector<HTMLButtonElement>('[data-act=close-editor]')!;
  const maximize = caption.querySelector<HTMLButtonElement>('[data-act=maximize]')!;
  close.append(createElement(X));
  maximize.append(createElement(Square));
  const control = (event: MouseEvent) => (event.target as Element).closest('button,label');
  maximize.onclick = () => {
    const full = host.classList.toggle('py-full');
    maximize.replaceChildren(createElement(full ? Copy : Square));
    maximize.title = full ? '还原' : '最大化';
    maximize.setAttribute('aria-label', maximize.title);
    if (!full) place(host.offsetLeft, host.offsetTop);
  };
  caption.ondblclick = event => { if (host.hasAttribute('popover') && !control(event)) maximize.click(); };
  close.onclick = dismiss;
  let drag: { x: number; y: number } | undefined;
  function place(x: number, y: number) {
    host.style.left = Math.max(0, Math.min(x, innerWidth - host.offsetWidth)) + 'px';
    host.style.top = Math.max(0, Math.min(y, innerHeight - host.offsetHeight)) + 'px';
  }
  caption.onpointerdown = event => {
    if (!host.hasAttribute('popover') || event.button || control(event) || host.classList.contains('py-full')) return;
    caption.setPointerCapture(event.pointerId);
    drag = { x: event.clientX - host.offsetLeft, y: event.clientY - host.offsetTop };
  };
  caption.onpointermove = event => {
    if (drag) place(event.clientX - drag.x, event.clientY - drag.y);
  };
  caption.onlostpointercapture = () => { drag = undefined; };
  host.addEventListener('keydown', event => {
    if (!host.hasAttribute('popover')) return;
    if (host.querySelector('.py-file select:open') || (event.target as Element).closest('option')) return;
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !host.querySelector('dialog[open],form.py-create:not([hidden])')) close.click();
  });
  const constrain = () => {
    if (host.matches(':popover-open') && !host.classList.contains('py-full')) place(host.offsetLeft, host.offsetTop);
  };
  const observer = new ResizeObserver(constrain);
  observer.observe(host);
  window.addEventListener('resize', constrain);
  return {
    open() {
      if (!host.matches(':popover-open')) {
        host.showPopover();
        place((innerWidth - host.offsetWidth) / 2, (innerHeight - host.offsetHeight) / 2);
      }
      close.focus({ preventScroll: true });
    },
    close() { host.hidePopover(); },
    dispose() {
      window.removeEventListener('resize', constrain);
      observer.disconnect();
      if (host.matches(':popover-open')) host.hidePopover();
    },
  };
}
