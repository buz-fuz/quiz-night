<script lang="ts">
  import { onMount } from "svelte";
  import { CELEBRATE_EVENT, type Celebration } from "../lib/fireworks";
  import type { Mascot, MascotLevel, Reaction } from "../lib/mascot";

  /**
   * The 3D mascot in the TV's bottom-right corner. level follows the quiz's animation setting;
   * small tucks it away while pictures, questions or answers fill the screen; cue triggers a
   * reaction whenever its n changes. Three.js loads only when this mounts.
   */
  const {
    level,
    small = false,
    cue = null,
  }: { level: MascotLevel; small?: boolean; cue?: { kind: Reaction; n: number } | null } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let mascot = $state<Mascot | null>(null);
  let failed = $state(false);

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  onMount(() => {
    let m: Mascot | null = null;
    let gone = false;
    import("../lib/mascot")
      .then(({ Mascot }) => {
        if (gone) return;
        if (!canvas) return;
        m = new Mascot(canvas);
        mascot = m;
      })
      .catch(() => (failed = true)); // No WebGL: just leave the corner empty.
    const onResize = () => m?.resize();
    const onCelebrate = (e: Event) => {
      const c = (e as CustomEvent<Celebration>).detail;
      if (c.kind === "winner" || Math.random() < 0.35) m?.react("cheers");
    };
    const onReduced = () => (reduceMotion = reduced!.matches);
    window.addEventListener("resize", onResize);
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    reduced?.addEventListener("change", onReduced);
    return () => {
      gone = true;
      m?.destroy();
      window.removeEventListener("resize", onResize);
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      reduced?.removeEventListener("change", onReduced);
    };
  });

  $effect(() => {
    mascot?.setLevel(reduceMotion ? "off" : level);
  });

  $effect(() => {
    if (cue) mascot?.react(cue.kind);
  });
</script>

{#if !failed}
  <div class="mascot" class:small aria-hidden="true" data-testid="tv-mascot">
    <canvas bind:this={canvas}></canvas>
  </div>
{/if}

<style>
  .mascot {
    position: fixed;
    right: 1.2vw;
    bottom: 7.5vh;
    width: clamp(150px, 15vw, 300px);
    aspect-ratio: 6 / 7;
    pointer-events: none;
    z-index: 5;
    transform-origin: bottom right;
    transition: transform 0.6s ease, opacity 0.6s ease;
    /* Fade the bottom of the body away rather than ending in a hard line. */
    mask-image: linear-gradient(to bottom, black 78%, transparent 100%);
  }
  .mascot.small { transform: scale(0.6); opacity: 0.85; }
  canvas { width: 100%; height: 100%; display: block; }
  @media (prefers-reduced-motion: reduce) { .mascot { transition: none; } }
</style>
