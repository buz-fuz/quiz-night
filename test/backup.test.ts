import { describe, expect, it } from "vitest";
import { call, createQuiz, joinTeam, login, openSocket, post, quizKeys } from "./helpers";

async function admin(code: string) {
  const ws = await openSocket(code, `role=admin&token=${encodeURIComponent(await login())}`);
  return { ws, state: await ws.nextState() };
}

const JPEG_TV = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 7, 7, 7]);
const JPEG_THUMB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function form(tv: Uint8Array, thumb: Uint8Array, tvSize: [number, number] = [1600, 1200]) {
  const f = new FormData();
  f.set("tv", new File([tv], "tv"));
  f.set("tvWidth", String(tvSize[0]));
  f.set("tvHeight", String(tvSize[1]));
  f.set("thumb", new File([thumb], "thumb"));
  f.set("thumbWidth", "320");
  f.set("thumbHeight", "240");
  return f;
}

function upload(code: string, questionId: number, kind: "image" | "answer-image", body: FormData, token: string) {
  return call(`/api/quizzes/${code}/questions/${questionId}/${kind}`, { method: "PUT", body, headers: { Authorization: `Bearer ${token}` } });
}

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

interface BackupFile {
  format: string;
  version: number;
  quiz: { code: string; title: string };
  setup: unknown;
  results: { teams: { name: string }[]; standings: { team: string; total: number }[] };
  pictures: {
    round: number;
    question: number;
    slot: "question" | "answer";
    variants: { variant: "tv" | "thumb"; mime: string; width: number; height: number; data: string }[];
  }[];
}

/** Restores a backup the way the quiz master page does: the setup, then each picture through the upload. */
async function restore(file: BackupFile, token: string) {
  const { pictures, results: _r, ...rest } = file;
  const res = await post("/api/quizzes/restore", rest, token);
  expect(res.status).toBe(201);
  const r = (await res.json()) as { quiz: { code: string; title: string }; questions: { round: number; question: number; id: number }[] };
  for (const p of pictures) {
    const id = r.questions.find((x) => x.round === p.round && x.question === p.question)!.id;
    const tv = p.variants.find((v) => v.variant === "tv")!;
    const thumb = p.variants.find((v) => v.variant === "thumb")!;
    const up = await upload(r.quiz.code, id, p.slot === "answer" ? "answer-image" : "image", form(fromBase64(tv.data), fromBase64(thumb.data), [tv.width, tv.height]), token);
    expect(up.status).toBe(201);
  }
  return r.quiz;
}

async function bytes(code: string, key: string, variant: "tv" | "thumb") {
  const res = await call(`/api/quizzes/${code}/images/${key}/${variant}`);
  expect(res.status).toBe(200);
  return { mime: res.headers.get("Content-Type"), bytes: new Uint8Array(await res.arrayBuffer()) };
}

