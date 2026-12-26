import type { ContentRegistry } from './registry';

/** 助势六件套提供面板属性，斗技输入读取加成后的总属性。 */
export function registerPanelSouls(registry: ContentRegistry): void {
  for (const id of [300100, 300101, 300102, 300103, 300104, 300105, 300106, 300107]) {
    registry.registerSoul({ id: `soul:${id}`, mechanicsCoverage: 'verified',
      mechanicsCoverageNotes: ['助势六件套提供基础属性，由阵容总属性输入。战斗中无需再次施加。'] });
  }
}
