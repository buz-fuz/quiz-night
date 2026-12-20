/** Themes the quiz master can pick. Each id has a matching src/web/theme/<id>.css. */
export const THEMES = [
  { id: "classic", name: "Classic", animation: null },
  { id: "nye", name: "New Year's Eve", animation: "fireworks" },
  { id: "snow", name: "Snowflakes", animation: "flakes" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "classic";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

/** The theme's animated TV background, if any (such themes use the animation setting). */
export type AnimationId = "fireworks" | "flakes";

export function animationOf(theme: ThemeId): AnimationId | null {
  return THEMES.find((t) => t.id === theme)?.animation ?? null;
}

export function hasFireworks(theme: ThemeId): boolean {
  return animationOf(theme) === "fireworks";
}

/** How the admin theme picker labels and explains the animation setting for each kind. */
export const ANIMATION_LABELS: Record<AnimationId, { label: string; hint: string }> = {
  fireworks: { label: "Fireworks", hint: "TV only. Full: fireworks and celebrations. Calm: rare, dim fireworks. Off: still." },
  flakes: { label: "Snowflakes", hint: "TV only. Full: snowflakes flip round now and then. Calm: the odd one. Off: still." },
};

/**
 * TV animation for themes that have it. Full: background and celebrations. Calm: rare, dim
 * background bursts (or the odd flipping snowflake) and no celebrations. Off: still. Phones never animate.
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
