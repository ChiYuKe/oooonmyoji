import type { RunScriptRequest, StudioApi } from '../../../shared/contracts';

export type Plan = { request: RunScriptRequest; next: number; frequency: 'once'|'daily'|'interval'; minutes: number; status: string };
export function advance(plan: Plan, now: number): number {
  if (plan.frequency === 'once') return 0;
  if (plan.frequency === 'interval') {
    const period = plan.minutes * 60000;
    return plan.next + Math.max(1, Math.floor((now - plan.next) / period) + 1) * period;
  }
  const next = new Date(now), original = new Date(plan.next);
  next.setHours(original.getHours(), original.getMinutes(), 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

// Persist definitions, never authorization: a new application session requires explicit enablement.
export function mountSchedule(host: HTMLElement, api: StudioApi, root: string, snapshot: () => RunScriptRequest,
  log: (message: string, error?: boolean) => void, blocked: () => boolean) {
  const key = 'visual-plans-v1:' + root.slice(-105) + ':' + Array.from(root).reduce((n,c) => (Math.imul(n,31)+c.codePointAt(0)!)>>>0,0);
  let plans: Plan[] = [];
  try {
    const saved = JSON.parse(api.readLayout(key) ?? '[]');
    if (Array.isArray(saved)) plans = saved.filter(p => p && Number.isFinite(p.next) && p.next > 0 && p.request?.name && Array.isArray(p.request.instances)
      && ['once','daily','interval'].includes(p.frequency) && Number.isInteger(p.minutes) && p.minutes >= 1);
  } catch { log('计划数据读取失败，未启动任何任务。', true); }
  // A pause/re-enable or round-trip rename invalidates checks even if the final values match.
  const active = new Map<Plan, symbol>();
  const quarantined = new Map<Plan, string>();
  let launching = false, disposed = false;
  const button = document.createElement('button'); button.type = 'button'; button.dataset.act = 'schedule'; host.append(button);
  const dialog = document.createElement('dialog'); dialog.className = 'sb-debug sb-plans';
  dialog.innerHTML = `<header><strong>任务计划</strong><button data-close>关闭</button></header>
    <p>按本机时间运行。请保持应用开启，重启后需重新启用。忙碌、设备离线或错过 1 分钟时跳过，不补跑。</p>
    <form><label>首次执行 <input type="datetime-local" required></label>
    <label>重复 <select><option value="once">仅一次</option><option value="daily">每天</option><option value="interval">按间隔</option></select></label>
    <label hidden>间隔（分钟）<input type="number" min="1" max="10080" step="1" value="30" required></label>
    <button type="submit">添加当前任务</button></form><output role="status"></output><div class="sb-plan-list"></div>`;
  const form = dialog.querySelector('form')!;
  const time = form.querySelector('input')!;
  const period = form.querySelector<HTMLInputElement>('input[type=number]')!;
  const frequency = form.querySelector('select')!;
  const output = dialog.querySelector('output')!;
  const list = dialog.querySelector('.sb-plan-list')!;
  const describe = (p:Plan) => `${p.request.name} · ${p.request.instances.join(' / ')} · ${p.frequency === 'once' ? '一次' : p.frequency === 'daily' ? '每天' : `每 ${p.minutes} 分钟`}`;
  const stamp = (n:number) => new Date(n).toLocaleString('zh-CN',{hour12:false});
  function save() {
    const data = JSON.stringify(plans.map(plan => quarantined.has(plan)
      ? { ...plan, request: { ...plan.request, name: quarantined.get(plan)! } }
      : plan));
    api.writeLayout(key,data);
    if (api.readLayout(key) !== data) throw Error('计划未能保存，请检查应用数据目录');
  }
  function arm(plan:Plan): boolean {
    const now = Date.now();
    if (plan.next <= now) {
      const next = advance(plan, now);
      if (!next) throw Error('单次计划已过期，请重新添加。');
      plan.next = next;
    }
    if (!window.confirm(`${describe(plan)}\n首次执行：${stamp(plan.next)}\n参数：${JSON.stringify(plan.request.inputs)}\n将保存到本机并自动操作以上设备。请仅启用可信脚本。确认启用？`)) return false;
    const fresh = !plans.includes(plan);
    if (fresh) plans.push(plan);
    plan.status = '等待执行';
    try { save(); } catch (error) { if (fresh) plans.pop(); throw error; }
    active.set(plan, Symbol()); output.textContent = '计划已启用'; draw();
    return true;
  }
  function draw() {
    button.textContent = active.size ? `任务计划 · ${active.size}` : '任务计划';
    list.replaceChildren();
    if (!plans.length) list.textContent = '还没有计划。先保存任务、设置参数并选择运行实例。';
    for (const plan of plans) {
      const row = document.createElement('section');
      const title = document.createElement('strong'); title.textContent = describe(plan);
      const note = document.createElement('p'); note.textContent = `${active.has(plan) ? '已启用' : '未启用'} · ${stamp(plan.next)} · ${plan.status}`;
      const toggle = document.createElement('button'); toggle.textContent = active.has(plan) ? '暂停' : '启用';
      toggle.onclick = () => {
        try {
          if (active.delete(plan)) { plan.status = '已暂停'; draw(); save(); }
          else {
            const pending = quarantined.get(plan);
            if (pending) {
              quarantined.delete(plan);
              try {
                if (!arm(plan)) {
                  quarantined.set(plan, pending);
                  draw();
                }
              }
              catch (error) {
                quarantined.set(plan, pending);
                plan.status = '路径仍未确认，计划保持暂停';
                output.textContent = `路径仍未确认，计划保持暂停：${String(error)}`;
                draw();
                return;
              }
            } else arm(plan);
          }
        } catch (error) { output.textContent = String(error); }
      };
      const remove = document.createElement('button'); remove.textContent = '删除';
      remove.onclick = () => {
        active.delete(plan); quarantined.delete(plan); plans = plans.filter(p => p !== plan); draw();
        try { save(); } catch (error) { output.textContent = String(error); }
      };
      row.append(title,note,toggle,remove); list.append(row);
    }
  }
  function redirectPlans(target: (name: string) => string) {
    const affected = new Map<Plan, string>();
    for (const plan of plans) {
      const previous = plan.request.name;
      const name = target(previous);
      if (name === previous) continue;
      affected.set(plan, quarantined.get(plan) ?? previous);
      if (active.has(plan)) active.set(plan, Symbol());
      plan.request.name = name;
    }
    if (!affected.size) return 0;
    try { save(); }
    catch (error) {
      for (const [plan, previous] of affected) {
        active.delete(plan);
        quarantined.set(plan, previous);
        plan.status = '路径保存未确认，已暂停，请核对后再启用';
      }
      throw Error(`受影响计划已暂停，请核对路径：${String(error)}`);
    } finally { draw(); }
    return affected.size;
  }
  async function tick() {
    if (disposed || launching) return;
    const now = Date.now();
    const due = [...active].filter(([plan]) => plan.next <= now);
    if (!due.length) return;
    launching = true;
    try {
      let used = false;
      for (const [plan, token] of due) {
        if (active.get(plan) !== token || disposed) continue;
        const request = structuredClone(plan.request);
        const stillCurrent = () => !disposed && active.get(plan) === token
          && !quarantined.has(plan)
          && plan.request.name === request.name
          && plan.request.hash === request.hash;
        const late = now - plan.next >= 60000;
        const next = advance(plan,now);
        if (next) plan.next = next;
        try {
          if (late) throw Error('已错过执行时间');
          if (used || blocked()) throw Error('当前正在运行、编辑或调试');
          const file = await api.readScript(request.name);
          if (!stillCurrent()) continue;
          if (file.hash !== request.hash) { active.delete(plan); throw Error('脚本已修改，请重新创建计划'); }
          const online = await api.listInstances();
          if (!stillCurrent()) continue;
          if (!request.instances.length || !request.instances.every(id => online.some(d => d.id === id))) throw Error('运行实例不在线');
          const latest = await api.readScript(request.name);
          if (!stillCurrent()) continue;
          if (latest.hash !== request.hash) { active.delete(plan); throw Error('脚本已修改，请重新创建计划'); }
          if (blocked() || Date.now()-now >= 60000) throw Error('应用忙碌或检查超时');
          if (!stillCurrent()) continue;
          used = true;
          await api.runScript(structuredClone(request));
          plan.status = `已启动 ${stamp(now)}`; log(`计划启动：${describe(plan)}`);
        } catch (error) {
          plan.status = `未启动：${String(error)}`; log(`${request.name} · ${plan.status}`,true);
        } finally { if (!next) active.delete(plan); }
      }
      // A new mount may already have saved a different plan list while we awaited I/O.
      if (disposed) return;
      draw(); save();
    } catch (error) { active.clear(); draw(); log(String(error),true); }
    finally { launching = false; }
  }
  frequency.onchange = () => { period.disabled = period.parentElement!.hidden = frequency.value !== 'interval'; };
  frequency.dispatchEvent(new Event('change'));
  form.onsubmit = e => {
    e.preventDefault(); output.textContent = '';
    try {
      const next = new Date(time.value).getTime();
      if (!Number.isFinite(next) || next <= Date.now()) throw Error('请选择未来时间');
      arm({request:snapshot(), next, frequency:frequency.value as Plan['frequency'], minutes:period.disabled ? 30 : period.valueAsNumber,status:''});
    } catch (error) { output.textContent = String(error); }
  };
  button.onclick = () => {
    const t = new Date(Date.now()+5*60000);
    time.value = new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,16);
    output.textContent = ''; draw(); host.ownerDocument.body.append(dialog); dialog.showModal();
  };
  dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dialog.close();
  document.body.append(dialog); draw();
  const timer = window.setInterval(() => void tick(), 2000);
  return {
    references: (name: string) => plans.some(plan => plan.request.name === name),
    redirect(fromName: string, toName: string): number {
      return redirectPlans(name => name === fromName ? toName : name);
    },
    redirectPrefix(fromFolder: string, toFolder: string): number {
      const prefix = `${fromFolder}/`;
      const nextPrefix = `${toFolder}/`;
      return redirectPlans(name => name.startsWith(prefix) ? nextPrefix + name.slice(prefix.length) : name);
    },
    dispose() { disposed = true; window.clearInterval(timer); dialog.remove(); button.remove(); },
  };
}
