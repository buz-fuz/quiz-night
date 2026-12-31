<script lang="ts">
  import type { TiebreakView } from "../../shared/protocol";

  const { tb }: { tb: TiebreakView } = $props();

  const fmt = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 6 });
  const names = $derived(tb.teams.map((t) => t.name));
  const tied = $derived(names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names.at(-1)}` : (names[0] ?? ""));
  const revealed = $derived(tb.status === "revealed");
  const closest = $derived(new Set(tb.closest ?? []));
  /** Revealed: nearest first. */
  const cards = $derived(revealed ? [...tb.teams].sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity)) : tb.teams);
</script>

<section class="tb" data-testid="tv-tiebreak" data-status={tb.status}>
  <h2>Tie-breaker</h2>
  <div class="sub">Tied for 1st: <b>{tied}</b> · nearest answer wins</div>
  <p class="q" data-testid="tv-tiebreak-question">{tb.text}</p>
  {#if revealed && tb.answer !== undefined}
    <div class="answer" data-testid="tv-tiebreak-answer"><span>Answer</span> {fmt(tb.answer)}</div>
  {/if}
  <ul class="cards" style:--n={cards.length}>
    {#each cards as t (t.teamId)}
      <li class="card" class:best={closest.has(t.teamId)} class:in={t.answered}>
        <span class="name">{t.name}</span>
        {#if revealed}
          <span class="guess">{t.guess === undefined ? "No answer" : fmt(t.guess)}</span>
          <span class="off">
            {#if closest.has(t.teamId)}{closest.size > 1 ? "Level nearest" : "Nearest!"}{:else if t.distance !== undefined}{fmt(t.distance)} out{/if}
          </span>
        {:else}
          <span class="state">{t.answered ? "Answered ✓" : tb.status === "locked" ? "No answer" : "Thinking…"}</span>
        {/if}
      </li>
    {/each}
  </ul>
  {#if !revealed}
    <div class="hint">{tb.status === "locked" ? "Answers are in." : "Only the tied teams answer, on their phones."}</div>
  {/if}
</section>

<style>
  .tb { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; gap: 2.4vh; text-align: center; }
  h2 { font-size: 3rem; color: var(--tv-heading); margin: 0; }
  .sub { font-size: 1.6rem; color: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .sub b { color: var(--tv-ink); font-weight: var(--tv-label-strong-weight, 700); }
  .q { margin: 1vh 0; max-width: 80vw; font-family: var(--tv-qtext-font, var(--font-display)); font-weight: var(--tv-qtext-weight, 700); font-size: clamp(2rem, 6vh, 4rem); line-height: 1.2; color: var(--tv-ink); }
  .answer { font-family: var(--font-figures, var(--font-display)); font-weight: var(--figures-weight, var(--display-weight, 800)); font-variant-numeric: var(--display-numerals, normal); font-size: clamp(2.4rem, 8vh, 5rem); color: var(--tv-gold-text); animation: rise 0.5s ease-out both; }
  .answer span { font-size: 0.45em; color: var(--tv-muted); margin-right: 0.4em; vertical-align: middle; }
  .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(min(var(--n), 4), minmax(0, 22vw)); gap: 2vw; justify-content: center; }
  .card { display: flex; flex-direction: column; gap: 1vh; padding: 2.4vh 1.5vw; border-radius: 12px; background: var(--tv-panel); border: 2px solid var(--tv-line); animation: rise 0.5s ease-out both; }
  .card.best { border-color: var(--tv-gold); background: var(--tv-leader-bg); }
  .name { font-size: clamp(1.3rem, 4vh, 2.4rem); font-weight: var(--tv-name-weight, 600); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state { font-size: 1.4rem; color: var(--tv-muted); }
  .card.in .state { color: var(--tv-good-text); }
  .guess { font-family: var(--font-figures, var(--font-display)); font-weight: var(--figures-weight, var(--display-weight, 800)); font-variant-numeric: var(--display-numerals, normal); font-size: clamp(1.8rem, 6vh, 3.6rem); }
  .off { font-size: 1.4rem; color: var(--tv-muted); min-height: 1.4em; }
  .card.best .off { color: var(--tv-gold-text); font-weight: 700; }
  .hint { font-size: 1.4rem; color: var(--tv-muted); }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
</style>
