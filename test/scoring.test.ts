import { describe, expect, it } from "vitest";
import { ordinal } from "../src/shared/protocol";
import { rank } from "../src/worker/scoring";
import { adminSocket, call, createQuiz, joinTeam, login, openSocket, tvSocket } from "./helpers";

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
 * R1 (Q1 1 mark, Q2 2 marks) and R2 (Q1 1 mark) asked; teams Alpha, Bravo, Charlie;
 * answers phase started. Marks so far: none.
 */
async function quizInAnswers() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "standard", title: "General" });
  await admin.nextState();
  admin.send({ type: "round.add", roundType: "standard", title: "Music" });
  let s = await admin.nextState();
  const [r1, r2] = s.setup!.rounds;
  admin.send({ type: "question.add", roundId: r1!.id });
  s = await admin.nextState();
  const [q1, q2] = s.setup!.rounds[0]!.questions;
  const q3 = s.setup!.rounds[1]!.questions[0]!;
  admin.send({ type: "question.update", questionId: q2!.id, maxMarks: 2 });
  await admin.nextState();
  const a = await addTeam(code, admin, "Alpha");
  const b = await addTeam(code, admin, "Bravo");
  const c = await addTeam(code, admin, "Charlie");
  const tv = await tvSocket(code);
  await tv.nextState();
  for (const r of [r1!, r2!]) {
    admin.send({ type: "round.open", roundId: r.id });
    await admin.nextState();
  }
  a.phone.send({ type: "answer.save", questionId: q1!.id, text: 'Alpha, "the" answer' });
  await a.phone.nextOf("answer.saved");
  b.phone.send({ type: "answer.save", questionId: q1!.id, text: "=HYPERLINK(1)" });
  await b.phone.nextOf("answer.saved");
  admin.send({ type: "round.lockAll" });
  await admin.nextState();
  admin.send({ type: "answers.start" });
  await admin.nextState();
  await Promise.all([admin.drain(), tv.drain(), a.phone.drain(), b.phone.drain(), c.phone.drain()]);
  return { code, admin, tv, a, b, c, r1: r1!.id, r2: r2!.id, q1: q1!.id, q2: q2!.id, q3: q3.id };
}

async function act(admin: Sock, msg: unknown) {
  admin.send(msg);
  return admin.nextState();
}

/** Reveal a question and set marks for it: [teamId, marks][]. */
async function markQuestion(admin: Sock, questionId: number, marks: [string, number][]) {
  await act(admin, { type: "answers.goto", questionId });
  await act(admin, { type: "answers.reveal" });
  let s;
  for (const [teamId, m] of marks) s = await act(admin, { type: "mark.set", teamId, questionId, marks: m });
  return s!;
}

describe("ranking", () => {
  it("shares places on equal points and skips the next place", () => {
    const r = rank([
      { name: "A", points: 5 },
      { name: "B", points: 7 },
      { name: "C", points: 5 },
      { name: "D", points: 2 },
    ]);
    expect(r.map((x) => [x.name, x.position, x.joint])).toEqual([
      ["B", 1, false],
      ["A", 2, true],
      ["C", 2, true],
      ["D", 4, false],
    ]);
  });

  it("writes ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th",
    ]);
  });
});

