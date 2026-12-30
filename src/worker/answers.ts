// The answers phase: stepping through every asked question, revealing teams' answers on
// the TV, marking, docking and hiding. Pure functions over the quiz's SQLite database.
// Each action returns null on success or a user-facing error message.

import { cleanText, LIMITS, type AnswersView, type Deduction, type RevealCard, type RoundType } from "../shared/protocol";
import { awaySummary } from "./asking";
import { answerImageKey, imageKeys } from "./images";
import { roundTypeSql } from "./schema";

type Result = string | null;

interface Step {
  questionId: number;
  roundId: number;
}

function phase(sql: SqlStorage): string {
  return sql.exec<{ phase: string }>("SELECT phase FROM quiz WHERE id = 1").one().phase;
}

/** Every asked question (rounds that were opened and locked), in the order the rounds were asked. */
export function sequence(sql: SqlStorage): Step[] {
  return sql
    .exec<{ id: number; round_id: number }>(
      `SELECT q.id, q.round_id FROM question q JOIN round r ON r.id = q.round_id
       WHERE r.status = 'locked' ORDER BY r.opened_at IS NULL, r.opened_at, r.number, q.number`,
    )
    .toArray()
    .map((q) => ({ questionId: q.id, roundId: q.round_id }));
}

function currentQuestionId(sql: SqlStorage): number | null {
  return sql.exec<{ id: number | null }>("SELECT current_question_id AS id FROM quiz WHERE id = 1").one().id;
}

function moveTo(sql: SqlStorage, step: Step): void {
  sql.exec(
    "UPDATE quiz SET current_question_id = ?, current_round_id = ?, show_correct = 0, divider_round_id = NULL WHERE id = 1",
    step.questionId,
    step.roundId,
  );
}

function requireAnswers(sql: SqlStorage): Result {
  return phase(sql) === "answers" ? null : "The answers phase hasn't started";
}

export function startAnswers(sql: SqlStorage): Result {
  const p = phase(sql);
  if (p === "answers") return null;
  if (p === "finished") return "This quiz has finished";
  const open = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM round WHERE status = 'open'").one().n;
  if (open > 0) return "Lock every round before starting the answers";
  const seq = sequence(sql);
  if (!seq.length) return "No rounds have been asked yet";
  sql.exec("UPDATE quiz SET phase = 'answers' WHERE id = 1");
  // Resume where we left off if the phase was stopped and restarted; otherwise start at the top.
  const cur = currentQuestionId(sql);
  moveTo(sql, seq.find((s) => s.questionId === cur) ?? seq[0]!);
  return null;
}

/** Back to the asking phase (started by mistake, or a round needs reopening). Marks are kept. */
export function stopAnswers(sql: SqlStorage): Result {
  if (phase(sql) !== "answers") return null;
  sql.exec(
    "UPDATE quiz SET phase = 'asking', show_correct = 0, tv_scoreboard = NULL, final_revealed = 0, divider_round_id = NULL WHERE id = 1",
  );
  return null;
}

export function gotoQuestion(sql: SqlStorage, questionId: unknown): Result {
  const err = requireAnswers(sql);
  if (err) return err;
  const step = sequence(sql).find((s) => s.questionId === questionId);
  if (!step) return "That question isn't in the answers";
  moveTo(sql, step);
  return null;
}

export function stepQuestion(sql: SqlStorage, delta: unknown): Result {
  const err = requireAnswers(sql);
  if (err) return err;
  if (delta !== 1 && delta !== -1) return "Bad step";
  const seq = sequence(sql);
  const i = seq.findIndex((s) => s.questionId === currentQuestionId(sql));
  const next = seq[Math.min(seq.length - 1, Math.max(0, (i < 0 ? 0 : i) + delta))];
  if (next) moveTo(sql, next);
  return null;
}

/** Shows the correct answer and every team's answer on the TV, together. */
export function reveal(sql: SqlStorage, now = Date.now()): Result {
  const err = requireAnswers(sql);
  if (err) return err;
  const id = currentQuestionId(sql);
  if (id === null) return "No question is on screen";
  sql.exec("UPDATE question SET revealed_at = COALESCE(revealed_at, ?) WHERE id = ?", now, id);
  return null;
}

export function showCorrect(sql: SqlStorage, show: unknown): Result {
  const err = requireAnswers(sql);
  if (err) return err;
  sql.exec("UPDATE quiz SET show_correct = ? WHERE id = 1", show ? 1 : 0);
  return null;
}

function teamExists(sql: SqlStorage, teamId: unknown): teamId is string {
  return typeof teamId === "string" && sql.exec("SELECT 1 FROM team WHERE id = ?", teamId).toArray().length > 0;
}

