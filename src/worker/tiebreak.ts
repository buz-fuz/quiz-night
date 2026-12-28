// The tie-breaker: one "nearest number wins" question, written in Setup. If 1st place is tied when the
// final scoreboard gets to it, Next puts it to the tied teams only: they answer on their phones, the quiz
// master locks it and reveals the answer, and the closest guess takes the higher place.
//
// Status: none → open (tied teams answering) → locked → revealed (TV shows the guesses) → done.
// The guesses only count in the standings once revealed, and only between teams level on points.

import { LIMITS, type TiebreakAdmin, type TiebreakStatus, type TiebreakView, type TeamTiebreak } from "../shared/protocol";
import { cleanText } from "../shared/protocol";

type Result = string | null;

type Row = { tiebreak_text: string; tiebreak_answer: number | null; tiebreak_status: TiebreakStatus; tv_scoreboard: string | null };

function row(sql: SqlStorage): Row {
  return sql.exec<Row>("SELECT tiebreak_text, tiebreak_answer, tiebreak_status, tv_scoreboard FROM quiz WHERE id = 1").one();
}

/** Whether a question and its answer have both been written. */
export function isReady(sql: SqlStorage): boolean {
  const r = row(sql);
  return r.tiebreak_text.trim() !== "" && r.tiebreak_answer !== null;
}

export function status(sql: SqlStorage): TiebreakStatus {
  return row(sql).tiebreak_status;
}

/** Being asked or shown right now (only while the final scoreboard is up). */
function active(r: Row): r is Row & { tiebreak_status: "open" | "locked" | "revealed" } {
  return r.tv_scoreboard === "final" && (r.tiebreak_status === "open" || r.tiebreak_status === "locked" || r.tiebreak_status === "revealed");
}

/** Parses a typed number: allows spaces, thousands commas and a decimal point. */
export function parseGuess(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && Math.abs(v) <= LIMITS.maxTiebreakNumber ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[\s,]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Math.abs(n) <= LIMITS.maxTiebreakNumber ? n : null;
}

export function update(sql: SqlStorage, msg: { text?: unknown; answer?: unknown }): Result {
  const st = status(sql);
  if (st !== "none") return "The tie-breaker has been asked; it can't be changed now";
  if (msg.text !== undefined) {
    const t = cleanText(msg.text, LIMITS.questionText);
    if (t === null) return "Bad question";
    sql.exec("UPDATE quiz SET tiebreak_text = ? WHERE id = 1", t);
  }
  if (msg.answer !== undefined) {
    let a: number | null = null;
    if (msg.answer !== null && msg.answer !== "") {
      a = parseGuess(msg.answer);
      if (a === null) return "The tie-breaker answer must be a number";
    }
    sql.exec("UPDATE quiz SET tiebreak_answer = ? WHERE id = 1", a);
  }
  return null;
}

/** Puts the question to these teams (the ones tied for 1st). */
export function ask(sql: SqlStorage, teamIds: string[]): Result {
  if (!isReady(sql)) return "Write the tie-breaker question and its answer first (Questions → Tie-breaker)";
  if (teamIds.length < 2) return "There's no tie for 1st";
  sql.exec("DELETE FROM tiebreak_entry");
  for (const id of teamIds) sql.exec("INSERT INTO tiebreak_entry (team_id) VALUES (?)", id);
  sql.exec("UPDATE quiz SET tiebreak_status = 'open' WHERE id = 1");
  return null;
}

export function lock(sql: SqlStorage): Result {
  if (status(sql) !== "open") return "The tie-breaker isn't open";
  sql.exec("UPDATE quiz SET tiebreak_status = 'locked' WHERE id = 1");
  return null;
}

export function reveal(sql: SqlStorage): Result {
  const st = status(sql);
  if (st === "open") lock(sql);
  else if (st !== "locked") return "Lock the tie-breaker first";
  sql.exec("UPDATE quiz SET tiebreak_status = 'revealed' WHERE id = 1");
  return null;
}

/** Takes the result off the TV (the final scoreboard carries on). */
export function finish(sql: SqlStorage): void {
  if (status(sql) === "revealed") sql.exec("UPDATE quiz SET tiebreak_status = 'done' WHERE id = 1");
}

/** Leaving the final scoreboard: a half-asked tie-breaker is dropped; a revealed one stands. */
export function leaveFinal(sql: SqlStorage): void {
  const st = status(sql);
  if (st === "open" || st === "locked") cancel(sql);
  else finish(sql);
}

