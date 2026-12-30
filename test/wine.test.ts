import { describe, expect, it } from "vitest";
import { parseImport } from "../src/shared/importText";
import { formatWine, parseWine, wineFieldMatches, type StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket, tvSocket } from "./helpers";

type Sock = Awaited<ReturnType<typeof openSocket>>;

describe("wine answer format", () => {
  it("round-trips five details, padding and cleaning", () => {
    expect(formatWine(["Red", " Pinot  Noir ", "France", "2019", "Burgundy"])).toBe("Red | Pinot Noir | France | 2019 | Burgundy");
    expect(parseWine("Red | Pinot Noir | France | 2019 | Burgundy")).toEqual(["Red", "Pinot Noir", "France", "2019", "Burgundy"]);
    expect(parseWine("White")).toEqual(["White", "", "", "", ""]);
    expect(parseWine(null)).toEqual(["", "", "", "", ""]);
    expect(formatWine(["", "", "", "", ""])).toBe("");
    expect(parseWine(formatWine(["a|b"]))[0]).toBe("a/b");
    expect(formatWine(Array(5).fill("x".repeat(100))).length).toBeLessThanOrEqual(200);
  });

  it("matches loosely for marking hints", () => {
    expect(wineFieldMatches("rioja ", "Rioja")).toBe(true);
    expect(wineFieldMatches("Gewurztraminer", "Gewürztraminer")).toBe(true);
    expect(wineFieldMatches("Côte-Rôtie", "cote rotie")).toBe(true);
    expect(wineFieldMatches("", "")).toBe(false);
    expect(wineFieldMatches("Merlot", "Malbec")).toBe(false);
  });

  it("imports a wine round, one wine per line", () => {
    const { rounds, errors } = parseImport("Wine round: Tasting\nRed | Merlot | France | 2019 | Bordeaux\nWhite | Riesling | Germany | 2021 | Mosel | 4\nRed | Shiraz");
    expect(errors).toEqual([expect.stringContaining("Line 4")]);
    expect(rounds[0]).toMatchObject({
      roundType: "wine",
      title: "Tasting",
      questions: [
        { text: "Wine 1", expectedAnswer: "Red | Merlot | France | 2019 | Bordeaux", maxMarks: 5 },
        { text: "Wine 2", expectedAnswer: "White | Riesling | Germany | 2021 | Mosel", maxMarks: 4 },
      ],
    });
  });
});

async function addTeam(code: string, admin: Sock, name: string) {
  const { team, token } = (await (await joinTeam(code, name)).json()) as { team: { id: string }; token: string };
  await admin.nextState();
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  await admin.nextOf("teams.updated");
  return { id: team.id, phone };
}

describe("wine rounds", () => {
  it("names wines, defaults to 5 marks, and switches type both ways", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.add", roundType: "wine", title: "Wine" });
    let s = await admin.nextState();
    const r = s.setup!.rounds[0]!;
    expect(r).toMatchObject({ type: "wine", questions: [{ number: 1, text: "Wine 1", maxMarks: 5 }] });
    admin.send({ type: "question.add", roundId: r.id });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.questions[1]).toMatchObject({ text: "Wine 2", maxMarks: 5 });

    admin.send({ type: "round.add", roundType: "standard" });
    s = await admin.nextState();
    const std = s.setup!.rounds[1]!;
    admin.send({ type: "round.update", roundId: std.id, roundType: "wine" });
    s = await admin.nextState();
    expect(s.setup!.rounds[1]).toMatchObject({ type: "wine", questions: [{ text: "Wine 1" }] });
    admin.send({ type: "round.update", roundId: std.id, roundType: "picture" });
    s = await admin.nextState();
    expect(s.setup!.rounds[1]!.type).toBe("picture");
    admin.send({ type: "round.update", roundId: std.id, roundType: "standard" });
    s = await admin.nextState();
    expect(s.setup!.rounds[1]!.type).toBe("standard");
  });

  it("asks wines one by one, then reveals all five details together", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.add", roundType: "wine", title: "Tasting" });
    let s = await admin.nextState();
    const round = s.setup!.rounds[0]!;
    const wine1 = round.questions[0]!;
    const correct = formatWine(["Red", "Merlot", "France", "2019", "Bordeaux"]);
    admin.send({ type: "question.update", questionId: wine1.id, expectedAnswer: correct });
    await admin.nextState();

    const a = await addTeam(code, admin, "Alpha");
    const tv = await tvSocket(code);
    await tv.nextState();

    admin.send({ type: "show.next" }); // introduce
    await admin.nextState();
    admin.send({ type: "show.next" }); // open
    s = await admin.nextState();
    expect(s.next?.label).toBe("Show Wine 1 on screen");
    admin.send({ type: "show.next" });
    s = await admin.nextState();
    expect(s.current).toMatchObject({ type: "wine", shown: [{ questionId: wine1.id, text: "Wine 1" }] });

    const given = formatWine(["red", "Merlot", "Spain", "2018", ""]);
    a.phone.send({ type: "answer.save", questionId: wine1.id, text: given });
    expect(await a.phone.nextOf("answer.saved")).toMatchObject({ text: given });
    await Promise.all([admin.drain(), tv.drain()]);

    admin.send({ type: "round.lockAll" });
    await admin.nextState();
    admin.send({ type: "answers.start" });
    await admin.nextState();
    await tv.drain();
    admin.send({ type: "answers.reveal" });
    s = await admin.nextState();
    let t: StateSync = await tv.nextState();
    expect(t.answersView).toMatchObject({
      round: { type: "wine" },
      question: { text: "Wine 1", maxMarks: 5, correct },
      cards: [{ teamName: "Alpha", text: given }],
    });
    admin.send({ type: "mark.set", teamId: a.id, questionId: wine1.id, marks: 2 });
    s = await admin.nextState();
    t = await tv.nextState();
    expect(t.answersView!.cards![0]!.marks).toBe(2);
    expect(s.next?.label).toMatch(/scores after/i);
  });
});
