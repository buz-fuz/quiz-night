/** Themes the quiz master can pick. Each id has a matching src/web/theme/<id>.css. */
export const THEMES = [
  { id: "classic", name: "Classic" },
  { id: "nye", name: "New Year's Eve" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "classic";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}
