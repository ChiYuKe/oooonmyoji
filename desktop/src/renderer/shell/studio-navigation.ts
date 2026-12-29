import { Calculator, ChevronLeft, ChevronRight, Dices, Layers, PanelLeft, SquarePen, Settings, SquareTerminal, Users, createElement } from 'lucide';
import type { RuntimeStateEvent } from '../../shared/contracts';
import type { WorkbenchPanelId } from './docking';

const destinations = [
  ['overview', '任务脚本', SquareTerminal],
  ['write', '编写', SquarePen],
  ['onmyojiTeamBuilder', '式神图鉴', Users],
  ['soulCalculator', '御魂计算', Calculator],
  ['soulOptimizer', '御魂配装', Layers],
  ['duelPrediction', '对弈竞猜', Dices],
  ['settings', '设置', Settings],
] as const;
const pageIds = new Set<string>(destinations.map(([id]) => id));
export const isStudioPage = (id: string) => pageIds.has(id);
const labels = { idle: '就绪', running: '运行中', stopping: '正在停止', succeeded: '运行完成', failed: '运行失败' };

function installRailResize(rail: HTMLElement) {
  const app = rail.parentElement!;
  const divider = document.querySelector<HTMLElement>('#studio-divider')!;
  const key = 'studio.railWidth';
  const min = 72;
  let preferred = Number(localStorage.getItem(key)) || 0;
  const max = () => Math.min(320, Math.max(800, window.innerWidth) - 660);
  const clamp = (width: number) => Math.max(min, Math.min(max(), Math.round(width)));
  divider.setAttribute('aria-valuemin', String(min));
  function renderWidth() {
    const width = clamp(preferred || min);
    app.style.setProperty('--rail-custom', `${width}px`);
    rail.classList.toggle('icons-only', width < 110);
    divider.setAttribute('aria-valuemax', String(max()));
    divider.setAttribute('aria-valuenow', String(width));
  }
  function resize(width: number) {
    preferred = clamp(width);
    renderWidth();
    localStorage.setItem(key, String(preferred));
  }
  renderWidth();
  window.addEventListener('resize', renderWidth);
  divider.ondblclick = () => {
    preferred = 0;
    localStorage.removeItem(key);
    renderWidth();
  };

  let start = 0;
  divider.onpointerdown = event => {
    if (event.button !== 0) return;
    start = rail.offsetWidth - event.clientX;
    divider.setPointerCapture(event.pointerId);
  };
  divider.onpointermove = event => {
    if (divider.hasPointerCapture(event.pointerId)) resize(start + event.clientX);
  };
  divider.onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.stopPropagation();
    event.preventDefault();
    resize(rail.offsetWidth + (event.key === 'ArrowLeft' ? -10 : 10));
  };
}

type Destination = WorkbenchPanelId | 'write';

export function createStudioNavigation(show: (id: Destination) => void, writing: () => boolean) {
  const rail = document.querySelector<HTMLElement>('#studio-rail')!;
  installRailResize(rail);
  const state = document.querySelector<HTMLElement>('#studio-state')!;
  const scriptStatus = document.getElementById('studio-content-status')!;
  const pageStatus = document.getElementById('studio-page-status')!;
  const toggle = document.querySelector<HTMLButtonElement>('#studio-toggle')!;
  const back = document.querySelector<HTMLButtonElement>('#studio-back')!;
  const forward = document.querySelector<HTMLButtonElement>('#studio-forward')!;
  toggle.replaceChildren(createElement(PanelLeft));
  back.replaceChildren(createElement(ChevronLeft));
  forward.replaceChildren(createElement(ChevronRight));
  const hiddenKey = 'studio.railHidden';
  rail.hidden = localStorage.getItem(hiddenKey) === 'true';
  toggle.setAttribute('aria-expanded', String(!rail.hidden));
  toggle.onclick = () => {
    rail.hidden = !rail.hidden;
    localStorage.setItem(hiddenKey, String(rail.hidden));
    toggle.setAttribute('aria-expanded', String(!rail.hidden));
  };
  const buttons = new Map<Destination, HTMLButtonElement>();
  for (const [id, label, icon] of destinations) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.destination = id;
    if (id === 'write') button.title = label;
    button.setAttribute('aria-label', label);
    const caption = document.createElement('span');
    caption.textContent = label;
    button.append(createElement(icon), caption);
    button.onclick = () => show(id);
    buttons.set(id, button);
    rail.append(button);
  }

  // Dockview may activate overview temporarily while revealing one of its tools.
  // Record the final destination of a command, not those intermediate events.
  const history: Destination[] = [];
  let index = -1;
  let pending: Destination | undefined;
  const statusSources: Partial<Record<Destination, string>> = {
    soulCalculator: '#soul-count',
    onmyojiTeamBuilder: '[data-atlas="count"]',
    duelPrediction: '.duel-prediction-categories',
    settings: '.settings-nav [role="tablist"]',
  };
  let source: HTMLElement | null = null;
  let pageLabel = '';
  function refreshStatus() {
    const detail = (source?.querySelector('[aria-selected="true"]') ?? source)?.textContent?.trim();
    pageStatus.textContent = detail ? pageLabel + ' · ' + detail : pageLabel;
  }
  const observer = new MutationObserver(refreshStatus);
  function showStatus(id: Destination) {
    const scripts = id === 'overview' || id === 'write';
    scriptStatus.hidden = !scripts;
    pageStatus.hidden = scripts;
    pageLabel = scripts ? '' : buttons.get(id)?.getAttribute('aria-label') ?? '';
    const selector = statusSources[id];
    const next = selector ? document.querySelector<HTMLElement>(selector) : null;
    if (next !== source) {
      observer.disconnect();
      source = next;
      if (source) observer.observe(source, {
        childList: true, subtree: true, characterData: true, attributeFilter: ['aria-selected'],
      });
    }
    refreshStatus();
  }
  function sync(id?: Destination) {
    if (id === 'contentBrowser' || id === 'runConfig' || id === 'runtime') id = 'overview';
    if (id === 'overview' && writing()) id = 'write';
    if (id === 'soulCommunityUpload') id = 'soulOptimizer';
    if (!id || !buttons.has(id)) return;
    if (!pending) queueMicrotask(() => {
      const current = pending!;
      pending = undefined;
      showStatus(current);
      if (history[index] !== current) {
        history.splice(index + 1, Infinity, current);
        if (history.length > 64) history.shift();
        index = history.length - 1;
      }
      back.disabled = index <= 0;
      forward.disabled = index >= history.length - 1;
      buttons.forEach((button, key) => button.setAttribute('aria-pressed', String(key === current)));
      for (const entry of document.querySelectorAll<HTMLElement>('.titlebar-menu [data-menu-pages]')) {
        entry.hidden = !entry.dataset.menuPages!.split(' ').includes(current);
        if (entry.hidden && entry.classList.contains('open')) {
          entry.classList.remove('open');
          entry.querySelector('.menu-trigger')?.setAttribute('aria-expanded', 'false');
        }
      }
    });
    pending = id;
  }
  back.onclick = () => show(history[--index]);
  forward.onclick = () => show(history[++index]);
  return { sync, setState(value: RuntimeStateEvent['state']) {
    state.dataset.state = value;
    state.textContent = `状态：${labels[value]}`;
  } };
}
