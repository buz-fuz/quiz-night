import { describe, expect, it } from "vitest";
import { parseImport } from "../src/shared/importText";
import { questionLabel, questionTag, type StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket, tvSocket } from "./helpers";

const SCENARIO =
  "You're throwing a New Year's party for 60 guests.\n\nEach coupe holds 150 ml and a bottle holds 75 cl.";

async function setup() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({
    type: "round.import",
    roundType: "scenario",
    title: "Champagne tower",
    scenario: SCENARIO,
    questions: [
      { text: "How many levels?", expectedAnswer: "7", maxMarks: 1 },
      { text: "How many coupes?", expectedAnswer: "84", maxMarks: 1 },
      { text: "How many bottles?", expectedAnswer: "17", maxMarks: 1 },
    ],
  });
  const s = await admin.nextState();
  const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  const tv = await tvSocket(code);
  await tv.nextState();
  await Promise.all([admin.drain(), phone.drain(), tv.drain()]);
  return { code, admin, phone, tv, s };
}

describe("scenario rounds", () => {
  it("letters the questions", () => {
    expect([1, 2, 3, 26, 27].map((n) => questionTag("scenario", n))).toEqual(["(a)", "(b)", "(c)", "(z)", "(aa)"]);
    expect(questionTag("standard", 3)).toBe("3");
    expect(questionLabel("scenario", 2)).toBe("(b)");
    expect(questionLabel("picture", 2)).toBe("Q2");
  });

  it("imports a scenario round from text", () => {
    const { rounds, errors } = parseImport(`
Scenario round: Champagne tower
Scenario: You're throwing a party   for 60 guests.
Scenario: Each coupe holds 150 ml.
How many levels? | 7
How many coupes? | 84 | 2`);
    expect(errors).toEqual([]);
    expect(rounds).toEqual([
      {
        roundType: "scenario",
        title: "Champagne tower",
        scenario: "You're throwing a party for 60 guests.\n\nEach coupe holds 150 ml.",
        questions: [
          { text: "How many levels?", expectedAnswer: "7", maxMarks: 1 },
          { text: "How many coupes?", expectedAnswer: "84", maxMarks: 2 },
        ],
      },
    ]);
    expect(parseImport("Scenario round: A\nQ? | 1").errors).toEqual(['Round 1 (A) needs a "Scenario: …" line']);
    expect(parseImport("Round: A\nScenario: x\nQ? | 1").errors[0]).toMatch(/go in a "Scenario round/);
  });

  it("is set up like any round, and can be switched to and from", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.add", roundType: "standard", title: "Logic" });
    let s = await admin.nextState();
    const r = s.setup!.rounds[0]!;
    expect(r.type).toBe("standard");
    expect(r.scenario).toBeUndefined();
    admin.send({ type: "round.update", roundId: r.id, roundType: "scenario" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]).toMatchObject({ type: "scenario", scenario: "" });
    admin.send({ type: "round.update", roundId: r.id, scenario: "  A tower  of glasses. \r\n\r\n\r\n Two lines. " });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.scenario).toBe("A tower of glasses.\n\nTwo lines.");
    // An empty scenario can't be opened.
    admin.send({ type: "round.update", roundId: r.id, scenario: "" });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: r.id });
    const err = await admin.next();
    expect(err).toMatchObject({ type: "error", message: expect.stringMatching(/scenario/) });
    await admin.drain();
    admin.send({ type: "round.update", roundId: r.id, roundType: "wine" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.type).toBe("wine");
    expect(s.setup!.rounds[0]!.scenario).toBeUndefined();
    admin.send({ type: "round.update", roundId: r.id, roundType: "scenario" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.type).toBe("scenario");
    admin.send({ type: "round.update", roundId: r.id, roundType: "picture" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.type).toBe("picture");
    expect(s.setup!.rounds[0]!.scenario).toBeUndefined();
    // A scenario can't be set on a round that isn't a scenario round.
    admin.send({ type: "round.update", roundId: r.id, scenario: "sneaky" });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.scenario).toBeUndefined();
  });

  it("puts the scenario on the TV and phones when the round opens, then the questions as they're shown", async () => {
    const { admin, phone, tv, s: first } = await setup();
    let s = first;
    const labels: string[] = [];
    let tvState: StateSync | undefined;
    let phoneState: StateSync | undefined;
    const step = async () => {
      labels.push(s.next!.label);
      admin.send({ type: "show.next", expect: s.next!.label });
      s = await admin.nextState();
      tvState = await tv.nextState();
      phoneState = await phone.nextState();
    };
    await step(); // Introduce
    expect(tvState!.divider?.round.type).toBe("scenario");
    expect(phoneState!.rounds ?? []).toEqual([]);
    await step(); // Open
    expect(s.next!.detail).toBeTruthy();
    expect(tvState!.current).toMatchObject({ type: "scenario", scenario: SCENARIO, shown: [] });
    expect(phoneState!.rounds![0]).toMatchObject({ type: "scenario", scenario: SCENARIO });
    expect(phoneState!.rounds![0]!.questions.map((q) => q.text)).toEqual([undefined, undefined, undefined]);
    await step(); // Show (a)
    expect(tvState!.current!.shown!.map((q) => q.text)).toEqual(["How many levels?"]);
    expect(phoneState!.rounds![0]!.questions[0]!.text).toBe("How many levels?");
    await step();
    await step();
    await step(); // Lock
    expect(labels).toEqual([
      "Introduce Round 1 (Champagne tower)",
      "Open Round 1 (Champagne tower) on the phones",
      "Show question (a) on screen",
      "Show question (b) on screen",
      "Show question (c) on screen",
      "Lock Round 1 (Champagne tower)",
    ]);
    expect(tvState!.current).toMatchObject({ status: "locked", scenario: SCENARIO });

    // The answers carry the scenario as a reminder over each question.
    admin.send({ type: "answers.start" });
    s = await admin.nextState();
    tvState = await tv.nextState();
    expect(tvState.answersView?.round).toMatchObject({ type: "scenario", scenario: SCENARIO });
    expect(s.answersView?.question.number).toBe(1);
  });
});
