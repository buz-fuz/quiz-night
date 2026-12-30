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

/** Per quiz: the TV key from the admin page's link, so the TV survives a reload without it. */
export const tvKey = {
  get: (code: string) => get(`quiz-night:tv-key:${code}`),
  set: (code: string, key: string | null) => set(`quiz-night:tv-key:${code}`, key),
};

/** Per quiz: the QR code's join key, kept only for this tab (survives a reload, not a share). */
export const joinKey = {
  get(code: string): string | null {
    try {
      return sessionStorage.getItem(`quiz-night:join-key:${code}`);
    } catch {
      return null;
    }
  },
  set(code: string, key: string | null): void {
    try {
      if (key === null) sessionStorage.removeItem(`quiz-night:join-key:${code}`);
      else sessionStorage.setItem(`quiz-night:join-key:${code}`, key);
    } catch {
      // ignore
    }
  },
};

export interface JoinRequestCredential {
  id: string;
  secret: string;
  name: string;
}

/** Per quiz: a request to be let in that this phone is waiting on. */
export const joinRequest = {
  get(code: string): JoinRequestCredential | null {
    const raw = get(`quiz-night:request:${code}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as JoinRequestCredential;
    } catch {
      return null;
    }
  },
  set(code: string, value: JoinRequestCredential | null): void {
    set(`quiz-night:request:${code}`, value ? JSON.stringify(value) : null);
  },
};

/** Reads a value from the URL fragment (#k=…), then removes the fragment so it isn't shared on. */
export function takeFromHash(name: string): string | null {
  const params = new URLSearchParams(location.hash.slice(1));
  const value = params.get(name);
  if (value !== null) history.replaceState(history.state, "", location.pathname + location.search);
  return value;
}

export const adminToken = {
  get: () => get("quiz-night:admin-token"),
  set: (token: string | null) => set("quiz-night:admin-token", token),
};

/** Marks this browser as the quiz master's: lets it sign in even while wrong PINs have locked others out. Kept on sign-out. */
export const adminDevice = {
  get: () => get("quiz-night:admin-device"),
  set: (token: string | null) => set("quiz-night:admin-device", token),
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

/**
 * Per quiz: answers typed but not yet confirmed by the server, by question id. Kept so a reload,
 * a crash or a dead battery in the half-second before saving loses nothing. Each one is dropped
 * once the server confirms it.
 */
export const answerDrafts = {
  get(code: string): Record<number, string> {
    const raw = get(`quiz-night:drafts:${code}`);
    if (!raw) return {};
    try {
      const v = JSON.parse(raw) as unknown;
      return v && typeof v === "object" ? (v as Record<number, string>) : {};
    } catch {
      return {};
    }
  },
  set(code: string, drafts: Record<number, string>): void {
    set(`quiz-night:drafts:${code}`, Object.keys(drafts).length ? JSON.stringify(drafts) : null);
  },
};

/** Whether this phone plays the lock sound (on unless the team has muted it). */
export const soundSetting = {
  get: () => get("quiz-night:sound") !== "off",
  set: (on: boolean) => set("quiz-night:sound", on ? null : "off"),
};

/** Per quiz: the emoji picked on the join page, sent once the phone first connects as the team. */
export const pendingEmoji = {
  get(code: string): string | null {
    try {
      return sessionStorage.getItem(`quiz-night:emoji:${code}`);
    } catch {
      return null;
    }
  },
  set(code: string, emoji: string | null): void {
    try {
      if (emoji === null) sessionStorage.removeItem(`quiz-night:emoji:${code}`);
      else sessionStorage.setItem(`quiz-night:emoji:${code}`, emoji);
    } catch {
      // ignore
    }
  },
};
