// Small wrappers over localStorage. Private browsing may refuse writes; the app still works
// for the session, it just can't restore after the browser is closed.

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

export interface TeamCredential {
  teamId: string;
  name: string;
  token: string;
}

export const teamCredential = {
  get(code: string): TeamCredential | null {
    const raw = get(`quiz-night:team:${code}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as TeamCredential;
    } catch {
      return null;
    }
  },
  set(code: string, cred: TeamCredential | null): void {
    set(`quiz-night:team:${code}`, cred ? JSON.stringify(cred) : null);
  },
};

export const adminToken = {
  get: () => get("quiz-night:admin-token"),
  set: (token: string | null) => set("quiz-night:admin-token", token),
};

export type AdminScheme = "auto" | "light" | "dark";

/** Admin light/dark preference. Per device, not per quiz. */
export const adminSchemePref = {
  get(): AdminScheme {
    const v = get("quiz-night:admin-scheme");
    return v === "light" || v === "dark" ? v : "auto";
  },
  set(value: AdminScheme): void {
    set("quiz-night:admin-scheme", value === "auto" ? null : value);
  },
};
