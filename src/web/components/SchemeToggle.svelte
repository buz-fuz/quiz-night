<script lang="ts">
  import { adminScheme } from "../lib/scheme.svelte";
  import type { AdminScheme } from "../lib/storage";

  const options: { value: AdminScheme; label: string }[] = [
    { value: "auto", label: "Auto" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];
</script>

<div class="scheme" role="group" aria-label="Admin colour scheme" data-testid="scheme-toggle">
  {#each options as o (o.value)}
    <button
      type="button"
      class:on={adminScheme.pref === o.value}
      aria-pressed={adminScheme.pref === o.value}
      title={o.value === "auto" ? "Follow this device's setting" : `${o.label} mode`}
      onclick={() => adminScheme.set(o.value)}>{o.label}</button
    >
  {/each}
</div>

<style>
  .scheme { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .scheme button { min-height: 32px; padding: 0 10px; font-size: 13px; border: none; border-radius: 0; background: var(--card); color: var(--muted); }
  .scheme button + button { border-left: 1px solid var(--line); }
  .scheme button.on { background: var(--ink); color: var(--on-ink); font-weight: 600; }
</style>
