import type { StateSync } from "../../shared/protocol";

/** Where the quiz is, in plain words, for the admin header (e.g. "Asking questions: Round 2 of 5"). */
export function stage(sync: StateSync): string {
  const rounds = sync.setup?.rounds ?? [];
  const of = rounds.length ? ` of ${rounds.length}` : "";
  const phase = sync.quiz.phase;
  if (phase === "finished") return "Finished: final scores are up";
  if (sync.tiebreak) return "Tie-breaker for 1st";
  if (sync.scoreboard?.mode === "final") return "Final scores, revealing one place at a time";
  if (phase === "answers") {
    const r = sync.divider?.round ?? sync.answersView?.round ?? (sync.scoreboard?.round ?? null);
    return r ? `Going through the answers: Round ${r.number}${of}` : "Going through the answers";
  }
  if (!sync.divider && rounds.length && rounds.every((r) => r.status === "pending")) return "Not started yet";
  const open = rounds.filter((r) => r.status === "open").sort((a, b) => a.number - b.number);
  const asking = sync.divider?.round ?? (sync.current?.status === "open" ? sync.current : null) ?? open.at(-1) ?? null;
  if (asking) return `Asking questions: Round ${asking.number}${of}`;
  if (rounds.length && rounds.every((r) => r.status !== "pending" || r.questions.length === 0)) return "Asking questions: all rounds asked";
  return rounds.length ? "Asking questions: between rounds" : "Not started yet: add rounds on the Questions tab";
}

/** A round's status as the quiz master would say it. */
export const roundStatusText: Record<string, string> = {
  pending: "Not asked",
  open: "Open on phones",
  locked: "Locked",
  revealing: "Answers",
  done: "Done",
};
