// The asking phase: opening and locking rounds, saving answers, and "away" tracking.
// Pure functions over the quiz's SQLite database.

import {
  AWAY_THRESHOLD_MS,
  DISCONNECT_AWAY_MS,
  UNLOAD_WINDOW_MS,
  KEPT_TV,
  LIMITS,
  type Absence,
  type AnswerAdmin,
  type AwaySummary,
  type CurrentRound,
  type QuizPhase,
  type RoundStatus,
  type RoundType,
  type StateSync,
  type TeamRound,
  type TvLayout,
} from "../shared/protocol";
import { imageKeys } from "./images";
import { roundTypeSql } from "./schema";

type Result = string | null;

type RoundRow = { id: number; number: number; title: string; type: RoundType; status: RoundStatus; scenario?: string | null };

function phase(sql: SqlStorage): QuizPhase {
  return sql.exec<{ phase: QuizPhase }>("SELECT phase FROM quiz WHERE id = 1").one().phase;
}

function roundById(sql: SqlStorage, id: unknown): RoundRow | undefined {
  if (typeof id !== "number") return undefined;
  return sql
    .exec<RoundRow>(`SELECT id, number, title, ${roundTypeSql()} AS type, status, scenario FROM round WHERE id = ?`, id)
    .toArray()[0];
}

export function anyRoundOpen(sql: SqlStorage): boolean {
  return sql.exec("SELECT 1 FROM round WHERE status = 'open' LIMIT 1").toArray().length > 0;
}

// ---- rounds ----

/** Opens a round that hasn't started, or reopens a locked one. */
export function openRound(sql: SqlStorage, roundId: unknown, now = Date.now()): Result {
  const r = roundById(sql, roundId);
  if (!r) return "That round no longer exists";
  const p = phase(sql);
  if (p === "answers" || p === "finished") return "Rounds can't be opened once the answers have started";
  if (r.status === "open") return null;
  if (r.status !== "pending" && r.status !== "locked") return "That round can't be opened now";
  const n = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM question WHERE round_id = ?", r.id).one().n;
  if (n === 0) return "Add at least one question before opening the round";
  if (r.type === "scenario" && !r.scenario?.trim()) return "Write the scenario (in Setup) before opening the round";
  // The TV starts a newly opened picture round at its first picture. A standard round leaves the
  // position alone, so a picture round kept on the TV doesn't jump back to picture 1.
  const restart = r.type === "picture" && tvPictureRound(sql)?.id !== r.id;
  const keep = r.type === "picture" && sql.exec<{ k: number }>("SELECT keep_on_tv AS k FROM round WHERE id = ?", r.id).one().k === 1;
  // Another kept round on the TV keeps its place in its pictures for its next turn.
  const up = keep ? pinnedRound(sql) : null;
  if (up && up.id !== r.id) sql.exec("UPDATE round SET tv_picture = (SELECT tv_picture FROM quiz WHERE id = 1) WHERE id = ?", up.id);
  // First opening only: reopening a round to fix something keeps its place in the answers.
  sql.exec("UPDATE round SET status = 'open', opened_at = COALESCE(opened_at, ?) WHERE id = ?", now, r.id);
  sql.exec(
    "UPDATE quiz SET phase = 'asking', divider_round_id = NULL, tv_picture = CASE WHEN ? THEN 0 ELSE tv_picture END, current_round_id = ? WHERE id = 1",
    restart ? 1 : 0,
    r.id,
  );
  // A kept picture round goes up on the TV as it opens, and takes its turn from there.
  if (keep) sql.exec("UPDATE quiz SET tv_kept_round_id = ?, tv_kept_since = ? WHERE id = 1", r.id, now);
  return null;
}

