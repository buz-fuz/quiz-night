import { describe, expect, it } from "vitest";
import type { StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket, tvSocket } from "./helpers";

describe("running the night with Next", () => {
  it("walks dividers, questions on screen, locking, answers, running scores and the final", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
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
    admin.send({ type: "round.import", roundType: "standard", title: "Trivia", questions: [{ text: "Femur?", expectedAnswer: "Femur", maxMarks: 2 }] });
    let s = await admin.nextState();
    const [r1, r2] = s.setup!.rounds;
    const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phone = await openSocket(code, `role=team&token=${token}`);
    await phone.nextState();
    const tv = await tvSocket(code);
    await tv.nextState();
    await Promise.all([admin.drain(), phone.drain(), tv.drain()]);

    const labels: string[] = [];
    let tvState: StateSync;
    async function next() {
      labels.push(s.next?.label ?? "(none)");
      // Every step says in plain words what it will do.
      expect(s.next?.detail).toMatch(/\w+ .*\./);
      admin.send({ type: "show.next" });
      s = await admin.nextState();
      tvState = await tv.nextState();
    }

    expect(s.next?.label).toBe("Introduce Round 1 (News)");
    await next();
    expect(tvState!.divider).toMatchObject({ round: { number: 1, title: "News" }, answers: false });
    await next(); // open
    expect(tvState!.divider).toBeUndefined();
    expect(tvState!.current).toMatchObject({ id: r1!.id, status: "open", shown: [] });
    await next(); // show Q1
    expect(tvState!.current!.shown).toEqual([{ questionId: r1!.questions[0]!.id, number: 1, text: "Who won?" }]);
    let ps = await phone.latestState();
    expect(ps.rounds![0]!.questions.map((q) => q.text)).toEqual(["Who won?", undefined]);
    phone.send({ type: "answer.save", questionId: r1!.questions[0]!.id, text: "England" });
    await phone.nextOf("answer.saved");
    await admin.drain();
    await next(); // show Q2
    expect(tvState!.current!.shown!.map((q) => q.text)).toEqual(["Who won?", "Which president?"]);
    // Moving on doesn't lock Round 1: teams can still change those answers.
    await next(); // divider R2
    expect(s.setup!.rounds[0]!.status).toBe("open");
    await next(); // open R2
    await next(); // show its question
    expect(s.setup!.rounds[0]!.status).toBe("open");
    phone.send({ type: "answer.save", questionId: r1!.questions[0]!.id, text: "England" });
    await phone.nextOf("answer.saved");
    await admin.drain();
    await tv.drain();
    // Nothing left to ask: one press locks both rounds, before any answers.
    expect(s.next?.label).toBe("Lock all 2 open rounds");
    await next(); // lock both
    expect(s.setup!.rounds.map((r) => r.status)).toEqual(["locked", "locked"]);
    // The TV says every round is locked, not just the last one.
    expect(tvState!.allLocked).toBe(2);
    await next(); // start answers
    expect(s.quiz.phase).toBe("answers");
    expect(tvState!.divider).toMatchObject({ round: { id: r1!.id }, answers: true });
    await next(); // show Q1
    expect(tvState!.divider).toBeUndefined();
    expect(tvState!.answersView).toMatchObject({ question: { number: 1 }, revealed: false, showCorrect: false });
    expect(tvState!.answersView!.question.correct).toBeUndefined();
    admin.send({ type: "mark.set", teamId: s.teams[0]!.id, questionId: r1!.questions[0]!.id, marks: 1 });
    s = await admin.nextState();
    await tv.drain();
    await next(); // reveal: correct answer and teams' answers together
    expect(tvState!.answersView).toMatchObject({ revealed: true, showCorrect: true, question: { correct: "England" } });
    expect(tvState!.answersView!.cards![0]).toMatchObject({ text: "England", marks: 1 });
    // Q1 is marked, so moving on needs no warning.
    expect(s.next).toMatchObject({ label: "Go to question 2" });
    expect(s.next!.warning).toBeUndefined();
    expect(s.next!.confirm).toBeUndefined();
    await next(); // next question
    await next(); // reveal
    // Q2 isn't marked: the scores step warns and asks to confirm.
    expect(s.next).toMatchObject({ label: "Show the scores after Round 1 (News)", confirm: true });
    expect(s.next!.warning).toContain("1 answer in this round isn't marked yet. Unmarked answers score 0.");
    await next(); // running scores after R1
    expect(tvState!.scoreboard).toMatchObject({ mode: "round", round: { id: r1!.id } });
    expect(tvState!.scoreboard!.rows[0]).toMatchObject({ name: "Alpha", points: 1, roundPoints: 1 });
    await next(); // divider for R2 answers
    expect(tvState!.scoreboard).toBeUndefined();
    expect(tvState!.divider).toMatchObject({ round: { id: r2!.id }, answers: true });
    await next(); // show question
    await next(); // reveal
    await next(); // running scores after R2
    await next(); // final
    expect(tvState!.scoreboard).toMatchObject({ mode: "final", complete: false });
    await next(); // reveal the only place
    expect(s.quiz.phase).toBe("finished");
    // Then the stats pages, one press each, and back to the final scores.
    expect(s.next?.label).toBe("Show the quiz stats");
    while (s.next && s.next.label !== "Back to the final scores") {
      await next();
      expect(tvState!.stats).toBeDefined();
    }
    await next();
    expect(tvState!.stats).toBeUndefined();
    expect(tvState!.scoreboard).toMatchObject({ mode: "final", complete: true });
    labels.splice(labels.indexOf("Show the quiz stats"));

    expect(labels).toEqual([
      "Introduce Round 1 (News)",
      "Open Round 1 (News) on the phones",
      "Show question 1 on screen",
      "Show question 2 on screen",
      "Introduce Round 2 (Trivia)",
      "Open Round 2 (Trivia) on the phones",
      "Show question 1 on screen",
      "Lock all 2 open rounds",
      "Start the answers",
      "Show question 1",
      "Reveal the answers",
      "Go to question 2",
      "Reveal the answers",
      "Show the scores after Round 1 (News)",
      "Introduce the answers to Round 2 (Trivia)",
      "Show question 1",
      "Reveal the answers",
      "Show the scores after Round 2 (Trivia)",
      "Start the final scores",
      "Reveal the next place",
    ]);
  });

  it("lets the quiz master show or hide a question by hand", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.import", roundType: "standard", title: "A", questions: [{ text: "Q1", expectedAnswer: "x", maxMarks: 1 }, { text: "Q2", expectedAnswer: "y", maxMarks: 1 }] });
    let s = await admin.nextState();
    const [qa, qb] = s.setup!.rounds[0]!.questions;
    admin.send({ type: "question.show", questionId: qb!.id, shown: true });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Open the round first" });
    await admin.drain();
    admin.send({ type: "round.open", roundId: s.setup!.rounds[0]!.id });
    s = await admin.nextState();
    admin.send({ type: "question.show", questionId: qb!.id, shown: true });
    s = await admin.nextState();
    expect(s.current!.shown!.map((q) => q.text)).toEqual(["Q2"]);
    expect(s.next?.label).toBe("Show question 1 on screen");
    admin.send({ type: "question.show", questionId: qb!.id, shown: false });
    s = await admin.nextState();
    expect(s.current!.shown).toEqual([]);
    void qa;
  });
  it("ignores a double tap on Next: the second press names a step that has already happened", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.import", roundType: "standard", title: "A", questions: [{ text: "Q1", expectedAnswer: "x", maxMarks: 1 }] });
    let s = await admin.nextState();
    const label = s.next!.label;
    expect(label).toBe("Introduce Round 1 (A)");
    admin.send({ type: "show.next", expect: label });
    admin.send({ type: "show.next", expect: label });
    s = await admin.nextState();
    s = await admin.nextState();
    expect(s.divider?.round.number).toBe(1);
    expect(s.current).toBeNull();
    expect(s.next?.label).toBe("Open Round 1 (A) on the phones");
  });
});
