import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { COLUMNS } from "../src/worker/duplicate";
import type { Env } from "../src/worker/env";
import { call, createQuiz, joinTeam, login, openSocket, post, quizKeys } from "./helpers";

/** An admin socket, and the state it is sent on connecting. */
async function admin(code: string) {
  const ws = await openSocket(code, `role=admin&token=${encodeURIComponent(await login())}`);
  return { ws, state: await ws.nextState() };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

function form() {
  const f = new FormData();
  f.set("tv", new File([JPEG], "tv.jpg", { type: "image/jpeg" }));
  f.set("tvWidth", "1600");
  f.set("tvHeight", "1200");
  f.set("thumb", new File([JPEG], "thumb.jpg", { type: "image/jpeg" }));
  f.set("thumbWidth", "320");
  f.set("thumbHeight", "240");
  return f;
}

async function upload(code: string, questionId: number, kind: "image" | "answer-image", token: string) {
  const res = await call(`/api/quizzes/${code}/questions/${questionId}/${kind}`, {
    method: "PUT",
    body: form(),
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(201);
}

describe("duplicating a quiz", () => {
  it("knows whether to copy every column (add new columns to COLUMNS in duplicate.ts)", async () => {
    const code = await createQuiz();
    const ns = (env as unknown as Env).QUIZ_ROOM;
    const actual = await ns.get(ns.idFromName(code)).columnsForTest();
    for (const table of ["quiz", "round", "question"] as const) {
      const known = [...COLUMNS[table].copy, ...COLUMNS[table].skip].sort();
      expect(known, table).toEqual([...actual[table]].sort());
    }
  });

  it("needs an admin login and a real quiz", async () => {
    const code = await createQuiz();
    expect((await post(`/api/quizzes/${code}/duplicate`, {})).status).toBe(401);
    expect((await post(`/api/quizzes/ZZZZ/duplicate`, {}, await login())).status).toBe(404);
  });

  it("copies the setup and pictures into a new quiz with no teams, and leaves the original alone", async () => {
    const token = await login();
    const code = await createQuiz("New Year Quiz");
    const { ws } = await admin(code);
    ws.send({ type: "round.add", roundType: "picture", title: "Faces" });
    ws.send({ type: "round.add", roundType: "wine", title: "Wine" });
<<<<<<< HEAD
    ws.send({ type: "round.add", roundType: "scenario", title: "Champagne", scenario: "A tower of coupes." });
=======
>>>>>>> origin/main
    await ws.drain(200);
    const [pic, wine] = (await admin(code)).state.setup!.rounds;
    ws.send({ type: "round.update", roundId: pic!.id, keepOnTv: true });
    ws.send({ type: "question.update", questionId: wine!.questions[0]!.id, expectedAnswer: "Red | Merlot | France | 2019 | Bordeaux", maxMarks: 4 });
    ws.send({ type: "tiebreak.update", text: "How many bubbles?", answer: 42 });
    ws.send({ type: "quiz.theme", theme: "snow" });
    await ws.drain(200);
    await upload(code, pic!.questions[0]!.id, "image", token);
    await upload(code, wine!.questions[0]!.id, "answer-image", token);
    await joinTeam(code, "Bubbles");
    const original = (await admin(code)).state;
    expect(original.teams).toHaveLength(1);
    expect(original.setup!.rounds[1]!.questions[0]!.answerImage).toBeTruthy();

    const res = await post(`/api/quizzes/${code}/duplicate`, {}, token);
    expect(res.status).toBe(201);
    const { quiz } = (await res.json()) as { quiz: { code: string; title: string } };
    expect(quiz.code).not.toBe(code);
    expect(quiz.title).toBe("TEST – New Year Quiz");

    const copy = (await admin(quiz.code)).state;
    expect(copy.teams).toEqual([]);
    expect(copy.quiz.phase).toBe("setup");
    expect(copy.quiz.theme).toBe("snow");
    expect(copy.tiebreakSetup).toMatchObject({ text: "How many bubbles?", answer: 42, status: "none" });
    const strip = (r: typeof original.setup) =>
      r!.rounds.map((x) => ({
        number: x.number, title: x.title, type: x.type, tvLayout: x.tvLayout, keepOnTv: x.keepOnTv, scenario: x.scenario,
        questions: x.questions.map((q) => ({ number: q.number, text: q.text, expectedAnswer: q.expectedAnswer, maxMarks: q.maxMarks, pic: !!q.image, ans: !!q.answerImage })),
      }));
    expect(strip(copy.setup)).toEqual(strip(original.setup));
    expect(copy.setup!.rounds[1]).toMatchObject({ type: "wine", questions: [{ text: "Wine 1", expectedAnswer: "Red | Merlot | France | 2019 | Bordeaux" }] });
    const copyPic = copy.setup!.rounds[0]!.questions[0]!.image!;
    expect(copyPic).not.toBe(original.setup!.rounds[0]!.questions[0]!.image);
    expect((await call(`/api/quizzes/${quiz.code}/images/${copyPic}/tv`)).status).toBe(200);
    expect((await quizKeys(quiz.code)).joinKey).not.toBe((await quizKeys(code)).joinKey);

    // Deleting a picture in the copy leaves the original's.
    const del = await call(`/api/quizzes/${quiz.code}/questions/${copy.setup!.rounds[0]!.questions[0]!.id}/image`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(del.status).toBe(200);
    const origPic = original.setup!.rounds[0]!.questions[0]!.image!;
    expect((await call(`/api/quizzes/${code}/images/${origPic}/tv`)).status).toBe(200);

    const list = (await (await call("/api/quizzes", { headers: { Authorization: `Bearer ${token}` } })).json()) as {
      quizzes: { code: string }[];
    };
    expect(list.quizzes.map((q) => q.code)).toContain(quiz.code);
  });
});
