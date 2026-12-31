import { describe, expect, it } from "vitest";
import { formatMarks, isValidMaxMarks, type StateSync } from "../src/shared/protocol";
import { adminSocket, createQuiz, joinTeam, openSocket, post, tvSocket } from "./helpers";

describe("marks helpers", () => {
  it("accepts ½-step marks up to 20", () => {
    for (const n of [0.5, 1, 1.5, 3, 20]) expect(isValidMaxMarks(n)).toBe(true);
    for (const n of [0, -1, 0.25, 1.3, 20.5, NaN, "1"]) expect(isValidMaxMarks(n)).toBe(false);
  });

  it("formats halves", () => {
    expect(formatMarks(0.5)).toBe("½");
    expect(formatMarks(1.5)).toBe("1½");
    expect(formatMarks(3)).toBe("3");
  });
});

describe("quiz setup", () => {
  it("adds rounds with a starter question and edits questions", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);

    admin.send({ type: "round.add", roundType: "standard", title: "General" });
    let s = await admin.nextState();
    expect(s.setup!.rounds).toHaveLength(1);
    const r1 = s.setup!.rounds[0]!;
    expect(r1).toMatchObject({ number: 1, title: "General", type: "standard", status: "pending" });
    expect(r1.questions).toHaveLength(1);

    admin.send({ type: "question.add", roundId: r1.id });
    s = await admin.nextState();
    const q2 = s.setup!.rounds[0]!.questions[1]!;
    expect(q2.number).toBe(2);

    admin.send({ type: "question.update", questionId: q2.id, text: "Name the three primary colours of light", expectedAnswer: "Red, green, blue", maxMarks: 3 });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.questions[1]).toMatchObject({
      text: "Name the three primary colours of light",
      expectedAnswer: "Red, green, blue",
      maxMarks: 3,
    });
  });

  it("rejects invalid marks without changing anything", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "round.add", roundType: "standard" });
    const s = await admin.nextState();
    const q = s.setup!.rounds[0]!.questions[0]!;
    admin.send({ type: "question.update", questionId: q.id, maxMarks: 1.25 });
    expect(await admin.next()).toMatchObject({ type: "error", code: "rejected" });
    expect((await admin.nextState()).setup!.rounds[0]!.questions[0]!.maxMarks).toBe(1);
  });

  it("renumbers after deleting questions and rounds, and reorders rounds", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    for (const t of ["One", "Two", "Three"]) {
      admin.send({ type: "round.add", roundType: "standard", title: t });
      await admin.nextState();
    }
    // Add questions to round One: 1, 2, 3
    const roundOne = (await refresh(admin)).setup!.rounds[0]!;
    admin.send({ type: "question.add", roundId: roundOne.id });
    await admin.nextState();
    admin.send({ type: "question.add", roundId: roundOne.id });
    let s = await admin.nextState();
    const middle = s!.setup!.rounds[0]!.questions[1]!;
    admin.send({ type: "question.delete", questionId: middle.id });
    s = await admin.nextState();
    expect(s!.setup!.rounds[0]!.questions.map((q) => q.number)).toEqual([1, 2]);

    admin.send({ type: "round.delete", roundId: s!.setup!.rounds[1]!.id });
    s = await admin.nextState();
    expect(s!.setup!.rounds.map((r) => [r.number, r.title])).toEqual([
      [1, "One"],
      [2, "Three"],
    ]);

    admin.send({ type: "round.move", roundId: s!.setup!.rounds[1]!.id, direction: "up" });
    s = await admin.nextState();
    expect(s!.setup!.rounds.map((r) => r.title)).toEqual(["Three", "One"]);
  });

  it("reorders questions in a round; answers and default wine names follow", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({
      type: "round.import",
      roundType: "standard",
      title: "Q",
      questions: ["a", "b", "c"].map((t) => ({ text: t.toUpperCase(), expectedAnswer: t, maxMarks: 1 })),
    });
    let s = await admin.nextState();
    let qs = s.setup!.rounds[0]!.questions;
    admin.send({ type: "question.move", questionId: qs[2]!.id, to: 1 });
    s = await admin.nextState();
    qs = s.setup!.rounds[0]!.questions;
    expect(qs.map((q) => `${q.number}${q.text}${q.expectedAnswer}`)).toEqual(["1Cc", "2Aa", "3Bb"]);
    admin.send({ type: "question.move", questionId: qs[0]!.id, to: 3 });
    s = await admin.nextState();
    expect(s.setup!.rounds[0]!.questions.map((q) => q.text)).toEqual(["A", "B", "C"]);

    admin.send({ type: "round.add", roundType: "wine" });
    s = await admin.nextState();
    let wine = s.setup!.rounds[1]!;
    admin.send({ type: "question.add", roundId: wine.id });
    s = await admin.nextState();
    wine = s.setup!.rounds[1]!;
    admin.send({ type: "question.update", questionId: wine.questions[1]!.id, text: "Mystery red", expectedAnswer: "x" });
    s = await admin.nextState();
    wine = s.setup!.rounds[1]!;
    admin.send({ type: "question.move", questionId: wine.questions[1]!.id, to: 1 });
    s = await admin.nextState();
    expect(s.setup!.rounds[1]!.questions.map((q) => `${q.number}:${q.text}:${q.expectedAnswer}`)).toEqual(["1:Mystery red:x", "2:Wine 2:"]);

    admin.send({ type: "question.move", questionId: wine.questions[0]!.id, to: 9 });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Bad position" });
  });

  it("moves a round straight to any position (drag and drop)", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    let s: StateSync | undefined;
    for (const title of ["A", "B", "C", "D", "E"]) {
      admin.send({ type: "round.import", roundType: "standard", title, questions: [{ text: "Q", expectedAnswer: "A", maxMarks: 1 }] });
      s = await admin.nextState();
    }
    const id = (t: string) => s!.setup!.rounds.find((r) => r.title === t)!.id;
    const order = () => s!.setup!.rounds.map((r) => `${r.number}${r.title}`).join(" ");

    admin.send({ type: "round.move", roundId: id("E"), to: 2 });
    s = await admin.nextState();
    expect(order()).toBe("1A 2E 3B 4C 5D");

    admin.send({ type: "round.move", roundId: id("A"), to: 5 });
    s = await admin.nextState();
    expect(order()).toBe("1E 2B 3C 4D 5A");

    admin.send({ type: "round.move", roundId: id("C"), to: 1 });
    s = await admin.nextState();
    expect(order()).toBe("1C 2E 3B 4D 5A");
    // Questions travel with their round.
    expect(s!.setup!.rounds[0]!.questions).toHaveLength(1);

    admin.send({ type: "round.move", roundId: id("C"), to: 6 });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Bad position" });
  });

  it("never sends questions or answers to the TV or teams", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const tv = await tvSocket(code);
    await tv.nextState();
    admin.send({ type: "round.add", roundType: "picture", title: "Pictures" });
    await admin.nextState();
    const tvState = await tv.nextState();
    expect(tvState.setup).toBeUndefined();
    expect(JSON.stringify(tvState)).not.toContain("Pictures");
  });

  it("refuses setup messages from the TV and teams", async () => {
    const code = await createQuiz();
    const tv = await tvSocket(code);
    await tv.nextState();
    tv.send({ type: "round.add", roundType: "standard" });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
  });

  it("renames the quiz", async () => {
    const code = await createQuiz("Old name");
    const admin = await adminSocket(code);
    admin.send({ type: "quiz.update", title: "New name" });
    expect((await admin.nextState()).quiz.title).toBe("New name");
  });
});