export function lockRound(sql: SqlStorage, roundId: unknown, now = Date.now()): Result {
  const r = roundById(sql, roundId);
  if (!r) return "That round no longer exists";
  if (r.status !== "open") return null;
  const wasKept = pinnedRound(sql)?.id === r.id;
  if (wasKept) sql.exec("UPDATE round SET tv_picture = (SELECT tv_picture FROM quiz WHERE id = 1) WHERE id = ?", r.id);
  sql.exec("UPDATE round SET status = 'locked' WHERE id = ?", r.id);
  // Locked while it had the TV: the next kept round (if any) takes over, at its own place.
  const next = wasKept ? pinnedRound(sql) : null;
  if (next) {
    sql.exec("UPDATE quiz SET tv_picture = (SELECT tv_picture FROM round WHERE id = ?) WHERE id = 1", next.id);
    sql.exec("UPDATE quiz SET tv_kept_round_id = ?, tv_kept_since = ? WHERE id = 1", next.id, now);
  }
  if (!anyRoundOpen(sql)) {
    closeAllAbsences(sql, now);
    // A picture round kept on the TV and locked last: the TV says that round is locked, rather than
    // going back to the questions of the round before it.
    if (wasKept) sql.exec("UPDATE quiz SET current_round_id = ? WHERE id = 1", r.id);
  }
  return null;
}

/**
 * Asking is done: no round open, none left to ask, and two or more locked. How many are locked
 * (so the TV can say all of them are, not just the last one); 0 otherwise.
 */
export function allLockedCount(sql: SqlStorage): number {
  const r = sql
    .exec<{ phase: string; open: number; todo: number; locked: number }>(
      `SELECT (SELECT phase FROM quiz WHERE id = 1) AS phase,
              (SELECT COUNT(*) FROM round WHERE status = 'open') AS open,
              (SELECT COUNT(*) FROM round r WHERE r.status = 'pending' AND EXISTS (SELECT 1 FROM question q WHERE q.round_id = r.id)) AS todo,
              (SELECT COUNT(*) FROM round WHERE status = 'locked') AS locked`,
    )
    .one();
  return r.phase === "asking" && r.open === 0 && r.todo === 0 && r.locked >= 2 ? r.locked : 0;
}

export function lockAllRounds(sql: SqlStorage, now = Date.now()): Result {
  sql.exec("UPDATE round SET status = 'locked' WHERE status = 'open'");
  closeAllAbsences(sql, now);
  return null;
}

type ViewRow = RoundRow & { tv_layout: TvLayout; tv_picture: number };

function roundView(sql: SqlStorage, r: ViewRow, withPictures: boolean): CurrentRound {
  const current: CurrentRound = {
    id: r.id,
    number: r.number,
    title: r.title,
    type: r.type,
    status: r.status,
    tvLayout: r.tv_layout,
    tvPicture: r.tv_picture,
  };
  if (withPictures && r.type === "scenario") current.scenario = r.scenario ?? "";
  if (withPictures && r.type !== "picture") {
    current.shown = sql
      .exec<{ id: number; number: number; text: string }>(
        "SELECT id, number, text FROM question WHERE round_id = ? AND shown_at IS NOT NULL ORDER BY number",
        r.id,
      )
      .toArray()
      .map((q) => ({ questionId: q.id, number: q.number, text: q.text }));
  }
  if (withPictures && r.type === "picture") {
    const keys = imageKeys(sql);
    current.pictures = sql
      .exec<{ id: number; number: number }>("SELECT id, number FROM question WHERE round_id = ? ORDER BY number", r.id)
      .toArray()
      .map((q) => ({ questionId: q.id, number: q.number, image: keys.get(q.id) ?? null }));
  }
  return current;
}

/** The round most recently opened. With pictures, also what the TV should show. */
export function currentRound(sql: SqlStorage, withPictures = false): CurrentRound | null {
  const r = sql
    .exec<ViewRow>(
      `SELECT r.id, r.number, r.title, ${roundTypeSql("r")} AS type, r.status, r.tv_layout, r.scenario, q.tv_picture FROM round r JOIN quiz q ON q.current_round_id = r.id WHERE q.id = 1`,
    )
    .toArray()[0];
  return r ? roundView(sql, r, withPictures) : null;
}

/**
 * An open picture round set to stay on the TV while the other rounds are asked. With several, the
 * one whose turn it is (see keptTurns); otherwise the latest opened. The TV shows its pictures
 * instead of the current round's questions.
 */
