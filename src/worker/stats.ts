// Fun stats for the end of the night, shown on the TV after the winner, one page at a time.
// Read-only over the quiz's database: nothing here touches answers, marks or scores.
//
// Speeds come from the answer change log (answer_edit, from migration 23): the time from a question
// going on screen (or its picture round opening) to the team saving the answer they ended on.
// "Edits" count changes to an answer already typed, except carrying on typing it (so a pause
// mid-word doesn't count). A wine answer's five details are compared one by one.

import { formatMarks, parseWine, questionTag, wineFieldMatches, type RoundType, type StatAward, type StatsPage, type StatsView } from "../shared/protocol";
import { awaySummary } from "./asking";
import { roundTypeSql } from "./schema";

type Result = string | null;

interface Q {
  id: number;
  number: number;
  text: string;
  expected: string;
  max: number;
  roundId: number;
  roundNumber: number;
  roundTitle: string;
  type: RoundType;
  /** When teams could first see it: shown on screen, or (picture rounds) the round opened. */
  start: number | null;
}

interface A {
  teamId: string;
  questionId: number;
  text: string;
  marks: number | null;
}

/** Speeds over this are left out: a team coming back to an answer much later isn't a "speed". */
const MAX_SPEED_MS = 30 * 60 * 1000;
/** A team needs this many full-mark answers with a time for "Quickest team". */
const MIN_FOR_AVERAGE = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function seconds(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

function qName(q: Q): string {
  const round = `Round ${q.roundNumber}${q.roundTitle ? ` (${q.roundTitle})` : ""}`;
  return q.type === "wine" ? `${round}, Wine ${q.number}` : `${round}, Q${questionTag(q.type, q.number).replace(/[()]/g, "")}`;
}

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Does `next` just carry on typing `prev` (or is `prev` blank)? Case and trailing spaces ignored. */
function extends_(prev: string, next: string): boolean {
  const p = prev.trim().toLowerCase();
  return !p || next.trim().toLowerCase().startsWith(p);
}

/** Edits to one answer, from its log in order. */
export function countEdits(texts: string[], wine: boolean): number {
  let n = 0;
  let prev = "";
  for (const t of texts) {
    if (prev.trim()) {
      const changed = wine ? parseWine(prev).some((p, i) => !extends_(p, parseWine(t)[i]!)) : !extends_(prev, t);
      if (changed) n++;
    }
    prev = t;
  }
  return n;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Every team that shares the best value. */
function best<T>(items: T[], value: (t: T) => number, lowest: boolean): T[] {
  if (!items.length) return [];
  const vals = items.map(value);
  const target = lowest ? Math.min(...vals) : Math.max(...vals);
  return items.filter((_, i) => Math.abs(vals[i]! - target) < 1e-9);
}

/** Every stats page with something to show, in order. */
export function pages(sql: SqlStorage): StatsPage[] {
  const teams = sql.exec<{ id: string; name: string }>("SELECT id, name FROM team ORDER BY created_at").toArray();
  if (!teams.length) return [];
  const name = new Map(teams.map((t) => [t.id, t.name]));
  const qs = sql
    .exec<{
      id: number;
      number: number;
      text: string;
      expected_answer: string;
      max_marks: number;
      round_id: number;
      round_number: number;
      round_title: string;
      type: RoundType;
      first_shown_at: number | null;
      opened_at: number | null;
    }>(
      `SELECT q.id, q.number, q.text, q.expected_answer, q.max_marks, q.first_shown_at,
              r.id AS round_id, r.number AS round_number, r.title AS round_title, ${roundTypeSql("r")} AS type, r.opened_at
       FROM question q JOIN round r ON r.id = q.round_id
       WHERE q.revealed_at IS NOT NULL ORDER BY r.opened_at, r.number, q.number`,
    )
    .toArray()
    .map(
      (q): Q => ({
        id: q.id,
        number: q.number,
        text: q.text,
        expected: q.expected_answer,
        max: q.max_marks,
        roundId: q.round_id,
        roundNumber: q.round_number,
        roundTitle: q.round_title,
        type: q.type,
        start: q.type === "picture" ? q.opened_at : (q.first_shown_at ?? null),
      }),
    );
  if (!qs.length) return [];
  const byId = new Map(qs.map((q) => [q.id, q]));
  const answers = sql
    .exec<{ team_id: string; question_id: number; text: string; marks: number | null }>(
      "SELECT team_id, question_id, text, marks_awarded AS marks FROM answer",
    )
    .toArray()
    .filter((a) => name.has(a.team_id) && byId.has(a.question_id))
    .map((a): A => ({ teamId: a.team_id, questionId: a.question_id, text: a.text, marks: a.marks }));
  const answerOf = new Map(answers.map((a) => [`${a.teamId}:${a.questionId}`, a]));

  // The change log, per answer, oldest first.
  const log = new Map<string, { text: string; at: number }[]>();
  for (const e of sql
    .exec<{ team_id: string; question_id: number; text: string; at: number }>(
      "SELECT team_id, question_id, text, at FROM answer_edit ORDER BY id",
    )
    .toArray()) {
    if (!name.has(e.team_id) || !byId.has(e.question_id)) continue;
    const k = `${e.team_id}:${e.question_id}`;
    const list = log.get(k) ?? [];
    list.push({ text: e.text, at: e.at });
    log.set(k, list);
  }

  const out: StatsPage[] = [];

  // ---- speed ----
  const speeds: { teamId: string; q: Q; ms: number; text: string }[] = [];
  for (const a of answers) {
    const q = byId.get(a.questionId)!;
    const entries = log.get(`${a.teamId}:${a.questionId}`);
    if (!entries?.length || q.start === null || a.marks === null || a.marks < q.max || !a.text.trim()) continue;
    // When they saved the answer they ended on (the last change in the log).
    const last = entries.at(-1)!;
    if (last.text !== a.text) continue;
    const ms = last.at - q.start;
    if (ms <= 0 || ms > MAX_SPEED_MS) continue;
    speeds.push({ teamId: a.teamId, q, ms, text: a.text });
  }
  const speed: StatAward[] = [];
  if (speeds.length) {
    const top = best(speeds, (s) => s.ms, true);
    speed.push({
      title: "Fastest correct answer",
      teams: [...new Set(top.map((s) => name.get(s.teamId)!))],
      value: seconds(top[0]!.ms),
      detail: `${qName(top[0]!.q)}: “${short(top[0]!.text, 60)}”`,
    });
    const perTeam = teams
      .map((t) => ({ t, list: speeds.filter((s) => s.teamId === t.id).map((s) => s.ms) }))
      .filter((x) => x.list.length >= MIN_FOR_AVERAGE)
      .map((x) => ({ ...x, m: median(x.list) }));
    if (perTeam.length > 1) {
      const quick = best(perTeam, (x) => x.m, true);
      speed.push({
        title: "Quickest team",
        teams: quick.map((x) => x.t.name),
        value: seconds(quick[0]!.m),
        detail: "Typical time to a right answer",
      });
    }
    const slow = best(speeds, (s) => s.ms, false);
    if (speeds.length > 1 && slow[0]!.ms > top[0]!.ms) {
      speed.push({
        title: "Slowest correct answer",
        teams: [...new Set(slow.map((s) => name.get(s.teamId)!))],
        value: seconds(slow[0]!.ms),
        detail: `${qName(slow[0]!.q)}: “${short(slow[0]!.text, 60)}”`,
      });
    }
    if (perTeam.length > 1) {
      const slowest = best(perTeam, (x) => x.m, false);
      if (slowest.length < perTeam.length) {
        speed.push({ title: "Slowest team", teams: slowest.map((x) => x.t.name), value: seconds(slowest[0]!.m), detail: "Typical time to a right answer" });
      }
    }
  }
  if (speed.length) out.push({ title: "Quick on the draw", awards: speed });

  // ---- second thoughts ----
  if (log.size) {
    const edits = new Map<string, number>();
    let most: { teamId: string; q: Q; n: number }[] = [];
    for (const [k, entries] of log) {
      const [teamId, qid] = [k.slice(0, k.lastIndexOf(":")), Number(k.slice(k.lastIndexOf(":") + 1))];
      const q = byId.get(qid)!;
      const n = countEdits(
        entries.map((e) => e.text),
        q.type === "wine",
      );
      edits.set(teamId, (edits.get(teamId) ?? 0) + n);
      if (n > 0) {
        if (!most.length || n > most[0]!.n) most = [{ teamId, q, n }];
        else if (n === most[0]!.n) most.push({ teamId, q, n });
      }
    }
    // Only teams that answered something are in the running.
    const answered = teams.filter((t) => [...log.keys()].some((k) => k.startsWith(`${t.id}:`)));
    const awards: StatAward[] = [];
    if (answered.length) {
      const fewest = best(answered, (t) => edits.get(t.id) ?? 0, true);
      const n = edits.get(fewest[0]!.id) ?? 0;
      awards.push({
        title: "Most decisive",
        teams: fewest.map((t) => t.name),
        value: plural(n, "edit"),
        detail: n === 0 ? "Never changed an answer all night" : "Fewest changes to their answers",
      });
    }
    if (answered.length > 1) {
      const top = best(answered, (t) => edits.get(t.id) ?? 0, false);
      const n = edits.get(top[0]!.id) ?? 0;
      if (n > 0 && top.length < answered.length) {
        awards.push({ title: "Most indecisive", teams: top.map((t) => t.name), value: plural(n, "edit"), detail: "Most changes to their answers" });
      }
    }
    if (most.length && most[0]!.n >= 2) {
      const m = most[0]!;
      const a = answerOf.get(`${m.teamId}:${m.q.id}`);
      const verdict = a?.marks == null ? "" : a.marks >= m.q.max ? " (and got it right)" : a.marks > 0 ? " (and got some of it)" : " (and still got it wrong)";
      awards.push({
        title: "Most rewritten answer",
        teams: [...new Set(most.map((x) => name.get(x.teamId)!))],
        value: plural(m.n, "edit"),
        detail: `${qName(m.q)}${a?.text ? `: ended on “${short(a.text, 50)}”` : ""}${most.length === 1 ? verdict : ""}`,
      });
    }
    if (awards.length) out.push({ title: "Second thoughts", awards });
  }

  // ---- the questions ----
  {
    const awards: StatAward[] = [];
    const right = (q: Q) => answers.filter((a) => a.questionId === q.id && (a.marks ?? 0) >= q.max).length;
    const scored = (q: Q) => answers.filter((a) => a.questionId === q.id && (a.marks ?? 0) > 0).length;
    const nonWine = qs.filter((q) => q.type !== "wine");
    if (nonWine.length) {
      const hard = best(nonWine, (q) => right(q) * 1000 + scored(q), true)[0]!;
      const n = right(hard);
      awards.push({
        title: "Hardest question",
        teams: [],
        value: n === 0 ? "Nobody got it" : `Only ${n} of ${teams.length}`,
        detail: `${qName(hard)}${hard.text ? `: ${short(hard.text)}` : ""}${hard.expected ? ` Answer: ${short(hard.expected, 50)}` : ""}`,
      });
    }
    // Everyone got it: questions every team got full marks on, plus wine details (grape, country,
    // year, region) every team matched. A wine's colour is too easy to count.
    const all = nonWine.filter((q) => right(q) === teams.length).length;
    let wineAll = 0;
    for (const q of qs.filter((x) => x.type === "wine")) {
      const correct = parseWine(q.expected);
      for (let f = 1; f < correct.length; f++) {
        if (correct[f] && teams.every((t) => wineFieldMatches(parseWine(answerOf.get(`${t.id}:${q.id}`)?.text)[f]!, correct[f]!))) wineAll++;
      }
    }
    if (teams.length > 1 && all + wineAll > 0) {
      const what = [all ? plural(all, "question") : "", wineAll ? plural(wineAll, "wine detail") : ""].filter(Boolean).join(" + ");
      awards.push({
        title: "Everyone got it",
        teams: [],
        value: what,
        detail: `Every team got ${all + wineAll === 1 ? "it" : "them"} right${wineAll ? " (wine colours not counted)" : ""}`,
      });
    }
    // Best round: the highest share of a round's marks by any team.
    const rounds = [...new Set(qs.map((q) => q.roundId))];
    const rows: { teamId: string; roundId: number; pct: number; pts: number; max: number }[] = [];
    for (const rid of rounds) {
      const inRound = qs.filter((q) => q.roundId === rid);
      const max = inRound.reduce((s, q) => s + q.max, 0);
      if (!max) continue;
      for (const t of teams) {
        const pts = inRound.reduce((s, q) => s + (answerOf.get(`${t.id}:${q.id}`)?.marks ?? 0), 0);
        rows.push({ teamId: t.id, roundId: rid, pct: pts / max, pts, max });
      }
    }
    const top = best(rows, (r) => r.pct, false).filter((r) => r.pts > 0);
    const topTeams = [...new Set(top.map((x) => name.get(x.teamId)!))];
    // Not an award if (nearly) everyone shares it.
    if (top.length && topTeams.length <= Math.min(3, teams.length - 1)) {
      const r = qs.find((q) => q.roundId === top[0]!.roundId)!;
      const perfect = top[0]!.pct >= 1 - 1e-9;
      const roundIds = new Set(top.map((x) => x.roundId));
      const where = roundIds.size === 1 ? `Round ${r.roundNumber}${r.roundTitle ? ` (${r.roundTitle})` : ""}` : plural(roundIds.size, "round");
      awards.push({
        title: perfect ? (top.length > 1 ? "Perfect rounds" : "Perfect round") : "Best round",
        teams: topTeams,
        value: top.length === 1 || roundIds.size === 1 ? `${formatMarks(top[0]!.pts)} / ${formatMarks(top[0]!.max)}` : `${Math.round(top[0]!.pct * 100)}%`,
        detail: where,
      });
    }
    if (awards.length) out.push({ title: "The questions", awards });
  }

  // ---- odds and ends ----
  {
    const awards: StatAward[] = [];
    const away = new Map<string, number>();
    for (const a of awaySummary(sql)) if (name.has(a.teamId)) away.set(a.teamId, (away.get(a.teamId) ?? 0) + a.count);
    if (away.size) {
      const list = [...away.entries()].map(([teamId, n]) => ({ teamId, n }));
      const top = best(list, (x) => x.n, false);
      if (top.length <= Math.min(3, teams.length - 1) || teams.length === 1) awards.push({ title: "Most often left the quiz", teams: top.map((x) => name.get(x.teamId)!), value: `${top[0]!.n}×`, detail: "Wandered off the quiz page the most" });
    } else if (teams.length > 1) {
      awards.push({ title: "Glued to the quiz", teams: [], value: "Everyone", detail: "Nobody left the quiz page all night" });
    }
    const wordy = answers.filter((a) => a.text.trim() && byId.get(a.questionId)!.type !== "wine");
    if (wordy.length) {
      const top = best(wordy, (a) => a.text.trim().length, false)[0]!;
      if (top.text.trim().length >= 20) {
        awards.push({ title: "Longest answer", teams: [name.get(top.teamId)!], value: plural(top.text.trim().length, "character"), detail: `“${short(top.text.trim(), 80)}”` });
      }
    }
    const docked = sql
      .exec<{ team_id: string; s: number }>("SELECT team_id, SUM(points) AS s FROM deduction GROUP BY team_id")
      .toArray()
      .filter((d) => name.has(d.team_id) && d.s > 0);
    if (docked.length) {
      const top = best(docked, (d) => d.s, false);
      awards.push({ title: "Most points docked", teams: top.map((d) => name.get(d.team_id)!), value: formatMarks(top[0]!.s), detail: "The quiz master's least favourite" });
    }
    if (awards.length) out.push({ title: "Odds and ends", awards });
  }

  return out;
}

function shownIndex(sql: SqlStorage): number | null {
  return sql.exec<{ i: number | null }>("SELECT tv_stats AS i FROM quiz WHERE id = 1").one().i;
}

/** The stats page on the TV, if one is up. */
export function view(sql: SqlStorage): StatsView | undefined {
  const i = shownIndex(sql);
  if (i === null) return undefined;
  const all = pages(sql);
  const page = all[Math.min(i, all.length - 1)];
  return page ? { index: Math.min(i, all.length - 1), total: all.length, page } : undefined;
}

/** Puts stats page i on the TV, or takes the stats off (null). Only once the quiz has finished. */
export function show(sql: SqlStorage, index: number | null): Result {
  if (index !== null) {
    const p = sql.exec<{ phase: string }>("SELECT phase FROM quiz WHERE id = 1").one().phase;
    if (p !== "finished") return "The stats come after the final scores";
    const n = pages(sql).length;
    if (!n) return "There are no stats to show";
    index = Math.max(0, Math.min(n - 1, index));
  }
  sql.exec("UPDATE quiz SET tv_stats = ? WHERE id = 1", index);
  return null;
}

/** Shown stats page, for the Next button. */
export function current(sql: SqlStorage): { index: number | null; total: number; titles: string[] } {
  const all = pages(sql);
  return { index: shownIndex(sql), total: all.length, titles: all.map((p) => p.title) };
}
