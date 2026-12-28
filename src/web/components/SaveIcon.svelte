<script lang="ts">
  /**
   * A floppy-disk save icon. "saving": faint, with the disk's shutter sliding to and fro.
   * "saved": the theme's good colour, and a tick stamps on in the corner (once, when it turns saved).
   */
  const { status, size = 18 }: { status: "saving" | "saved"; size?: number } = $props();
</script>

<span class="save {status}" role="img" aria-label={status === "saving" ? "Saving" : "Saved"} data-testid="save-icon" data-state={status}>
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path class="body" d="M4 3h12.6L21 7.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
    <rect class="shutter" x="7" y="3.6" width="8" height="5.4" rx="0.8" />
    <rect class="label" x="6.5" y="13" width="11" height="6.5" rx="1" />
  </svg>
  {#if status === "saved"}
    <svg class="tick" width={size * 0.62} height={size * 0.62} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="6" />
      <path d="M3.2 6.3 5.1 8.1 8.9 4.2" />
    </svg>
  {/if}
</span>

<style>
  .save { position: relative; display: inline-flex; flex-shrink: 0; line-height: 0; }
  .body { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
  .shutter { fill: currentColor; opacity: 0.55; }
  .label { fill: none; stroke: currentColor; stroke-width: 1.5; }
  .saving { color: var(--faint); }
  .saving .shutter { animation: shutter 0.9s ease-in-out infinite alternate; }
  .saved { color: var(--good); }
  .tick { position: absolute; right: -4px; bottom: -3px; animation: stamp 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
  .tick circle { fill: var(--good-solid); stroke: var(--card); stroke-width: 1.5; }
  .tick path { fill: none; stroke: var(--on-solid); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  @keyframes shutter { from { transform: translateX(-2px); } to { transform: translateX(2px); } }
  @keyframes stamp { from { transform: scale(0); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @media (prefers-reduced-motion: reduce) {
    .saving .shutter, .tick { animation: none; }
  }
</style>
