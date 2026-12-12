import { env, exports } from "cloudflare:workers";
import { expect } from "vitest";
import type { ServerMessage, StateSync } from "../src/shared/protocol";
import type { Env } from "../src/worker/env";

export const BASE = "https://quiz.test";
export const PIN = "test-pin-1234";

export function call(path: string, init: RequestInit = {}) {
  return (exports as unknown as { default: Fetcher }).default.fetch(new Request(`${BASE}${path}`, init));
}

export function post(path: string, body: unknown, token?: string) {
  return call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

export async function login(): Promise<string> {
  const res = await post("/api/admin/login", { pin: PIN });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

export async function createQuiz(title = "Test Quiz"): Promise<string> {
  const res = await post("/api/quizzes", { title }, await login());
  expect(res.status).toBe(201);
  return ((await res.json()) as { quiz: { code: string } }).quiz.code;
}

export async function joinTeam(code: string, name: string) {
  return post(`/api/quizzes/${code}/teams`, { name });
}

/** Opens a WebSocket and collects messages; `next()` waits for the next one. */
export async function openSocket(code: string, query: string) {
  const res = await call(`/ws/${code}?${query}`, { headers: { Upgrade: "websocket" } });
  const ws = res.webSocket;
  if (!ws) throw new Error(`socket refused: ${res.status}`);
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
      const waiter = (m: ServerMessage) => {
        clearTimeout(t);
        resolve(m);
      };
      const t = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error("timed out waiting for message"));
      }, 2000);
      waiters.push(waiter);
    });
  /** Waits for the next state.sync, skipping other messages. */
  const nextState = async (): Promise<StateSync> => {
    for (;;) {
      const m = await next();
      if (m.type === "state.sync") return m;
    }
  };
  /** Waits for the next message of the given type, skipping others. */
  const nextOf = async <T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> => {
    for (;;) {
      const m = await next();
      if (m.type === type) return m as Extract<ServerMessage, { type: T }>;
    }
  };
  const send = (msg: unknown) => ws.send(JSON.stringify(msg));
  return { res, ws, next, nextState, nextOf, send, closed };
}


export async function adminSocket(code: string) {
  const s = await openSocket(code, `role=admin&token=${encodeURIComponent(await login())}`);
  await s.nextState();
  return s;
}

export async function clearLoginFailures() {
  const reg = (env as unknown as Env).REGISTRY;
  await reg.get(reg.idFromName("registry")).clearLoginFailures();
}
