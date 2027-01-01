import { describe, expect, it } from "vitest";
import type { StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket, tvSocket } from "./helpers";

/** Picture round 1 (3 pictures, kept on the TV if keep), then standard rounds 2 and 3; a phone and the TV. */
async function setup(keep: boolean) {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "picture", title: "Faces" });
  let s = await admin.nextState();
  const pic = s.setup!.rounds[0]!;
  admin.send({ type: "question.add", roundId: pic.id });
  await admin.nextState();
  admin.send({ type: "question.add", roundId: pic.id });
  await admin.nextState();
  expect(s.setup!.rounds[0]!.keepOnTv).toBe(true); // the default for a new picture round
  if (!keep) {
    admin.send({ type: "round.update", roundId: pic.id, keepOnTv: false });
    await admin.nextState();
  }
  admin.send({
    type: "round.import",
    roundType: "standard",
    title: "News",
    questions: [
      { text: "Who won?", expectedAnswer: "England", maxMarks: 1 },
      { text: "Which president?", expectedAnswer: "47", maxMarks: 1 },
    ],
  });
  await admin.nextState();
  admin.send({ type: "round.import", roundType: "standard", title: "Trivia", questions: [{ text: "Femur?", expectedAnswer: "Femur", maxMarks: 1 }] });
  s = await admin.nextState();
  const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  const tv = await tvSocket(code);
  await tv.nextState();
  await Promise.all([admin.drain(), phone.drain(), tv.drain()]);
  return { code, admin, phone, tv, s, token };
}

async function runAsking(keep: boolean) {
  const ctx = await setup(keep);
  const { admin, tv } = ctx;
  let s = ctx.s;
  const labels: string[] = [];
  const tvStates: StateSync[] = [];
  while (s.quiz.phase !== "answers" && s.next) {
    labels.push(s.next.label);
    admin.send({ type: "show.next", expect: s.next.label });
    s = await admin.nextState();
    tvStates.push(await tv.nextState());
  }
  return { ...ctx, s, labels, tvStates };
}

