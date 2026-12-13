import { adminSchemePref, type AdminScheme } from "./storage";

const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

class AdminSchemeState {
  pref = $state<AdminScheme>(adminSchemePref.get());
  systemDark = $state(media?.matches ?? false);
  dark = $derived(this.pref === "dark" || (this.pref === "auto" && this.systemDark));

  constructor() {
    media?.addEventListener("change", (e) => (this.systemDark = e.matches));
  }

  set(value: AdminScheme) {
    this.pref = value;
    adminSchemePref.set(value);
  }
}

export const adminScheme = new AdminSchemeState();

function apply(dark: boolean | null) {
  if (dark === null) delete document.documentElement.dataset.scheme;
  else document.documentElement.dataset.scheme = dark ? "dark" : "light";
}

/** Call once from an admin page's script: applies the scheme while the page is shown. */
export function useAdminScheme() {
  $effect(() => {
    apply(adminScheme.dark);
    return () => apply(null);
  });
}

/** Set before first paint on admin URLs, so a dark admin page doesn't flash white on load. */
export function applyEarly(path: string) {
  if (path === "/admin" || path.startsWith("/admin/")) apply(adminScheme.dark);
}