export function pinnedRound(sql: SqlStorage, withPictures = false): CurrentRound | null {
  const r = sql
    .exec<ViewRow>(
      `SELECT r.id, r.number, r.title, ${roundTypeSql("r")} AS type, r.status, r.tv_layout, r.scenario, q.tv_picture FROM round r, quiz q
       WHERE q.id = 1 AND q.phase = 'asking' AND r.type = 'picture' AND r.status = 'open' AND r.keep_on_tv = 1
       ORDER BY r.id = q.tv_kept_round_id DESC, r.opened_at DESC, r.number DESC LIMIT 1`,
    )
    .toArray()[0];
  return r ? roundView(sql, r, withPictures) : null;
}

// ---- several kept picture rounds take turns on the TV ----

type KeptRow = { id: number; number: number; title: string };

/** Open picture rounds kept on the TV, in round order (the order they take turns in). */
function keptOpen(sql: SqlStorage): KeptRow[] {
  return sql
    .exec<KeptRow>(
      `SELECT r.id, r.number, r.title FROM round r, quiz q
       WHERE q.id = 1 AND q.phase = 'asking' AND r.type = 'picture' AND r.status = 'open' AND r.keep_on_tv = 1
       ORDER BY r.number`,
    )
    .toArray();
}

function keptState(sql: SqlStorage): { since: number; hold: boolean } {
  const q = sql.exec<{ tv_kept_since: number; tv_kept_hold: number }>("SELECT tv_kept_since, tv_kept_hold FROM quiz WHERE id = 1").one();
  return { since: q.tv_kept_since, hold: q.tv_kept_hold === 1 };
}

/**
 * Gives the TV to a kept picture round, restarting its turn. Each round keeps its place in its own
 * pictures ("one at a time" layout) while another has the TV.
 */
function giveTvTo(sql: SqlStorage, roundId: number, now: number): void {
  const up = pinnedRound(sql);
  if (up && up.id !== roundId) {
    sql.exec("UPDATE round SET tv_picture = (SELECT tv_picture FROM quiz WHERE id = 1) WHERE id = ?", up.id);
    sql.exec("UPDATE quiz SET tv_picture = (SELECT tv_picture FROM round WHERE id = ?) WHERE id = 1", roundId);
  }
  sql.exec("UPDATE quiz SET tv_kept_round_id = ?, tv_kept_since = ? WHERE id = 1", roundId, now);
}

/** What the TV and admin need when kept rounds take turns (two or more); null otherwise. */
export function keptTurns(sql: SqlStorage, now = Date.now()): StateSync["keptTv"] | null {
  const rounds = keptOpen(sql);
  if (rounds.length < 2) return null;
  const { since, hold } = keptState(sql);
  return { rounds, hold, swapInMs: hold ? null : Math.max(0, since + KEPT_TV.swapSeconds * 1000 - now) };
}

/** When the next automatic swap is due (null if none): for the alarm. */
export function nextKeptSwap(sql: SqlStorage): number | null {
  if (keptOpen(sql).length < 2) return null;
  const { since, hold } = keptState(sql);
  return hold ? null : since + KEPT_TV.swapSeconds * 1000;
}

/** Swaps to the next kept round if its turn is due. True if the TV changed. */
export function swapKeptIfDue(sql: SqlStorage, now = Date.now()): boolean {
  const due = nextKeptSwap(sql);
  if (due === null || now < due) return false;
  return stepKept(sql, 1, now);
}

function stepKept(sql: SqlStorage, step: number, now: number): boolean {
  const rounds = keptOpen(sql);
  if (rounds.length < 2) return false;
  const at = Math.max(0, rounds.findIndex((r) => r.id === pinnedRound(sql)?.id));
  giveTvTo(sql, rounds[(((at + step) % rounds.length) + rounds.length) % rounds.length]!.id, now);
  return true;
}

/**
 * The quiz master's controls for kept rounds taking turns: show a given round (roundId) or the
 * next/previous (step), each of which restarts its turn; or hold the TV on the round that's up
 * (hold true) and let it swap again (hold false).
 */