describe("a picture round kept on the TV", () => {
  it("stays open and on the TV while the other rounds are asked, and Next locks it last", async () => {
    const { labels, s, tvStates } = await runAsking(true);
    expect(labels).toEqual([
      "Introduce Round 1 (Faces)",
      "Open Round 1 (Faces) on the phones",
      "Introduce Round 2 (News)",
      "Open Round 2 (News) on the phones",
      "Show question 1 on screen",
      "Show question 2 on screen",
      "Introduce Round 3 (Trivia)",
      "Open Round 3 (Trivia) on the phones",
      "Show question 1 on screen",
      "Lock all 3 open rounds",
      "Start the answers",
    ]);
    // Once it's locked, the TV says the picture round is locked (not round 3's questions).
    expect(tvStates[9]!.pinned).toBeUndefined();
    expect(tvStates[9]!.current).toMatchObject({ number: 1, type: "picture", status: "locked" });
    expect(s.quiz.phase).toBe("answers");
    expect(s.pinned).toBeUndefined();
  });

  it("puts the questions on the phones but keeps the pictures on the TV", async () => {
    const ctx = await setup(true);
    const { admin, phone, tv } = ctx;
    let s = ctx.s;
    const [pic, news] = s.setup!.rounds;
    async function next() {
      admin.send({ type: "show.next", expect: s.next!.label });
      s = await admin.nextState();
      return tv.nextState();
    }
    await next(); // divider R1
    let t = await next(); // open R1
    expect(t.pinned).toMatchObject({ id: pic!.id, status: "open", tvLayout: "grid" });
    expect(t.pinned!.pictures).toHaveLength(3);
    await next(); // divider R2: the slide goes up over the pictures
    t = await next(); // open R2
    expect(t.divider).toBeUndefined();
    expect(t.pinned?.id).toBe(pic!.id);
    expect(t.current?.id).toBe(news!.id);
    t = await next(); // show Q1 of R2
    expect(t.pinned?.id).toBe(pic!.id);
    expect(t.current!.shown!.map((q) => q.text)).toEqual(["Who won?"]);

    const ps = await phone.latestState();
    expect(ps.rounds!.map((r) => [r.number, r.status])).toEqual([
      [1, "open"],
      [2, "open"],
    ]);
    expect(ps.rounds![1]!.questions.map((q) => q.text)).toEqual(["Who won?", undefined]);

    // Teams can still answer the pictures, and the news round.
    phone.send({ type: "answer.save", questionId: pic!.questions[0]!.id, text: "Elvis" });
    expect((await phone.nextOf("answer.saved")).text).toBe("Elvis");
    phone.send({ type: "answer.save", questionId: news!.questions[0]!.id, text: "England" });
    expect((await phone.nextOf("answer.saved")).text).toBe("England");
    await admin.drain();
    await tv.drain();

    await next(); // show Q2
    t = await next(); // divider R3: rounds 1 and 2 both stay open
    expect(s.setup!.rounds.map((r) => r.status)).toEqual(["open", "open", "pending"]);
    phone.send({ type: "answer.save", questionId: news!.questions[1]!.id, text: "Biden" });
    expect((await phone.nextOf("answer.saved")).text).toBe("Biden");
    await admin.drain();
    await tv.drain();
    // Locked by hand: the picture round stays open.
    admin.send({ type: "round.lock", roundId: news!.id });
    s = await admin.nextState();
    t = await tv.nextState();
    expect(s.setup!.rounds.map((r) => r.status)).toEqual(["open", "locked", "pending"]);
    expect(t.pinned?.id).toBe(pic!.id);
    phone.send({ type: "answer.save", questionId: news!.questions[1]!.id, text: "too late" });
    expect((await phone.nextOf("error")).message).toMatch(/locked/);
    phone.send({ type: "answer.save", questionId: pic!.questions[1]!.id, text: "Marilyn" });
    expect((await phone.nextOf("answer.saved")).text).toBe("Marilyn");
  });

  it("gives a late joiner every open round", async () => {
    const ctx = await setup(true);
    const { admin, code } = ctx;
    let s = ctx.s;
    for (let i = 0; i < 4; i++) {
      admin.send({ type: "show.next", expect: s.next!.label });
      s = await admin.nextState();
    }
    const { token } = (await (await joinTeam(code, "Latecomers")).json()) as { token: string };
    const late = await openSocket(code, `role=team&token=${token}`);
    const ls = await late.nextState();
    expect(ls.rounds!.map((r) => [r.number, r.status])).toEqual([
      [1, "open"],
      [2, "open"],
    ]);
  });

  it("keeps the picture on the TV when a standard round opens, and steps it", async () => {
    const ctx = await setup(true);
    const { admin, tv } = ctx;
    let s = ctx.s;
    const pic = s.setup!.rounds[0]!;
    admin.send({ type: "round.update", roundId: pic.id, tvLayout: "single" });
    s = await admin.nextState();
    admin.send({ type: "round.open", roundId: pic.id });
    s = await admin.nextState();
    admin.send({ type: "tv.picture", step: 1 });
    s = await admin.nextState();
    expect(s.pinned?.tvPicture).toBe(1);
    admin.send({ type: "round.open", roundId: s.setup!.rounds[1]!.id });
    s = await admin.nextState();
    expect(s.current?.type).toBe("standard");
    expect(s.pinned?.tvPicture).toBe(1);
    admin.send({ type: "tv.picture", step: 1 });
    s = await admin.nextState();
    expect(s.pinned?.tvPicture).toBe(2);
    await tv.drain();
  });

  it("runs the usual way when not kept", async () => {
    const { labels, tvStates } = await runAsking(false);
    expect(labels.slice(0, 4)).toEqual([
      "Introduce Round 1 (Faces)",
      "Open Round 1 (Faces) on the phones",
      "Introduce Round 2 (News)",
      "Open Round 2 (News) on the phones",
    ]);
    expect(labels.at(-1)).toBe("Start the answers");
    expect(tvStates.every((t) => t.pinned === undefined)).toBe(true);
  });

  it("is ticked when a round is turned into a picture round", async () => {
    const admin = await adminSocket(await createQuiz());
    admin.send({ type: "round.add", roundType: "standard", title: "Later pictures" });
    let s = await admin.nextState();
    expect(s.setup!.rounds[0]!.keepOnTv).toBe(false);
    admin.send({ type: "round.update", roundId: s.setup!.rounds[0]!.id, roundType: "picture" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.keepOnTv).toBe(true);
  });

  it("can only be set with a true or false", async () => {
    const { admin, s } = await setup(false);
    admin.send({ type: "round.update", roundId: s.setup!.rounds[0]!.id, keepOnTv: "yes" as unknown as boolean });
    expect((await admin.nextOf("error")).message).toMatch(/keep/i);
  });
});
