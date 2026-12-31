// Running the night with one button. Works out the next step from where the quiz is, and takes it:
//
// Asking, for each round in order:   divider → open round → show each question
//                                    (rounds stay open so teams can change answers; all are locked after the last round)
// Then:                               start the answers
// Answers, for each round as asked:  divider → each question (show, then reveal answers) → running scores
// Then:                               final scoreboard, one place at a time
//
// Every step is also available by hand elsewhere; this only chains them.

import { formatMarks, questionTag, type Divider, type NextStep, type RoundStatus, type RoundType } from "../shared/protocol";
import * as answers from "./answers";
import { roundTypeSql } from "./schema";
import * as asking from "./asking";
import * as scoring from "./scoring";
import * as stats from "./stats";
import * as tiebreak from "./tiebreak";

type Result = string | null;

interface Step extends NextStep {
  run: () => Result;
}

type QuizRow = {
  phase: string;
  divider_round_id: number | null;
  current_question_id: number | null;
  tv_scoreboard: "total" | "round" | "final" | null;
  scoreboard_round_id: number | null;
};

type RoundRow = { id: number; number: number; title: string; type: RoundType; status: RoundStatus; keep_on_tv: number };

const tieText = (t: { names: string[]; points: number }) =>
  `Tie for 1st: ${t.names.slice(0, -1).join(", ")} and ${t.names.at(-1)} on ${formatMarks(t.points)} point${t.points === 1 ? "" : "s"}.`;

const roundName = (r: { number: number; title: string }) => `Round ${r.number}${r.title ? ` (${r.title})` : ""}`;

function quiz(sql: SqlStorage): QuizRow {
  return sql
    .exec<QuizRow>(
      "SELECT phase, divider_round_id, current_question_id, tv_scoreboard, scoreboard_round_id FROM quiz WHERE id = 1",
    )
    .one();
}

function rounds(sql: SqlStorage): (RoundRow & { questions: number })[] {
  return sql
    .exec<RoundRow & { questions: number }>(
      `SELECT r.id, r.number, r.title, ${roundTypeSql("r")} AS type, r.status, r.keep_on_tv, (SELECT COUNT(*) FROM question q WHERE q.round_id = r.id) AS questions
       FROM round r ORDER BY r.number`,
    )
    .toArray();
}

