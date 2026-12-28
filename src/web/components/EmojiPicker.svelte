<script lang="ts">
  import { TEAM_EMOJI } from "../../shared/protocol";

  /** A grid of the team emojis; the chosen one is ringed. taken: emojis other teams already have (shown faded, still pickable). */
  const { selected, onpick, taken = [] }: { selected: string; onpick: (emoji: string) => void; taken?: string[] } = $props();
</script>

<div class="picker" role="radiogroup" aria-label="Team emoji" data-testid="emoji-picker">
  {#each TEAM_EMOJI as e (e)}
    <button
      type="button"
      role="radio"
      aria-checked={e === selected}
      aria-label={e}
      class:on={e === selected}
      class:taken={taken.includes(e) && e !== selected}
      onclick={() => onpick(e)}>{e}</button
    >
  {/each}
</div>

<style>
  .picker { display: grid; grid-template-columns: repeat(auto-fill, minmax(42px, 1fr)); gap: 6px; }
  button {
    min-height: 0;
    aspect-ratio: 1;
    padding: 0;
    font-size: 24px;
    line-height: 1;
    border-radius: 10px;
    border: 2px solid transparent;
    background: var(--fill);
    transition: transform 0.15s, border-color 0.15s;
  }
  button.on { border-color: var(--accent); background: var(--accent-soft); transform: scale(1.12); }
  button.taken { opacity: 0.4; }
  button:active { transform: scale(0.92); }
  @media (prefers-reduced-motion: reduce) { button { transition: none; } }
</style>