describe("standings", () => {
  it("adds marks on revealed questions, subtracts docks and adds adjustments", async () => {
    const { admin, a, b, c, r1, r2, q1, q2, q3 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 0.5], [c.id, 0]]);
    await markQuestion(admin, q2, [[a.id, 2], [b.id, 1.5]]);
    // Marked but not revealed: doesn't count yet.
    await act(admin, { type: "answers.goto", questionId: q3 });
    await act(admin, { type: "mark.set", teamId: c.id, questionId: q3, marks: 1 });
    await act(admin, { type: "deduction.add", teamId: a.id, questionId: q3, points: 1, reason: "Rude" });
    let s = await act(admin, { type: "adjustment.add", teamId: c.id, points: 2.5, reason: "Tie-breaker" });

    const byName = Object.fromEntries(s.standings!.map((x) => [x.name, x]));
    expect(byName.Alpha).toMatchObject({ marks: 3, docked: 1, adjusted: 0, total: 2, byRound: { [r1]: 3, [r2]: -1 } });
    expect(byName.Bravo).toMatchObject({ marks: 2, docked: 0, adjusted: 0, total: 2 });
    expect(byName.Charlie).toMatchObject({ marks: 0, adjusted: 2.5, total: 2.5, position: 1, joint: false });
    expect(byName.Alpha).toMatchObject({ position: 2, joint: true });
    expect(s.adjustments).toEqual([{ id: expect.any(Number), teamId: c.id, points: 2.5, reason: "Tie-breaker" }]);

    // Revealing q3 brings Charlie's mark in.
    s = await act(admin, { type: "answers.reveal" });
    expect(s.standings!.find((x) => x.name === "Charlie")!.total).toBe(3.5);

    for (const bad of [0, 0.3, 51, "1"]) {
      admin.send({ type: "adjustment.add", teamId: a.id, points: bad });
      expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    }
    await admin.drain();
    s = await act(admin, { type: "adjustment.remove", id: s.adjustments![0]!.id });
    expect(s.standings!.find((x) => x.name === "Charlie")!.total).toBe(1);
  });

  it("keeps adjustments off the phone until the quiz finishes", async () => {
    const { admin, a, q1 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1]]);
    await act(admin, { type: "adjustment.add", teamId: a.id, points: 5 });
    expect((await a.phone.latestState()).myScore).toBe(1);
  });
});