/** Asked questions only: the round must have been locked. */
function askedQuestion(sql: SqlStorage, questionId: unknown) {
  if (typeof questionId !== "number") return undefined;
  return sql
    .exec<{ id: number; max_marks: number }>(
      "SELECT q.id, q.max_marks FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ? AND r.status = 'locked'",
      questionId,
    )
    .toArray()[0];
}

/** Marking a blank answer needs a row to hang the mark on. */
function ensureAnswerRow(sql: SqlStorage, teamId: string, questionId: number): void {
  sql.exec(
    "INSERT INTO answer (team_id, question_id, text, updated_at) VALUES (?, ?, '', 0) ON CONFLICT (team_id, question_id) DO NOTHING",
    teamId,
    questionId,
  );
}

export function setMark(sql: SqlStorage, teamId: unknown, questionId: unknown, marks: unknown): Result {
  const err = requireAnswers(sql);
  if (err) return err;
  if (!teamExists(sql, teamId)) return "That team no longer exists";
  const q = askedQuestion(sql, questionId);
  if (!q) return "That question isn't in the answers";
  if (marks !== null) {
    if (typeof marks !== "number" || !Number.isInteger(marks * 2) || marks < 0 || marks > q.max_marks) {
      return `Marks must be between 0 and ${q.max_marks} in halves`;
    }
  }
  ensureAnswerRow(sql, teamId, q.id);
  sql.exec("UPDATE answer SET marks_awarded = ? WHERE team_id = ? AND question_id = ?", marks as number | null, teamId, q.id);
  return null;
}

export function hideAnswer(sql: SqlStorage, teamId: unknown, questionId: unknown, hidden: unknown): Result {
  if (!teamExists(sql, teamId)) return "That team no longer exists";
  const q = askedQuestion(sql, questionId);
  if (!q) return "That question isn't in the answers";
  ensureAnswerRow(sql, teamId, q.id);
  sql.exec("UPDATE answer SET hidden_on_tv = ? WHERE team_id = ? AND question_id = ?", hidden ? 1 : 0, teamId, q.id);
  return null;
}

export function addDeduction(
  sql: SqlStorage,
  teamId: unknown,
  questionId: unknown,
  points: unknown,
  reason: unknown,
  now = Date.now(),
): Result {
  if (!teamExists(sql, teamId)) return "That team no longer exists";
  if (typeof points !== "number" || !Number.isInteger(points * 2) || points <= 0 || points > LIMITS.maxDeduction) {
    return `Dock between ½ and ${LIMITS.maxDeduction} points, in halves`;
  }
  let qid: number | null = null;
  if (questionId !== undefined && questionId !== null) {
    if (typeof questionId !== "number" || !sql.exec("SELECT 1 FROM question WHERE id = ?", questionId).toArray().length) {
      return "That question no longer exists";
    }
    qid = questionId;
  }
  sql.exec(
    "INSERT INTO deduction (team_id, question_id, points, reason, created_at) VALUES (?, ?, ?, ?, ?)",
    teamId,
    qid,
    points,
    cleanText(reason ?? "", LIMITS.deductionReason) ?? "",
    now,
  );
  return null;
}

export function removeDeduction(sql: SqlStorage, id: unknown): Result {
  if (typeof id !== "number") return "Bad deduction";
  sql.exec("DELETE FROM deduction WHERE id = ?", id);
  return null;
}

// ---- reading ----

type DeductionRow = { id: number; team_id: string; question_id: number | null; points: number; reason: string };

function toDeduction(d: DeductionRow): Deduction {
  return { id: d.id, teamId: d.team_id, questionId: d.question_id, points: d.points, reason: d.reason };
}

export function deductions(sql: SqlStorage, teamId?: string): Deduction[] {
  const rows = teamId
    ? sql.exec<DeductionRow>("SELECT id, team_id, question_id, points, reason FROM deduction WHERE team_id = ? ORDER BY id", teamId)
    : sql.exec<DeductionRow>("SELECT id, team_id, question_id, points, reason FROM deduction ORDER BY id");
  return rows.toArray().map(toDeduction);
}

export function revealedIds(sql: SqlStorage): number[] {
  return sql
    .exec<{ id: number }>("SELECT id FROM question WHERE revealed_at IS NOT NULL")
    .toArray()
    .map((q) => q.id);
}

