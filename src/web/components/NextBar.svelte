<script lang="ts">
  import { questionTag, type AdminMessage, type StateSync } from "../../shared/protocol";
  import { offlineWarning } from "../lib/offline";

  const { sync, send }: { sync: StateSync; send: (m: AdminMessage) => void } = $props();

  /** A plain description of what the TV is showing right now. */
  const onTv = $derived.by(() => {
    const roundName = (r: { number: number; title: string }) => `Round ${r.number}${r.title ? ` · ${r.title}` : ""}`;
    const tb = sync.tiebreak;
    if (tb) {
      const n = tb.teams.filter((t) => t.answered).length;
      if (tb.status === "revealed") return "Tie-breaker: answer and guesses";
      return `Tie-breaker question (${n} of ${tb.teams.length} answered${tb.status === "locked" ? ", locked" : ""})`;
    }
    const b = sync.scoreboard;
    if (b) {
      if (b.mode === "final") return b.complete ? "Final scores" : `Final scores (${b.rows.length} of ${b.teams} places)`;
      if (b.mode === "round" && b.round) return `Scores after ${roundName(b.round)}`;
      return "Scores so far";
    }
    if (sync.divider) return `${sync.divider.answers ? "Answers title" : "Title"}: ${roundName(sync.divider.round)}`;
    const v = sync.answersView;
    if (sync.quiz.phase === "answers" && v)
<<<<<<< HEAD
      return `${roundName(v.round)}, ${v.round.type === "wine" ? v.question.text || `Wine ${v.question.number}` : `question ${questionTag(v.round.type, v.question.number)}`}${v.revealed ? " with the answers" : " (answers hidden)"}`;
=======
      return `${roundName(v.round)}, ${v.round.type === "wine" ? v.question.text || `Wine ${v.question.number}` : `question ${v.question.number}`}${v.revealed ? " with the answers" : " (answers hidden)"}`;
>>>>>>> origin/main
    const c = sync.current;
    const p = sync.pinned;
    if (p) {
      if (!c || c.id === p.id) return `${roundName(p)}, pictures (kept up all quiz)`;
      const n = c.shown?.length ?? 0;
      const lock = c.status === "locked" ? ", locked" : "";
      return `${roundName(p)}, pictures (kept up). ${roundName(c)} on the phones: ${n ? `${n} question${n === 1 ? "" : "s"} shown` : "no questions shown yet"}${lock}`;
    }
    if (c) {
      const lock = c.status === "locked" ? ", locked" : "";
      if (c.type === "picture") return `${roundName(c)}, pictures${lock}`;
      const n = c.shown?.length ?? 0;
      return `${roundName(c)}, ${n ? `${n} question${n === 1 ? "" : "s"} shown` : "no questions shown yet"}${lock}`;
    }
    if (sync.quiz.phase === "finished") return "Final scores";
    return "Join screen";
  });

  /** Locking a round (not the tie-breaker) while a team's phone is offline. */
  const offline = $derived(
    sync.next?.label.startsWith("Lock ") && !sync.tiebreak ? offlineWarning(sync.teams) : null,
  );

  function press() {
    const step = sync.next;
    if (!step) return;
    const warning = [step.warning, offline].filter(Boolean).join("\n\n");
    if ((step.confirm || offline) && !confirm(`${step.label}?\n\n${warning}`.trim())) return;
    send({ type: "show.next", expect: step.label });
  }
</script>

<div class="next" data-testid="next-bar">
  <div class="now">
    <span class="muted">On the TV now</span>
    <b data-testid="on-tv">{onTv}</b>
  </div>
  {#if sync.next}
    <button class="primary go" onclick={press} data-testid="next">
      {sync.next.label} <span aria-hidden="true">→</span>
    </button>
    {#if sync.next.detail}<p class="what" data-testid="next-detail"><span class="muted">Next will:</span> {sync.next.detail}</p>{/if}
    {#if sync.next.warning}<p class="warn" role="alert" data-testid="next-warning">⚠️ {sync.next.warning}</p>{/if}
    {#if offline}<p class="warn" role="alert" data-testid="offline-warning">📵 {offline}</p>{/if}
  {:else}
    <span class="muted done">Nothing left to do.</span>
  {/if}
</div>

<style>
  .next { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; justify-content: space-between; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
  .now { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .now .muted { font-size: 13px; }
  .go { min-height: 64px; padding: 0 30px; font-size: 21px; }
  .done { font-size: 15px; }
  .what { flex-basis: 100%; margin: -4px 0 0; font-size: 15px; }
  .warn { flex-basis: 100%; margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--warn-faint); border: 1px solid var(--warn-line); color: var(--warn-deep); font-size: 15px; }
</style>
