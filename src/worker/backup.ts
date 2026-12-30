// Backing a quiz up to a file on the quiz master's computer, and restoring it as a new quiz.
//
// The file is JSON. It holds the setup (the same columns a duplicate copies, see duplicate.ts), every
// picture, and a record of the night so far (teams, answers, marks, scores). Restoring brings back
// the setup and pictures only, into a new quiz with its own code and keys: teams, answers and scores
// stay in the file as a record. Keys, tokens and rejoin codes are never written to the file.
//
// The download is streamed a picture at a time, so a quiz with many pictures never sits in memory
// whole. To restore, the browser sends the setup without pictures (POST /api/quizzes/restore), then
// uploads each picture through the ordinary picture upload, which checks it like any other upload.

import { isMotionId, isThemeId } from "../shared/themes";
import { isValidMaxMarks, LIMITS } from "../shared/protocol";
import { COLUMNS, type PictureRef, type PictureVariant, type SetupCopy } from "./duplicate";
import { standings } from "./scoring";

export const BACKUP_FORMAT = "quiz-night-backup";
export const BACKUP_VERSION = 1;
/** Largest restore request (the setup without pictures); a full quiz of text is well under this. */
export const RESTORE_MAX_BYTES = 2_000_000;

type Value = SqlStorageValue;
type Check = (v: unknown) => boolean;

const str = (max: number): Check => (v) => typeof v === "string" && v.length <= max;
const flag: Check = (v) => v === 0 || v === 1;
const oneOf = (...xs: string[]): Check => (v) => typeof v === "string" && xs.includes(v);
const int = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const nullable = (c: Check): Check => (v) => v === null || c(v);

/**
 * How each setup column in a backup is checked before it is restored. Typed against COLUMNS, so a
 * new setup column that a duplicate copies can't be added without saying how to check it here.
 */
