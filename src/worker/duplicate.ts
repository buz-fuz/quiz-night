// Copying a quiz's setup into a new quiz, e.g. to have a test run before the real night. Only the
// setup goes across (rounds, questions, answers, pictures, tie-breaker, look); the copy starts with
// no teams, answers or scores, and has its own code, keys and picture keys.

import type { ImageSlot } from "./images";

/**
 * Every column of the tables copied, sorted into what a copy carries over (the setup) and what it
 * leaves behind (the night's running state, keys and ids). A column missing from here makes the
 * duplicate test fail, so a new setting can't be silently left out of copies.
 */
export const COLUMNS = {
  quiz: {
    copy: ["theme", "motion", "mascot", "tiebreak_text", "tiebreak_answer"],
    skip: [
      "id", "code", "title", "phase", "current_round_id", "current_question_id", "created_at", "tv_picture",
      "show_correct", "tv_scoreboard", "scoreboard_round_id", "final_revealed", "divider_round_id", "join_key",
      "tv_key", "joining_open", "tv_qr", "tiebreak_status", "tv_explainer",
    ],
  },
  round: {
<<<<<<< HEAD
    copy: ["number", "title", "type", "wine", "tv_layout", "keep_on_tv", "scenario"],
=======
    copy: ["number", "title", "type", "wine", "tv_layout", "keep_on_tv"],
>>>>>>> origin/main
    skip: ["id", "status", "opened_at"],
  },
  question: {
    copy: ["number", "text", "expected_answer", "max_marks"],
    skip: ["id", "round_id", "revealed_at", "shown_at"],
  },
} as const;

type Row = Record<string, SqlStorageValue>;

export interface SetupCopy {
  quiz: Row;
  rounds: { fields: Row; questions: Row[] }[];
  /** Pictures to copy one at a time afterwards (they can be large), by round and question number. */
  pictures: PictureRef[];
}

export interface PictureRef {
  round: number;
  question: number;
  slot: ImageSlot;
}

export interface PictureVariant {
  variant: "tv" | "thumb";
  mime: string;
  bytes: ArrayBuffer;
  width: number;
  height: number;
}

const TABLE: Record<ImageSlot, string> = { question: "image", answer: "answer_image" };

const list = (cols: readonly string[]) => cols.join(", ");

export function readSetup(sql: SqlStorage): SetupCopy | null {
  const quiz = sql.exec<Row>(`SELECT ${list(COLUMNS.quiz.copy)} FROM quiz WHERE id = 1`).toArray()[0];
  if (!quiz) return null;
  const rounds = sql.exec<Row>(`SELECT id, ${list(COLUMNS.round.copy)} FROM round ORDER BY number`).toArray();
  const questions = sql
    .exec<Row>(`SELECT round_id, ${list(COLUMNS.question.copy)} FROM question ORDER BY round_id, number`)
    .toArray();
  const pictures: PictureRef[] = [];
  for (const slot of ["question", "answer"] as const) {
    const rows = sql
      .exec<{ round: number; question: number }>(
        `SELECT DISTINCT r.number AS round, q.number AS question FROM ${TABLE[slot]} i
           JOIN question q ON q.id = i.question_id JOIN round r ON r.id = q.round_id
           ORDER BY r.number, q.number`,
      )
      .toArray();
    for (const r of rows) pictures.push({ round: r.round, question: r.question, slot });
  }
  return {
    quiz: { ...quiz },
    rounds: rounds.map(({ id, ...fields }) => ({
      fields,
      questions: questions.filter((x) => x.round_id === id).map(({ round_id: _, ...x }) => x),
    })),
    pictures,
  };
}

function pick(row: Row, cols: readonly string[]): SqlStorageValue[] {
  return cols.map((c) => row[c] ?? null);
}

/** Writes a copied setup into a quiz that has just been created (still empty). */
export function writeSetup(sql: SqlStorage, copy: SetupCopy): string | null {
  const existing = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM round").one().n;
  if (existing > 0) return "This quiz already has rounds";
  const q = COLUMNS.quiz.copy;
  sql.exec(`UPDATE quiz SET ${q.map((c) => `${c} = ?`).join(", ")} WHERE id = 1`, ...pick(copy.quiz, q));
  const rc = COLUMNS.round.copy;
  const qc = COLUMNS.question.copy;
  for (const r of copy.rounds) {
    const roundId = sql
      .exec<{ id: number }>(
        `INSERT INTO round (${list(rc)}) VALUES (${rc.map(() => "?").join(", ")}) RETURNING id`,
        ...pick(r.fields, rc),
      )
      .one().id;
    for (const x of r.questions) {
      sql.exec(
        `INSERT INTO question (round_id, ${list(qc)}) VALUES (?, ${qc.map(() => "?").join(", ")})`,
        roundId,
        ...pick(x, qc),
      );
    }
  }
  return null;
}

/** For tests: the columns each copied table actually has. */
export function tableColumns(sql: SqlStorage, table: keyof typeof COLUMNS): string[] {
  return sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).toArray().map((r) => r.name);
}

function questionId(sql: SqlStorage, ref: PictureRef): number | undefined {
  return sql
    .exec<{ id: number }>(
      "SELECT q.id FROM question q JOIN round r ON r.id = q.round_id WHERE r.number = ? AND q.number = ?",
      ref.round,
      ref.question,
    )
    .toArray()[0]?.id;
}

export function readPicture(sql: SqlStorage, ref: PictureRef): PictureVariant[] {
  const id = questionId(sql, ref);
  if (id === undefined) return [];
  return sql
    .exec<{ variant: "tv" | "thumb"; mime: string; bytes: ArrayBuffer; width: number; height: number }>(
      `SELECT variant, mime, bytes, width, height FROM ${TABLE[ref.slot]} WHERE question_id = ?`,
      id,
    )
    .toArray()
    .map((r) => ({ variant: r.variant, mime: r.mime, bytes: r.bytes, width: r.width, height: r.height }));
}

/** Stores a copied picture under a fresh key, so the copy's pictures are its own. */
export function writePicture(sql: SqlStorage, ref: PictureRef, variants: PictureVariant[], key: string, now = Date.now()): void {
  const id = questionId(sql, ref);
  if (id === undefined) return;
  const table = TABLE[ref.slot];
  sql.exec(`DELETE FROM ${table} WHERE question_id = ?`, id);
  for (const v of variants) {
    sql.exec(
      `INSERT INTO ${table} (question_id, variant, mime, bytes, width, height, key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      v.variant,
      v.mime,
      v.bytes,
      v.width,
      v.height,
      key,
      now,
    );
  }
}
