<script lang="ts">
  import { onMount } from "svelte";
  import type { Background } from "../lib/fireworks";

  /**
   * The Snowflakes theme's TV backdrop: the deck's lattice drawn as one element per flake, so
   * single flakes can flip round on their vertical axis. Full: a flake flips every second or so
   * somewhere on screen. Calm: the odd one. Off (or reduced motion): a still lattice.
   *
   * Only the flakes mid-flip are animated (Web Animations, a handful at a time), which keeps it
   * light on smart TVs and streaming sticks. Image and strength come from the theme:
   * --tv-flake-image and --tv-flake-alpha.
   */
  const { background }: { background: Background } = $props();

  // Lattice geometry, in units of the column spacing (measured from the deck; see snow-tile.svg).
  const COLUMNS_ACROSS = 10; // as on the slide
  const ROW = 1598 / 1369.2; // vertical spacing within a column
  const SIZE = 1600 / 1369.2; // flake image box (snow-flake.svg's viewBox)
  const FLIP_MS = 1600;
  /** Average gap between flips anywhere on screen. */
  const GAP_MS: Record<Background, number> = { full: 900, calm: 6000, off: 0 };

  let flakes = $state<{ x: number; y: number }[]>([]);
  let unit = $state(0);
  let field: HTMLDivElement;

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  function layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const u = w / COLUMNS_ACROSS;
    const next: { x: number; y: number }[] = [];
    for (let i = 0; i * u <= w + u; i++) {
      const offset = i % 2 ? ROW / 2 : 0;
      for (let j = -1; (j * ROW + offset) * u <= h + u; j++) next.push({ x: i * u, y: (j * ROW + offset) * u });
    }
    unit = u;
    flakes = next;
  }

  onMount(() => {
    layout();
    const onReduced = () => (reduceMotion = reduced!.matches);
    window.addEventListener("resize", layout);
    reduced?.addEventListener("change", onReduced);
    return () => {
      window.removeEventListener("resize", layout);
      reduced?.removeEventListener("change", onReduced);
    };
  });

  function flipOne() {
    const els = field?.children;
    if (!els?.length) return;
    const el = els[Math.floor(Math.random() * els.length)] as HTMLElement;
    if (el.getAnimations().length) return; // already turning
    el.animate(
      [{ transform: "perspective(60vw) rotateY(0deg)" }, { transform: "perspective(60vw) rotateY(180deg)" }],
      { duration: FLIP_MS, easing: "cubic-bezier(0.45, 0, 0.55, 1)" },
    );
  }

  $effect(() => {
    const gap = reduceMotion ? 0 : GAP_MS[background];
    if (!gap) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (document.visibilityState === "visible") flipOne();
      timer = setTimeout(tick, gap * (0.4 + Math.random() * 1.2));
    };
    timer = setTimeout(tick, gap);
    return () => clearTimeout(timer);
  });
</script>

<div class="flakes" bind:this={field} aria-hidden="true" data-testid="flakes" style:--flake="{unit * SIZE}px">
  {#each flakes as f, i (i)}<i style:left="{f.x}px" style:top="{f.y}px"></i>{/each}
</div>

<style>
  /* Behind the TV content (the page is its own stacking context), above its background. */
  .flakes { position: fixed; inset: 0; z-index: -1; pointer-events: none; overflow: hidden; opacity: var(--tv-flake-alpha, 1); }
  i {
    position: absolute;
    width: var(--flake);
    height: var(--flake);
    margin: calc(var(--flake) / -2) 0 0 calc(var(--flake) / -2);
    background: var(--tv-flake-image) center / contain no-repeat;
  }
</style>
