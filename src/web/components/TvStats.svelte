<script lang="ts">
  import type { StatsView } from "../../shared/protocol";

  const { stats, emojis = {} }: { stats: StatsView; emojis?: Record<string, string> } = $props();

  // emojis is keyed by team name here: stats carry names, not ids (names are unique in a quiz).
  const names = (list: string[]) => (list.length > 2 ? `${list.slice(0, -1).join(", ")} & ${list.at(-1)}` : list.join(" & "));
  const emojiFor = (name: string) => emojis[name] ?? "";
</script>

{#key stats.index}
  <section class="stats" data-testid="tv-stats" data-page={stats.index}>
    <div class="kicker">Quiz stats · {stats.index + 1} of {stats.total}</div>
    <h2>{stats.page.title}</h2>
    <ul class="awards" style:--n={stats.page.awards.length} style:--cols={stats.page.awards.length === 4 ? 2 : Math.min(stats.page.awards.length, 3)}>
      {#each stats.page.awards as a, i (a.title)}
        <li class="award" style:animation-delay={`${0.35 + i * 0.6}s`} data-testid="tv-stat">
          <span class="title">{a.title}</span>
          {#if a.teams.length}
            <span class="who">
              {#each a.teams as t, j (t)}{#if j}<span class="and">{j === a.teams.length - 1 ? " & " : ", "}</span>{/if}{#if emojiFor(t)}<span class="emoji">{emojiFor(t)}</span>{/if}{t}{/each}
            </span>
          {/if}
          <span class="value">{a.value}</span>
          {#if a.detail}<span class="detail">{a.detail}</span>{/if}
        </li>
      {/each}
    </ul>
    <span class="sr">{stats.page.awards.map((a) => `${a.title}: ${names(a.teams)} ${a.value}`).join(". ")}</span>
  </section>
{/key}

<style>
  .stats { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; gap: 2vh; text-align: center; }
  .kicker { font-size: 1.4rem; color: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  h2 { font-size: clamp(2.4rem, 7vh, 4rem); color: var(--tv-heading); margin: 0; animation: fade 0.5s ease-out both; }
  .awards { list-style: none; margin: 1vh 0 0; padding: 0; width: 100%; flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 2vw; align-content: center; }
  .award { display: flex; flex-direction: column; justify-content: center; gap: 1.4vh; padding: 3.5vh 1.6vw; border-radius: 14px; background: var(--tv-panel); border: 2px solid var(--tv-line); min-width: 0; animation: rise 0.6s ease-out both; }
  .title { font-size: clamp(1.2rem, 3.2vh, 2rem); color: var(--tv-gold-text); font-weight: 700; text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .who { font-size: clamp(1.6rem, 5vh, 3rem); font-weight: var(--tv-name-weight, 600); color: var(--tv-ink); line-height: 1.15; overflow-wrap: anywhere; }
  .and { color: var(--tv-muted); font-weight: 400; }
  .emoji { margin-right: 0.25em; }
  .value { font-family: var(--font-figures, var(--font-display)); font-weight: var(--figures-weight, var(--display-weight, 800)); font-variant-numeric: var(--display-numerals, normal); font-size: clamp(2rem, 7vh, 4.2rem); color: var(--tv-ink); line-height: 1.1; }
  .detail { font-size: clamp(1.1rem, 2.8vh, 1.7rem); color: var(--tv-muted); line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @keyframes rise { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: none; } }
  @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .award, h2 { animation: none; } }
</style>