export function setKeptTv(sql: SqlStorage, msg: { roundId?: unknown; step?: unknown; hold?: unknown }, now = Date.now()): Result {
  const rounds = keptOpen(sql);
  if (msg.hold !== undefined) {
    if (typeof msg.hold !== "boolean") return "Bad hold setting";
    sql.exec("UPDATE quiz SET tv_kept_hold = ?, tv_kept_since = ? WHERE id = 1", msg.hold ? 1 : 0, now);
  }
  if (msg.step !== undefined) {
    if (msg.step !== 1 && msg.step !== -1) return "Bad step";
    if (rounds.length < 2) return "Only one picture round is kept on the TV";
    stepKept(sql, msg.step, now);
  }
  if (msg.roundId !== undefined) {
    if (!rounds.some((r) => r.id === msg.roundId)) return "That picture round isn't kept on the TV";
    giveTvTo(sql, msg.roundId as number, now);
  }
  return null;
}

/** The picture round whose pictures are on the TV, if any: a kept one, or else the current round. */
function tvPictureRound(sql: SqlStorage): CurrentRound | null {
  const pinned = pinnedRound(sql);
  if (pinned) return pinned;
  const current = currentRound(sql);
  return current?.type === "picture" ? current : null;
}

/** Puts a question on the TV and phones (or takes it off), once the quiz master has read it out. */
export function showQuestion(sql: SqlStorage, questionId: unknown, shown: unknown, now = Date.now()): Result {
  if (typeof questionId !== "number") return "Bad question";
  const q = sql
    .exec<{ status: RoundStatus }>("SELECT r.status FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ?", questionId)
    .toArray()[0];
  if (!q) return "That question no longer exists";
  if (q.status === "pending") return "Open the round first";
  sql.exec("UPDATE question SET shown_at = ? WHERE id = ?", shown ? now : null, questionId);
  if (shown) sql.exec("UPDATE question SET first_shown_at = COALESCE(first_shown_at, ?) WHERE id = ?", now, questionId);
  return null;
}

/** Steps the TV to a picture in "single" layout; wraps at either end. */
export function setTvPicture(sql: SqlStorage, index: unknown, step?: unknown): Result {
  const current = tvPictureRound(sql);
  if (step !== undefined) {
    if (step !== 1 && step !== -1) return "Bad picture step";
    index = (current?.tvPicture ?? 0) + step;
  }
  if (typeof index !== "number" || !Number.isInteger(index)) return "Bad picture number";
  if (!current) return "No picture round is on the TV";
  const n = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM question WHERE round_id = ?", current.id).one().n;
  if (n === 0) return null;
  sql.exec("UPDATE quiz SET tv_picture = ? WHERE id = 1", ((index % n) + n) % n);
  return null;
}

/** Rounds a team can see: only those that have been opened, without question text. */
export function teamRounds(sql: SqlStorage): TeamRound[] {
  const rounds = sql
    .exec<RoundRow>(`SELECT id, number, title, ${roundTypeSql()} AS type, status, scenario FROM round WHERE status != 'pending' ORDER BY number`)
    .toArray();
  const keys = imageKeys(sql);
  const qs = sql
    .exec<{ id: number; round_id: number; number: number; max_marks: number; text: string; shown_at: number | null }>(
      "SELECT q.id, q.round_id, q.number, q.max_marks, q.text, q.shown_at FROM question q JOIN round r ON r.id = q.round_id WHERE r.status != 'pending' ORDER BY q.round_id, q.number",
    )
    .toArray();
  return rounds.map((r) => ({
    id: r.id,
    number: r.number,
    title: r.title,
    type: r.type,
    status: r.status,
    ...(r.type === "scenario" ? { scenario: r.scenario ?? "" } : {}),
    questions: qs
      .filter((q) => q.round_id === r.id)
      .map((q) => {
        const item: TeamRound["questions"][number] = { id: q.id, number: q.number, maxMarks: q.max_marks };
        const key = r.type === "picture" ? keys.get(q.id) : undefined;
        if (key) item.image = key;
        if (q.shown_at !== null && q.text) item.text = q.text;
        return item;
      }),
  }));
}

// ---- answers ----

export type SaveResult = { ok: true; answer: AnswerAdmin } | { ok: false; error: string };

/** Logs a change to an answer, for the end-of-night stats. Never stops the answer itself saving. */
function logEdit(sql: SqlStorage, teamId: string, questionId: number, text: string, now: number): void {
  try {
    sql.exec("INSERT INTO answer_edit (team_id, question_id, text, at) VALUES (?, ?, ?, ?)", teamId, questionId, text, now);
  } catch (e) {
    console.error("answer edit log failed", e);
  }
}

