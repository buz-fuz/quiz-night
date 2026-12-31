// Scores, adjustments, scoreboards and the final reveal.
// Score = marks on revealed questions − docks + adjustments.
// (Marks given before a question is revealed stay private and don't count yet.)

import { cleanText, LIMITS, type Adjustment, type Scoreboard, type Standing } from "../shared/protocol";
import * as tiebreak from "./tiebreak";

type Result = string | null;

function phase(sql: SqlStorage): string {
  return sql.exec<{ phase: string }>("SELECT phase FROM quiz WHERE id = 1").one().phase;
}

function teamExists(sql: SqlStorage, teamId: unknown): teamId is string {
  return typeof teamId === "string" && sql.exec("SELECT 1 FROM team WHERE id = ?", teamId).toArray().length > 0;
}

// ---- adjustments ----

export function addAdjustment(sql: SqlStorage, teamId: unknown, points: unknown, reason: unknown, now = Date.now()): Result {
  if (!teamExists(sql, teamId)) return "That team no longer exists";
  if (
    typeof points !== "number" ||
    !Number.isInteger(points * 2) ||
    points === 0 ||
    Math.abs(points) > LIMITS.maxAdjustment
  ) {
    return `Adjust by ½ to ${LIMITS.maxAdjustment} points either way, in halves`;
  }
  sql.exec(
    "INSERT INTO adjustment (team_id, points, reason, created_at) VALUES (?, ?, ?, ?)",
    teamId,
    points,
    cleanText(reason ?? "", LIMITS.adjustmentReason) ?? "",
    now,
  );
  return null;
}

export function removeAdjustment(sql: SqlStorage, id: unknown): Result {
  if (typeof id !== "number") return "Bad adjustment";
  sql.exec("DELETE FROM adjustment WHERE id = ?", id);
  return null;
}

export function adjustments(sql: SqlStorage): Adjustment[] {
  return sql
    .exec<{ id: number; team_id: string; points: number; reason: string }>(
      "SELECT id, team_id, points, reason FROM adjustment ORDER BY id",
    )
    .toArray()
    .map((a) => ({ id: a.id, teamId: a.team_id, points: a.points, reason: a.reason }));
}

// ---- standings ----

/**
 * Competition ranking: equal points share a place ("=2nd"), and the next place is skipped.
 * tiebreak (distance from the tie-breaker answer, smaller is better) separates teams level on points;
 * a team with none comes after those with one.
 */
export function rank<T extends { points: number; name: string; tiebreak?: number }>(rows: T[]): (T & { position: number; joint: boolean })[] {
  const tb = (r: T) => r.tiebreak ?? Infinity;
  const sorted = [...rows].sort((a, b) => b.points - a.points || tb(a) - tb(b) || a.name.localeCompare(b.name));
  const key = (r: T) => `${r.points}|${tb(r)}`;
  const count = new Map<string, number>();
  for (const r of sorted) count.set(key(r), (count.get(key(r)) ?? 0) + 1);
  let position = 0;
  let prev: string | null = null;
  return sorted.map((r, i) => {
    if (key(r) !== prev) position = i + 1;
    prev = key(r);
    return { ...r, position, joint: (count.get(key(r)) ?? 0) > 1 };
  });
}

export function standings(sql: SqlStorage): Standing[] {
  const teams = sql.exec<{ id: string; name: string }>("SELECT id, name FROM team").toArray();
  const byRound = new Map<string, Record<number, number>>();
  const add = (teamId: string, roundId: number, pts: number) => {
    const m = byRound.get(teamId) ?? {};
    m[roundId] = (m[roundId] ?? 0) + pts;
    byRound.set(teamId, m);
  };
  const marks = new Map<string, number>();
  for (const r of sql
    .exec<{ team_id: string; round_id: number; s: number }>(
      `SELECT a.team_id, q.round_id, SUM(a.marks_awarded) AS s FROM answer a JOIN question q ON q.id = a.question_id
       WHERE q.revealed_at IS NOT NULL AND a.marks_awarded IS NOT NULL GROUP BY a.team_id, q.round_id`,
    )
    .toArray()) {
    marks.set(r.team_id, (marks.get(r.team_id) ?? 0) + r.s);
    add(r.team_id, r.round_id, r.s);
  }
  const docked = new Map<string, number>();
  for (const d of sql
    .exec<{ team_id: string; round_id: number | null; s: number }>(
      `SELECT d.team_id, q.round_id, SUM(d.points) AS s FROM deduction d LEFT JOIN question q ON q.id = d.question_id
       GROUP BY d.team_id, q.round_id`,
    )
    .toArray()) {
    docked.set(d.team_id, (docked.get(d.team_id) ?? 0) + d.s);
    if (d.round_id !== null) add(d.team_id, d.round_id, -d.s);
  }
  const adjusted = new Map(
    sql
      .exec<{ team_id: string; s: number }>("SELECT team_id, SUM(points) AS s FROM adjustment GROUP BY team_id")
      .toArray()
      .map((a) => [a.team_id, a.s]),
  );
  const tb = tiebreak.distances(sql);
  return rank(
    teams.map((t) => {
      const m = marks.get(t.id) ?? 0;
      const d = docked.get(t.id) ?? 0;
      const a = adjusted.get(t.id) ?? 0;
      return { teamId: t.id, name: t.name, marks: m, docked: d, adjusted: a, total: m - d + a, points: m - d + a, byRound: byRound.get(t.id) ?? {}, ...(tb.has(t.id) ? { tiebreak: tb.get(t.id)! } : {}) };
    }),
  ).map(({ points: _points, tiebreak: _tb, ...s }) => s);
}

// ---- scoreboards on the TV ----

type BoardRow = { tv_scoreboard: "total" | "round" | "final" | null; scoreboard_round_id: number | null; final_revealed: number };

