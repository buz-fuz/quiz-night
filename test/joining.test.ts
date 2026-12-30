import { afterEach, describe, expect, it } from "vitest";
import { CLOSE_NOT_AUTHORISED, TEAM_EMOJI, type StateSync } from "../src/shared/protocol";
import { adminSocket, call, clearLoginFailures, createQuiz, joinTeam, login, openSocket, post, quizKeys, tvSocket } from "./helpers";

afterEach(clearLoginFailures);

const fromIp = (ip: string) => ({ "CF-Connecting-IP": ip });

function postFrom(ip: string, path: string, body: unknown) {
  return call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...fromIp(ip) },
    body: JSON.stringify(body),
  });
}

async function ask(code: string, name: string, ip = "198.51.100.1") {
  const res = await postFrom(ip, `/api/quizzes/${code}/requests`, { name });
  return { res, body: (await res.json()) as { request: { id: string }; secret: string; error?: { code: string } } };
}

async function status(code: string, id: string, secret: string) {
  const res = await call(`/api/quizzes/${code}/requests/${id}`, { headers: { Authorization: `Bearer ${secret}` } });
  return (await res.json()) as { status: string; token?: string; team?: { name: string } };
}

describe("joining with the QR code", () => {
  it("lets a phone with the QR code's key straight in, and refuses one without it", async () => {
    const code = await createQuiz();
    expect((await post(`/api/quizzes/${code}/teams`, { name: "Gatecrashers" })).status).toBe(403);
    expect((await post(`/api/quizzes/${code}/teams`, { name: "Gatecrashers", key: "guess" })).status).toBe(403);
    expect((await joinTeam(code, "Invited")).status).toBe(201);
  });

  it("a new QR code stops the old one working, and the TV gets the new one", async () => {
    const code = await createQuiz();
    const oldKey = (await quizKeys(code)).joinKey;
    const tv = await tvSocket(code);
    expect((await tv.nextState()).joining).toEqual({ open: true, key: oldKey, showQr: false });
    const admin = await adminSocket(code);
    admin.send({ type: "joining.newKey" });
    const fresh = await tv.nextState();
    expect(fresh.joining?.key).not.toBe(oldKey);
    expect((await post(`/api/quizzes/${code}/teams`, { name: "Late", key: oldKey })).status).toBe(403);
    expect((await joinTeam(code, "Late")).status).toBe(201);
  });

  it("locking joining stops new teams by either route; teams already in can still connect", async () => {
    const code = await createQuiz();
    const { token } = (await (await joinTeam(code, "Early")).json()) as { token: string };
    const admin = await adminSocket(code);
    admin.send({ type: "joining.set", open: false });
    expect((await admin.nextState()).joining?.open).toBe(false);
    const res = await joinTeam(code, "Late");
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("joining_closed");
    expect((await ask(code, "Later")).res.status).toBe(403);
    const team = await openSocket(code, `role=team&token=${token}`);
    expect((await team.nextState()).you?.name).toBe("Early");
    admin.send({ type: "joining.set", open: true });
    await admin.nextState();
    expect((await joinTeam(code, "Late")).status).toBe(201);
  });
});

