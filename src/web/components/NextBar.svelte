<script lang="ts">
  import { KEPT_TV, questionTag, type AdminMessage, type StateSync } from "../../shared/protocol";
  import { offlineWarning } from "../lib/offline";

  const {
    sync,
    send,
    dock = false,
  }: {
    sync: StateSync;
    send: (m: AdminMessage) => void;
    /** On phones, pin a slim Next bar to the bottom of the screen (used while marking answers). */
    dock?: boolean;
  } = $props();

  /** A plain description of what the TV is showing right now. */
  const onTv = $derived.by(() => {
    const roundName = (r: { number: number; title: string }) => `Round ${r.number}${r.title ? ` · ${r.title}` : ""}`;
    if (sync.stats) return `Quiz stats, page ${sync.stats.index + 1} of ${sync.stats.total}: ${sync.stats.page.title}`;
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
      return `${roundName(v.round)}, ${v.round.type === "wine" ? v.question.text || `Wine ${v.question.number}` : `question ${questionTag(v.round.type, v.question.number)}`}${v.revealed ? " with the answers" : " (answers hidden)"}`;
    const c = sync.current;
    const p = sync.pinned;
    if (p) {
      if (!c || c.id === p.id) return `${roundName(p)}, pictures (kept up all quiz)`;
      return `${roundName(p)}, pictures (kept up all quiz). ${roundName(c)}'s questions go to the phones only.`;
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

  /**
   * The round the quiz master is running now: the one opened most recently (several can be open at
   * once), or the stage of the night once the questions are done. Kept apart from what the TV shows,
   * because a kept picture round can stay on the TV while another round is asked.
   */
  const yourRound = $derived.by((): { title: string; status: string } => {
    const roundName = (r: { number: number; title: string }) => `Round ${r.number}${r.title ? ` · ${r.title}` : ""}`;
    if (sync.tiebreak) return { title: "Tie-breaker", status: "" };
    if (sync.quiz.phase === "finished") return { title: "Quiz finished", status: "" };
    if (sync.scoreboard?.mode === "final") return { title: "Final scores", status: "" };
    const v = sync.answersView;
    if (sync.quiz.phase === "answers") {
      if (!v) return { title: "Answers", status: "" };
      const q = v.round.type === "wine" ? v.question.text || `Wine ${v.question.number}` : `question ${questionTag(v.round.type, v.question.number)}`;
      return { title: `Answers: ${roundName(v.round)}`, status: `On ${q}` };
    }
    const c = sync.current;
    if (!c) return { title: "Not started", status: "Teams are joining" };
    const icon = c.type === "picture" ? "🖼️ " : "";
    if (c.status === "locked") return { title: `${icon}${roundName(c)}`, status: "🔒 Locked" };
    if (c.type === "picture") return { title: `${icon}${roundName(c)}`, status: "Open on phones · all pictures up" };
    const total = sync.setup?.rounds.find((r) => r.id === c.id)?.questions.length ?? 0;
    const n = c.shown?.length ?? 0;
    return { title: roundName(c), status: `Open on phones · ${n} of ${total} question${total === 1 ? "" : "s"} shown` };
  });

  // ---- several kept picture rounds taking turns on the TV ----
  const turns = $derived(sync.keptTv && sync.pinned ? sync.keptTv : null);
  let swapAt = $state<number | null>(null);
  let clock = $state(Date.now());
  $effect(() => {
    const ms = turns?.swapInMs;
    swapAt = ms == null ? null : Date.now() + ms;
  });
  $effect(() => {
    if (swapAt === null) return;
    const t = setInterval(() => (clock = Date.now()), 500);
    return () => clearInterval(t);
  });
  const swapIn = $derived(swapAt === null ? null : Math.max(0, Math.ceil((swapAt - clock) / 1000)));
  const turnName = (r: { number: number; title: string }) => `Round ${r.number}${r.title ? ` · ${r.title}` : ""}`;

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

<div class="boxes" class:dock>
  <div class="next" data-testid="next-bar">
    <div class="now">
      <span class="muted">Your round now</span>
      <b class="round" data-testid="your-round">{yourRound.title}</b>
      {#if yourRound.status}<span class="status" data-testid="your-round-status">{yourRound.status}</span>{/if}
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

  <div class="tv" data-testid="tv-box">
    <div class="tvnow">
      <span class="muted">📺 On the TV now</span>
      <span data-testid="on-tv">{onTv}</span>
    </div>
    {#if turns}
      <div class="turns" data-testid="kept-turns">
        <span class="muted">🖼️ Picture rounds take turns on the TV, {KEPT_TV.swapSeconds} s each. Tap one to show it now:</span>
        <div class="row">
          {#each turns.rounds as r (r.id)}
            {@const up = r.id === sync.pinned?.id}
            <button class="pick" class:up onclick={() => send({ type: "tv.kept", roundId: r.id })} aria-pressed={up} data-testid="kept-{r.number}">
              {turnName(r)}{#if up}<span class="badge">ON TV</span>{/if}
            </button>
          {/each}
          <button onclick={() => send({ type: "tv.kept", step: 1 })} data-testid="kept-next">Next picture round ⏭</button>
          {#if turns.hold}
            <button class="primary" onclick={() => send({ type: "tv.kept", hold: false })} data-testid="kept-resume">▶ Start swapping again</button>
            <span class="state" data-testid="kept-state">Held: stays on this one until you tap</span>
          {:else}
            <button onclick={() => send({ type: "tv.kept", hold: true })} data-testid="kept-hold">⏸ Hold this one</button>
            <span class="state" data-testid="kept-state">{swapIn === null ? "" : `Swaps in ${swapIn} s`}</span>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .boxes { display: flex; flex-direction: column; gap: 10px; }
  .round { font-size: 20px; }
  .status { font-size: 15px; }
  .tv { display: flex; flex-direction: column; gap: 10px; padding: 10px 16px; border: 1px dashed var(--line-strong); border-radius: 10px; background: var(--card); font-size: 15px; }
  .tvnow { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
  .tvnow .muted { font-size: 13px; white-space: nowrap; }
  .next { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; justify-content: space-between; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
  .now { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .now .muted { font-size: 13px; }
  .go { min-height: 64px; padding: 0 30px; font-size: 21px; }
  .done { font-size: 15px; }
  .turns { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid var(--line); }
  .turns .muted { font-size: 14px; }
  .turns .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .turns button { min-height: 44px; font-size: 16px; }
  .turns .pick.up { border-color: var(--accent); outline: 2px solid var(--accent); font-weight: 600; }
  .turns .badge { margin-left: 8px; padding: 1px 6px; border-radius: 4px; font-size: 12px; background: var(--accent); color: var(--accent-ink); }
  .turns .state { font-size: 14px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .what { flex-basis: 100%; margin: -4px 0 0; font-size: 15px; }
  .warn { flex-basis: 100%; margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--warn-faint); border: 1px solid var(--warn-line); color: var(--warn-deep); font-size: 15px; }
  /* Phones: keep this box short so the answers below come into view without scrolling. */
  @media (max-width: 600px) {
    .next { padding: 10px 12px; gap: 8px 12px; }
    .round { font-size: 17px; }
    .status { font-size: 14px; }
    .go { flex: 1 1 100%; min-height: 56px; font-size: 19px; }
    .what { font-size: 13px; margin: 0; }
    .tv { padding: 8px 12px; font-size: 14px; }
  }
  /* Marking on a phone: the answers fill the screen and Next sits in a slim bar along the bottom. */
  @media (max-width: 600px) {
    .dock .tv { display: none; }
    .dock .next {
      position: fixed; left: 0; right: 0; bottom: 0; z-index: 20;
      padding: 8px 12px calc(8px + env(safe-area-inset-bottom)); gap: 6px 10px;
      border-radius: 0; border-width: 1px 0 0; border-top: 2px solid var(--line-strong);
      flex-wrap: wrap;
    }
    .dock .now .muted, .dock .round, .dock .what { display: none; }
    .dock .now { flex: 1 1 0; }
    .dock .status { font-size: 13px; font-weight: 600; }
    .dock .go { flex: 0 1 auto; min-height: 52px; padding: 0 18px; font-size: 18px; }
    .dock .warn { order: -1; padding: 6px 10px; font-size: 13px; max-height: 5.5em; overflow-y: auto; }
  }
</style>