describe("team management", () => {
  async function setupTeam() {
    const code = await createQuiz();
    const { team, token } = (await (await joinTeam(code, "Movers")).json()) as {
      team: { id: string };
      token: string;
    };
    const admin = await adminSocket(code);
    return { code, teamId: team.id, token, admin };
  }

  it("moves a team to a new phone with a single-use rejoin code", async () => {
    const { code, teamId, token, admin } = await setupTeam();
    const oldPhone = await openSocket(code, `role=team&token=${token}`);
    await oldPhone.nextState();
    await admin.nextOf("teams.updated"); // team connected

    admin.send({ type: "team.rejoinCode", teamId });
    const s = await admin.nextState();
    const rejoin = s.teams.find((t) => t.id === teamId)!.rejoin!;
    expect(rejoin.code).toMatch(/^\d{6}$/);

    const res = await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: rejoin.code });
    expect(res.status).toBe(200);
    const moved = (await res.json()) as { team: { id: string; name: string }; token: string };
    expect(moved.team).toEqual({ id: teamId, name: "Movers" });
    expect(moved.token).not.toBe(token);

    // Old phone is told its team moved (not offered "Join again"); new token works; code can't be reused.
    expect(await oldPhone.nextOf("error")).toMatchObject({ code: "team_moved" });
    expect(await oldPhone.closed).toBe(4004);
    const oldAgain = await openSocket(code, `role=team&token=${token}`);
    expect(await oldAgain.next()).toMatchObject({ type: "error", code: "team_moved", message: expect.stringContaining("Movers") });
    expect(await oldAgain.closed).toBe(4004);
    const newPhone = await openSocket(code, `role=team&token=${moved.token}`);
    expect((await newPhone.nextState()).you?.name).toBe("Movers");
    expect((await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: rejoin.code })).status).toBe(400);
  });

  it("lets a team move back to its old phone, and forgets moved phones when the team is removed", async () => {
    const { code, teamId, token, admin } = await setupTeam();
    const rejoinCode = async () => {
      admin.send({ type: "team.rejoinCode", teamId });
      return (await admin.latestState()).teams.find((t) => t.id === teamId)!.rejoin!.code;
    };
    const first = (await (await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: await rejoinCode() })).json()) as { token: string };
    const back = (await (await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: await rejoinCode() })).json()) as { token: string };
    // Both earlier tokens now count as moved; the newest one plays.
    for (const t of [token, first.token]) {
      const s = await openSocket(code, `role=team&token=${t}`);
      expect(await s.closed).toBe(4004);
    }
    const live = await openSocket(code, `role=team&token=${back.token}`);
    await live.nextState();

    admin.send({ type: "team.remove", teamId });
    expect(await live.closed).toBe(4003);
    const gone = await openSocket(code, `role=team&token=${token}`);
    expect(await gone.closed).toBe(4003);
  });

  it("does not show rejoin codes to the TV", async () => {
    const { code, teamId, admin } = await setupTeam();
    const tv = await tvSocket(code);
    await tv.nextState();
    admin.send({ type: "team.rejoinCode", teamId });
    await admin.nextState();
    const tvState = await tv.nextState();
    expect(tvState.teams[0]!.rejoin).toBeUndefined();
  });

  it("throttles rejoin code guessing", async () => {
    const code = await createQuiz();
    for (let i = 0; i < 100; i++) {
      expect((await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: "000000" })).status).toBe(400);
    }
    expect((await post(`/api/quizzes/${code}/rejoin`, { rejoinCode: "000000" })).status).toBe(429);
  });

  it("renames and removes teams", async () => {
    const { code, teamId, token, admin } = await setupTeam();
    await joinTeam(code, "Other");
    await admin.nextState();
    const phone = await openSocket(code, `role=team&token=${token}`);
    await phone.nextState();
    await admin.nextOf("teams.updated");

    admin.send({ type: "team.rename", teamId, name: "other" });
    expect(await admin.next()).toMatchObject({ type: "error" });
    await admin.nextState();

    admin.send({ type: "team.rename", teamId, name: "Shakers" });
    expect((await admin.nextState()).teams.map((t) => t.name)).toContain("Shakers");
    expect((await phone.nextState()).you?.name).toBe("Shakers");

    admin.send({ type: "team.remove", teamId });
    expect(await phone.closed).toBe(4003);
    const s = await admin.nextState();
    expect(s.teams.map((t) => t.name)).toEqual(["Other"]);
  });
});

/** Admin state after any queued messages have been read. */
async function refresh(admin: Awaited<ReturnType<typeof adminSocket>>): Promise<StateSync> {
  admin.send({ type: "quiz.update", title: "Test Quiz" });
  return admin.nextState();
}
