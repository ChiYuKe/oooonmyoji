export const appearanceThemes = ['dark', 'graphite', 'warm', 'contrast', 'pink', 'light', 'cream'] as const;
export type AppearanceTheme = typeof appearanceThemes[number];
export function isAppearanceTheme(value: unknown): value is AppearanceTheme {
  return typeof value === 'string' && (appearanceThemes as readonly string[]).includes(value);
}
export function themeColorScheme(theme: AppearanceTheme): 'dark' | 'light' {
  return theme === 'light' || theme === 'pink' || theme === 'cream' ? 'light' : 'dark';
}
export function themeBackground(theme: AppearanceTheme): string {
  return { dark: '#151517', graphite: '#2b2b2b', warm: '#28241f', contrast: '#101010', pink: '#fac5d7', light: '#edf0f2', cream: '#f6f1e7' }[theme];
}
