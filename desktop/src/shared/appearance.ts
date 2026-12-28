export const appearanceThemes = ['dark', 'graphite', 'warm', 'contrast', 'pink', 'light'] as const;
export type AppearanceTheme = typeof appearanceThemes[number];
export function isAppearanceTheme(value: unknown): value is AppearanceTheme {
  return typeof value === 'string' && (appearanceThemes as readonly string[]).includes(value);
}
export function themeColorScheme(theme: AppearanceTheme): 'dark' | 'light' {
  return theme === 'light' || theme === 'pink' ? 'light' : 'dark';
}
export function themeBackground(theme: AppearanceTheme): string {
  return { dark: '#1b2029', graphite: '#2b2b2b', warm: '#28241f', contrast: '#101010', pink: '#fac5d7', light: '#edf0f2' }[theme];
}
