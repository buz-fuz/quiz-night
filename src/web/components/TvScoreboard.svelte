<script lang="ts">
  import { formatMarks, ordinal, type Scoreboard } from "../../shared/protocol";
  import { celebrate } from "../lib/fireworks";

  const { board }: { board: Scoreboard } = $props();

  const title = $derived(
    board.mode === "final"
      ? board.complete
        ? "Final scores"
        : "Final scores…"
      : board.mode === "round"
        ? `Scores after Round ${board.round?.number}${board.round?.title ? ` · ${board.round.title}` : ""}`
        : "Scores so far",
  );
  /** Final: places not yet revealed are shown as blanks above the revealed ones. */
  const hidden = $derived(board.mode === "final" ? board.teams - board.rows.length : 0);
  const max = $derived(Math.max(1, ...board.rows.map((r) => r.points)));
  const slots = $derived(hidden + board.rows.length);
  const twoCols = $derived(slots > 12);
  const winners = $derived(board.mode === "final" && board.complete ? board.rows.filter((r) => r.position === 1) : []);

  // The winner reveal gets the big display, once each time it happens.
  let celebrated = false;
  $effect(() => {
    const show = winners.length > 0;
    if (show && !celebrated) celebrate({ kind: "winner" });
    celebrated = show;
  });
</script>

<section class="board" data-testid="tv-scoreboard" data-mode={board.mode}>
  <h2>{title}</h2>
  {#if winners.length}
    <div class="winner" data-testid="tv-winner">{winners.length > 1 ? "Joint winners" : "Winners"}: {winners.map((w) => w.name).join(" & ")}</div>
    {#if winners.length === 1 && winners[0]!.tiebreak}<div class="tb-note" data-testid="tv-tiebreak-note">Won on the tie-breaker</div>{/if}
  {/if}
  {#if board.mode === "round"}
    <div class="cols" class:two={twoCols} aria-hidden="true"><span>Round</span><span>Total</span></div>
  {/if}
  <ol class="rows" class:two={twoCols} style:--n={twoCols ? Math.ceil(slots / 2) : slots}>
    {#each { length: hidden } as _, i (i)}
      <li class="row placeholder"><span class="pos">?</span><span class="name">…</span><span class="pts"></span></li>
    {/each}
    {#each board.rows as r (r.teamId)}
      <li class="row" class:first={r.position === 1} data-testid="tv-row">
        <span class="pos">{r.joint ? "=" : ""}{ordinal(r.position)}</span>
        <span class="name">{r.name}{#if r.tiebreak && r.position === 1}<span class="tb-tag" data-testid="tv-tiebreak-tag">won on tie-breaker</span>{/if}</span>
        <span class="bar" style:width={`${Math.max(0, (r.points / max) * 100)}%`}></span>
        {#if r.roundPoints !== undefined}<span class="rnd" data-testid="tv-round-points">{r.roundPoints < 0 ? "−" : "+"}{formatMarks(Math.abs(r.roundPoints))}</span>{/if}
        <span class="pts">{formatMarks(r.points)}</span>
      </li>
    {/each}
  </ol>
</section>

<style>
  .board { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 2vh; }
  h2 { font-size: 3rem; text-align: center; color: var(--tv-heading); }
  .tb-note { text-align: center; font-size: 1.6rem; color: var(--tv-heading); opacity: 0.85; margin-top: -1.5vh; }
  .tb-tag { margin-left: 0.8em; padding: 0.1em 0.6em; border-radius: 999px; border: 1px solid currentColor; font-size: 0.5em; vertical-align: middle; opacity: 0.85; white-space: nowrap; }
  .winner { font-family: var(--font-display); font-style: var(--tv-subtitle-style, normal); text-align: center; font-size: 2.4rem; font-weight: var(--display-weight, 800); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-gold-text); }
  .rows {
    flex: 1;
    min-height: 0;
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-rows: repeat(var(--n), minmax(0, 1fr));
    grid-auto-flow: column;
    gap: 1vh 2vw;
    max-height: calc(var(--n) * 9vh);
  }
  .rows.two { grid-template-columns: 1fr 1fr; }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1.5vw;
    padding: 0 1.5vw;
    border-radius: 10px;
    background: var(--tv-panel);
    border: 2px solid var(--tv-line);
    overflow: hidden;
    font-size: clamp(1.1rem, 4vh, 2.6rem);
    animation: rise 0.5s ease-out both;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  .row.first { border-color: var(--tv-gold); background: var(--tv-leader-bg); }
  .placeholder { animation: none; opacity: 0.35; border-style: dashed; }
  .pos { flex: 0 0 4.2em; font-family: var(--font-display); font-weight: var(--display-weight, 800); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-ink-3); z-index: 1; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--tv-name-weight, 600); z-index: 1; }
  .cols { display: flex; justify-content: flex-end; gap: 1.5vw; padding: 0 calc(1.5vw + 2px); margin-bottom: -1vh; font-size: 1.1rem; color: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .cols span { text-align: right; }
  .cols span:first-child { width: 9vw; }
  .cols span:last-child { width: 6vw; }
  .cols.two { display: none; }
  .rnd { width: 9vw; flex: none; text-align: right; color: var(--tv-muted); font-size: 0.8em; z-index: 1; }
  .rnd + .pts { width: 6vw; flex: none; text-align: right; }
  .pts { font-weight: var(--tv-score-weight, 800); z-index: 1; }
  .bar { position: absolute; left: 0; top: 0; bottom: 0; background: var(--tv-bar); transition: width 0.6s ease-out; }
  .row.first .bar { background: var(--tv-bar-leader); }
</style>
