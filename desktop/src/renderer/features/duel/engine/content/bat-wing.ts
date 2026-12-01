import type { ContentRegistry } from './registry';

export const batWingIds = { soul: 'soul:300004' } as const;

/** 蝠翼把20%吸血加入伤害结算的通用吸血计算。 */
export function registerBatWing(registry: ContentRegistry): void {
  registry.registerSoul({
    id: batWingIds.soul,
    mechanicsCoverage: 'partial',
    mechanicsCoverageNotes: ['20%吸血接入通用伤害结算，护盾吸收后、额外生命抵扣前按伤害计算。特殊伤害来源的吸血资格仍需客户端核对。'],
    leechRate: .2,
  });
}
