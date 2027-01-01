// Quiz setup: rounds and questions. Pure functions over the quiz's SQLite database.
// Each returns null on success or a user-facing error message.

import { isMotionId, isThemeId } from "../shared/themes";
import { imageKeys } from "./images";
import { roundTypeColumns, roundTypeSql } from "./schema";
import {
  cleanScenario,
  cleanText,
  isValidMaxMarks,
  LIMITS,
  type QuestionAdmin,
  type RoundAdmin,
  type RoundStatus,
  type RoundType,
  type TvLayout,
  WINE_DEFAULT_MARKS,
} from "../shared/protocol";

type Result = string | null;

const ROUND_TYPES: RoundType[] = ["standard", "picture", "wine", "scenario"];
const TV_LAYOUTS: TvLayout[] = ["grid", "single", "cycle"];

type RoundRow = {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  tv_layout: TvLayout;
  keep_on_tv?: number;
  opened_at?: number | null;
  scenario?: string | null;
};

export function loadRounds(sql: SqlStorage): RoundAdmin[] {
  const rounds = sql
    .exec<RoundRow>(
      `SELECT id, number, title, ${roundTypeSql()} AS type, status, tv_layout, keep_on_tv, opened_at, scenario FROM round ORDER BY number`,
    )
    .toArray();
  const questions = sql
    .exec<{ id: number; round_id: number; number: number; text: string; expected_answer: string; max_marks: number }>(
      "SELECT id, round_id, number, text, expected_answer, max_marks FROM question ORDER BY round_id, number",
    )
    .toArray();
  const keys = imageKeys(sql);
  const answerKeys = imageKeys(sql, "answer");
  const byRound = new Map<number, QuestionAdmin[]>();
  for (const q of questions) {
    const list = byRound.get(q.round_id) ?? [];
    const item: QuestionAdmin = { id: q.id, number: q.number, text: q.text, expectedAnswer: q.expected_answer, maxMarks: q.max_marks };
    const key = keys.get(q.id);
    if (key) item.image = key;
    const answerKey = answerKeys.get(q.id);
    if (answerKey) item.answerImage = answerKey;
    list.push(item);
    byRound.set(q.round_id, list);
  }
  return rounds.map((r) => ({
    id: r.id,
    number: r.number,
    title: r.title,
    type: r.type,
    status: r.status,
    tvLayout: r.tv_layout,
    keepOnTv: r.keep_on_tv === 1,
    openedAt: r.opened_at ?? null,
    ...(r.scenario != null ? { scenario: r.scenario } : {}),
    questions: byRound.get(r.id) ?? [],
  }));
}

function round(sql: SqlStorage, id: unknown): RoundRow | undefined {
  if (typeof id !== "number") return undefined;
  return sql
    .exec<RoundRow>(`SELECT id, number, title, ${roundTypeSql()} AS type, status, tv_layout FROM round WHERE id = ?`, id)
    .toArray()[0];
}

function question(sql: SqlStorage, id: unknown) {
  if (typeof id !== "number") return undefined;
  return sql
    .exec<{ id: number; round_id: number; number: number }>(
      "SELECT id, round_id, number FROM question WHERE id = ?",
      id,
    )
    .toArray()[0];
}

/** Numbers are UNIQUE, so shift through negatives to renumber without collisions. */
function closeRoundGap(sql: SqlStorage, after: number): void {
  sql.exec("UPDATE round SET number = -number WHERE number > ?", after);
  sql.exec("UPDATE round SET number = -number - 1 WHERE number < 0");
}

function closeQuestionGap(sql: SqlStorage, roundId: number, after: number): void {
  sql.exec("UPDATE question SET number = -number WHERE round_id = ? AND number > ?", roundId, after);
  sql.exec("UPDATE question SET number = -number - 1 WHERE round_id = ? AND number < 0", roundId);
}

/** Deletes a question and everything hanging off it (don't rely on FK cascades). */
function purgeQuestion(sql: SqlStorage, questionId: number): void {
  sql.exec("DELETE FROM image WHERE question_id = ?", questionId);
  sql.exec("DELETE FROM answer_image WHERE question_id = ?", questionId);
  sql.exec("DELETE FROM answer WHERE question_id = ?", questionId);
  sql.exec("UPDATE deduction SET question_id = NULL WHERE question_id = ?", questionId);
  sql.exec("DELETE FROM question WHERE id = ?", questionId);
}