describe("quiz backups", () => {
  it("need an admin login, for downloading and restoring", async () => {
    const code = await createQuiz();
    expect((await call(`/api/quizzes/${code}/backup`)).status).toBe(401);
    expect((await post("/api/quizzes/restore", { format: "quiz-night-backup" })).status).toBe(401);
    expect((await call(`/api/quizzes/ZZZZ/backup`, { headers: { Authorization: `Bearer ${await login()}` } })).status).toBe(404);
  });

  it("round trip: backs up a quiz with pictures and teams, restores it as a new quiz, and the setup and pictures match", async () => {
    const token = await login();
    const code = await createQuiz("NYE Quiz");
    const { ws } = await admin(code);
    ws.send({ type: "round.add", roundType: "standard", title: "General" });
    ws.send({ type: "round.add", roundType: "picture", title: "Faces" });
    ws.send({ type: "round.add", roundType: "wine", title: "Wine" });
    ws.send({ type: "round.add", roundType: "scenario", title: "Champagne", scenario: "A tower of coupes.\n\nThen a toast." });
    await ws.drain(200);
    const [gen, pic, wine] = (await admin(code)).state.setup!.rounds;
    ws.send({ type: "question.update", questionId: gen!.questions[0]!.id, text: "Capital of France?", expectedAnswer: "Paris", maxMarks: 1.5 });
    ws.send({ type: "round.update", roundId: pic!.id, keepOnTv: true });
    ws.send({ type: "question.update", questionId: wine!.questions[0]!.id, expectedAnswer: "Red | Merlot | France | 2019 | Bordeaux", maxMarks: 4 });
    ws.send({ type: "tiebreak.update", text: "How many bubbles?", answer: 42 });
    ws.send({ type: "quiz.theme", theme: "nye" });
    await ws.drain(200);
    expect((await upload(code, pic!.questions[0]!.id, "image", form(JPEG_TV, JPEG_THUMB), token)).status).toBe(201);
    expect((await upload(code, wine!.questions[0]!.id, "answer-image", form(PNG, JPEG_THUMB, [900, 1600]), token)).status).toBe(201);
    const { token: teamToken } = (await (await joinTeam(code, "Bubbles")).json()) as { token: string };
    const original = (await admin(code)).state;
    const keys = await quizKeys(code);

    const res = await call(`/api/quizzes/${code}/backup`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    const text = await res.text();
    // Secrets stay out of the file.
    for (const secret of [keys.joinKey, keys.tvKey, teamToken, token]) expect(text).not.toContain(secret);
    const file = JSON.parse(text) as BackupFile;
    expect(file).toMatchObject({ format: "quiz-night-backup", version: 1, quiz: { code, title: "NYE Quiz" } });
    expect(file.results.teams).toEqual([{ name: "Bubbles", emoji: expect.any(String) }]);
    expect(file.results.standings).toEqual([expect.objectContaining({ team: "Bubbles", total: 0 })]);
    expect(file.pictures).toHaveLength(2);

    const restored = await restore(file, token);
    expect(restored.code).not.toBe(code);
    expect(restored.title).toBe("NYE Quiz (restored)");

    const copy = (await admin(restored.code)).state;
    expect(copy.teams).toEqual([]);
    expect(copy.quiz.phase).toBe("setup");
    expect(copy.quiz.theme).toBe("nye");
    expect(copy.tiebreakSetup).toMatchObject({ text: "How many bubbles?", answer: 42, status: "none" });
    const strip = (r: typeof original.setup) =>
      r!.rounds.map((x) => ({
        number: x.number, title: x.title, type: x.type, tvLayout: x.tvLayout, keepOnTv: x.keepOnTv, scenario: x.scenario,
        questions: x.questions.map((q) => ({ number: q.number, text: q.text, expectedAnswer: q.expectedAnswer, maxMarks: q.maxMarks, pic: !!q.image, ans: !!q.answerImage })),
      }));
    expect(strip(copy.setup)).toEqual(strip(original.setup));
    expect(strip(copy.setup).map((r) => r.type)).toEqual(["standard", "picture", "wine", "scenario"]);

    // The pictures come back byte for byte, under new keys.
    const pairs = [
      [original.setup!.rounds[1]!.questions[0]!.image!, copy.setup!.rounds[1]!.questions[0]!.image!],
      [original.setup!.rounds[2]!.questions[0]!.answerImage!, copy.setup!.rounds[2]!.questions[0]!.answerImage!],
    ];
    for (const [a, b] of pairs) {
      expect(b).not.toBe(a);
      for (const v of ["tv", "thumb"] as const) expect(await bytes(restored.code, b!, v)).toEqual(await bytes(code, a!, v));
    }
    expect((await quizKeys(restored.code)).joinKey).not.toBe(keys.joinKey);

    // A backup of the restored quiz has the same setup as the first.
    const again = (await (await call(`/api/quizzes/${restored.code}/backup`, { headers: { Authorization: `Bearer ${token}` } })).json()) as BackupFile;
    expect(again.setup).toEqual(file.setup);
    expect(again.pictures.map(({ variants, ...p }) => ({ ...p, n: variants.length }))).toEqual(file.pictures.map(({ variants, ...p }) => ({ ...p, n: variants.length })));

    // The original is untouched.
    expect((await admin(code)).state.teams).toHaveLength(1);
  });

  it("refuses files that aren't backups, or have bad values in them", async () => {
    const token = await login();
    const code = await createQuiz("Source");
    const { ws } = await admin(code);
    ws.send({ type: "round.add", roundType: "standard", title: "One" });
    await ws.drain(200);
    const file = (await (await call(`/api/quizzes/${code}/backup`, { headers: { Authorization: `Bearer ${token}` } })).json()) as BackupFile & {
      setup: { quiz: Record<string, unknown>; rounds: { fields: Record<string, unknown>; questions: Record<string, unknown>[] }[] };
    };
    const bad = async (body: unknown) => {
      const res = await post("/api/quizzes/restore", body, token);
      expect(res.status).toBe(400);
      return ((await res.json()) as { error: { message: string } }).error.message;
    };
    const tweak = (f: (x: typeof file) => void) => {
      const x = structuredClone(file);
      f(x);
      return x;
    };
    expect(await bad({ hello: 1 })).toMatch(/isn't a quiz backup/);
    expect(await bad(tweak((x) => (x.version = 99)))).toMatch(/newer version/);
    expect(await bad(tweak((x) => (x.setup.quiz.theme = "<script>")))).toMatch(/bad theme/);
    expect(await bad(tweak((x) => (x.setup.rounds[0]!.fields.type = "wine")))).toMatch(/bad type/);
    expect(await bad(tweak((x) => (x.setup.rounds[0]!.questions[0]!.max_marks = 0.3)))).toMatch(/bad max marks/);
    expect(await bad(tweak((x) => (x.setup.rounds[0]!.questions[0]!.text = "x".repeat(501))))).toMatch(/bad text/);
    expect(await bad(tweak((x) => x.setup.rounds.push(structuredClone(x.setup.rounds[0]!))))).toMatch(/twice/);
    const big = await call("/api/quizzes/restore", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "x".repeat(2_000_001),
    });
    expect(big.status).toBe(413);

    // A picture that isn't one, or on a round that takes none, is refused by the ordinary upload.
    const restored = await restore(file, token);
    const qid = (await admin(restored.code)).state.setup!.rounds[0]!.questions[0]!.id;
    expect((await upload(restored.code, qid, "image", form(JPEG_TV, JPEG_THUMB), token)).status).toBe(400);
    expect((await upload(restored.code, qid, "answer-image", form(new TextEncoder().encode("<svg/>"), JPEG_THUMB), token)).status).toBe(400);
  });
});