/** Back to not asked, guesses cleared (e.g. asked by mistake). */
export function cancel(sql: SqlStorage): Result {
  sql.exec("DELETE FROM tiebreak_entry");
  sql.exec("UPDATE quiz SET tiebreak_status = 'none' WHERE id = 1");
  return null;
}

export function saveGuess(sql: SqlStorage, teamId: string, guess: unknown, now = Date.now()): Result {
  const r = row(sql);
  if (!active(r) || r.tiebreak_status !== "open") return "The tie-breaker is closed";
  if (!sql.exec("SELECT 1 FROM tiebreak_entry WHERE team_id = ?", teamId).toArray().length) return "Only the teams tied for 1st answer the tie-breaker";
  const n = parseGuess(guess);
  if (n === null) return "Answer with a number";
  sql.exec("UPDATE tiebreak_entry SET guess = ?, updated_at = ? WHERE team_id = ?", n, now, teamId);
  return null;
}

type Entry = { team_id: string; name: string; guess: number | null };

function entries(sql: SqlStorage): Entry[] {
  return sql
    .exec<Entry>("SELECT e.team_id, t.name, e.guess FROM tiebreak_entry e JOIN team t ON t.id = e.team_id ORDER BY t.name")
    .toArray();
}

/** How far each team's guess was from the answer, once revealed (no guess = no entry). Used to rank teams level on points. */
export function distances(sql: SqlStorage): Map<string, number> {
  const r = row(sql);
  const m = new Map<string, number>();
  if ((r.tiebreak_status !== "revealed" && r.tiebreak_status !== "done") || r.tiebreak_answer === null) return m;
  for (const e of entries(sql)) if (e.guess !== null) m.set(e.team_id, Math.abs(e.guess - r.tiebreak_answer));
  return m;
}

function closest(es: Entry[], answer: number): string[] {
  const d = es.filter((e) => e.guess !== null).map((e) => ({ id: e.team_id, d: Math.abs(e.guess! - answer) }));
  if (!d.length) return [];
  const best = Math.min(...d.map((x) => x.d));
  return d.filter((x) => x.d === best).map((x) => x.id);
}

/** TV and admin, while it's being asked or shown. Guesses go to the TV only once revealed. */
export function view(sql: SqlStorage, isAdmin: boolean): TiebreakView | undefined {
  const r = row(sql);
  if (!active(r)) return undefined;
  const revealed = r.tiebreak_status === "revealed";
  const es = entries(sql);
  const showGuesses = revealed || isAdmin;
  const v: TiebreakView = {
    status: r.tiebreak_status,
    text: r.tiebreak_text,
    teams: es.map((e) => ({
      teamId: e.team_id,
      name: e.name,
      answered: e.guess !== null,
      ...(showGuesses && e.guess !== null ? { guess: e.guess } : {}),
      ...(revealed && e.guess !== null && r.tiebreak_answer !== null ? { distance: Math.abs(e.guess - r.tiebreak_answer) } : {}),
    })),
  };
  if ((revealed || isAdmin) && r.tiebreak_answer !== null) v.answer = r.tiebreak_answer;
  if (revealed && r.tiebreak_answer !== null) v.closest = closest(es, r.tiebreak_answer);
  return v;
}

/** Admin: the question as written in Setup. */
export function setup(sql: SqlStorage): TiebreakAdmin {
  const r = row(sql);
  return { text: r.tiebreak_text, answer: r.tiebreak_answer, status: r.tiebreak_status };
}

/** Team: while it's being asked. Teams not in it are told it's happening. */
export function forTeam(sql: SqlStorage, teamId: string): TeamTiebreak | undefined {
  const r = row(sql);
  if (!active(r)) return undefined;
  const es = entries(sql);
  const me = es.find((e) => e.team_id === teamId);
  const t: TeamTiebreak = { status: r.tiebreak_status, inIt: !!me };
  if (me) {
    t.text = r.tiebreak_text;
    if (me.guess !== null) t.guess = me.guess;
    if (r.tiebreak_status === "revealed" && r.tiebreak_answer !== null) {
      t.answer = r.tiebreak_answer;
      t.closest = closest(es, r.tiebreak_answer).includes(teamId);
    }
  }
  return t;
}
