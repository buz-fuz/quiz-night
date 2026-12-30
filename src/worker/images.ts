// Pictures, stored as blobs in the quiz's own SQLite database. Two kinds:
// - question pictures (picture rounds): the key goes to the TV and phones once the round is opened;
// - answer pictures (any round, e.g. the bottle in a wine tasting): the key goes to the TV only once
//   that question's correct answer is on screen, and never to the phones.
// Each picture has a random key and is fetched by key.

import { IMAGE, IMAGE_KEY_PATTERN, type ImageVariant } from "../shared/protocol";

export interface ImageUpload {
  mime: string;
  bytes: ArrayBuffer;
  width: number;
  height: number;
}

/** Which picture of a question: the one asked about, or the one shown with the answer. */
export type ImageSlot = "question" | "answer";
const TABLE: Record<ImageSlot, string> = { question: "image", answer: "answer_image" };

export type ImageResult = { ok: true; key: string } | { ok: false; error: string };

export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Checks the file really is the image type it claims to be. */
export function sniff(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function check(img: ImageUpload, maxBytes: number, maxPx: number, label: string): string | null {
  const bytes = new Uint8Array(img.bytes);
  if (bytes.byteLength === 0) return `The ${label} is empty`;
  if (bytes.byteLength > maxBytes) return `The ${label} is too large (${Math.round(bytes.byteLength / 1000)} KB)`;
  const type = sniff(bytes);
  if (!type || !IMAGE.types.includes(type)) return "Pictures must be JPEG, PNG or WebP";
  img.mime = type;
  const ok = (n: number) => Number.isInteger(n) && n > 0 && n <= maxPx;
  if (!ok(img.width) || !ok(img.height)) return `The ${label} has bad dimensions`;
  return null;
}

export function putImage(
  sql: SqlStorage,
  questionId: unknown,
  tv: ImageUpload,
  thumb: ImageUpload,
  now = Date.now(),
  slot: ImageSlot = "question",
): ImageResult {
  if (typeof questionId !== "number") return { ok: false, error: "Bad question" };
  const q = sql
    .exec<{ type: string }>("SELECT r.type FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ?", questionId)
    .toArray()[0];
  if (!q) return { ok: false, error: "That question no longer exists" };
  if (slot === "question" && q.type !== "picture") return { ok: false, error: "Pictures can only be added to picture rounds" };
  const err = check(tv, IMAGE.tvMaxBytes, IMAGE.tvMaxPx, "picture") ?? check(thumb, IMAGE.thumbMaxBytes, IMAGE.thumbMaxPx, "thumbnail");
  if (err) return { ok: false, error: err };
  const key = newKey();
  const table = TABLE[slot];
  sql.exec(`DELETE FROM ${table} WHERE question_id = ?`, questionId);
  for (const [variant, img] of [["tv", tv], ["thumb", thumb]] as const) {
    sql.exec(
      `INSERT INTO ${table} (question_id, variant, mime, bytes, width, height, key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      questionId,
      variant,
      img.mime,
      img.bytes,
      img.width,
      img.height,
      key,
      now,
    );
  }
  return { ok: true, key };
}

export function deleteImage(sql: SqlStorage, questionId: unknown, slot: ImageSlot = "question"): string | null {
  if (typeof questionId !== "number") return "Bad question";
  sql.exec(`DELETE FROM ${TABLE[slot]} WHERE question_id = ?`, questionId);
  return null;
}

export function getImage(sql: SqlStorage, key: string, variant: ImageVariant): { mime: string; bytes: ArrayBuffer } | null {
  if (!IMAGE_KEY_PATTERN.test(key) || (variant !== "tv" && variant !== "thumb")) return null;
  for (const table of Object.values(TABLE)) {
    const row = sql
      .exec<{ mime: string; bytes: ArrayBuffer }>(`SELECT mime, bytes FROM ${table} WHERE key = ? AND variant = ?`, key, variant)
      .toArray()[0];
    if (row) return { mime: row.mime, bytes: row.bytes };
  }
  return null;
}

/** Picture key per question id (one query for the whole quiz). */
export function imageKeys(sql: SqlStorage, slot: ImageSlot = "question"): Map<number, string> {
  const rows = sql
    .exec<{ question_id: number; key: string }>(`SELECT question_id, key FROM ${TABLE[slot]} WHERE variant = 'tv'`)
    .toArray();
  return new Map(rows.map((r) => [r.question_id, r.key]));
}

/** One question's answer picture key, if it has one. */
export function answerImageKey(sql: SqlStorage, questionId: number): string | undefined {
  return sql
    .exec<{ key: string }>("SELECT key FROM answer_image WHERE question_id = ? AND variant = 'tv'", questionId)
    .toArray()[0]?.key;
}
