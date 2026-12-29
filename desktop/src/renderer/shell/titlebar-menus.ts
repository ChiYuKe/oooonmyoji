/**
 * Wire the title bar menu bar: click toggles a menu, hovering the bar while a menu is open
 * switches to that menu, and the open menu closes once the pointer leaves it — like a native
 * menu bar. Moving onto another menu keeps the bar active instead of just dismissing it.
 */
export function installTitlebarMenuBar(close: () => void): void {
  document.querySelectorAll<HTMLElement>('.menu-root').forEach((root) => {
    const trigger = root.querySelector<HTMLButtonElement>('.menu-trigger');
    if (!trigger) return;
    const actions = root.querySelectorAll<HTMLButtonElement>('[data-menu-target]');
    const targetFor = (action: HTMLButtonElement) =>
      document.querySelector<HTMLElement>(action.dataset.menuTarget!);
    const refresh = () => {
      for (const action of actions) {
        const target = targetFor(action);
        action.hidden = !target?.getClientRects().length;
        action.disabled = !target || target.matches(':disabled') || !!target.closest('[inert]');
      }
    };
    for (const action of actions) {
      action.addEventListener('click', () => {
        const target = targetFor(action);
        if (!target?.getClientRects().length || target.closest('[inert]')) return;
        if (target instanceof HTMLInputElement) {
          requestAnimationFrame(() => {
            if (!target.getClientRects().length) return;
            target.focus();
            target.select();
          });
        } else target.click();
      });
    }
    trigger.addEventListener('click', (event) => {
      event.stopPropagation();
      const shouldOpen = !root.classList.contains('open');
      if (shouldOpen) refresh();
      close();
      root.classList.toggle('open', shouldOpen);
      trigger.setAttribute('aria-expanded', String(shouldOpen));
    });
    root.addEventListener('mouseenter', () => {
      if (!document.querySelector('.menu-root.open')) return;
      refresh();
      close();
      root.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
    });
    root.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'mouse' || !root.classList.contains('open')) return;
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.menu-root')) return;
      close();
    });
    root.querySelectorAll<HTMLElement>('.titlebar-dropdown').forEach((menu) => menu.addEventListener('click', close));
  });
}
