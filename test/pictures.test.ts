import { describe, expect, it } from "vitest";
import { imageUrl } from "../src/shared/protocol";
import { sniff } from "../src/worker/images";
import { adminSocket, call, createQuiz, joinTeam, login, openSocket, tvSocket } from "./helpers";

// Smallest valid-looking files: the server checks magic bytes, not full decoding.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const WEBP = new Uint8Array([...new TextEncoder().encode("RIFF"), 4, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 ")]);

function form(tv: Uint8Array, thumb: Uint8Array, dims = { tvW: 1600, tvH: 1200, thW: 320, thH: 240 }) {
  const f = new FormData();
  f.set("tv", new File([tv], "tv.jpg", { type: "image/jpeg" }));
  f.set("tvWidth", String(dims.tvW));
  f.set("tvHeight", String(dims.tvH));
  f.set("thumb", new File([thumb], "thumb.webp", { type: "image/webp" }));
  f.set("thumbWidth", String(dims.thW));
  f.set("thumbHeight", String(dims.thH));
  return f;
}

async function upload(code: string, questionId: number, body: FormData, token?: string) {
  return call(`/api/quizzes/${code}/questions/${questionId}/image`, {
    method: "PUT",
    body,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

/** A quiz with a 2-question picture round and a standard round, plus a team phone and the TV. */
async function setup() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "picture", title: "Faces" });
  await admin.nextState();
  admin.send({ type: "round.add", roundType: "standard" });
  let s = await admin.nextState();
  const pic = s.setup!.rounds[0]!;
  admin.send({ type: "question.add", roundId: pic.id });
  s = await admin.nextState();
  const [q1, q2] = s.setup!.rounds[0]!.questions.map((q) => q.id);
  const std = s.setup!.rounds[1]!;
  const { token } = (await (await joinTeam(code, "Lens")).json()) as { token: string };
  await admin.nextState();
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  const tv = await tvSocket(code);
  await tv.nextState();
  return { code, admin, phone, tv, roundId: pic.id, q1: q1!, q2: q2!, stdQuestion: std.questions[0]!.id, adminToken: await login() };
}

