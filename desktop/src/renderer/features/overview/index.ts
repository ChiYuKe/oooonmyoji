import type { StudioApi, RuntimeInstance } from '../../../shared/contracts';

export function createScriptPanel(api: StudioApi, report: (message: string) => void, reveal: () => void, revealLog = () => {}, setEditing?: (editing: boolean) => void) {
  let scripts: ReturnType<typeof import('./scripts').mountScripts> | undefined;
  let runtimeInstances: RuntimeInstance[] = [];
  let refreshing = false;

  function instanceLabel(instance: RuntimeInstance): string {
    return instance.displayName || (instance.backend === 'mumu' && Number.isInteger(instance.mumuIndex)
      ? 'MuMu ' + instance.mumuIndex : instance.id);
  }

  function selectedDevice(): string {
    return scripts?.selectedDevice() || runtimeInstances[0]?.id || '';
  }

  async function refreshInstances(): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    try {
      const next = await api.listInstances();
      if (JSON.stringify(next) !== JSON.stringify(runtimeInstances)) {
        runtimeInstances = next;
        scripts?.refreshDevices();
      }
    } catch (error) {
      report('设备列表更新失败 ' + String(error));
    } finally {
      refreshing = false;
    }
  }

  return {
    selectedDevice,
    isWriting: () => scripts?.isWriting() ?? false,
    setWriting: (value: boolean) => scripts?.setWriting(value),
    refreshInstances,
    deviceLabel(id: string): string {
      const device = runtimeInstances.find(item => item.id === id);
      return device ? instanceLabel(device) : id;
    },
    async mount(host: HTMLElement) {
      const [project, { mountScripts }] = await Promise.all([api.bootstrap(), import('./scripts.js')]);
      scripts = mountScripts(host, api, () => runtimeInstances, instanceLabel, project.projectRoot, refreshInstances, reveal, revealLog, setEditing);
      void refreshInstances();
      return project.projectRoot;
    },
    dispose() { scripts?.dispose(); },
  };
}
