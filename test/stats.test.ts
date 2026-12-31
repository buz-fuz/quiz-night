import { describe, expect, it } from "vitest";
import type { StateSync } from "../src/shared/protocol";
import { countEdits, seconds } from "../src/worker/stats";
import { adminSocket, createQuiz, joinTeam, openSocket, tvSocket } from "./helpers";

describe("counting edits", () => {
  it("doesn't count carrying on typing, but counts changes and deletions", () => {
    expect(countEdits(["Par", "Paris"], false)).toBe(0);
    expect(countEdits(["paris", "Paris, France"], false)).toBe(0);
    expect(countEdits(["Paris", "Rome"], false)).toBe(1);
    expect(countEdits(["Paris", "Par", "Parma"], false)).toBe(1);
    expect(countEdits(["Paris", "", "Rome"], false)).toBe(1);
    expect(countEdits(["Paris", "Rome", "Paris"], false)).toBe(2);
  });
  it("compares a wine answer's details one by one", () => {
    expect(countEdits(["Red |  |  |  | ", "Red | Merlot |  |  | ", "Red | Merlot | France |  | "], true)).toBe(0);
    expect(countEdits(["Red | Merlot |  |  | ", "Red | Malbec |  |  | "], true)).toBe(1);
  });
  it("formats times", () => {
    expect(seconds(4200)).toBe("4.2 s");
    expect(seconds(42_000)).toBe("42 s");
    expect(seconds(125_000)).toBe("2 min 5 s");
  });
});

describe("stats after the final scores", () => {
  it("logs answer changes and shows fastest, most decisive and hardest on the TV", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({
      type: "round.import",
      roundType: "standard",
      title: "News",
      questions: [
        { text: "Capital of France?", expectedAnswer: "Paris", maxMarks: 1 },
        { text: "Capital of Peru?", expectedAnswer: "Lima", maxMarks: 1 },
      ],
    });
    await admin.nextState();
    admin.send({
      type: "round.import",
      roundType: "wine",
      title: "Tasting",
      questions: [{ text: "Wine 1", expectedAnswer: "Red | Merlot | France | 2019 | Bordeaux", maxMarks: 5 }],
    });
    let s = await admin.nextState();
    const [q1, q2] = s.setup!.rounds[0]!.questions;
    const [w1] = s.setup!.rounds[1]!.questions;
    const phones = [];
    for (const name of ["Alpha", "Bravo"]) {
      const { token } = (await (await joinTeam(code, name)).json()) as { token: string };
      const p = await openSocket(code, `role=team&token=${token}`);
      await p.nextState();
      phones.push(p);
    }
    const [alpha, bravo] = phones;
    const tv = await tvSocket(code);
    await tv.nextState();
    await Promise.all([admin.drain(), alpha!.drain(), bravo!.drain(), tv.drain()]);
    let tvState: StateSync | undefined;
    async function next() {
      admin.send({ type: "show.next" });
      s = await admin.nextState();
      tvState = await tv.nextState();
      await Promise.all([alpha!.drain(), bravo!.drain()]);
    }
    async function save(p: typeof alpha, questionId: number, text: string) {
      p!.send({ type: "answer.save", questionId, text });
      await p!.nextOf("answer.saved");
    }

    await next(); // divider
    await next(); // open
    await next(); // show Q1
    await save(alpha, q1!.id, "Paris");
    await save(bravo, q1!.id, "Rome");
    await save(bravo, q1!.id, "Madrid");
    await save(bravo, q1!.id, "Paris");
    await next(); // show Q2
    await save(alpha, q2!.id, "Quito");
    await save(bravo, q2!.id, "Bogota");
    await next(); // divider R2
    await next(); // open R2
    await next(); // show Wine 1
    // Both get the colour and the grape; only the grape counts towards "Everyone got it".
    await save(alpha, w1!.id, "Red | Merlot | Spain | 2018 | Rioja");
    await save(bravo, w1!.id, "red | merlot | Chile |  | ");
    await admin.drain();
    await tv.drain();
    while (s.quiz.phase !== "answers") await next(); // lock, start answers
    const teams = s.teams;
    for (const t of teams) {
      for (const q of [q1!, q2!, w1!]) {
        const marks = q === q1 ? 1 : q === w1 ? 2 : 0;
        admin.send({ type: "mark.set", teamId: t.id, questionId: q.id, marks });
        s = await admin.nextState();
        await tv.drain();
      }
    }
    while (s.quiz.phase !== "finished") await next();
    expect(s.next?.label).toBe("Show the quiz stats");
    await next();
    const titles: string[] = [];
    const awards = new Map<string, { teams: string[]; value: string; detail?: string }>();
    for (;;) {
      expect(tvState!.stats).toBeDefined();
      titles.push(tvState!.stats!.page.title);
      for (const a of tvState!.stats!.page.awards) awards.set(a.title, a);
      if (s.next?.label === "Back to the final scores") break;
      await next();
    }
    expect(titles).toEqual(["Quick on the draw", "Second thoughts", "The questions", "Odds and ends"]);
    expect(awards.get("Fastest correct answer")!.teams).toEqual(["Alpha"]);
    expect(awards.get("Fastest correct answer")!.detail).toContain("“Paris”");
    expect(awards.get("Most decisive")).toMatchObject({ teams: ["Alpha"], value: "0 edits" });
    expect(awards.get("Most indecisive")).toMatchObject({ teams: ["Bravo"], value: "2 edits" });
    expect(awards.get("Most rewritten answer")).toMatchObject({ teams: ["Bravo"], value: "2 edits" });
    expect(awards.get("Most rewritten answer")!.detail).toContain("got it right");
    expect(awards.get("Hardest question")).toMatchObject({ value: "Nobody got it" });
    expect(awards.get("Hardest question")!.detail).toContain("Capital of Peru?");
    expect(awards.get("Everyone got it")).toMatchObject({ value: "1 question + 1 wine detail" });
    expect(awards.get("Everyone got it")!.detail).toContain("wine colours not counted");
    expect(awards.get("Slowest correct answer")!.teams).toEqual(["Bravo"]);

    // Reopening marking takes the stats off.
    admin.send({ type: "quiz.reopen" });
    s = await admin.nextState();
    tvState = await tv.nextState();
    expect(tvState.stats).toBeUndefined();
  });
});