describe("picture uploads", () => {
  it("recognises image types by their bytes", () => {
    expect(sniff(JPEG)).toBe("image/jpeg");
    expect(sniff(WEBP)).toBe("image/webp");
    expect(sniff(new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });

  it("needs an admin login", async () => {
    const { code, q1 } = await setup();
    expect((await upload(code, q1, form(JPEG, WEBP))).status).toBe(401);
    expect((await upload(code, q1, form(JPEG, WEBP), "1.bad")).status).toBe(401);
  });

  it("rejects non-images, wrong round types and silly sizes", async () => {
    const { code, q1, stdQuestion, adminToken } = await setup();
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
    expect((await upload(code, q1, form(svg, WEBP), adminToken)).status).toBe(400);
    expect((await upload(code, stdQuestion, form(JPEG, WEBP), adminToken)).status).toBe(400);
    expect((await upload(code, q1, form(JPEG, WEBP, { tvW: 5000, tvH: 100, thW: 10, thH: 10 }), adminToken)).status).toBe(400);
    const big = new Uint8Array(1_600_000);
    big.set(JPEG);
    // 413 from the Content-Length check, or 400 from the size check if no length was sent.
    expect([400, 413]).toContain((await upload(code, q1, form(big, WEBP), adminToken)).status);
  });

  it("keeps pictures from the TV and phones until the round is opened", async () => {
    const { code, admin, phone, tv, roundId, q1, adminToken } = await setup();
    const res = await upload(code, q1, form(JPEG, WEBP), adminToken);
    expect(res.status).toBe(201);
    const { key } = (await res.json()) as { key: string };

    // Admin sees it straight away; TV and phone get no key.
    expect((await admin.nextState()).setup!.rounds[0]!.questions[0]!.image).toBe(key);
    expect(JSON.stringify(await tv.nextState())).not.toContain(key);
    expect(JSON.stringify(await phone.nextState())).not.toContain(key);

    // The file itself is served by key, with the right type.
    const img = await call(imageUrl(code, key, "tv"));
    expect(img.status).toBe(200);
    expect(img.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);
    expect((await call(imageUrl(code, key, "thumb"))).headers.get("Content-Type")).toBe("image/webp");
    expect((await call(imageUrl(code, "A".repeat(22), "tv"))).status).toBe(404);

    admin.send({ type: "round.open", roundId });
    const tvState = await tv.nextState();
    expect(tvState.current!.pictures).toEqual([
      { questionId: q1, number: 1, image: key },
      { questionId: expect.any(Number), number: 2, image: null },
    ]);
    const phoneState = await phone.nextState();
    expect(phoneState.rounds![0]!.questions[0]!.image).toBe(key);
    expect(phoneState.current!.pictures).toBeUndefined();
  });

  it("replaces a picture under a new key and deletes it", async () => {
    const { code, admin, q1, adminToken } = await setup();
    const first = ((await (await upload(code, q1, form(JPEG, WEBP), adminToken)).json()) as { key: string }).key;
    const second = ((await (await upload(code, q1, form(JPEG, WEBP), adminToken)).json()) as { key: string }).key;
    expect(second).not.toBe(first);
    expect((await call(imageUrl(code, first, "tv"))).status).toBe(404);
    await admin.nextState();
    expect((await admin.nextState()).setup!.rounds[0]!.questions[0]!.image).toBe(second);

    const del = await call(`/api/quizzes/${code}/questions/${q1}/image`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(del.status).toBe(200);
    expect((await admin.nextState()).setup!.rounds[0]!.questions[0]!.image).toBeUndefined();
    expect((await call(imageUrl(code, second, "tv"))).status).toBe(404);
  });

  it("deletes the picture with its question", async () => {
    const { code, admin, q2, adminToken } = await setup();
    const { key } = (await (await upload(code, q2, form(JPEG, WEBP), adminToken)).json()) as { key: string };
    await admin.nextState();
    admin.send({ type: "question.delete", questionId: q2 });
    await admin.nextState();
    expect((await call(imageUrl(code, key, "tv"))).status).toBe(404);
  });
});

describe("pictures on the TV", () => {
  it("lets the quiz master change layout and step through pictures, wrapping round", async () => {
    const { admin, tv, roundId } = await setup();
    admin.send({ type: "round.open", roundId });
    let s = await tv.nextState();
    expect(s.current).toMatchObject({ tvLayout: "grid", tvPicture: 0 });

    admin.send({ type: "round.update", roundId, tvLayout: "single" });
    expect((await tv.nextState()).current!.tvLayout).toBe("single");
    admin.send({ type: "tv.picture", index: 1 });
    expect((await tv.nextState()).current!.tvPicture).toBe(1);
    admin.send({ type: "tv.picture", index: 2 });
    expect((await tv.nextState()).current!.tvPicture).toBe(0);
    admin.send({ type: "tv.picture", index: -1 });
    s = await tv.nextState();
    expect(s.current!.tvPicture).toBe(1);

    // Relative steps apply to wherever the TV is now, so quick presses all count.
    admin.send({ type: "tv.picture", step: 1 });
    admin.send({ type: "tv.picture", step: 1 });
    await tv.nextState();
    expect((await tv.nextState()).current!.tvPicture).toBe(1);
    admin.send({ type: "tv.picture", step: 5 });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });

    // Reopening the same round keeps the place.
    admin.send({ type: "round.lock", roundId });
    await tv.nextState();
    admin.send({ type: "round.open", roundId });
    expect((await tv.nextState()).current!.tvPicture).toBe(1);
  });

  it("refuses picture steps when no picture round is up, and from the TV", async () => {
    const { admin, tv } = await setup();
    admin.send({ type: "tv.picture", index: 1 });
    expect(await admin.nextOf("error")).toMatchObject({ code: "rejected" });
    tv.send({ type: "tv.picture", index: 1 });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
  });
});

describe("answer pictures (e.g. the wine in a tasting round)", () => {
  async function uploadAnswer(code: string, questionId: number, token?: string) {
    return call(`/api/quizzes/${code}/questions/${questionId}/answer-image`, {
      method: "PUT",
      body: form(JPEG, WEBP),
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  }

  it("works on standard rounds and needs an admin login", async () => {
    const { code, admin, stdQuestion, adminToken } = await setup();
    expect((await uploadAnswer(code, stdQuestion)).status).toBe(401);
    const res = await uploadAnswer(code, stdQuestion, adminToken);
    expect(res.status).toBe(201);
    const { key } = (await res.json()) as { key: string };
    const s = await admin.nextState();
    const q = s.setup!.rounds[1]!.questions[0]!;
    expect(q.answerImage).toBe(key);
    expect(q.image).toBeUndefined();

    const del = await call(`/api/quizzes/${code}/questions/${stdQuestion}/answer-image`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(del.status).toBe(200);
    expect((await admin.nextState()).setup!.rounds[1]!.questions[0]!.answerImage).toBeUndefined();
    expect((await call(imageUrl(code, key, "tv"))).status).toBe(404);
  });

  it("reaches the TV only with the correct answer, and never the phones", async () => {
    const { code, admin, phone, tv, roundId, q1, stdQuestion, adminToken } = await setup();
    const picKey = ((await (await upload(code, q1, form(JPEG, WEBP), adminToken)).json()) as { key: string }).key;
    const key = ((await (await uploadAnswer(code, stdQuestion, adminToken)).json()) as { key: string }).key;
    const stdRound = (await admin.nextState()).setup!.rounds[1]!.id;
    await Promise.all([admin.drain(), tv.drain(), phone.drain()]);

    const seen: string[] = [];
    const step = async (msg: unknown) => {
      admin.send(msg);
      const [, t, p] = await Promise.all([admin.nextState(), tv.nextState(), phone.nextState()]);
      seen.push(JSON.stringify(p));
      return t;
    };
    for (const m of [
      { type: "round.open", roundId },
      { type: "round.open", roundId: stdRound },
      { type: "question.show", questionId: stdQuestion, shown: true },
      { type: "round.lockAll" },
      { type: "answers.start" },
    ]) {
      expect(JSON.stringify(await step(m))).not.toContain(key);
    }
    // Picture round first: its question picture, no answer picture.
    let t = await step({ type: "answers.goto", questionId: q1 });
    expect(t.answersView!.question.image).toBe(picKey);
    expect(t.answersView!.question.answerImage).toBeUndefined();

    t = await step({ type: "answers.goto", questionId: stdQuestion });
    expect(t.answersView!.question.id).toBe(stdQuestion);
    expect(JSON.stringify(t)).not.toContain(key);

    // "Show the answer" on its own brings the picture with it…
    t = await step({ type: "answers.showCorrect", show: true });
    expect(t.answersView!.question.answerImage).toBe(key);
    t = await step({ type: "answers.showCorrect", show: false });
    expect(t.answersView!.question.answerImage).toBeUndefined();
    // …and so does revealing the answers.
    t = await step({ type: "answers.reveal" });
    expect(t.answersView!.question.answerImage).toBe(key);
    expect((await call(imageUrl(code, key, "tv"))).status).toBe(200);

    for (const p of seen) expect(p).not.toContain(key);
  });

  it("goes with its question", async () => {
    const { code, admin, q2, adminToken } = await setup();
    const { key } = (await (await uploadAnswer(code, q2, adminToken)).json()) as { key: string };
    await admin.nextState();
    admin.send({ type: "question.delete", questionId: q2 });
    await admin.nextState();
    expect((await call(imageUrl(code, key, "tv"))).status).toBe(404);
  });
});