describe("scoreboards on the TV", () => {
  it("shows the running total and a single round, then hides", async () => {
    const { admin, tv, a, b, r2, q1, q3 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1]]);
    await markQuestion(admin, q3, [[b.id, 1]]);
    await act(admin, { type: "adjustment.add", teamId: b.id, points: 1 });
    await tv.drain();

    await act(admin, { type: "scoreboard.show", mode: "total" });
    let t = await tv.latestState();
    expect(t.scoreboard).toMatchObject({ mode: "total", teams: 3 });
    expect(t.scoreboard!.rows.map((r) => [r.name, r.points, r.position])).toEqual([
      ["Bravo", 2, 1],
      ["Alpha", 1, 2],
      ["Charlie", 0, 3],
    ]);
    expect(t.standings).toBeUndefined();

    await act(admin, { type: "scoreboard.show", mode: "round", roundId: r2 });
    t = await tv.latestState();
    expect(t.scoreboard!.round).toMatchObject({ number: 2, title: "Music" });
    // Running scores: ranked on the total so far, with each team's score in this round.
    expect(t.scoreboard!.rows.map((r) => [r.name, r.points, r.roundPoints, r.position])).toEqual([
      ["Bravo", 2, 1, 1],
      ["Alpha", 1, 0, 2],
      ["Charlie", 0, 0, 3],
    ]);

    await act(admin, { type: "scoreboard.hide" });
    expect((await tv.latestState()).scoreboard).toBeUndefined();
  });

  it("warns on Next about a tie for 1st, and asks before revealing joint winners", async () => {
    const { admin, a, b, c, q1, q2 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 1]]);
    let s = await act(admin, { type: "mark.set", teamId: c.id, questionId: q2, marks: 0 });
    // Alpha 1, Bravo 1, Charlie 0. Not in the final yet: no tie warning on ordinary steps.
    expect(s.next?.warning ?? "").not.toContain("Tie for 1st");

    s = await act(admin, { type: "final.start" });
    expect(s.next).toMatchObject({ label: "Reveal the next place", warning: expect.stringContaining("Tie for 1st: Alpha and Bravo on 1 point.") });
    expect(s.next!.confirm).toBeUndefined();

    s = await act(admin, { type: "show.next" }); // Charlie, 3rd
    expect(s.quiz.phase).toBe("answers");
    expect(s.next).toMatchObject({ label: "Reveal the joint winners", confirm: true, warning: expect.stringContaining("joint winners") });

    // A tie-breaker point for Bravo clears the warning; 2nd and 1st then go one at a time.
    s = await act(admin, { type: "adjustment.add", teamId: b.id, points: 1, reason: "tie-breaker" });
    expect({ ...s.next, detail: undefined }).toEqual({ label: "Reveal the next place" });
    s = await act(admin, { type: "show.next" }); // Alpha, 2nd
    expect(s.quiz.phase).toBe("answers");
    s = await act(admin, { type: "show.next" }); // Bravo, 1st
    expect(s.quiz.phase).toBe("finished");
  });

  it("puts the tie-breaker to the teams tied for 1st; the nearest takes 1st", async () => {
    const { admin, tv, a, b, c, q1, q2 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 1]]);
    // Alpha 1, Bravo 1, Charlie 0.
    let s = await act(admin, { type: "tiebreak.update", text: "How many metres tall is the Shard?" });
    expect(s.tiebreakSetup).toEqual({ text: "How many metres tall is the Shard?", answer: null, status: "none" });
    admin.send({ type: "tiebreak.update", answer: "ten" });
    expect(await admin.nextOf("error")).toMatchObject({ message: "The tie-breaker answer must be a number" });
    await admin.drain();
    s = await act(admin, { type: "tiebreak.update", answer: "310" });
    expect(s.tiebreakSetup!.answer).toBe(310);
    void q2;

    s = await act(admin, { type: "final.start" });
    expect(s.next!.warning).toContain("tie-breaker question comes before 1st");
    s = await act(admin, { type: "show.next" }); // Charlie, 3rd
    expect(s.next).toMatchObject({ label: "Ask the tie-breaker", warning: expect.stringContaining("Tie for 1st: Alpha and Bravo") });
    expect(s.next!.confirm).toBeUndefined();
    await Promise.all([tv.drain(), a.phone.drain(), b.phone.drain(), c.phone.drain()]);

    s = await act(admin, { type: "show.next" });
    expect(s.next?.label).toBe("Lock the tie-breaker");
    let t = await tv.latestState();
    expect(t.tiebreak).toMatchObject({ status: "open", text: "How many metres tall is the Shard?" });
    expect(t.tiebreak!.answer).toBeUndefined();
    expect(t.tiebreak!.teams.map((x) => [x.name, x.answered])).toEqual([["Alpha", false], ["Bravo", false]]);
    const pa = await a.phone.latestState();
    expect(pa.myTiebreak).toEqual({ status: "open", inIt: true, text: "How many metres tall is the Shard?" });
    const pc = await c.phone.latestState();
    expect(pc.myTiebreak).toEqual({ status: "open", inIt: false });
    // Not in the tie-breaker: Charlie can't answer it.
    c.phone.send({ type: "tiebreak.answer", guess: "300" });
    expect(await c.phone.nextOf("error")).toMatchObject({ message: expect.stringContaining("Only the teams tied") });

    a.phone.send({ type: "tiebreak.answer", guess: "1,000" });
    s = await admin.nextState();
    b.phone.send({ type: "tiebreak.answer", guess: "abc" });
    expect(await b.phone.nextOf("error")).toMatchObject({ message: "Answer with a number" });
    b.phone.send({ type: "tiebreak.answer", guess: "295.5" });
    s = await admin.nextState();
    expect(s.tiebreak!.teams.map((x) => [x.name, x.guess])).toEqual([["Alpha", 1000], ["Bravo", 295.5]]);
    t = await tv.latestState();
    expect(t.tiebreak!.teams.every((x) => x.answered && x.guess === undefined)).toBe(true);

    s = await act(admin, { type: "show.next" }); // lock
    a.phone.send({ type: "tiebreak.answer", guess: "310" });
    expect(await a.phone.nextOf("error")).toMatchObject({ message: "The tie-breaker is closed" });
    await admin.drain();
    expect(s.next?.label).toBe("Reveal the tie-breaker answer");
    // The final can't move on mid-tie-breaker.
    admin.send({ type: "final.step" });
    expect(await admin.nextOf("error")).toMatchObject({ message: expect.stringContaining("Finish the tie-breaker") });
    await Promise.all([admin.drain(), tv.drain()]);

    s = await act(admin, { type: "show.next" }); // reveal
    t = await tv.latestState();
    expect(t.tiebreak).toMatchObject({ status: "revealed", answer: 310, closest: [b.id] });
    expect(t.tiebreak!.teams.find((x) => x.name === "Bravo")).toMatchObject({ guess: 295.5, distance: 14.5 });
    expect((await b.phone.latestState()).myTiebreak).toMatchObject({ answer: 310, closest: true, guess: 295.5 });
    expect((await a.phone.latestState()).myTiebreak).toMatchObject({ closest: false });
    expect(s.standings!.map((x) => [x.name, x.position, x.joint])).toEqual([["Bravo", 1, false], ["Alpha", 2, false], ["Charlie", 3, false]]);
    expect({ ...s.next, detail: undefined }).toEqual({ label: "Reveal the next place" });

    s = await act(admin, { type: "show.next" }); // Alpha, 2nd
    t = await tv.latestState();
    expect(t.tiebreak).toBeUndefined();
    expect(t.scoreboard!.rows.map((r) => [r.name, r.position])).toEqual([["Alpha", 2], ["Charlie", 3]]);
    s = await act(admin, { type: "show.next" }); // Bravo, 1st
    expect(s.quiz.phase).toBe("finished");
    // The TV can say the tie-breaker decided it: level on points, placed apart.
    t = await tv.latestState();
    expect(t.scoreboard!.rows.map((r) => [r.name, r.tiebreak ?? false])).toEqual([["Bravo", true], ["Alpha", true], ["Charlie", false]]);
    expect((await b.phone.latestState()).myPosition).toEqual({ position: 1, joint: false, of: 3 });
    expect((await a.phone.latestState()).myPosition).toEqual({ position: 2, joint: false, of: 3 });
  });

  it("with no tie-breaker written, reveals joint winners as before; leaving the final drops a half-asked one", async () => {
    const { admin, a, b, c, q1 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 1]]);
    await act(admin, { type: "final.start" });
    let s = await act(admin, { type: "show.next" });
    expect(s.next).toMatchObject({ label: "Reveal the joint winners", warning: expect.stringContaining("Questions → Tie-breaker") });

    s = await act(admin, { type: "tiebreak.update", text: "Year?", answer: 1990 });
    expect(s.next?.label).toBe("Ask the tie-breaker");
    s = await act(admin, { type: "show.next" });
    expect(s.tiebreakSetup!.status).toBe("open");
    admin.send({ type: "tiebreak.update", text: "Changed" });
    expect(await admin.nextOf("error")).toMatchObject({ message: expect.stringContaining("can't be changed") });
    await admin.drain();
    s = await act(admin, { type: "quiz.reopen" });
    expect(s.tiebreakSetup!.status).toBe("none");
    expect(s.tiebreak).toBeUndefined();
    expect((await c.phone.latestState()).myTiebreak).toBeUndefined();
  });

  it("warns before the final scores if 1st is tied", async () => {
    const { admin, a, b, c, q1, q2, q3, r2 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 1], [c.id, 1]]);
    let s = await act(admin, { type: "scoreboard.show", mode: "round", roundId: r2 });
    expect(s.next).toMatchObject({ label: "Start the final scores", warning: expect.stringContaining("Tie for 1st: Alpha, Bravo and Charlie on 1 point.") });
    // Some answers are still unmarked, so it also warns about those and asks to confirm.
    expect(s.next).toMatchObject({ confirm: true, warning: expect.stringContaining("in the quiz aren't marked yet") });
    s = await act(admin, { type: "adjustment.add", teamId: a.id, points: 0.5 });
    expect(s.next!.warning).not.toContain("Tie for 1st");
    // With everything marked, no warning at all.
    for (const questionId of [q2, q3]) for (const t of [a, b, c]) s = await act(admin, { type: "mark.set", teamId: t.id, questionId, marks: 0 });
    expect({ ...s.next, detail: undefined }).toEqual({ label: "Start the final scores" });
  });

  it("reveals the final scoreboard from the bottom, ties together, then finishes", async () => {
    const { admin, tv, a, b, c, q1, q2 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 1]]);
    await markQuestion(admin, q2, [[c.id, 0.5]]);
    await act(admin, { type: "adjustment.add", teamId: c.id, points: 0.5 });
    // Alpha 1, Bravo 1, Charlie 1 → all tied? Make Alpha win.
    await act(admin, { type: "mark.set", teamId: a.id, questionId: q2, marks: 2 });
    // Alpha 3, Bravo 1, Charlie 1 (tied for 2nd).
    await tv.drain();

    await act(admin, { type: "final.start" });
    let t = await tv.latestState();
    expect(t.scoreboard).toMatchObject({ mode: "final", rows: [], teams: 3, complete: false });
    expect(JSON.stringify(t.scoreboard)).not.toContain("Alpha");

    await act(admin, { type: "final.step" });
    t = await tv.latestState();
    expect(t.scoreboard!.rows.map((r) => [r.name, r.position, r.joint])).toEqual([
      ["Bravo", 2, true],
      ["Charlie", 2, true],
    ]);
    expect(t.quiz.phase).toBe("answers");

    await act(admin, { type: "final.step" });
    t = await tv.latestState();
    expect(t.scoreboard).toMatchObject({ complete: true });
    expect(t.scoreboard!.rows[0]).toMatchObject({ name: "Alpha", points: 3, position: 1 });
    expect(t.quiz.phase).toBe("finished");

    // Phones get their place, with adjustments included.
    const charlie = await c.phone.latestState();
    expect(charlie.myPosition).toEqual({ position: 2, joint: true, of: 3 });
    expect(charlie.myScore).toBe(1);

    // Marking is closed until reopened.
    admin.send({ type: "mark.set", teamId: b.id, questionId: q1, marks: 0 });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    await admin.drain();
    const s = await act(admin, { type: "quiz.reopen" });
    expect(s.quiz.phase).toBe("answers");
    expect(s.scoreboard).toBeUndefined();
  });

  it("reveals everything at once when asked", async () => {
    const { admin, tv } = await quizInAnswers();
    await act(admin, { type: "final.start" });
    await act(admin, { type: "final.step", all: true });
    const t = await tv.latestState();
    expect(t.scoreboard!.rows).toHaveLength(3);
    expect(t.quiz.phase).toBe("finished");
  });

  it("refuses scoreboard control from the TV", async () => {
    const { tv } = await quizInAnswers();
    tv.send({ type: "final.start" });
    expect(await tv.nextOf("error")).toMatchObject({ code: "forbidden" });
  });
});

