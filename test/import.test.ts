import { describe, expect, it } from "vitest";
import { parseImport } from "../src/shared/importText";
import { adminSocket, createQuiz, openSocket } from "./helpers";

describe("import text", () => {
  it("parses rounds, questions, answers and marks", () => {
    const { rounds, errors } = parseImport(`
# comment
Round: News
Who won? | England | 1
Two firms? | Nvidia and Microsoft | 2
Half? | Yes | ½

Picture round: Pictures
Name the film | The Truman Show
`);
    expect(errors).toEqual([]);
    expect(rounds).toEqual([
      {
        roundType: "standard",
        title: "News",
        questions: [
          { text: "Who won?", expectedAnswer: "England", maxMarks: 1 },
          { text: "Two firms?", expectedAnswer: "Nvidia and Microsoft", maxMarks: 2 },
          { text: "Half?", expectedAnswer: "Yes", maxMarks: 0.5 },
        ],
      },
      { roundType: "picture", title: "Pictures", questions: [{ text: "Name the film", expectedAnswer: "The Truman Show", maxMarks: 1 }] },
    ]);
  });

  it("reports problems by line", () => {
    const { errors } = parseImport("Lost? | x\nRound: A\nQ | A | 0\nQ | A | 1 | extra\nRound: Empty");
    expect(errors).toEqual([
      'Line 1: start with a "Round: title" line',
      "Line 3: marks must be ½ to 20, in steps of ½",
      "Line 4: too many | separators",
      "Round 1 (A) has no questions",
      "Round 2 (Empty) has no questions",
    ]);
  });
});

describe("round.import", () => {
  it("adds a whole round in one message", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({
      type: "round.import",
      roundType: "standard",
      title: "News",
      questions: [
        { text: "Who won?", expectedAnswer: "England", maxMarks: 1 },
        { text: "Two firms?", expectedAnswer: "Nvidia and Microsoft", maxMarks: 2 },
      ],
    });
    const r = (await admin.nextState()).setup!.rounds[0]!;
    expect(r).toMatchObject({ number: 1, title: "News", type: "standard", status: "pending" });
    expect(r.questions.map((q) => [q.number, q.text, q.expectedAnswer, q.maxMarks])).toEqual([
      [1, "Who won?", "England", 1],
      [2, "Two firms?", "Nvidia and Microsoft", 2],
    ]);
  });

  it("is all or nothing, and admin only", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({
      type: "round.import",
      roundType: "standard",
      title: "Bad",
      questions: [{ text: "Fine", expectedAnswer: "x", maxMarks: 1 }, { text: "Bad", expectedAnswer: "x", maxMarks: 0 }],
    });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Question 2: marks must be ½ to 20, in steps of ½" });
    expect((await admin.latestState()).setup!.rounds).toHaveLength(0);

    const tv = await openSocket(code, "role=tv");
    await tv.nextState();
    tv.send({ type: "round.import", roundType: "standard", title: "X", questions: [{ text: "Q", expectedAnswer: "A", maxMarks: 1 }] });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
  });
});