export function updateQuizTitle(sql: SqlStorage, title: unknown): Result {
  const t = cleanText(title, LIMITS.quizTitle);
  if (!t) return "Give the quiz a title";
  sql.exec("UPDATE quiz SET title = ? WHERE id = 1", t);
  return null;
}

export function setTheme(sql: SqlStorage, theme: unknown): Result {
  if (!isThemeId(theme)) return "Unknown theme";
  sql.exec("UPDATE quiz SET theme = ? WHERE id = 1", theme);
  return null;
}

export function setMotion(sql: SqlStorage, motion: unknown): Result {
  if (!isMotionId(motion)) return "Unknown animation setting";
  sql.exec("UPDATE quiz SET motion = ? WHERE id = 1", motion);
  return null;
}

export function setMascot(sql: SqlStorage, on: unknown): Result {
  if (typeof on !== "boolean") return "Quiz host must be on or off";
  sql.exec("UPDATE quiz SET mascot = ? WHERE id = 1", on ? 1 : 0);
  return null;
}

/** A new blank question. In a wine round it's "Wine N", worth a mark per detail. */
function insertQuestion(sql: SqlStorage, roundId: number, number: number, type: RoundType): void {
  if (type === "wine") {
    sql.exec("INSERT INTO question (round_id, number, text, max_marks) VALUES (?, ?, ?, ?)", roundId, number, `Wine ${number}`, WINE_DEFAULT_MARKS);
  } else {
    sql.exec("INSERT INTO question (round_id, number) VALUES (?, ?)", roundId, number);
  }
}

export function addRound(sql: SqlStorage, type: unknown, title: unknown, scenario?: unknown): Result {
  if (!ROUND_TYPES.includes(type as RoundType)) return "Unknown round type";
  const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM round").one().n;
  if (count >= LIMITS.maxRounds) return `A quiz can have at most ${LIMITS.maxRounds} rounds`;
  const t = cleanText(title ?? "", LIMITS.roundTitle) ?? "";
  const s = scenario === undefined ? "" : cleanScenario(scenario);
  if (s === null) return "Bad scenario";
  sql.exec("INSERT INTO round (number, title) VALUES (?, ?)", count + 1, t);
  const id = sql.exec<{ id: number }>("SELECT last_insert_rowid() AS id").one().id;
  setRoundType(sql, id, type as RoundType, s);
  // Picture rounds stay on the TV for the rest of the quiz unless the quiz master unticks it.
  if (type === "picture") sql.exec("UPDATE round SET keep_on_tv = 1 WHERE id = ?", id);
  // Start every round with one empty question so there's something to fill in.
  insertQuestion(sql, id, 1, type as RoundType);
  return null;
}

/** A whole round in one go, from the admin's import box. All or nothing. */
export function importRound(sql: SqlStorage, type: unknown, title: unknown, questions: unknown, scenario?: unknown): Result {
  if (!ROUND_TYPES.includes(type as RoundType)) return "Unknown round type";
  if (!Array.isArray(questions) || questions.length === 0) return "A round needs at least one question";
  if (questions.length > LIMITS.maxQuestionsPerRound) return `A round can have at most ${LIMITS.maxQuestionsPerRound} questions`;
  const clean: { text: string; answer: string; marks: number }[] = [];
  for (const [i, q] of questions.entries()) {
    const { text, expectedAnswer, maxMarks } = (q ?? {}) as Record<string, unknown>;
    if (typeof text !== "string" || typeof expectedAnswer !== "string") return `Question ${i + 1}: bad text or answer`;
    if (!isValidMaxMarks(maxMarks)) return `Question ${i + 1}: marks must be ½ to ${LIMITS.maxMarks}, in steps of ½`;
    clean.push({
      text: text.trim().slice(0, LIMITS.questionText),
      answer: expectedAnswer.trim().slice(0, LIMITS.expectedAnswer),
      marks: maxMarks as number,
    });
  }
  const err = addRound(sql, type, title, scenario);
  if (err) return err;
  const id = sql.exec<{ id: number }>("SELECT id FROM round ORDER BY number DESC LIMIT 1").one().id;
  sql.exec("DELETE FROM question WHERE round_id = ?", id); // the starter question addRound makes
  clean.forEach((q, i) =>
    sql.exec(
      "INSERT INTO question (round_id, number, text, expected_answer, max_marks) VALUES (?, ?, ?, ?, ?)",
      id,
      i + 1,
      q.text,
      q.answer,
      q.marks,
    ),
  );
  return null;
}