describe("CSV export", () => {
  it("needs an admin login and exports answers and scores safely", async () => {
    const { code, admin, a, b, q1 } = await quizInAnswers();
    await markQuestion(admin, q1, [[a.id, 1], [b.id, 0]]);
    await act(admin, { type: "deduction.add", teamId: b.id, questionId: q1, points: 1, reason: "Formula" });
    expect((await call(`/api/quizzes/${code}/export/answers.csv`)).status).toBe(401);

    const token = await login();
    const res = await call(`/api/quizzes/${code}/export/answers.csv`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain(`quiz-${code}-answers.csv`);
    const text = await res.text();
    const lines = text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toContain("Round,Round title,Question");
    expect(lines).toHaveLength(1 + 3 * 3); // 3 questions × 3 teams
    expect(text).toContain('"Alpha, ""the"" answer"');
    expect(text).toContain("'=HYPERLINK(1)"); // formula neutralised
    expect(text).not.toContain(",=HYPERLINK");

    const scores = await (
      await call(`/api/quizzes/${code}/export/scores.csv`, { headers: { Authorization: `Bearer ${token}` } })
    ).text();
    expect(scores).toContain("Position,Joint,Team,Round 1 (General),Round 2 (Music),Marks,Docked,Adjustments,Total");
    expect(scores).toContain("1,,Alpha,1,0,1,0,0,1");
    expect(scores).toContain("2,,Charlie,0,0,0,0,0,0");
    expect(scores).toContain("3,,Bravo,-1,0,0,1,0,-1"); // numbers aren't treated as formulas
  });
});
