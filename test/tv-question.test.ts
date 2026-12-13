import { describe, expect, it } from "vitest";
import { adminSocket, createQuiz, openSocket } from "./helpers";

async function setup() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "standard" });
  let s = await admin.nextState();
  const round = s.setup!.rounds[0]!;
  admin.send({ type: "question.add", roundId: round.id });
  await admin.nextState();
  admin.send({ type: "question.add", roundId: round.id });
  s = await admin.nextState();
  const [q1, q2, q3] = s.setup!.rounds[0]!.questions.map((q) => q.id);
  admin.send({ type: "question.update", questionId: q1, text: "Who wrote Hamlet?", expectedAnswer: "Shakespeare" });
  await admin.nextState();
  const tv = await openSocket(code, "role=tv");
  await tv.nextState();
  return { admin, tv, roundId: round.id, q1: q1!, q2: q2!, q3: q3! };
}

describe("question on the TV while a round is asked", () => {
  it("shows question 1 when a round opens, never the correct answer, and steps through", async () => {
    const { admin, tv, roundId, q1, q2, q3 } = await setup();
    admin.send({ type: "round.open", roundId });
    let t = await tv.nextState();
    expect(t.current!.question).toEqual({ id: q1, number: 1, text: "Who wrote Hamlet?", of: 3 });
    expect(JSON.stringify(t)).not.toContain("Shakespeare");

    admin.send({ type: "tv.question", step: 1 });
    t = await tv.nextState();
    expect(t.current!.question).toMatchObject({ id: q2, number: 2, text: "" });
    admin.send({ type: "tv.question", step: 1 });
    admin.send({ type: "tv.question", step: 1 }); // stops at the last
    await tv.nextState();
    expect((await tv.nextState()).current!.question!.id).toBe(q3);
    admin.send({ type: "tv.question", questionId: q1 });
    expect((await tv.nextState()).current!.question!.id).toBe(q1);
    admin.send({ type: "tv.question", questionId: null });
    expect((await tv.nextState()).current!.question).toBeUndefined();
  });

  it("hides the question once locked and keeps the place when reopened", async () => {
    const { admin, tv, roundId, q2 } = await setup();
    admin.send({ type: "round.open", roundId });
    await tv.nextState();
    admin.send({ type: "tv.question", questionId: q2 });
    await tv.nextState();
    admin.send({ type: "round.lock", roundId });
    expect((await tv.nextState()).current!.question).toBeUndefined();
    admin.send({ type: "round.open", roundId });
    expect((await tv.nextState()).current!.question!.id).toBe(q2);
  });

  it("refuses when no standard round is open, and from the TV", async () => {
    const { admin, tv } = await setup();
    admin.send({ type: "tv.question", step: 1 });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    tv.send({ type: "tv.question", step: 1 });
    expect(await tv.nextOf("error")).toMatchObject({ code: "forbidden" });
  });
});
