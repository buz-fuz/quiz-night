<script lang="ts">
  import { formatMarks, ordinal, type Scoreboard } from "../../shared/protocol";
  import { untrack } from "svelte";
  import { flip } from "svelte/animate";
  import { cubicInOut } from "svelte/easing";
  import { Tween } from "svelte/motion";
  import { celebrate } from "../lib/fireworks";

  const { board, emojis = {} }: { board: Scoreboard; emojis?: Record<string, string> } = $props();

  /*
   * Scores after a round: the board first shows the standings as they were before the round,
   * then the totals count up while teams slide past each other into their new places, and
   * arrows show who climbed or fell. Skipped when the screen asks for reduced motion.
   */
  type Row = Scoreboard["rows"][number];
  const motionOk = typeof matchMedia !== "function" || !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const OVERTAKE_DELAY_MS = 1600;
  // Not after the first round (or whenever everyone was level before it): there's no order to overtake.
  const overtake = $derived(
    board.mode === "round" &&
      board.rows.length > 1 &&
      board.rows.every((r) => r.roundPoints !== undefined) &&
      new Set(board.rows.map((r) => r.points - (r.roundPoints ?? 0))).size > 1,
  );
  /** Each team's total and place before this round. */
  const before = $derived.by(() => {
    const m = new Map<string, { points: number; position: number; joint: boolean }>();
    const prev = board.rows.map((r) => ({ id: r.teamId, points: r.points - (r.roundPoints ?? 0) }));
    for (const p of prev) {
      const level = prev.filter((q) => Math.abs(q.points - p.points) < 1e-9).length;
      m.set(p.id, { points: p.points, position: 1 + prev.filter((q) => q.points > p.points + 1e-9).length, joint: level > 1 });
    }
    return m;
  });
  const boardKey = $derived(`${board.mode}:${board.round?.id ?? ""}`);
  /** The board whose overtaking has finished; until then it shows the order before the round. */
  let doneKey = $state<string | null>(null);
  const settled = $derived(!overtake || !motionOk || doneKey === boardKey);
  const progress = new Tween(untrack(() => (overtake && motionOk ? 0 : 1)), { duration: 1300, easing: cubicInOut });
  $effect(() => {
    const key = boardKey;
    if (!untrack(() => overtake) || !motionOk) return;
    progress.set(0, { duration: 0 });
    const t = setTimeout(() => {
      doneKey = key;
      progress.set(1);
    }, OVERTAKE_DELAY_MS);
    return () => clearTimeout(t);
  });
  const shownRows = $derived(
    settled || !overtake
      ? board.rows
      : board.rows
          .map((r, i) => ({ r, i }))
          .sort((a, b) => before.get(a.r.teamId)!.position - before.get(b.r.teamId)!.position || a.i - b.i)
          .map((x) => x.r),
  );
  function shownPoints(r: Row): number {
    if (!overtake) return r.points;
    const from = before.get(r.teamId)!.points;
    return from + (r.points - from) * progress.current;
  }
  function label(r: Row): string {
    if (!overtake || settled) return `${r.joint ? "=" : ""}${ordinal(r.position)}`;
    const b = before.get(r.teamId)!;
    return `${b.joint ? "=" : ""}${ordinal(b.position)}`;
  }
  /** Places climbed (positive) or dropped (negative) this round, once the overtaking is done. */
  function moved(r: Row): number {
    if (!overtake || !settled) return 0;
    return before.get(r.teamId)!.position - r.position;
  }
  const fmt = (n: number, exact: number) => (Math.abs(n - exact) < 0.01 ? formatMarks(exact) : String(Math.round(n)));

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
  {#key boardKey}
  <ol class="rows" class:two={twoCols} style:--n={twoCols ? Math.ceil(slots / 2) : slots}>
    {#each { length: hidden } as _, i (i)}
      <li class="row placeholder"><span class="pos">?</span><span class="name">…</span><span class="pts"></span></li>
    {/each}
    {#each shownRows as r (r.teamId)}
      {@const mv = moved(r)}
      <li
        class="row"
        class:first={settled ? r.position === 1 : before.get(r.teamId)?.position === 1}
        class:climbed={mv > 0}
        data-testid="tv-row"
        animate:flip={{ duration: 1300, easing: cubicInOut }}
      >
        <span class="pos">{label(r)}</span>
        {#if mv !== 0}
          <span class="move" class:up={mv > 0} class:down={mv < 0} data-testid="tv-move">{mv > 0 ? "▲" : "▼"}{Math.abs(mv)}</span>
        {/if}
        <span class="name">{#if emojis[r.teamId]}<span class="emoji" aria-hidden="true">{emojis[r.teamId]}</span>{/if}{r.name}{#if r.tiebreak && r.position === 1}<span class="tb-tag" data-testid="tv-tiebreak-tag">won on tie-breaker</span>{/if}</span>
        <span class="bar" style:width={`${Math.max(0, (shownPoints(r) / max) * 100)}%`}></span>
        {#if r.roundPoints !== undefined}<span class="rnd" data-testid="tv-round-points">{r.roundPoints < 0 ? "−" : "+"}{formatMarks(Math.abs(r.roundPoints))}</span>{/if}
        <span class="pts">{fmt(shownPoints(r), r.points)}</span>
      </li>
    {/each}
  </ol>
  {/key}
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
  .pos { flex: 0 0 4.2em; font-family: var(--font-figures, var(--font-display)); font-weight: var(--figures-weight, var(--display-weight, 800)); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-ink-3); z-index: 1; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--tv-name-weight, 600); z-index: 1; }
  .cols { display: flex; justify-content: flex-end; gap: 1.5vw; padding: 0 calc(1.5vw + 2px); margin-bottom: -1vh; font-size: 1.1rem; color: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .cols span { text-align: right; }
  .cols span:first-child { width: 9vw; }
  .cols span:last-child { width: 6vw; }
  .cols.two { display: none; }
  .emoji { margin-right: 0.45em; }
  .rnd { width: 9vw; flex: none; text-align: right; color: var(--tv-muted); font-size: 0.8em; z-index: 1; }
  .rnd + .pts { width: 6vw; flex: none; text-align: right; }
  .pts { font-weight: var(--tv-score-weight, 800); z-index: 1; }
  .bar { position: absolute; left: 0; top: 0; bottom: 0; background: var(--tv-bar); transition: width 0.25s linear; }
  .row.first .bar { background: var(--tv-bar-leader); }
  /* The bar follows the counting total, so no width transition of its own while overtaking. */
  .move { flex: none; z-index: 1; font-size: 0.6em; font-weight: 700; padding: 0.1em 0.5em; border-radius: 999px; animation: move-in 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
  .move.up { color: var(--tv-good-text); background: var(--tv-good-bg); border: 1px solid var(--tv-good-edge); }
  .move.down { color: var(--tv-bad-text); background: var(--tv-bad-bg); border: 1px solid var(--tv-bad-edge); }
  /* Climbers pass in front of the teams they overtake. */
  .row.climbed { z-index: 2; animation: rise 0.5s ease-out both, climbed 1.6s ease-out; }
  @keyframes move-in { from { opacity: 0; transform: scale(0.3); } to { opacity: 1; transform: none; } }
  @keyframes climbed { 0% { border-color: var(--tv-gold); box-shadow: 0 0 2.4vh var(--tv-gold); } 100% { box-shadow: 0 0 0 transparent; } }
  @media (prefers-reduced-motion: reduce) { .move, .row.climbed { animation: none; } }
</style>
