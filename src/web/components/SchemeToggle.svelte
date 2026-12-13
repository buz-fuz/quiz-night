<script lang="ts">
  import { adminScheme } from "../lib/scheme.svelte";

  // Follows the device until first clicked; then remembers light or dark.
  const label = $derived(adminScheme.dark ? "Switch to light mode" : "Switch to dark mode");
</script>

<button
  type="button"
  class="scheme"
  aria-label={label}
  title={label}
  data-testid="scheme-toggle"
  onclick={() => adminScheme.set(adminScheme.dark ? "light" : "dark")}
>
  {#if adminScheme.dark}
    <!-- sun -->
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
    </svg>
  {:else}
    <!-- moon -->
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  {/if}
</button>

<style>
  .scheme { min-height: 36px; width: 36px; padding: 0; display: inline-flex; align-items: center; justify-content: center; background: var(--card); color: var(--muted); border: 1px solid var(--line); border-radius: 8px; }
  .scheme:hover { color: var(--ink); }
  svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
