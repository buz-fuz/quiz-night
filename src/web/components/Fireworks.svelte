<script lang="ts">
  import { onMount } from "svelte";
  import { CELEBRATE_EVENT, Fireworks, type Background, type Celebration } from "../lib/fireworks";

  /** background: what the backdrop does now; celebrations: whether quiz events get bursts. */
  const { background, celebrations, theme }: { background: Background; celebrations: boolean; theme: string } = $props();

  let back: HTMLCanvasElement;
  let front: HTMLCanvasElement;
  let fw = $state<Fireworks | null>(null);

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  onMount(() => {
    const f = new Fireworks(back, front);
    fw = f;
    const onResize = () => f.resize();
    const onCelebrate = (e: Event) => f.celebrate((e as CustomEvent<Celebration>).detail);
    const onReduced = () => (reduceMotion = reduced!.matches);
    window.addEventListener("resize", onResize);
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    reduced?.addEventListener("change", onReduced);
    return () => {
      f.destroy();
      window.removeEventListener("resize", onResize);
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      reduced?.removeEventListener("change", onReduced);
    };
  });

  $effect(() => {
    void theme;
    fw?.readColours();
  });

  $effect(() => {
    if (reduceMotion) fw?.set("off", false);
    else fw?.set(background, celebrations);
  });
</script>

<canvas class="back" bind:this={back} aria-hidden="true" data-testid="fireworks"></canvas>
<canvas class="front" bind:this={front} aria-hidden="true"></canvas>

<style>
  canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; }
  /* Behind the TV content (the page is its own stacking context), above its background. */
  .back { z-index: -1; }
  .front { z-index: 10; }
</style>
