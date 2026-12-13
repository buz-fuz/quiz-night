import { normaliseQuizCode } from "../../shared/protocol";
import { DEFAULT_THEME, isThemeId, type ThemeId } from "../../shared/themes";

// The last theme seen for each quiz, so a reload paints in the right theme straight away.
const key = (code: string) => `quiz-night:theme:${code}`;

function remembered(code: string): ThemeId | null {
  try {
    const v = localStorage.getItem(key(code));
    return isThemeId(v) ? v : null;
  } catch {
    return null;
  }
}

function remember(code: string, theme: ThemeId) {
  try {
    localStorage.setItem(key(code), theme);
  } catch {
    // private browsing: fine, we just get a brief flash of the default next time
  }
}

function apply(theme: ThemeId | null) {
  const root = document.documentElement;
  if (theme === null) delete root.dataset.theme;
  else root.dataset.theme = theme;
  // Phone browsers colour their toolbar from this.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue(theme === null ? "--ink" : "--bg").trim() || meta.content;
}

/**
 * Call from the TV, team and join pages' scripts: applies the quiz's theme while the page is
 * shown. `get` returns the theme once known (undefined while loading).
 */
export function useQuizTheme(code: string, get: () => ThemeId | undefined) {
  $effect(() => {
    const t = get();
    if (t) remember(code, t);
    apply(t ?? remembered(code) ?? DEFAULT_THEME);
    return () => apply(null);
  });
}

/** Before first paint: quiz pages use the theme remembered from last time, if any. */
export function applyThemeEarly(path: string) {
  const m = path.match(/^\/(?:tv|team|join)\/([^/]+)$/);
  if (!m) return;
  const t = remembered(normaliseQuizCode(decodeURIComponent(m[1]!)));
  if (t) apply(t);
}