export function saveAnswer(sql: SqlStorage, teamId: string, questionId: unknown, text: unknown, now = Date.now()): SaveResult {
  if (typeof questionId !== "number" || typeof text !== "string") return { ok: false, error: "Bad answer" };
  const q = sql
    .exec<{ status: RoundStatus }>(
      "SELECT r.status FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ?",
      questionId,
    )
    .toArray()[0];
  if (!q) return { ok: false, error: "That question no longer exists" };
  if (q.status !== "open") return { ok: false, error: "This round is locked, so answers can't be changed" };
  const clean = text.slice(0, LIMITS.answer);
  const before = sql
    .exec<{ text: string }>("SELECT text FROM answer WHERE team_id = ? AND question_id = ?", teamId, questionId)
    .toArray()[0]?.text;
  sql.exec(
    `INSERT INTO answer (team_id, question_id, text, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (team_id, question_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
    teamId,
    questionId,
    clean,
    now,
  );
  if (clean !== (before ?? "")) logEdit(sql, teamId, questionId, clean, now);
  const row = sql
    .exec<{ marks: number | null; hidden: number }>(
      "SELECT marks_awarded AS marks, hidden_on_tv AS hidden FROM answer WHERE team_id = ? AND question_id = ?",
      teamId,
      questionId,
    )
    .one();
  return { ok: true, answer: { teamId, questionId, text: clean, updatedAt: now, marks: row.marks, hidden: row.hidden === 1 } };
}

export function teamAnswers(sql: SqlStorage, teamId: string): Record<number, string> {
  const out: Record<number, string> = {};
  for (const a of sql
    .exec<{ question_id: number; text: string }>("SELECT question_id, text FROM answer WHERE team_id = ?", teamId)
    .toArray()) {
    out[a.question_id] = a.text;
  }
  return out;
}

export function allAnswers(sql: SqlStorage): AnswerAdmin[] {
  return sql
    .exec<{ team_id: string; question_id: number; text: string; updated_at: number; marks: number | null; hidden: number }>(
      "SELECT team_id, question_id, text, updated_at, marks_awarded AS marks, hidden_on_tv AS hidden FROM answer",
    )
    .toArray()
    .map((a) => ({
      teamId: a.team_id,
      questionId: a.question_id,
      text: a.text,
      updatedAt: a.updated_at,
      marks: a.marks,
      hidden: a.hidden === 1,
    }));
}

// ---- away tracking ----

function openAbsence(sql: SqlStorage, teamId: string) {
  return sql
    .exec<{ id: number; started_at: number; source: string }>(
      "SELECT id, started_at, source FROM absence WHERE team_id = ? AND ended_at IS NULL",
      teamId,
    )
    .toArray()[0];
}

/**
 * The team's page stopped being visible, or its connection dropped. Starts an absence
 * against the current round if a round is open and the team isn't already away.
 * Returns true if an absence was started.
 */
export function startAbsence(
  sql: SqlStorage,
  teamId: string,
  source: "hidden" | "disconnected",
  now = Date.now(),
): boolean {
  if (!anyRoundOpen(sql) || openAbsence(sql, teamId)) return false;
  const current = currentRound(sql);
  if (!current) return false;
  sql.exec(
    "INSERT INTO absence (team_id, round_id, started_at, source) VALUES (?, ?, ?, ?)",
    teamId,
    current.id,
    now,
    source,
  );
  return true;
}

/**
 * The team is back. Closes its open absence. If the start was never received (a phone can be
 * suspended before it sends), the phone's own measure of how long it was hidden is used instead.
 * Returns true if anything changed.
 */
export function endAbsence(sql: SqlStorage, teamId: string, hiddenMs?: unknown, now = Date.now()): boolean {
  const open = openAbsence(sql, teamId);
  if (open) {
    sql.exec("UPDATE absence SET ended_at = ? WHERE id = ?", now, open.id);
    return true;
  }
  if (typeof hiddenMs === "number" && Number.isFinite(hiddenMs) && hiddenMs >= AWAY_THRESHOLD_MS && anyRoundOpen(sql)) {
    const current = currentRound(sql);
    if (!current) return false;
    // Cap at 2 hours in case the phone's clock jumped.
    const ms = Math.min(hiddenMs, 2 * 60 * 60 * 1000);
    // Already recorded server-side (e.g. the connection dropped and has just reconnected)?
    const overlap = sql
      .exec("SELECT 1 FROM absence WHERE team_id = ? AND ended_at >= ?", teamId, now - ms)
      .toArray().length;
    if (overlap) return false;
    sql.exec(
      "INSERT INTO absence (team_id, round_id, started_at, ended_at, source) VALUES (?, ?, ?, ?, 'hidden')",
      teamId,
      current.id,
      now - ms,
      now,
    );
    return true;
  }
  return false;
}

export function closeAllAbsences(sql: SqlStorage, now = Date.now()): void {
  sql.exec("UPDATE absence SET ended_at = ? WHERE ended_at IS NULL", now);
}

/** SQL: how long an absence must last to count, by its source. Takes two params: hidden, disconnected. */
const COUNTS_FROM = "CASE source WHEN 'disconnected' THEN ? ELSE ? END";

/**
 * The team's socket closed while its page had just been hidden: a reload or a closed tab, not a
 * switch to another app. Relabels the absence as a lost connection so the longer threshold
 * applies (a reload is back within it; a closed tab soon passes it). Returns true if relabelled.
 */
export function hiddenBecameUnload(sql: SqlStorage, teamId: string, now = Date.now()): boolean {
  const open = openAbsence(sql, teamId);
  if (!open || open.source !== "hidden" || now - open.started_at > UNLOAD_WINDOW_MS) return false;
  sql.exec("UPDATE absence SET source = 'disconnected' WHERE id = ?", open.id);
  return true;
}

/** Counted absences (1 s or more switched away, 5 s or more offline, including ones still running) summarised per team per round. */
export function awaySummary(sql: SqlStorage, now = Date.now()): AwaySummary[] {
  return sql
    .exec<{ team_id: string; round_id: number; n: number; total: number; away_now: number }>(
      `SELECT team_id, round_id, COUNT(*) AS n,
              SUM(COALESCE(ended_at, ?) - started_at) AS total,
              MAX(ended_at IS NULL) AS away_now
       FROM absence
       WHERE COALESCE(ended_at, ?) - started_at >= ${COUNTS_FROM}
       GROUP BY team_id, round_id`,
      now,
      now,
      DISCONNECT_AWAY_MS,
      AWAY_THRESHOLD_MS,
    )
    .toArray()
    .map((r) => ({ teamId: r.team_id, roundId: r.round_id, count: r.n, totalMs: r.total, awayNow: r.away_now === 1 }));
}

export function absences(sql: SqlStorage, now = Date.now()): Absence[] {
  return sql
    .exec<{ id: number; team_id: string; round_id: number; started_at: number; ended_at: number | null; source: "hidden" | "disconnected" }>(
      `SELECT id, team_id, round_id, started_at, ended_at, source FROM absence
       WHERE COALESCE(ended_at, ?) - started_at >= ${COUNTS_FROM} ORDER BY started_at`,
      now,
      DISCONNECT_AWAY_MS,
      AWAY_THRESHOLD_MS,
    )
    .toArray()
    .map((a) => ({
      id: a.id,
      teamId: a.team_id,
      roundId: a.round_id,
      startedAt: a.started_at,
      endedAt: a.ended_at,
      source: a.source,
    }));
}

/** Earliest moment a still-running absence will cross its threshold, if any is pending. */
export function nextAwayThreshold(sql: SqlStorage, now = Date.now()): number | null {
  const r = sql
    .exec<{ t: number | null }>(
      `SELECT MIN(started_at + ${COUNTS_FROM}) AS t FROM absence
       WHERE ended_at IS NULL AND started_at + ${COUNTS_FROM} > ?`,
      DISCONNECT_AWAY_MS,
      AWAY_THRESHOLD_MS,
      DISCONNECT_AWAY_MS,
      AWAY_THRESHOLD_MS,
      now,
    )
    .one();
  return r.t;
}
