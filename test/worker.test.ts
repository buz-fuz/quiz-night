import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import type { Env } from "../src/worker/env";
import type { ServerMessage, StateSync } from "../src/shared/protocol";

const BASE = "https://quiz.test";
const PIN = "test-pin-1234";

function call(path: string, init: RequestInit = {}) {
  return (exports as unknown as { default: Fetcher }).default.fetch(new Request(`${BASE}${path}`, init));
}

function post(path: string, body: unknown, token?: string) {
  return call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function login(): Promise<string> {
  const res = await post("/api/admin/login", { pin: PIN });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

async function createQuiz(title = "Test Quiz"): Promise<string> {
  const res = await post("/api/quizzes", { title }, await login());
  expect(res.status).toBe(201);
  return ((await res.json()) as { quiz: { code: string } }).quiz.code;
}

async function joinTeam(code: string, name: string) {
  return post(`/api/quizzes/${code}/teams`, { name });
}

/** Opens a WebSocket and collects messages; `next()` waits for the next one. */
async function openSocket(code: string, query: string) {
  const res = await call(`/ws/${code}?${query}`, { headers: { Upgrade: "websocket" } });
  const ws = res.webSocket;
  if (!ws) return { res, ws: null, next: async () => null as ServerMessage | null, closed: Promise.resolve(0) };
  const queue: ServerMessage[] = [];
  const waiters: ((m: ServerMessage) => void)[] = [];
  let resolveClosed: (code: number) => void = () => {};
  const closed = new Promise<number>((r) => (resolveClosed = r));
  ws.addEventListener("message", (e: MessageEvent) => {
    const msg = JSON.parse(e.data as string) as ServerMessage;
    const w = waiters.shift();
    if (w) w(msg);
    else queue.push(msg);
  });
  ws.addEventListener("close", (e: CloseEvent) => resolveClosed(e.code));
  ws.accept();
  const next = () =>
    new Promise<ServerMessage>((resolve, reject) => {
      const queued = queue.shift();
      if (queued) return resolve(queued);
      const t = setTimeout(() => reject(new Error("timed out waiting for message")), 2000);
      waiters.push((m) => {
        clearTimeout(t);
        resolve(m);
      });
    });
  return { res, ws, next, closed };
}

describe("admin login", () => {
  // Storage is shared across tests in a file, so clear the lockout counter after each.
  afterEach(async () => {
    const reg = (env as unknown as Env).REGISTRY;
    await reg.get(reg.idFromName("registry")).clearLoginFailures();
  });

  it("rejects a wrong PIN and accepts the right one", async () => {
    expect((await post("/api/admin/login", { pin: "wrong" })).status).toBe(401);
    expect(await login()).toMatch(/^\d+\./);
  });

  it("locks out after five wrong PINs", async () => {
    for (let i = 0; i < 5; i++) expect((await post("/api/admin/login", { pin: "nope" })).status).toBe(401);
    expect((await post("/api/admin/login", { pin: PIN })).status).toBe(429);
  });
});

describe("quizzes", () => {
  it("requires admin login to create or list", async () => {
    expect((await post("/api/quizzes", { title: "X" })).status).toBe(401);
    expect((await call("/api/quizzes")).status).toBe(401);
  });

  it("creates a quiz with a 4-letter code and lists it", async () => {
    const code = await createQuiz("Christmas Quiz");
    expect(code).toMatch(/^[A-HJ-NP-Z]{4}$/);
    const list = (await (await call("/api/quizzes", { headers: { Authorization: `Bearer ${await login()}` } })).json()) as {
      quizzes: { code: string; title: string }[];
    };
    expect(list.quizzes).toContainEqual(expect.objectContaining({ code, title: "Christmas Quiz" }));
  });

  it("lets anyone look up a quiz by code, case-insensitively", async () => {
    const code = await createQuiz("Lookup");
    const res = await call(`/api/quizzes/${code.toLowerCase()}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ quiz: { code, title: "Lookup" } });
    expect((await call("/api/quizzes/ZZZZ")).status).toBe(404);
  });
});

describe("teams", () => {
  it("joins with a unique, trimmed name and refuses duplicates regardless of case", async () => {
    const code = await createQuiz();
    const res = await joinTeam(code, "  The   Quizzards ");
    expect(res.status).toBe(201);
    const body = (await res.json()) as { team: { name: string }; token: string };
    expect(body.team.name).toBe("The Quizzards");
    expect(body.token.length).toBeGreaterThan(20);
    expect((await joinTeam(code, "the quizzards")).status).toBe(409);
  });

  it("refuses empty and over-long names", async () => {
    const code = await createQuiz();
    expect((await joinTeam(code, "   ")).status).toBe(400);
    expect((await joinTeam(code, "x".repeat(31))).status).toBe(400);
  });
});

describe("websockets", () => {
  it("sends the TV the current state, and updates it when a team joins", async () => {
    const code = await createQuiz("Live");
    const tv = await openSocket(code, "role=tv");
    const first = (await tv.next()) as StateSync;
    expect(first).toMatchObject({ type: "state.sync", role: "tv", quiz: { code, title: "Live", phase: "setup" }, teams: [] });

    await joinTeam(code, "Team A");
    const update = (await tv.next()) as StateSync;
    expect(update.teams).toEqual([expect.objectContaining({ name: "Team A", connected: false })]);
  });

  it("connects a team with its token and tells it who it is", async () => {
    const code = await createQuiz();
    const { token } = (await (await joinTeam(code, "Team B")).json()) as { token: string };
    const team = await openSocket(code, `role=team&token=${token}`);
    const sync = (await team.next()) as StateSync;
    expect(sync.role).toBe("team");
    expect(sync.you?.name).toBe("Team B");
  });

  it("closes a team socket with an unknown token using code 4003", async () => {
    const code = await createQuiz();
    const team = await openSocket(code, "role=team&token=not-a-real-token");
    expect(await team.next()).toMatchObject({ type: "error", code: "unknown_team" });
    expect(await team.closed).toBe(4003);
  });

  it("refuses an admin socket without a valid token", async () => {
    const code = await createQuiz();
    const bad = await openSocket(code, "role=admin&token=forged");
    expect(bad.res.status).toBe(401);
    const good = await openSocket(code, `role=admin&token=${encodeURIComponent(await login())}`);
    expect(((await good.next()) as StateSync).role).toBe("admin");
  });

  it("returns 404 for a socket to a quiz that does not exist", async () => {
    const res = await call("/ws/ZZZZ?role=tv", { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(404);
  });
});

describe("front end", () => {
  it("serves the app shell for page routes", async () => {
    for (const path of ["/", "/tv/ABCD", "/join/ABCD", "/admin"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('<div id="app">');
    }
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const res = await call("/api/nope");
    expect(res.status).toBe(404);
  });
});
