// CSV exports for the quiz master: every answer with its mark, and the final scores.

import { standings } from "./scoring";

/** Quotes a cell; neutralises spreadsheet formulas (team answers are typed by the public). */
function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(rows: (string | number | null | undefined)[][]): string {
  // BOM so Excel opens it as UTF-8.
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function answersCsv(sql: SqlStorage): string {
  const rows: (string | number | null)[][] = [
    ["Round", "Round title", "Question", "Question text", "Correct answer", "Max marks", "Team", "Answer", "Marks", "Revealed", "Hidden on TV", "Docked", "Dock reasons", "Last edited (UTC)"],
  ];
  const teams = sql.exec<{ id: string; name: string }>("SELECT id, name FROM team ORDER BY created_at").toArray();
  const questions = sql
    .exec<{ id: number; rn: number; rt: string; qn: number; text: string; correct: string; max: number; revealed: number | null }>(
      `SELECT q.id, r.number AS rn, r.title AS rt, q.number AS qn, q.text, q.expected_answer AS correct, q.max_marks AS max,
              q.revealed_at AS revealed
       FROM question q JOIN round r ON r.id = q.round_id WHERE r.status != 'pending' ORDER BY r.number, q.number`,
    )
    .toArray();
  const answers = new Map(
    sql
      .exec<{ team_id: string; question_id: number; text: string; marks: number | null; hidden: number; updated_at: number }>(
        "SELECT team_id, question_id, text, marks_awarded AS marks, hidden_on_tv AS hidden, updated_at FROM answer",
      )
      .toArray()
      .map((a) => [`${a.team_id}:${a.question_id}`, a]),
  );
  const docks = new Map<string, { points: number; reason: string }[]>();
  for (const d of sql
    .exec<{ team_id: string; question_id: number | null; points: number; reason: string }>(
      "SELECT team_id, question_id, points, reason FROM deduction WHERE question_id IS NOT NULL ORDER BY id",
    )
    .toArray()) {
    const k = `${d.team_id}:${d.question_id}`;
    docks.set(k, [...(docks.get(k) ?? []), d]);
  }
  for (const q of questions) {
    for (const t of teams) {
      const a = answers.get(`${t.id}:${q.id}`);
      const d = docks.get(`${t.id}:${q.id}`) ?? [];
      rows.push([
        q.rn,
        q.rt,
        q.qn,
        q.text,
        q.correct,
        q.max,
        t.name,
        a?.text ?? "",
        a?.marks ?? null,
        q.revealed ? "yes" : "no",
        a?.hidden ? "yes" : "no",
        d.length ? d.reduce((s, x) => s + x.points, 0) : null,
        d.map((x) => x.reason).filter(Boolean).join("; "),
        a?.updated_at ? new Date(a.updated_at).toISOString().replace("T", " ").slice(0, 19) : "",
      ]);
    }
  }
  return csv(rows);
}

export function scoresCsv(sql: SqlStorage): string {
  const rounds = sql
    .exec<{ id: number; number: number; title: string }>("SELECT id, number, title FROM round WHERE status != 'pending' ORDER BY number")
    .toArray();
  const rows: (string | number | null)[][] = [
    ["Position", "Joint", "Team", ...rounds.map((r) => `Round ${r.number}${r.title ? ` (${r.title})` : ""}`), "Marks", "Docked", "Adjustments", "Total"],
  ];
  for (const s of standings(sql)) {
    rows.push([
      s.position,
      s.joint ? "yes" : "",
      s.name,
      ...rounds.map((r) => s.byRound[r.id] ?? 0),
      s.marks,
      s.docked,
      s.adjusted,
      s.total,
    ]);
  }
  const adj = sql
    .exec<{ name: string; points: number; reason: string }>(
      "SELECT t.name, a.points, a.reason FROM adjustment a JOIN team t ON t.id = a.team_id ORDER BY a.id",
    )
    .toArray();
  if (adj.length) {
    rows.push([], ["Adjustments"], ["Team", "Points", "Reason"]);
    for (const a of adj) rows.push([a.name, a.points, a.reason]);
  }
  return csv(rows);
}