export function updateRound(
  sql: SqlStorage,
  roundId: unknown,
  changes: { title?: unknown; roundType?: unknown; tvLayout?: unknown; keepOnTv?: unknown; scenario?: unknown },
): Result {
  const r = round(sql, roundId);
  if (!r) return "That round no longer exists";
  if (changes.title !== undefined) {
    const t = cleanText(changes.title, LIMITS.roundTitle);
    if (t === null) return "Bad round title";
    sql.exec("UPDATE round SET title = ? WHERE id = ?", t, r.id);
  }
  if (changes.roundType !== undefined) {
    if (!ROUND_TYPES.includes(changes.roundType as RoundType)) return "Unknown round type";
    if (r.status !== "pending") return "A round's type can't be changed once it has been opened";
    setRoundType(sql, r.id, changes.roundType as RoundType);
    if (changes.roundType === "picture" && r.type !== "picture") sql.exec("UPDATE round SET keep_on_tv = 1 WHERE id = ?", r.id);
    // Wines are named "Wine 1", "Wine 2"...: fill in any question left blank.
    if (changes.roundType === "wine") {
      sql.exec("UPDATE question SET text = 'Wine ' || number WHERE round_id = ? AND text = ''", r.id);
    }
  }
  if (changes.scenario !== undefined) {
    const s = cleanScenario(changes.scenario);
    if (s === null) return "Bad scenario";
    // Only a scenario round has one; it can be edited at any time, e.g. to fix a typo on the night.
    sql.exec("UPDATE round SET scenario = ? WHERE id = ? AND scenario IS NOT NULL", s, r.id);
  }
  if (changes.tvLayout !== undefined) {
    if (!TV_LAYOUTS.includes(changes.tvLayout as TvLayout)) return "Unknown TV layout";
    sql.exec("UPDATE round SET tv_layout = ? WHERE id = ?", changes.tvLayout as string, r.id);
  }
  if (changes.keepOnTv !== undefined) {
    if (typeof changes.keepOnTv !== "boolean") return "Bad keep-on-TV setting";
    sql.exec("UPDATE round SET keep_on_tv = ? WHERE id = ?", changes.keepOnTv ? 1 : 0, r.id);
  }
  return null;
}

/** Stores a round type in the type, wine and scenario columns (see roundTypeColumns). */
function setRoundType(sql: SqlStorage, roundId: number, type: RoundType, scenario = ""): void {
  const cols = roundTypeColumns(type);
  sql.exec(
    "UPDATE round SET type = ?, wine = ?, scenario = CASE WHEN ? THEN COALESCE(scenario, ?) ELSE NULL END WHERE id = ?",
    cols.type,
    cols.wine,
    cols.scenario ? 1 : 0,
    scenario,
    roundId,
  );
}

/**
 * Moves a round one place ("up"/"down") or straight to position `to` (1-based, drag and drop),
 * shifting the rounds in between along by one.
 */
export function moveRound(sql: SqlStorage, roundId: unknown, direction: unknown, to?: unknown): Result {
  const r = round(sql, roundId);
  if (!r) return "That round no longer exists";
  const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM round").one().n;
  let target: number;
  if (to !== undefined) {
    if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > count) return "Bad position";
    target = to;
  } else if (direction === "up" || direction === "down") {
    target = direction === "up" ? r.number - 1 : r.number + 1;
    if (target < 1 || target > count) return null; // already at the end
  } else return "Bad direction";
  const from = r.number;
  if (target === from) return null;
  // number is UNIQUE, so park the moving round at 0 and shift the others through negatives.
  sql.exec("UPDATE round SET number = 0 WHERE id = ?", r.id);
  if (target < from) sql.exec("UPDATE round SET number = -(number + 1) WHERE number >= ? AND number < ?", target, from);
  else sql.exec("UPDATE round SET number = -(number - 1) WHERE number > ? AND number <= ?", from, target);
  sql.exec("UPDATE round SET number = -number WHERE number < 0");
  sql.exec("UPDATE round SET number = ? WHERE id = ?", target, r.id);
  return null;
}

