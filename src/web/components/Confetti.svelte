<script lang="ts">
  import { onMount } from "svelte";

  /**
   * One burst of confetti on a phone: two cannons fire from the bottom corners, the pieces tumble
   * (each one a paper rectangle spinning in 3D, faked by squashing its width) and drift down under
   * drag. Colours come from the theme's own tokens, so it suits every theme. Runs for a few seconds
   * and then stops drawing altogether. Skipped when the phone asks for reduced motion.
   */
  const { fire }: { fire: number } = $props();

  let canvas: HTMLCanvasElement;
  let raf = 0;
  const TOKENS = ["--accent", "--highlight", "--good-solid", "--warn-solid", "--bad-solid", "--live", "--accent-line-strong"];

  interface Piece {
    x: number;
    y: number;
    vx: number;
    vy: number;
    w: number;
    h: number;
    angle: number;
    spin: number;
    flip: number;
    flipSpeed: number;
    colour: string;
    life: number;
  }
  let pieces: Piece[] = [];
  let last = 0;

  function colours(): string[] {
    const css = getComputedStyle(document.documentElement);
    const list = TOKENS.map((t) => css.getPropertyValue(t).trim()).filter(Boolean);
    return list.length ? list : ["gold"];
  }

  function burst() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const cs = colours();
    const count = Math.min(160, Math.round(w / 3));
    for (let i = 0; i < count; i++) {
      const left = i % 2 === 0;
      // Aim up and inwards, fanned out.
      const angle = (left ? -60 : -120) + (Math.random() - 0.5) * 40;
      const speed = h * (1.7 + Math.random() * 1.3);
      const rad = (angle * Math.PI) / 180;
      pieces.push({
        x: left ? -10 : w + 10,
        y: h * 0.92,
        vx: Math.cos(rad) * speed,
        vy: Math.sin(rad) * speed,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        angle: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 12,
        flip: Math.random() * Math.PI,
        flipSpeed: 6 + Math.random() * 10,
        colour: cs[i % cs.length]!,
        life: 3.2 + Math.random() * 1.6,
      });
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  function frame(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const ctx = canvas.getContext("2d")!;
    const dpr = canvas.width / window.innerWidth;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const g = window.innerHeight * 1.6;
    for (const p of pieces) {
      p.life -= dt;
      // Paper: strong air drag, so it fires fast then floats down with a little sway.
      const drag = Math.exp(-2.6 * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + g * dt * 0.45;
      p.x += (p.vx + Math.sin(p.flip) * 30) * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      p.flip += p.flipSpeed * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / 0.6));
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.scale(Math.cos(p.flip), 1);
      ctx.fillStyle = p.colour;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    pieces = pieces.filter((p) => p.life > 0 && p.y < window.innerHeight + 40);
    if (pieces.length) raf = requestAnimationFrame(frame);
    else {
      raf = 0;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  let mounted = false;
  onMount(() => {
    mounted = true;
    return () => cancelAnimationFrame(raf);
  });

  $effect(() => {
    if (fire > 0 && mounted) {
      burst();
      // A second, smaller volley a moment later, as the first starts to fall.
      const t = setTimeout(burst, 900);
      return () => clearTimeout(t);
    }
  });
</script>

<canvas bind:this={canvas} aria-hidden="true" data-testid="confetti"></canvas>

<style>
  canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 30; }
</style>
