<script lang="ts">
  import type { Divider } from "../../shared/protocol";

  const { divider }: { divider: Divider } = $props();
  const r = $derived(divider.round);
</script>

<!-- Title slide between rounds. Styled entirely by theme tokens. -->
{#key `${r.id}:${divider.answers}`}
  <section class="divider" data-testid="tv-divider">
<<<<<<< HEAD
    <div class="kicker">{divider.answers ? "The answers" : r.type === "picture" ? "Picture round" : r.type === "wine" ? "Wine round" : r.type === "scenario" ? "Scenario round" : "Next up"}</div>
=======
    <div class="kicker">{divider.answers ? "The answers" : r.type === "picture" ? "Picture round" : r.type === "wine" ? "Wine round" : "Next up"}</div>
>>>>>>> origin/main
    <div class="no">Round {r.number}</div>
    <div class="rule" aria-hidden="true"></div>
    {#if r.title}<div class="title">{r.title}</div>{/if}
  </section>
{/key}

<style>
  .divider { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3vh; text-align: center; animation: arrive 1.6s cubic-bezier(0.25, 0.1, 0.25, 1) both; }
  /* Subtle: a slow fade with the faintest lift, nothing that draws the eye. */
  @keyframes arrive { from { opacity: 0; transform: translateY(0.6vh); } to { opacity: 1; transform: none; } }
  .kicker { font-size: 2.2vw; color: var(--tv-muted); text-transform: var(--tv-label-case, uppercase); letter-spacing: var(--tv-label-tracking, 0.12em); }
  .no { font-family: var(--font-display); font-size: 11vw; line-height: 1; font-weight: var(--display-weight, 800); letter-spacing: var(--display-tracking, normal); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-heading); }
  .rule { width: 14vw; height: 0; border-top: 2px solid var(--tv-rule); animation: settle 1.8s 0.4s ease-out both; }
  @keyframes settle { from { opacity: 0; transform: scaleX(0.7); } }
  @media (prefers-reduced-motion: reduce) { .divider, .rule { animation: none; } }
  .title { font-family: var(--font-display); font-style: var(--tv-subtitle-style, normal); font-size: 4.4vw; color: var(--tv-ink-2); max-width: 80vw; overflow-wrap: anywhere; }
</style>