/** A team's marks for questions already revealed. */
export function teamMarks(sql: SqlStorage, teamId: string): Record<number, number> {
  const out: Record<number, number> = {};
  for (const a of sql
    .exec<{ question_id: number; marks: number }>(
      `SELECT a.question_id, a.marks_awarded AS marks FROM answer a JOIN question q ON q.id = a.question_id
       WHERE a.team_id = ? AND a.marks_awarded IS NOT NULL AND q.revealed_at IS NOT NULL`,
      teamId,
    )
    .toArray()) {
    out[a.question_id] = a.marks;
  }
  return out;
}

/**
 * Score so far: marks on revealed questions minus every deduction.
 * (Marks given before a reveal stay private until the reveal.)
 */
export function teamScore(sql: SqlStorage, teamId: string): number {
  const marks = sql
    .exec<{ s: number | null }>(
      `SELECT SUM(a.marks_awarded) AS s FROM answer a JOIN question q ON q.id = a.question_id
       WHERE a.team_id = ? AND q.revealed_at IS NOT NULL`,
      teamId,
    )
    .one().s ?? 0;
  const docked = sql.exec<{ s: number | null }>("SELECT SUM(points) AS s FROM deduction WHERE team_id = ?", teamId).one().s ?? 0;
  return marks - docked;
}

export function answersView(sql: SqlStorage, forAdmin: boolean): AnswersView | undefined {
  if (phase(sql) !== "answers") return undefined;
  const cur = currentQuestionId(sql);
  const seq = sequence(sql);
  const index = seq.findIndex((s) => s.questionId === cur);
  if (index < 0) return undefined;
  const q = sql
    .exec<{
      id: number;
      number: number;
      text: string;
      expected_answer: string;
      max_marks: number;
      revealed_at: number | null;
      round_id: number;
      round_number: number;
      round_title: string;
      round_type: RoundType;
      scenario: string | null;
    }>(
      `SELECT q.id, q.number, q.text, q.expected_answer, q.max_marks, q.revealed_at,
<<<<<<< HEAD
              r.id AS round_id, r.number AS round_number, r.title AS round_title, ${roundTypeSql("r")} AS round_type, r.scenario
=======
              r.id AS round_id, r.number AS round_number, r.title AS round_title, ${roundTypeSql("r")} AS round_type
>>>>>>> origin/main
       FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ?`,
      cur,
    )
    .one();
  const revealed = q.revealed_at !== null;
  // The correct answer goes up with the teams' answers (or on its own, if the quiz master asks).
  const show = revealed || sql.exec<{ s: number }>("SELECT show_correct AS s FROM quiz WHERE id = 1").one().s === 1;

  const view: AnswersView = {
    index,
    total: seq.length,
    round: { id: q.round_id, number: q.round_number, title: q.round_title, type: q.round_type, ...(q.scenario != null ? { scenario: q.scenario } : {}) },
    question: { id: q.id, number: q.number, text: q.text, maxMarks: q.max_marks },
    revealed,
    showCorrect: show,
  };
  if (q.round_type === "picture") {
    const key = imageKeys(sql).get(q.id);
    if (key) view.question.image = key;
  }
  if (forAdmin || show) {
    view.question.correct = q.expected_answer;
    // The answer picture (e.g. the wine) is as much a giveaway as the answer, so it goes up with it.
    const answerKey = answerImageKey(sql, q.id);
    if (answerKey) view.question.answerImage = answerKey;
  }

  if (forAdmin || revealed) {
    const answers = new Map(
      sql
        .exec<{ team_id: string; text: string; marks: number | null; hidden: number }>(
          "SELECT team_id, text, marks_awarded AS marks, hidden_on_tv AS hidden FROM answer WHERE question_id = ?",
          q.id,
        )
        .toArray()
        .map((a) => [a.team_id, a]),
    );
    const docks = new Map<string, RevealCard["deductions"]>();
    for (const d of sql
      .exec<DeductionRow>("SELECT id, team_id, question_id, points, reason FROM deduction WHERE question_id = ? ORDER BY id", q.id)
      .toArray()) {
      const list = docks.get(d.team_id) ?? [];
      list.push({ id: d.id, points: d.points, reason: d.reason });
      docks.set(d.team_id, list);
    }
    const away = new Map(awaySummary(sql).filter((a) => a.roundId === q.round_id).map((a) => [a.teamId, a.count]));
    view.cards = sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM team ORDER BY created_at")
      .toArray()
      .map((t) => {
        const a = answers.get(t.id);
        const hidden = a?.hidden === 1;
        return {
          teamId: t.id,
          teamName: t.name,
          text: hidden && !forAdmin ? null : (a?.text ?? ""),
          hidden,
          marks: a?.marks ?? null,
          deductions: docks.get(t.id) ?? [],
          away: away.get(t.id) ?? 0,
        };
      });
  }
  return view;
}