describe("asking to join with the code", () => {
  it("waits until the quiz master lets the team in, then hands over the phone's token", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const { res, body } = await ask(code, "Typists");
    expect(res.status).toBe(202);
    const seen = await admin.nextState();
    expect(seen.joinRequests).toEqual([expect.objectContaining({ id: body.request.id, name: "Typists" })]);
    expect(seen.teams).toEqual([]);
    expect(await status(code, body.request.id, body.secret)).toEqual({ status: "pending" });
    expect((await status(code, body.request.id, "wrong")).status).toBe("declined");

    admin.send({ type: "request.approve", requestId: body.request.id });
    const after = await admin.nextState();
    expect(after.joinRequests).toEqual([]);
    expect(after.teams.map((t) => t.name)).toEqual(["Typists"]);
    const ok = await status(code, body.request.id, body.secret);
    expect(ok.status).toBe("approved");
    const team = await openSocket(code, `role=team&token=${ok.token}`);
    expect((await team.nextState()).you?.name).toBe("Typists");
  });

  it("a team turned away is told so and never gets a token", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const { body } = await ask(code, "Strangers");
    await admin.nextState();
    admin.send({ type: "request.decline", requestId: body.request.id });
    expect((await admin.nextState()).joinRequests).toEqual([]);
    expect(await status(code, body.request.id, body.secret)).toEqual({ status: "declined" });
  });

  it("refuses a name already taken or already waiting, and caps how many can wait", async () => {
    const code = await createQuiz();
    await joinTeam(code, "Taken");
    expect((await ask(code, "taken")).res.status).toBe(409);
    expect((await ask(code, "Waiting", "198.51.100.2")).res.status).toBe(202);
    expect((await ask(code, "WAITING", "198.51.100.3")).res.status).toBe(409);
    for (const n of ["A", "B"]) expect((await ask(code, n, "198.51.100.2")).res.status).toBe(202);
    for (let i = 0; i < 7; i++) expect((await ask(code, `S${i}`, "198.51.100.2")).res.status).toBe(202);
    // Ten waiting from one address at most (a pub's Wi-Fi is one address)…
    expect((await ask(code, "C", "198.51.100.2")).res.status).toBe(429);
    // …and twenty in all.
    for (let i = 0; i < 10; i++) expect((await ask(code, `T${i}`, `203.0.113.${i}`)).res.status).toBe(202);
    expect((await ask(code, "One too many", "203.0.113.99")).res.status).toBe(429);
  });
});

describe("guessing codes", () => {
  it("throttles an address that keeps trying wrong quiz codes", async () => {
    const code = await createQuiz();
    const ip = { headers: fromIp("192.0.2.50") };
    const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    for (let i = 0; i < 100; i++) {
      const guess = `ZZ${letters[Math.floor(i / 24)]}${letters[i % 24]}`;
      expect((await call(`/api/quizzes/${guess}`, ip)).status).toBe(404);
    }
    expect((await call(`/api/quizzes/${code}`, ip)).status).toBe(429);
    // Someone else is unaffected.
    expect((await call(`/api/quizzes/${code}`, { headers: fromIp("192.0.2.51") })).status).toBe(200);
  });

  it("wrong PINs from one address don't lock out the quiz master elsewhere", async () => {
    for (let i = 0; i < 5; i++) expect((await postFrom("192.0.2.60", "/api/admin/login", { pin: "nope" })).status).toBe(401);
    expect((await postFrom("192.0.2.60", "/api/admin/login", { pin: "x" })).status).toBe(429);
    expect(await login()).toMatch(/^\d+\./);
  });
});