export function deleteRound(sql: SqlStorage, roundId: unknown): Result {
  const r = round(sql, roundId);
  if (!r) return "That round no longer exists";
  if (r.status !== "pending") return "Only rounds that haven't been opened can be deleted";
  for (const q of sql.exec<{ id: number }>("SELECT id FROM question WHERE round_id = ?", r.id).toArray()) {
    purgeQuestion(sql, q.id);
  }
  sql.exec("DELETE FROM round WHERE id = ?", r.id);
  closeRoundGap(sql, r.number);
  return null;
}

export function addQuestion(sql: SqlStorage, roundId: unknown): Result {
  const r = round(sql, roundId);
  if (!r) return "That round no longer exists";
  if (r.status !== "pending") return "Questions can only be added before the round is opened";
  const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM question WHERE round_id = ?", r.id).one().n;
  if (count >= LIMITS.maxQuestionsPerRound) return `A round can have at most ${LIMITS.maxQuestionsPerRound} questions`;
  insertQuestion(sql, r.id, count + 1, r.type);
  return null;
}

export function updateQuestion(
  sql: SqlStorage,
  questionId: unknown,
  changes: { text?: unknown; expectedAnswer?: unknown; maxMarks?: unknown },
): Result {
  const q = question(sql, questionId);
  if (!q) return "That question no longer exists";
  if (changes.text !== undefined) {
    if (typeof changes.text !== "string") return "Bad question text";
    sql.exec("UPDATE question SET text = ? WHERE id = ?", changes.text.trim().slice(0, LIMITS.questionText), q.id);
  }
  if (changes.expectedAnswer !== undefined) {
    if (typeof changes.expectedAnswer !== "string") return "Bad answer";
    sql.exec(
      "UPDATE question SET expected_answer = ? WHERE id = ?",
      changes.expectedAnswer.trim().slice(0, LIMITS.expectedAnswer),
      q.id,
    );
  }
  if (changes.maxMarks !== undefined) {
    if (!isValidMaxMarks(changes.maxMarks)) return `Marks must be ½ to ${LIMITS.maxMarks}, in steps of ½`;
    sql.exec("UPDATE question SET max_marks = ? WHERE id = ?", changes.maxMarks, q.id);
  }
  return null;
}

export function deleteQuestion(sql: SqlStorage, questionId: unknown): Result {
  const q = question(sql, questionId);
  if (!q) return "That question no longer exists";
  const r = round(sql, q.round_id)!;
  if (r.status !== "pending") return "Questions can only be removed before the round is opened";
  purgeQuestion(sql, q.id);
  closeQuestionGap(sql, q.round_id, q.number);
  renumberWineNames(sql, r);
  return null;
}

/** Wines still called by their default "Wine N" follow their new position. */
function renumberWineNames(sql: SqlStorage, r: RoundRow): void {
  if (r.type !== "wine") return;
  for (const q of sql.exec<{ id: number; number: number; text: string }>("SELECT id, number, text FROM question WHERE round_id = ?", r.id).toArray()) {
    if (/^Wine \d+$/.test(q.text) && q.text !== `Wine ${q.number}`) sql.exec("UPDATE question SET text = ? WHERE id = ?", `Wine ${q.number}`, q.id);
  }
}

/** Moves a question to position `to` (1-based) in its round. Answers, pictures and marks go with it. */
export function moveQuestion(sql: SqlStorage, questionId: unknown, to: unknown): Result {
  const q = question(sql, questionId);
  if (!q) return "That question no longer exists";
  const r = round(sql, q.round_id)!;
  if (r.status !== "pending") return "Questions can only be reordered before the round is opened";
  const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM question WHERE round_id = ?", r.id).one().n;
  if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > count) return "Bad position";
  const from = q.number;
  if (to === from) return null;
  sql.exec("UPDATE question SET number = 0 WHERE id = ?", q.id);
  if (to < from) sql.exec("UPDATE question SET number = -(number + 1) WHERE round_id = ? AND number >= ? AND number < ?", r.id, to, from);
  else sql.exec("UPDATE question SET number = -(number - 1) WHERE round_id = ? AND number > ? AND number <= ?", r.id, from, to);
  sql.exec("UPDATE question SET number = -number WHERE round_id = ? AND number < 0", r.id);
  sql.exec("UPDATE question SET number = ? WHERE id = ?", to, q.id);
  renumberWineNames(sql, r);
  return null;
}
