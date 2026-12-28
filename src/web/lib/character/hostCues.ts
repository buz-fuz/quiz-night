// Which reaction the host should play when the quiz moves on. Pure functions over what the TV
// or a team's phone already knows, so the pages just pass their state in and call play().

import type { StateSync } from "../../../shared/protocol";
import type { CharacterAction } from "./characterTypes";

/** The bits of the TV's state that the host reacts to. */
export interface TvMoment {
  phase: string;
  round: number;
  shown: number;
  revealed: string;
  board: string;
  divider: boolean;
  finalDone: boolean;
}

export function tvMoment(sync: StateSync, shown: number, round: number): TvMoment {
  return {
    phase: sync.quiz.phase,
    round,
    shown,
    revealed: sync.answersView?.revealed ? String(sync.answersView.question.id) : "",
    board: sync.scoreboard ? `${sync.scoreboard.mode}:${sync.scoreboard.round?.id ?? ""}` : "",
    divider: !!sync.divider,
    finalDone: sync.scoreboard?.mode === "final" && !!sync.scoreboard.complete,
  };
}

export function tvCue(prev: TvMoment | null, now: TvMoment): CharacterAction | null {
  if (!prev) return null;
  if (now.finalDone && !prev.finalDone) return "toast";
  if (prev.phase === "lobby" && now.phase === "asking") return "welcome";
  if ((now.board && now.board !== prev.board) || (now.divider && !prev.divider)) return "celebrate";
  if (now.revealed && now.revealed !== prev.revealed) return "surprised";
  if (now.round !== prev.round && now.phase === "asking") return "thinking";
  if (now.round === prev.round && now.shown > prev.shown) return "thinking";
  return null;
}

/** Marks in quiz order (round by round, question by question): true for points scored. */
function markRun(sync: StateSync): { id: number; ok: boolean }[] {
  const marks = sync.myMarks ?? {};
  const out: { id: number; ok: boolean }[] = [];
  for (const r of sync.rounds ?? []) for (const q of r.questions) if (q.id in marks) out.push({ id: q.id, ok: (marks[q.id] ?? 0) > 0 });
  return out;
}

/** A streak worth celebrating: this many correct in a row. */
export const STREAK = 3;

export function teamCue(prev: StateSync | null, now: StateSync): CharacterAction | null {
  if (!prev) return null;
  if (now.myPosition && !prev.myPosition) return now.myPosition.position === 1 ? "celebrate" : "toast";
  const before = prev.myMarks ?? {};
  const run = markRun(now);
  const fresh = run.filter((m) => !(m.id in before));
  if (fresh.length) {
    let streak = 0;
    for (let i = run.length - 1; i >= 0 && run[i]!.ok; i--) streak++;
    if (fresh.every((m) => m.ok) && streak >= STREAK && streak - fresh.length < STREAK) return "celebrate";
    const right = fresh.filter((m) => m.ok).length;
    return right * 2 >= fresh.length ? "correct" : "incorrect";
  }
  const open = (s: StateSync) => new Set((s.rounds ?? []).filter((r) => r.status === "open").map((r) => r.id));
  const wasOpen = open(prev);
  const isOpen = open(now);
  if ([...isOpen].some((id) => !wasOpen.has(id))) return "thinking";
  if ([...wasOpen].some((id) => !isOpen.has(id))) return "surprised";
  return null;
}