describe("TV screen", () => {
  it("the quiz master can put the QR code up over anything, and take it down", async () => {
    const code = await createQuiz();
    const tv = await tvSocket(code);
    expect((await tv.nextState()).joining?.showQr).toBe(false);
    const admin = await adminSocket(code);
    admin.send({ type: "tv.qr", show: true });
    expect((await tv.nextState()).joining?.showQr).toBe(true);
    admin.send({ type: "tv.qr", show: false });
    expect((await tv.nextState()).joining?.showQr).toBe(false);
  });

  it("the quiz master can put the how-it-works diagram up over anything, and take it down", async () => {
    const code = await createQuiz();
    const tv = await tvSocket(code);
    expect((await tv.nextState()).explainer).toBeUndefined();
    const admin = await adminSocket(code);
    admin.send({ type: "tv.explainer", show: true });
    expect((await tv.nextState()).explainer).toBe(true);
    admin.send({ type: "tv.explainer", show: false });
    expect((await tv.nextState()).explainer).toBeUndefined();
  });

  it("pressing Next takes the how-it-works diagram down", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.import", roundType: "standard", title: "Trivia", questions: [{ text: "Femur?", expectedAnswer: "Femur", maxMarks: 2 }] });
    await admin.nextState();
    admin.send({ type: "tv.explainer", show: true });
    expect((await admin.nextState()).explainer).toBe(true);
    admin.send({ type: "show.next" });
    expect((await admin.nextState()).explainer).toBeUndefined();
  });

  it("needs the TV key or an admin login", async () => {
    const code = await createQuiz();
    for (const q of ["role=tv", "role=tv&key=guess", "role=tv&token=forged"]) {
      const s = await openSocket(code, q);
      const m = await s.next();
      expect(m).toMatchObject({ type: "error", code: "not_authorised" });
      expect(await s.closed).toBe(CLOSE_NOT_AUTHORISED);
    }
    const viaAdmin = await openSocket(code, `role=tv&token=${encodeURIComponent(await login())}`);
    expect(((await viaAdmin.next()) as StateSync).role).toBe("tv");
    const viaKey = await tvSocket(code);
    expect(((await viaKey.next()) as StateSync).role).toBe("tv");
  });

  it("never gets the TV key or the waiting list; teams get neither key", async () => {
    const code = await createQuiz();
    const tv = await tvSocket(code);
    const s = (await tv.next()) as StateSync;
    expect(s.tvKey).toBeUndefined();
    expect(s.joinRequests).toBeUndefined();
    const { token } = (await (await joinTeam(code, "Nosy")).json()) as { token: string };
    const team = await openSocket(code, `role=team&token=${token}`);
    const t = await team.nextState();
    expect(t.joining).toBeUndefined();
    expect(t.tvKey).toBeUndefined();
  });

  it("tells phones already in when another team's phone connects, without rejoin codes", async () => {
    const code = await createQuiz();
    const a = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phoneA = await openSocket(code, `role=team&token=${a.token}`);
    expect((await phoneA.next()).type).toBe("state.sync"); // its own state comes first
    const b = (await (await joinTeam(code, "Bravo")).json()) as { token: string };
    const phoneB = await openSocket(code, `role=team&token=${b.token}`);
    expect((await phoneB.next()).type).toBe("state.sync");
    const upd = await phoneA.nextOf("teams.updated");
    expect(upd.teams.map((t) => [t.name, t.connected])).toEqual([
      ["Alpha", true],
      ["Bravo", true],
    ]);
    expect(upd.teams.every((t) => t.rejoin === undefined)).toBe(true);
  });

  it("gives each team an emoji, which its phone can change to one from the list", async () => {
    const code = await createQuiz();
    const a = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phone = await openSocket(code, `role=team&token=${a.token}`);
    const first = await phone.nextState();
    expect(TEAM_EMOJI as readonly string[]).toContain(first.teams[0]!.emoji);
    phone.send({ type: "team.emoji", emoji: "🍾" });
    expect((await phone.nextOf("teams.updated")).teams[0]!.emoji).toBe("🍾");
    phone.send({ type: "team.emoji", emoji: "<b>" });
    expect(await phone.nextOf("error")).toMatchObject({ code: "rejected" });
  });
});

describe("hardening", () => {
  it("stops taking teams once the quiz is full", async () => {
    const code = await createQuiz();
    for (let i = 0; i < 30; i++) expect((await joinTeam(code, `Team ${i}`)).status).toBe(201);
    const res = await joinTeam(code, "One too many");
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("quiz_full");
  });

  it("drops a phone's messages past its budget and says so once", async () => {
    const code = await createQuiz();
    const { token } = (await (await joinTeam(code, "Spammer")).json()) as { token: string };
    const team = await openSocket(code, `role=team&token=${token}`);
    await team.nextState();
    for (let i = 0; i < 100; i++) team.send({ type: "team.emoji", emoji: TEAM_EMOJI[i % TEAM_EMOJI.length] });
    expect((await team.nextOf("error")).message).toBe("Slow down a little");
  });
});