function boardRow(sql: SqlStorage): BoardRow {
  return sql
    .exec<BoardRow>("SELECT tv_scoreboard, scoreboard_round_id, final_revealed FROM quiz WHERE id = 1")
    .one();
}

export function showScoreboard(sql: SqlStorage, mode: unknown, roundId: unknown): Result {
  const p = phase(sql);
  if (p !== "answers" && p !== "finished") return "Scoreboards are shown during the answers";
  if (p === "finished") return "The quiz has finished; reopen marking first";
  if ((mode === "total" || mode === "round") && boardRow(sql).tv_scoreboard === "final") tiebreak.leaveFinal(sql);
  if (mode === "total") {
    sql.exec("UPDATE quiz SET tv_scoreboard = 'total', scoreboard_round_id = NULL, divider_round_id = NULL WHERE id = 1");
    return null;
  }
  if (mode === "round") {
    if (typeof roundId !== "number") return "Pick a round";
    const r = sql.exec("SELECT 1 FROM round WHERE id = ? AND status = 'locked'", roundId).toArray();
    if (!r.length) return "That round hasn't been asked";
    sql.exec("UPDATE quiz SET tv_scoreboard = 'round', scoreboard_round_id = ?, divider_round_id = NULL WHERE id = 1", roundId);
    return null;
  }
  return "Unknown scoreboard";
}

export function hideScoreboard(sql: SqlStorage): Result {
  if (phase(sql) === "finished") return "The quiz has finished; reopen marking to go back";
  if (boardRow(sql).tv_scoreboard === "final") tiebreak.leaveFinal(sql);
  sql.exec("UPDATE quiz SET tv_scoreboard = NULL, scoreboard_round_id = NULL WHERE id = 1");
  return null;
}

export function startFinal(sql: SqlStorage): Result {
  const p = phase(sql);
  if (p === "finished") return null;
  if (p !== "answers") return "Start the answers first";
  sql.exec("UPDATE quiz SET tv_scoreboard = 'final', scoreboard_round_id = NULL, final_revealed = 0, divider_round_id = NULL WHERE id = 1");
  return null;
}

/** Reveals the next place from the bottom (a whole tie at once), or everything left. Finishes the quiz at the top. */
export function stepFinal(sql: SqlStorage, all: unknown): Result {
  const b = boardRow(sql);
  if (b.tv_scoreboard !== "final") return "Start the final scoreboard first";
  const tbStatus = tiebreak.status(sql);
  if (tbStatus === "open" || tbStatus === "locked") return "Finish the tie-breaker first (lock it and reveal the answer)";
  tiebreak.finish(sql);
  const ranked = standings(sql);
  const n = ranked.length;
  let revealed = b.final_revealed;
  if (all) revealed = n;
  else if (revealed < n) {
    // Next team up from the bottom, plus anyone tied with it.
    const next = ranked[n - 1 - revealed]!;
    revealed = n - ranked.findIndex((r) => r.position === next.position);
  }
  sql.exec("UPDATE quiz SET final_revealed = ? WHERE id = 1", revealed);
  if (revealed >= n) sql.exec("UPDATE quiz SET phase = 'finished' WHERE id = 1");
  return null;
}

/** Undo finishing (or leave the final reveal): back to marking. */
export function reopen(sql: SqlStorage): Result {
  const p = phase(sql);
  if (p !== "finished" && boardRow(sql).tv_scoreboard !== "final") return null;
  tiebreak.leaveFinal(sql);
  sql.exec("UPDATE quiz SET phase = 'answers', tv_scoreboard = NULL, final_revealed = 0, tv_stats = NULL WHERE id = 1");
  return null;
}

export function scoreboard(sql: SqlStorage): Scoreboard | undefined {
  const b = boardRow(sql);
  if (!b.tv_scoreboard) return undefined;
  const all = standings(sql);
  if (b.tv_scoreboard === "round") {
    const r = sql
      .exec<{ id: number; number: number; title: string }>("SELECT id, number, title FROM round WHERE id = ?", b.scoreboard_round_id)
      .toArray()[0];
    if (!r) return undefined;
    // Running scores: ranked on the total so far, with what each team scored in this round.
    const rows = all.map((s) => ({
      teamId: s.teamId,
      name: s.name,
      points: s.total,
      position: s.position,
      joint: s.joint,
      roundPoints: s.byRound[r.id] ?? 0,
    }));
    return { mode: "round", round: r, rows, teams: rows.length };
  }
  const rows = all.map((s) => ({ teamId: s.teamId, name: s.name, points: s.total, position: s.position, joint: s.joint }));
  if (b.tv_scoreboard === "final") {
    // Teams level on points but placed apart: the tie-breaker decided it.
    for (const r of rows) if (rows.some((o) => o !== r && o.points === r.points && o.position !== r.position)) Object.assign(r, { tiebreak: true });
    const shown = Math.min(b.final_revealed, rows.length);
    return { mode: "final", rows: rows.slice(rows.length - shown), teams: rows.length, complete: shown >= rows.length };
  }
  return { mode: "total", rows, teams: rows.length };
}

/** The teams sharing 1st place, if more than one. */
export function firstPlaceTie(sql: SqlStorage): { names: string[]; points: number } | null {
  const top = standings(sql).filter((s) => s.position === 1);
  return top.length > 1 ? { names: top.map((s) => s.name), points: top[0]!.total } : null;
}

export function finalPosition(sql: SqlStorage, teamId: string): { position: number; joint: boolean; of: number; total: number } | undefined {
  const all = standings(sql);
  const me = all.find((s) => s.teamId === teamId);
  return me ? { position: me.position, joint: me.joint, of: all.length, total: me.total } : undefined;
}