const CHECKS: {
  quiz: Record<(typeof COLUMNS.quiz.copy)[number], Check>;
  round: Record<(typeof COLUMNS.round.copy)[number], Check>;
  question: Record<(typeof COLUMNS.question.copy)[number], Check>;
} = {
  quiz: {
    theme: isThemeId,
    motion: isMotionId,
    mascot: flag,
    tiebreak_text: str(LIMITS.questionText),
    tiebreak_answer: nullable((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= LIMITS.maxTiebreakNumber),
  },
  round: {
    number: int(1, 1000),
    title: str(LIMITS.roundTitle),
    type: oneOf("standard", "picture"),
    wine: flag,
    tv_layout: oneOf("grid", "single", "cycle"),
    keep_on_tv: flag,
    scenario: nullable(str(LIMITS.scenario)),
  },
  question: {
    number: int(1, 1000),
    text: str(LIMITS.questionText),
    expected_answer: str(LIMITS.expectedAnswer),
    max_marks: isValidMaxMarks,
  },
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function row(v: unknown, checks: Record<string, Check>, label: string): Record<string, Value> | string {
  if (!isObject(v)) return `${label} is missing`;
  const out: Record<string, Value> = {};
  for (const [col, ok] of Object.entries(checks)) {
    if (!ok(v[col])) return `${label} has a bad ${col.replace(/_/g, " ")}`;
    out[col] = v[col] as Value;
  }
  return out;
}

/**
 * Checks a backup file's setup (sent without its pictures) and returns it ready for writeSetup, or
 * an error to show the quiz master. Anything not in the setup columns is ignored.
 */
export function parseRestore(body: unknown): { title: string; setup: SetupCopy } | string {
  if (!isObject(body) || body.format !== BACKUP_FORMAT) return "That isn't a quiz backup file";
  if (typeof body.version !== "number" || body.version > BACKUP_VERSION) {
    return "That backup was made by a newer version of the app";
  }
  const title = isObject(body.quiz) && typeof body.quiz.title === "string" ? body.quiz.title.replace(/\s+/g, " ").trim() : "";
  const s = body.setup;
  if (!isObject(s) || !Array.isArray(s.rounds)) return "The backup has no quiz setup in it";
  const quiz = row(s.quiz, CHECKS.quiz, "The quiz");
  if (typeof quiz === "string") return quiz;
  if (s.rounds.length > LIMITS.maxRounds) return `A quiz can have at most ${LIMITS.maxRounds} rounds`;
  const rounds: SetupCopy["rounds"] = [];
  const numbers = new Set<number>();
  for (const [i, r] of s.rounds.entries()) {
    if (!isObject(r) || !Array.isArray(r.questions)) return `Round ${i + 1} is missing`;
    const fields = row(r.fields, CHECKS.round, `Round ${i + 1}`);
    if (typeof fields === "string") return fields;
    if (numbers.has(fields.number as number)) return `Round ${fields.number} is in the backup twice`;
    numbers.add(fields.number as number);
    if ((fields.wine === 1 || fields.scenario !== null) && fields.type !== "standard") return `Round ${fields.number} has a bad type`;
    if (r.questions.length > LIMITS.maxQuestionsPerRound) {
      return `A round can have at most ${LIMITS.maxQuestionsPerRound} questions`;
    }
    const questions: Record<string, Value>[] = [];
    const qNumbers = new Set<number>();
    for (const [j, q] of r.questions.entries()) {
      const x = row(q, CHECKS.question, `Round ${fields.number}, question ${j + 1}`);
      if (typeof x === "string") return x;
      if (qNumbers.has(x.number as number)) return `Round ${fields.number}, question ${x.number} is in the backup twice`;
      qNumbers.add(x.number as number);
      questions.push(x);
    }
    rounds.push({ fields, questions });
  }
  return { title, setup: { quiz, rounds, pictures: [] } };
}

// ---- the download ----

/** The night so far, by team name, as a record in the file. Never restored. */
export function readResults(sql: SqlStorage) {
  const teams = sql.exec<{ id: string; name: string; emoji: string }>("SELECT id, name, emoji FROM team ORDER BY created_at").toArray();
  const name = new Map(teams.map((t) => [t.id, t.name]));
  const answers = sql
    .exec<{ team_id: string; round: number; question: number; text: string; marks: number | null; hidden: number }>(
      `SELECT a.team_id, r.number AS round, q.number AS question, a.text, a.marks_awarded AS marks, a.hidden_on_tv AS hidden
       FROM answer a JOIN question q ON q.id = a.question_id JOIN round r ON r.id = q.round_id
       ORDER BY r.number, q.number, a.team_id`,
    )
    .toArray();
  const deductions = sql
    .exec<{ team_id: string; round: number | null; question: number | null; points: number; reason: string }>(
      `SELECT d.team_id, r.number AS round, q.number AS question, d.points, d.reason
       FROM deduction d LEFT JOIN question q ON q.id = d.question_id LEFT JOIN round r ON r.id = q.round_id ORDER BY d.id`,
    )
    .toArray();
  const adjustments = sql
    .exec<{ team_id: string; points: number; reason: string }>("SELECT team_id, points, reason FROM adjustment ORDER BY id")
    .toArray();
  const tiebreak = sql.exec<{ team_id: string; guess: number | null }>("SELECT team_id, guess FROM tiebreak_entry").toArray();
  const roundNumber = new Map(
    sql.exec<{ id: number; number: number }>("SELECT id, number FROM round").toArray().map((r) => [r.id, r.number]),
  );
  return {
    teams: teams.map((t) => ({ name: t.name, emoji: t.emoji })),
    answers: answers.map(({ team_id, hidden, ...a }) => ({ team: name.get(team_id) ?? "", ...a, hiddenOnTv: hidden === 1 })),
    deductions: deductions.map(({ team_id, ...d }) => ({ team: name.get(team_id) ?? "", ...d })),
    adjustments: adjustments.map(({ team_id, ...a }) => ({ team: name.get(team_id) ?? "", ...a })),
    tiebreak: tiebreak.map((t) => ({ team: name.get(t.team_id) ?? "", guess: t.guess })),
    standings: standings(sql).map((s) => ({
      position: s.position,
      joint: s.joint,
      team: s.name,
      byRound: Object.fromEntries(Object.entries(s.byRound).map(([id, pts]) => [roundNumber.get(Number(id)) ?? id, pts])),
      marks: s.marks,
      docked: s.docked,
      adjusted: s.adjusted,
      total: s.total,
    })),
  };
}

export type Results = ReturnType<typeof readResults>;

function base64(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The file's opening, everything but the pictures: the pictures follow, one at a time. */
export function backupHead(quiz: { code: string; title: string }, setup: SetupCopy, results: Results, now = new Date()): string {
  const head = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    savedAt: now.toISOString(),
    note: "Quiz backup. Restore it on the quiz master page (Restore from a backup file). Restoring brings back the questions, answers, pictures and settings as a new quiz; teams, answers and scores are kept here as a record only.",
    quiz: { code: quiz.code, title: quiz.title },
    setup: { quiz: setup.quiz, rounds: setup.rounds },
    results,
  };
  const s = JSON.stringify(head, null, 1);
  return `${s.slice(0, -2)},\n "pictures": [`;
}

export function backupPicture(ref: PictureRef, variants: PictureVariant[], first: boolean): string {
  const pic = {
    ...ref,
    variants: variants.map((v) => ({ variant: v.variant, mime: v.mime, width: v.width, height: v.height, data: base64(v.bytes) })),
  };
  return `${first ? "\n" : ",\n"}  ${JSON.stringify(pic)}`;
}

export const BACKUP_TAIL = "\n ]\n}\n";
