<script lang="ts">
  import { onMount } from "svelte";
  import { CELEBRATE_EVENT, Fireworks, type Background, type Celebration } from "../lib/fireworks";

  /**
   * background: what the backdrop does now; celebrations: whether quiz events get bursts;
   * only: limit celebrations to one kind (e.g. a theme that wants fireworks just for the winners).
   */
  const {
    background,
    celebrations,
    theme,
    only,
  }: { background: Background; celebrations: boolean; theme: string; only?: Celebration["kind"] } = $props();

  let back: HTMLCanvasElement;
  let front: HTMLCanvasElement;
  let fw = $state<Fireworks | null>(null);

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  onMount(() => {
    const f = new Fireworks(back, front);
    fw = f;
    const onResize = () => f.resize();
    const onCelebrate = (e: Event) => {
      const c = (e as CustomEvent<Celebration>).detail;
      if (!only || c.kind === only) f.celebrate(c);
    };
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
    // The page applies the theme in its own effect, which can run after this one: read again once it has.
    const f = fw;
    const raf = requestAnimationFrame(() => f?.readColours());
    return () => cancelAnimationFrame(raf);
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
