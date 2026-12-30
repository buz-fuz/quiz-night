<script lang="ts">
  import { questionTag, type CurrentRound } from "../../shared/protocol";
  import { fit } from "../lib/fit";

  const { current }: { current: CurrentRound } = $props();
  const shown = $derived(current.shown ?? []);
  /** Scenario rounds: the scenario sits above the questions for the whole round. */
  const scenario = $derived(current.type === "scenario" ? (current.scenario ?? "") : "");
  // Fewer questions get bigger type; the newest is always the most prominent.
  const size = $derived(shown.length <= 3 ? 2.6 : shown.length <= 6 ? 2.1 : shown.length <= 10 ? 1.7 : 1.4);
  let viewportWidth = $state(window.innerWidth);
  // Start from that size and shrink everything until every question shown so far fits.
  const fitKey = $derived(`${scenario}|${shown.map((q) => `${q.questionId}:${q.text}`).join("|")}`);
</script>

<svelte:window bind:innerWidth={viewportWidth} />

<section class="questions" data-testid="tv-questions">
  <div class="head">
    <span><b>Round {current.number}</b>{current.title ? ` · ${current.title}` : ""}</span>
    <span class="state">{current.status === "open" ? "Answer on your phones" : "Locked — answers are in"}</span>
  </div>
<<<<<<< HEAD
  <div class="fitbox" use:fit={{ key: fitKey, minPx: 12, variable: { name: "--size", maxPx: (size * viewportWidth) / 100 } }}>
    {#if scenario}
      <div class="scenario" class:alone={!shown.length} data-testid="tv-scenario">
        <span class="kicker">📜 Scenario</span>
        {#each scenario.split("\n\n") as para, i (i)}<p>{para}</p>{/each}
      </div>
    {/if}
    <ol class="list">
      {#each shown as q, i (q.questionId)}
        <li class:latest={i === shown.length - 1}>
          {#if current.type !== "wine"}<span class="n">{questionTag(current.type, q.number)}</span>{/if}
          <span class="t">{q.text || "…"}</span>
        </li>
      {/each}
    </ol>
  </div>
=======
  <ol class="list" use:fit={{ key: fitKey, minPx: 12, variable: { name: "--size", maxPx: (size * viewportWidth) / 100 } }}>
    {#each shown as q, i (q.questionId)}
      <li class:latest={i === shown.length - 1}>
        {#if current.type !== "wine"}<span class="n">{q.number}</span>{/if}
        <span class="t">{q.text || "…"}</span>
      </li>
    {/each}
  </ol>
>>>>>>> origin/main
</section>

<style>
  .questions { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 2.5vh; }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 2vw; font-size: 1.6vw; color: var(--tv-ink-2); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .head b { font-weight: var(--tv-label-strong-weight, bold); }
  .state { color: var(--tv-good-text); font-size: 1.3vw; }
  /* The type shrinks (see fit) so the scenario and the whole list stay on screen. */
  .fitbox { --size: 1.7vw; flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 2.4vh; overflow: hidden; }
  /* Scenario: same panel as the newest question, a touch smaller so the questions still lead. */
  .scenario { flex: 0 0 auto; font-size: calc(var(--size) * 0.9); line-height: 1.35; color: var(--tv-ink); background: var(--tv-panel); border: 1px solid var(--tv-line); border-radius: 12px; padding: 1.4vh 1.6vw; white-space: pre-line; overflow-wrap: anywhere; }
  /* Before the first question: the scenario is the whole screen, so it reads big. */
  .scenario.alone { font-size: calc(var(--size) * 1.15); }
  .scenario p { margin: 0; }
  .scenario p + p { margin-top: 0.7em; }
  .kicker { display: block; font-size: 0.6em; color: var(--tv-muted); margin-bottom: 0.4em; text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  /* Newest at the bottom. */
  /* Not shrinkable, so any overflow spills out of the fit box, where fit can see it. */
  .list { flex: 0 0 auto; margin: auto 0 0; list-style: none; padding: 0; display: flex; flex-direction: column; gap: 1.6vh; }
  li { display: flex; gap: 1.4vw; align-items: baseline; font-size: var(--size); line-height: 1.25; color: var(--tv-ink-3); padding: 0.6vh 1.2vw; border-radius: 12px; animation: rise 0.45s ease-out both; }
  /* Fade only: a moving item would overflow the list mid-animation, and fit would shrink the type to its minimum. */
  @keyframes rise { from { opacity: 0; } to { opacity: 1; } }
  li.latest { color: var(--tv-ink); background: var(--tv-panel); border: 1px solid var(--tv-line); font-size: calc(var(--size) * 1.2); }
  .n { flex: 0 0 auto; min-width: 1.6em; font-family: var(--font-display); font-weight: var(--display-weight, 800); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-muted); }
  li.latest .n { color: var(--tv-heading); }
  .t { overflow-wrap: anywhere; font-weight: var(--tv-answer-weight, 600); }
</style>