/** Answers still to mark for these questions: every team needs a mark on each (a blank counts too). */
function unmarked(sql: SqlStorage, questionIds: number[]): number {
  if (!questionIds.length) return 0;
  const teams = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM team").one().n;
  const ids = questionIds.join(",");
  const marked = sql
    .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM answer a JOIN team t ON t.id = a.team_id WHERE a.question_id IN (${ids}) AND a.marks_awarded IS NOT NULL`)
    .one().n;
  return Math.max(0, teams * questionIds.length - marked);
}

const unmarkedText = (n: number, where: string) =>
  `${n} answer${n === 1 ? "" : "s"} ${where} ${n === 1 ? "isn't" : "aren't"} marked yet. Unmarked answers score 0. Mark them first (✓ ½ ✗), or carry on anyway.`;

/** Adds an unmarked-answers warning (with a confirm) to a step that moves on from marking. */
function guardMarks(step: Step, n: number, where: string): Step {
  if (!n) return step;
  return { ...step, warning: [unmarkedText(n, where), step.warning].filter(Boolean).join(" "), confirm: true };
}

function setDivider(sql: SqlStorage, roundId: number | null): void {
  sql.exec("UPDATE quiz SET divider_round_id = ? WHERE id = 1", roundId);
}

export function nextStep(sql: SqlStorage, now = Date.now()): Step | null {
  const q = quiz(sql);
  if (q.phase === "finished") return statsStep(sql);
  return q.phase === "answers" ? answersStep(sql, q) : askingStep(sql, q, now);
}

/** After the winner: the stats pages on the TV one at a time, then back to the final scores. */
function statsStep(sql: SqlStorage): Step | null {
  let s: ReturnType<typeof stats.current>;
  try {
    s = stats.current(sql);
  } catch (e) {
    console.error("stats failed", e);
    return null;
  }
  if (!s.total) return null;
  if (s.index === null) {
    return {
      label: "Show the quiz stats",
      detail: `Puts ${s.total === 1 ? "a page" : `${s.total} pages`} of fun stats from the night on the TV, over the final scores: ${s.titles.join(", ")}.`,
      run: () => stats.show(sql, 0),
    };
  }
  const i = Math.min(s.index, s.total - 1);
  if (i < s.total - 1) {
    return { label: `Next stats page: ${s.titles[i + 1]}`, detail: `Page ${i + 2} of ${s.total} on the TV.`, run: () => stats.show(sql, i + 1) };
  }
  return { label: "Back to the final scores", detail: "Takes the stats off the TV and shows the final scores again.", run: () => stats.show(sql, null) };
}

function askingStep(sql: SqlStorage, q: QuizRow, now: number): Step | null {
  const all = rounds(sql);
  const divider = all.find((r) => r.id === q.divider_round_id);
  if (divider?.status === "pending") {
    const detail =
      divider.type === "picture"
        ? "Puts the pictures on the TV and lets teams type answers on their phones."
        : divider.type === "scenario"
          ? "Puts the scenario on the TV and the phones, and lets teams type answers. The questions follow as you show them."
          : "Lets teams type answers on their phones. The TV shows the questions as you show them.";
    return { label: `Open ${roundName(divider)} on the phones`, detail, run: () => asking.openRound(sql, divider.id, now) };
  }
  // Rounds stay open as the quiz moves on, so teams can go back and change answers to earlier
  // rounds. Next only locks once nothing is left to ask, and then locks every open round at once,
  // before any answers are shown. A single round can still be locked by hand on the Run tab.
  const openRounds = all.filter((r) => r.status === "open");
  for (const open of openRounds) {
    if (open.type === "picture") continue;
    const unshown = sql
      .exec<{ id: number; number: number }>(
        "SELECT id, number FROM question WHERE round_id = ? AND shown_at IS NULL ORDER BY number LIMIT 1",
        open.id,
      )
      .toArray()[0];
    if (!unshown) continue;
    const which = open.type === "scenario" ? `question ${questionTag(open.type, unshown.number)}` : `question ${unshown.number}`;
    if (open.type === "wine") {
      return { label: `Show Wine ${unshown.number} on screen`, detail: `Puts Wine ${unshown.number} on the TV and gives every phone its five boxes.`, run: () => asking.showQuestion(sql, unshown.id, true, now) };
    }
    return { label: `Show ${which} on screen`, detail: `Adds ${which} to the TV and to every phone.`, run: () => asking.showQuestion(sql, unshown.id, true, now) };
  }
  const pending = all.find((r) => r.status === "pending" && r.questions > 0);
  if (pending) {
    const stillOpen = openRounds.length
      ? ` ${openRounds.length === 1 ? `${roundName(openRounds[0]!)} stays` : "Earlier rounds stay"} open, so teams can still change those answers.`
      : "";
    return {
      label: `Introduce ${roundName(pending)}`,
      detail: `Puts this round's title card on the TV. Phones don't change until you open it.${stillOpen}`,
      run: () => {
        setDivider(sql, pending.id);
        return null;
      },
    };
  }
  if (openRounds.length) {
    // Kept picture rounds last, so the TV ends on the locked picture round as before.
    const kept = (r: RoundRow) => r.type === "picture" && r.keep_on_tv === 1;
    const order = [...openRounds.filter((r) => !kept(r)), ...openRounds.filter(kept)];
    const label = order.length === 1 ? `Lock ${roundName(order[0]!)}` : `Lock all ${order.length} open rounds`;
    return {
      label,
      detail: "Every round is asked. Stops teams changing any answers, ready for the answers. Phones flash the locked ring.",
      run: () => {
        for (const r of order) {
          const err = asking.lockRound(sql, r.id, now);
          if (err) return err;
        }
        return null;
      },
    };
  }
  if (all.some((r) => r.status === "locked")) {
    return {
      label: "Start the answers",
      detail: "Ends the asking and puts the answers title card for the first round on the TV.",
      run: () => {
        const err = answers.startAnswers(sql);
        if (err) return err;
        const step = answers.sequence(sql)[0];
        if (step) setDivider(sql, step.roundId);
        return null;
      },
    };
  }
  return null;
}

function answersStep(sql: SqlStorage, q: QuizRow): Step | null {
  const seq = answers.sequence(sql);
  const order = [...new Set(seq.map((s) => s.roundId))];
  const name = (id: number) => {
    const r = sql.exec<{ number: number; title: string }>("SELECT number, title FROM round WHERE id = ?", id).toArray()[0];
    return r ? roundName(r) : "the next round";
  };

  if (q.tv_scoreboard === "final") {
    const board = scoring.scoreboard(sql);
    if (board?.complete) return null;
    const tb = tiebreak.status(sql);
    if (tb === "open") return { label: "Lock the tie-breaker", detail: "Stops the tied teams changing their guesses.", run: () => tiebreak.lock(sql) };
    if (tb === "locked") return { label: "Reveal the tie-breaker answer", detail: "Shows the answer and each team's guess on the TV. The nearest guess takes 1st.", run: () => tiebreak.reveal(sql) };
    const tie = scoring.firstPlaceTie(sql);
    // The next press reveals 1st when every place below it is already showing.
    const ranked = scoring.standings(sql);
    const top = ranked.filter((r) => r.position === 1);
    const firstNext = (board?.rows.length ?? 0) >= ranked.length - top.length;
    if (tie && firstNext && tb === "none" && tiebreak.isReady(sql)) {
      return {
        label: "Ask the tie-breaker",
        detail: "Puts the tie-breaker question on the TV and on the tied teams' phones.",
        warning: `${tieText(tie)} Next puts the tie-breaker question on the TV and on their phones; the nearest answer takes 1st.`,
        run: () => tiebreak.ask(sql, top.map((t) => t.teamId)),
      };
    }
    if (tie && firstNext) {
      return {
        label: "Reveal the joint winners",
        detail: "Shows 1st place on the TV and finishes the quiz.",
        warning: `${tieText(tie)} This finishes the quiz with joint winners.${tb === "none" ? " For a tie-breaker, write one in Questions → Tie-breaker, or ask one aloud and add the points in Scores → Adjustments." : " The tie-breaker didn't separate them: add points in Scores → Adjustments to split them."}`,
        confirm: true,
        run: () => scoring.stepFinal(sql, false),
      };
    }
    const hint = tiebreak.isReady(sql) && tb === "none" ? " The tie-breaker question comes before 1st is revealed." : " Run any tie-breaker before you reveal 1st.";
    return { label: "Reveal the next place", detail: firstNext ? "Shows the winner on the TV and finishes the quiz." : "Adds the next team up the table to the final scores on the TV.", run: () => scoring.stepFinal(sql, false), ...(tie ? { warning: `${tieText(tie)}${hint}` } : {}) };
  }
  if (q.tv_scoreboard === "round" && q.scoreboard_round_id !== null) {
    const nextRound = order[order.indexOf(q.scoreboard_round_id) + 1];
    if (nextRound === undefined) {
      const tie = scoring.firstPlaceTie(sql);
      const step: Step = {
        label: "Start the final scores",
        detail: "Clears the TV for the final table. Each press after this reveals one place, from last to 1st.",
        run: () => scoring.startFinal(sql),
        ...(tie
          ? {
              warning: tiebreak.isReady(sql)
                ? `${tieText(tie)} If it's still tied when you get to 1st, Next asks your tie-breaker question.`
                : `${tieText(tie)} No tie-breaker question is written (Questions → Tie-breaker). Or ask one aloud and add the points in Scores → Adjustments.`,
            }
          : {}),
      };
      return guardMarks(step, unmarked(sql, seq.map((x) => x.questionId)), "in the quiz");
    }
    return {
      label: `Introduce the answers to ${name(nextRound)}`,
      detail: "Takes the scores off the TV and shows this round's answers title card.",
      run: () => {
        scoring.hideScoreboard(sql);
        const first = seq.find((s) => s.roundId === nextRound)!;
        answers.gotoQuestion(sql, first.questionId);
        setDivider(sql, nextRound);
        return null;
      },
    };
  }
  if (q.tv_scoreboard === "total") return { label: "Take the scores off the TV", detail: "Goes back to the question you were on.", run: () => scoring.hideScoreboard(sql) };

  const i = seq.findIndex((s) => s.questionId === q.current_question_id);
  const cur = seq[i];
  if (!cur) return null;
  /** "question 3", "question (c)" in a scenario round, or "Wine 3" in a wine round. */
  const qName = (id: number) => {
    const r = sql
      .exec<{ n: number; type: RoundType }>(`SELECT q.number AS n, ${roundTypeSql("r")} AS type FROM question q JOIN round r ON r.id = q.round_id WHERE q.id = ?`, id)
      .one();
    return r.type === "wine" ? `Wine ${r.n}` : `question ${questionTag(r.type, r.n)}`;
  };
  if (q.divider_round_id !== null) {
    return {
      label: `Show ${qName(cur.questionId)}`,
      detail: "Swaps the title card for the question. Teams' answers stay hidden until you reveal them.",
      run: () => {
        setDivider(sql, null);
        return null;
      },
    };
  }
  const revealed = sql.exec("SELECT 1 FROM question WHERE id = ? AND revealed_at IS NOT NULL", cur.questionId).toArray().length > 0;
  if (!revealed) return { label: "Reveal the answers", detail: "Shows the correct answer and every team's answer on the TV, with your marks.", run: () => answers.reveal(sql) };
  const next = seq[i + 1];
  if (next && next.roundId === cur.roundId) {
    return guardMarks(
      { label: `Go to ${qName(next.questionId)}`, detail: "Moves the TV on to the next question. Answers stay hidden until you reveal them.", run: () => answers.gotoQuestion(sql, next.questionId) },
      unmarked(sql, [cur.questionId]),
      "to this question",
    );
  }
  const inRound = seq.filter((x) => x.roundId === cur.roundId).map((x) => x.questionId);
  return guardMarks(
    { label: `Show the scores after ${name(cur.roundId)}`, detail: "That was the last question in this round. Puts the running totals on the TV.", run: () => scoring.showScoreboard(sql, "round", cur.roundId) },
    unmarked(sql, inRound),
    "in this round",
  );
}

/**
 * Takes the next step. With expect (the label the quiz master pressed), does nothing unless that is
 * still the next step, so a double tap or a second admin device can't skip a step.
 */
export function next(sql: SqlStorage, now = Date.now(), expect?: string): Result {
  const step = nextStep(sql, now);
  if (expect !== undefined && step?.label !== expect) return null;
  return step ? step.run() : "Nothing left to do";
}

/** The divider slide on the TV, if one is up. */
export function divider(sql: SqlStorage): Divider | undefined {
  const q = quiz(sql);
  if (q.divider_round_id === null) return undefined;
  const r = sql
    .exec<{ id: number; number: number; title: string; type: RoundType }>(
      `SELECT id, number, title, ${roundTypeSql()} AS type FROM round WHERE id = ?`,
      q.divider_round_id,
    )
    .toArray()[0];
  return r ? { round: r, answers: q.phase === "answers" } : undefined;
}
