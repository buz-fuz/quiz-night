import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { KEPT_TV } from "../src/shared/protocol";
import type { Env } from "../src/worker/env";
import type { QuizRoom } from "../src/worker/quiz-room";
import { adminSocket, createQuiz, tvSocket } from "./helpers";

const stub = (code: string) => (env as unknown as Env).QUIZ_ROOM.get((env as unknown as Env).QUIZ_ROOM.idFromName(code)) as DurableObjectStub<QuizRoom>;

/** Picture rounds 1 and 3 (kept on the TV unless one), standard round 2 between them; the TV connected. */
async function setup(keptRounds: 1 | 2 = 2) {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  const picture = async (title: string, keep: boolean) => {
    admin.send({ type: "round.add", roundType: "picture", title });
    let s = await admin.nextState();
    const r = s.setup!.rounds.at(-1)!;
    for (let i = 0; i < 2; i++) {
      admin.send({ type: "question.add", roundId: r.id });
      s = await admin.nextState();
    }
    admin.send({ type: "round.update", roundId: r.id, keepOnTv: keep, tvLayout: "single" });
    return admin.nextState();
  };
  await picture("Faces", true);
  admin.send({ type: "round.import", roundType: "standard", title: "News", questions: [{ text: "Who won?", expectedAnswer: "England", maxMarks: 1 }] });
  await admin.nextState();
  const s = await picture("Logos", keptRounds === 2);
  const tv = await tvSocket(code);
  await tv.nextState();
  const [faces, news, logos] = s.setup!.rounds;
  return { code, admin, tv, faces: faces!, news: news!, logos: logos! };
}

/** Makes the current turn overdue and fires the room's alarm, as Cloudflare would when the turn ends. */
async function overdue(code: string) {
  await runInDurableObject(stub(code), async (room, state) => {
    state.storage.sql.exec("UPDATE quiz SET tv_kept_since = ? WHERE id = 1", Date.now() - KEPT_TV.swapSeconds * 1000 - 1);
    await room.alarm();
  });
}

describe("several picture rounds kept on the TV", () => {
  it("take turns automatically, each keeping its place in its pictures", async () => {
    const { code, admin, tv, faces, news, logos } = await setup();
    admin.send({ type: "round.open", roundId: faces.id });
    let s = await admin.nextState();
    expect(s.keptTv).toBeUndefined(); // only one so far: as before
    admin.send({ type: "tv.picture", step: 1 }); // Faces at picture 2
    await admin.nextState();
    admin.send({ type: "round.open", roundId: news.id });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: logos.id });
    s = await admin.nextState();
    // The newly opened kept round goes up first, from its first picture.
    expect(s.pinned).toMatchObject({ id: logos.id, tvPicture: 0 });
    expect(s.keptTv!.rounds.map((r) => r.number)).toEqual([1, 3]);
    expect(s.keptTv!.hold).toBe(false);
    expect(s.keptTv!.swapInMs).toBeGreaterThan(KEPT_TV.swapSeconds * 1000 - 5000);
    await tv.drain();

    await overdue(code);
    let t = await tv.nextState();
    expect(t.pinned).toMatchObject({ id: faces.id, tvPicture: 1 });
    expect(t.keptTv!.rounds).toHaveLength(2);
    expect(t.current?.id).toBe(logos.id); // the phones' current round is untouched
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id);

    await overdue(code);
    t = await tv.nextState();
    expect(t.pinned).toMatchObject({ id: logos.id, tvPicture: 0 });
  });

  it("can be cycled by hand, or held on one", async () => {
    const { code, admin, tv, faces, logos } = await setup();
    admin.send({ type: "round.open", roundId: faces.id });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: logos.id });
    let s = await admin.nextState();
    expect(s.pinned?.id).toBe(logos.id);

    admin.send({ type: "tv.kept", step: 1 });
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id);
    admin.send({ type: "tv.kept", step: -1 });
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(logos.id);
    admin.send({ type: "tv.kept", roundId: faces.id });
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id);

    admin.send({ type: "tv.kept", hold: true });
    s = await admin.nextState();
    expect(s.keptTv).toMatchObject({ hold: true, swapInMs: null });
    await tv.drain();
    await overdue(code);
    await admin.drain();
    admin.send({ type: "tv.kept", hold: false });
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id); // it was held: no swap
    expect(s.keptTv!.hold).toBe(false);
    await overdue(code);
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(logos.id);
  });

  it("hands the TV to the other kept round when the one up is locked, and Next locks them last", async () => {
    const { admin, faces, news, logos } = await setup();
    admin.send({ type: "round.open", roundId: faces.id });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: logos.id });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: news.id });
    let s = await admin.nextState();
    expect(s.pinned?.id).toBe(logos.id);
    admin.send({ type: "round.lock", roundId: news.id });
    s = await admin.nextState();
    expect(s.next?.label).toBe("Lock all 2 open rounds");
    admin.send({ type: "round.lock", roundId: logos.id });
    s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id);
    expect(s.keptTv).toBeUndefined(); // one left: no turns
  });

  it("refuses rounds that aren't kept and bad steps", async () => {
    const { admin, faces, news, logos } = await setup();
    admin.send({ type: "round.open", roundId: faces.id });
    await admin.nextState();
    admin.send({ type: "tv.kept", step: 1 });
    expect((await admin.nextOf("error")).message).toMatch(/Only one/);
    await admin.drain();
    admin.send({ type: "round.open", roundId: logos.id });
    await admin.nextState();
    admin.send({ type: "tv.kept", roundId: news.id });
    expect((await admin.nextOf("error")).message).toMatch(/isn't kept/);
    await admin.drain();
    admin.send({ type: "tv.kept", step: 2 });
    expect((await admin.nextOf("error")).message).toMatch(/Bad step/);
  });

  it("leaves a single kept round as it was", async () => {
    const { admin, faces, news } = await setup(1);
    admin.send({ type: "round.open", roundId: faces.id });
    await admin.nextState();
    admin.send({ type: "round.open", roundId: news.id });
    const s = await admin.nextState();
    expect(s.pinned?.id).toBe(faces.id);
    expect(s.keptTv).toBeUndefined();
  });
});
