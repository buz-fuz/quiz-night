import { describe, expect, it } from "vitest";
import type { StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket } from "./helpers";

type Sock = Awaited<ReturnType<typeof openSocket>>;

async function addTeam(code: string, admin: Sock, name: string) {
  const { team, token } = (await (await joinTeam(code, name)).json()) as { team: { id: string }; token: string };
  await admin.nextState();
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  await admin.nextOf("teams.updated");
  return { id: team.id, phone };
}

/**
 * Two rounds asked (R1: Q1 1 mark, Q2 3 marks; R2: Q1), one never opened, two teams with
 * answers, all rounds locked. Returns sockets for admin, TV and both phones.
 */
async function askedQuiz() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "standard", title: "General" });
  await admin.nextState();
  admin.send({ type: "round.add", roundType: "standard" });
  await admin.nextState();
  admin.send({ type: "round.add", roundType: "standard", title: "Never asked" });
  let s = await admin.nextState();
  const [r1, r2] = s.setup!.rounds;
  admin.send({ type: "question.add", roundId: r1!.id });
  s = await admin.nextState();
  const [q1, q2] = s.setup!.rounds[0]!.questions;
  const r2q1 = s.setup!.rounds[1]!.questions[0]!;
  admin.send({ type: "question.update", questionId: q1!.id, text: "Capital of France?", expectedAnswer: "Paris" });
  await admin.nextState();
  admin.send({ type: "question.update", questionId: q2!.id, maxMarks: 3 });
  await admin.nextState();

  const a = await addTeam(code, admin, "Alpha");
  const b = await addTeam(code, admin, "Bravo");
  const tv = await openSocket(code, "role=tv");
  await tv.nextState();

  admin.send({ type: "round.open", roundId: r1!.id });
  await admin.nextState();
  admin.send({ type: "round.open", roundId: r2!.id });
  await admin.nextState();
  a.phone.send({ type: "answer.save", questionId: q1!.id, text: "Paris" });
  await a.phone.nextOf("answer.saved");
  b.phone.send({ type: "answer.save", questionId: q1!.id, text: "Rude word" });
  await b.phone.nextOf("answer.saved");
  admin.send({ type: "round.lockAll" });
  await admin.nextState();
  await Promise.all([admin.drain(), tv.drain(), a.phone.drain(), b.phone.drain()]);
  return { code, admin, tv, a, b, q1: q1!.id, q2: q2!.id, r2q1: r2q1.id };
}

/** Sends an admin action and returns the admin's and TV's next states. */
async function act(admin: Sock, tv: Sock, msg: unknown): Promise<[StateSync, StateSync]> {
  admin.send(msg);
  return [await admin.nextState(), await tv.nextState()];
}

describe("starting the answers phase", () => {
  it("needs every round locked", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "answers.start" });
    expect(await admin.nextOf("error")).toMatchObject({ message: expect.stringContaining("No rounds") });
    await admin.drain();
    admin.send({ type: "round.add", roundType: "standard" });
    const s = await admin.nextState();
    admin.send({ type: "round.open", roundId: s.setup!.rounds[0]!.id });
    await admin.nextState();
    admin.send({ type: "answers.start" });
    expect(await admin.nextOf("error")).toMatchObject({ message: expect.stringContaining("Lock every round") });
  });

  it("starts at the first asked question, without showing answers on the TV", async () => {
    const { admin, tv, q1 } = await askedQuiz();
    const [adminState, tvState] = await act(admin, tv, { type: "answers.start" });
    expect(tvState.quiz.phase).toBe("answers");
    expect(tvState.answersView).toMatchObject({
      index: 0,
      total: 3, // the round never opened is skipped
      round: { number: 1, title: "General" },
      question: { id: q1, number: 1, text: "Capital of France?", maxMarks: 1 },
      revealed: false,
      showCorrect: false,
    });
    expect(tvState.answersView!.cards).toBeUndefined();
    expect(tvState.answersView!.question.correct).toBeUndefined();
    expect(JSON.stringify(tvState)).not.toContain("Rude word");
    // The admin can check answers before revealing.
    expect(adminState.answersView!.question.correct).toBe("Paris");
    expect(adminState.answersView!.cards!.map((c) => c.text)).toEqual(["Paris", "Rude word"]);
  });

  it("stops opening rounds during answers, and can go back to asking", async () => {
    const { admin, tv } = await askedQuiz();
    const [s] = await act(admin, tv, { type: "answers.start" });
    admin.send({ type: "round.open", roundId: s.setup!.rounds[0]!.id });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    const [, tvState] = await act(admin, tv, { type: "answers.stop" });
    expect(tvState.quiz.phase).toBe("asking");
    expect(tvState.answersView).toBeUndefined();
  });
});

