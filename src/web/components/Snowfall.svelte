<script lang="ts">
  import { onMount } from "svelte";
  import type { Background } from "../lib/fireworks";

  /**
   * A light flurry drifting down behind the TV content (Snowflakes theme). Full: a steady fall.
   * Calm (and on busy screens): sparse. Off or reduced motion: none.
   *
   * One canvas, a few dozen soft dots plus the odd small six-armed flake. Sizes and speeds are in
   * screen heights so it looks the same on any TV. Colour: --tv-snow (default white).
   */
  const { background }: { background: Background } = $props();

  /** Flakes on screen at 1920×1080; scaled by screen area. */
  const DENSITY: Record<Background, number> = { full: 170, calm: 60, off: 0 };

  interface Flake {
    x: number;
    y: number;
    r: number;
    vy: number;
    sway: number;
    phase: number;
    spin: number;
    alpha: number;
    star: boolean;
  }

  let canvas: HTMLCanvasElement;
  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  let ctx: CanvasRenderingContext2D | null = null;
  let flakes: Flake[] = [];
  let target = 0;
  let w = 0;
  let h = 0;
  let scale = 1;
  let colour = "white";
  let raf = 0;
  let last = 0;
  let t = 0;
  const rand = (a: number, b: number) => a + Math.random() * (b - a);

  function make(top: boolean): Flake {
    const depth = Math.random(); // 0 far, 1 near: nearer flakes are bigger, faster, brighter
    return {
      x: rand(0, w),
      y: top ? rand(-0.1, 0) * h : rand(0, h),
      r: (0.0022 + depth * 0.0048) * h,
      vy: (0.025 + depth * 0.045) * h,
      sway: rand(0.004, 0.014) * h,
      phase: rand(0, Math.PI * 2),
      spin: rand(-0.6, 0.6),
      alpha: 0.5 + depth * 0.45,
      star: depth > 0.7 && Math.random() < 0.5,
    };
  }

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    scale = Math.min(window.devicePixelRatio || 1, 1920 / Math.max(1, w));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }

  function frame(now: number) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    t += dt;
    // Top up gently from above. When the fall thins, the extras simply fall off the bottom.
    if (flakes.length < target && Math.random() < dt * target * 0.4) flakes.push(make(true));
    for (const f of flakes) {
      f.y += f.vy * dt;
      f.x += Math.cos(t * 0.6 + f.phase) * f.sway * dt;
    }
    flakes = flakes.filter((f) => f.y < h + f.r * 4);

    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.fillStyle = colour;
    c.strokeStyle = colour;
    c.lineCap = "round";
    for (const f of flakes) {
      c.globalAlpha = f.alpha;
      if (f.star) {
        const a0 = t * f.spin + f.phase;
        c.lineWidth = Math.max(1, f.r * 0.35);
        c.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = a0 + (k * Math.PI) / 3;
          c.moveTo(f.x, f.y);
          c.lineTo(f.x + Math.cos(a) * f.r * 2.4, f.y + Math.sin(a) * f.r * 2.4);
        }
        c.stroke();
      } else {
        c.beginPath();
        c.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.globalAlpha = 1;
    raf = target || flakes.length ? requestAnimationFrame(frame) : 0;
  }

  function start() {
    if (raf || !ctx) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  onMount(() => {
    ctx = canvas.getContext("2d");
    colour = getComputedStyle(document.documentElement).getPropertyValue("--tv-snow").trim() || "white";
    resize();
    const onReduced = () => (reduceMotion = reduced!.matches);
    window.addEventListener("resize", resize);
    reduced?.addEventListener("change", onReduced);
    return () => {
      cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("resize", resize);
      reduced?.removeEventListener("change", onReduced);
    };
  });

  $effect(() => {
    const d = reduceMotion ? 0 : DENSITY[background];
    target = Math.round((d * (window.innerWidth * window.innerHeight)) / (1920 * 1080));
    // On first start, scatter flakes over the whole screen rather than waiting for them to fall in.
    if (target && !flakes.length && w) flakes = Array.from({ length: target }, () => make(false));
    if (!target) flakes = [];
    start();
  });
</script>

<canvas bind:this={canvas} aria-hidden="true" data-testid="snowfall"></canvas>

<style>
  /* Behind the TV content (the page is its own stacking context), in front of the lattice. */
  canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: -1; pointer-events: none; }
</style>
