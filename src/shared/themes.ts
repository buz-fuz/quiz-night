/** Themes the quiz master can pick. Each id has a matching src/web/theme/<id>.css. */
export const THEMES = [
  { id: "classic", name: "Classic", fireworks: false },
  { id: "nye", name: "New Year's Eve", fireworks: true },
  { id: "snow", name: "Snowflakes", fireworks: false },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "classic";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

/** Whether the theme has an animated TV background (and so uses the animation setting). */
export function hasFireworks(theme: ThemeId): boolean {
  return THEMES.find((t) => t.id === theme)?.fireworks ?? false;
}

/**
 * TV animation for themes that have it. Full: background and celebrations. Calm: rare, dim
 * background bursts and no celebrations. Off: still. Phones never animate.
 */
export const MOTIONS = [
  { id: "full", name: "Full" },
  { id: "calm", name: "Calm" },
  { id: "off", name: "Off" },
] as const;

export type MotionId = (typeof MOTIONS)[number]["id"];

export const DEFAULT_MOTION: MotionId = "full";

export function isMotionId(value: unknown): value is MotionId {
  return MOTIONS.some((m) => m.id === value);
}
