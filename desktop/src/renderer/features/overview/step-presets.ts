import party from '../../../../../assets/screens/party.json';
import { clickDefaults, type Step } from './step-model';

const shortcuts = {
  accept: '接受邀请', ready: '点击准备', challenge: '点击挑战',
  create_team: '点击创建队伍', create_confirm: '确认建队', invite_button: '点击邀请',
  room: '等待进入房间', battle: '等待战斗开始',
};
export const partyActions = Object.entries(shortcuts).map(([key, title]) => {
  const entry = party[key as keyof typeof shortcuts];
  // 组队快捷步骤只保存一张图，模板列表首项是组队用图。
  const path = 'template' in entry ? entry.template : entry.templates[0];
  const step: Step = {
    kind: key === 'room' || key === 'battle' ? 'wait' : 'click', path,
    roi: entry.roi as Step['roi'], threshold: entry.threshold, timeout: 20,
  };
  if (step.kind === 'click') Object.assign(step, clickDefaults);
  return { title, step };
});
export function stepTitle(step: Step) {
  return partyActions.find(item => item.step.path === step.path && item.step.kind === step.kind)?.title;
}
export function teamExample(): Step[] {
  const action = (title: string) => structuredClone(partyActions.find(item => item.title === title)!.step);
  return [
    { kind: 'instance', slot: 1, children: [action('点击挑战')] },
    { kind: 'instance', slot: 0, children: [action('点击准备')] },
  ];
}