describe("revealing and marking", () => {
  it("reveals all answers at once, hides chosen ones, and shows marks", async () => {
    const { admin, tv, a, b, q1 } = await askedQuiz();
    await act(admin, tv, { type: "answers.start" });
    // Hide before revealing; marks given now stay private until the reveal.
    await act(admin, tv, { type: "answer.hide", teamId: b.id, questionId: q1, hidden: true });
    await act(admin, tv, { type: "mark.set", teamId: a.id, questionId: q1, marks: 1 });
    let phone = await a.phone.latestState();
    expect(phone.myMarks).toEqual({});
    expect(phone.myScore).toBe(0);

    const [, tvState] = await act(admin, tv, { type: "answers.reveal" });
    expect(tvState.answersView!.revealed).toBe(true);
    expect(tvState.answersView!.cards).toEqual([
      expect.objectContaining({ teamName: "Alpha", text: "Paris", marks: 1, hidden: false }),
      expect.objectContaining({ teamName: "Bravo", text: null, hidden: true, marks: null }),
    ]);
    expect(JSON.stringify(tvState)).not.toContain("Rude word");
    phone = await a.phone.latestState();
    expect(phone.myMarks).toEqual({ [q1]: 1 });
    expect(phone.myScore).toBe(1);
    // Bravo's phone doesn't see Alpha's answer or marks.
    const bravo = await b.phone.latestState();
    expect(JSON.stringify(bravo)).not.toContain("Paris");
    expect(bravo.myMarks).toEqual({});
  });

  it("accepts half marks and multi-mark scores up to the maximum only", async () => {
    const { admin, tv, a, b, q2 } = await askedQuiz();
    await act(admin, tv, { type: "answers.start" });
    await act(admin, tv, { type: "answers.step", step: 1 });
    await act(admin, tv, { type: "answers.reveal" });
    // Blank answer can still be marked.
    let [, tvState] = await act(admin, tv, { type: "mark.set", teamId: a.id, questionId: q2, marks: 2.5 });
    expect(tvState.answersView!.cards![0]).toMatchObject({ text: "", marks: 2.5 });
    for (const bad of [3.5, -1, 0.3, "2"]) {
      admin.send({ type: "mark.set", teamId: b.id, questionId: q2, marks: bad });
      expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    }
    [, tvState] = await act(admin, tv, { type: "mark.set", teamId: a.id, questionId: q2, marks: null });
    expect(tvState.answersView!.cards![0]!.marks).toBeNull();
  });

  it("docks points with a reason shown on the TV card, and removes them", async () => {
    const { admin, tv, a, b, q1 } = await askedQuiz();
    await act(admin, tv, { type: "answers.start" });
    await act(admin, tv, { type: "answers.reveal" });
    await act(admin, tv, { type: "mark.set", teamId: b.id, questionId: q1, marks: 0 });
    const [adminState, tvState] = await act(admin, tv, {
      type: "deduction.add",
      teamId: b.id,
      questionId: q1,
      points: 1,
      reason: "  Cheeky  ",
    });
    expect(tvState.answersView!.cards![1]!.deductions).toEqual([{ id: expect.any(Number), points: 1, reason: "Cheeky" }]);
    expect(adminState.deductions).toHaveLength(1);
    const phone = await b.phone.latestState();
    expect(phone.myScore).toBe(-1);
    expect(phone.myDeductions).toEqual([expect.objectContaining({ points: 1, reason: "Cheeky", questionId: q1 })]);

    admin.send({ type: "deduction.add", teamId: a.id, questionId: q1, points: 0 });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    const [, after] = await act(admin, tv, { type: "deduction.remove", id: adminState.deductions![0]!.id });
    expect(after.answersView!.cards![1]!.deductions).toEqual([]);
  });

  it("shows the correct answer on the TV only when asked, and resets it on moving", async () => {
    const { admin, tv } = await askedQuiz();
    await act(admin, tv, { type: "answers.start" });
    let [, tvState] = await act(admin, tv, { type: "answers.showCorrect", show: true });
    expect(tvState.answersView!.question.correct).toBe("Paris");
    [, tvState] = await act(admin, tv, { type: "answers.step", step: 1 });
    expect(tvState.answersView!.showCorrect).toBe(false);
  });

  it("steps through rounds in order, stops at the ends, and jumps to any asked question", async () => {
    const { admin, tv, q1, q2, r2q1 } = await askedQuiz();
    await act(admin, tv, { type: "answers.start" });
    let [, t] = await act(admin, tv, { type: "answers.step", step: -1 });
    expect(t.answersView!.question.id).toBe(q1);
    [, t] = await act(admin, tv, { type: "answers.step", step: 1 });
    expect(t.answersView!.question.id).toBe(q2);
    [, t] = await act(admin, tv, { type: "answers.step", step: 1 });
    expect(t.answersView).toMatchObject({ index: 2, round: { number: 2 }, question: { id: r2q1 } });
    [, t] = await act(admin, tv, { type: "answers.step", step: 1 });
    expect(t.answersView!.index).toBe(2);
    [, t] = await act(admin, tv, { type: "answers.goto", questionId: q1 });
    expect(t.answersView!.index).toBe(0);
    // Revealed stays revealed when coming back.
    await act(admin, tv, { type: "answers.reveal" });
    await act(admin, tv, { type: "answers.step", step: 1 });
    const [s, back] = await act(admin, tv, { type: "answers.step", step: -1 });
    expect(back.answersView!.revealed).toBe(true);
    expect(s.revealed).toEqual([q1]);
  });

  it("refuses marking from the TV and phones", async () => {
    const { tv, a, q1 } = await askedQuiz();
    tv.send({ type: "mark.set", teamId: a.id, questionId: q1, marks: 1 });
    expect(await tv.nextOf("error")).toMatchObject({ code: "forbidden" });
    a.phone.send({ type: "mark.set", teamId: a.id, questionId: q1, marks: 1 });
    expect(await a.phone.nextOf("error")).toMatchObject({ code: "forbidden" });
  });

  it("goes through the rounds in the order they were asked, not their numbers", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.add", roundType: "standard", title: "One" });
    await admin.nextState();
    admin.send({ type: "round.add", roundType: "standard", title: "Two" });
    const [r1, r2] = (await admin.nextState()).setup!.rounds;
    admin.send({ type: "round.open", roundId: r2!.id });
    await admin.nextState();
    await new Promise((r) => setTimeout(r, 5));
    admin.send({ type: "round.open", roundId: r1!.id });
    await admin.nextState();
    admin.send({ type: "round.lockAll" });
    await admin.nextState();
    // Reopening keeps a round's place.
    admin.send({ type: "round.open", roundId: r2!.id });
    await admin.nextState();
    admin.send({ type: "round.lockAll" });
    await admin.nextState();
    admin.send({ type: "answers.start" });
    let s = await admin.nextState();
    expect(s.answersView!.round.title).toBe("Two");
    admin.send({ type: "answers.step", step: 1 });
    s = await admin.nextState();
    expect(s.answersView!.round.title).toBe("One");
  });
});
