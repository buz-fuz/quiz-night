/**
 * Canvas fireworks for the TV. Two layers: one behind the content for the background shells and
 * the winner display (panels and cards hide it, so it never sits under text for long), and one
 * above the content for the small bursts on correct answers.
 *
 * Sizes and speeds are in screen heights so it looks the same on any TV. Colours come from the
 * theme's --tv-sparks and --tv-sparks-rare tokens; --tv-sparks-blend picks how they mix with the background.
 */

export type Background = "full" | "calm" | "off";
export type Celebration = { kind: "answer"; x: number; y: number } | { kind: "winner" };

/** Fired by TV components; the fireworks layer (when the theme has one) listens. */
export const CELEBRATE_EVENT = "quiz:celebrate";

export function celebrate(detail: Celebration) {
  window.dispatchEvent(new CustomEvent<Celebration>(CELEBRATE_EVENT, { detail }));
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  colour: string;
  width: number;
  alpha: number;
  twinkle: boolean;
  drag: number;
  gravity: number;
}

interface Rocket {
  x: number;
  y: number;
  targetY: number;
  vy: number;
  colour: string;
  shell: ShellOptions;
}

interface ShellOptions {
  count: number;
  speed: number;
  life: number;
  alpha: number;
  colour: string;
}

const MAX_SPARKS = 900;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

class Layer {
  ctx: CanvasRenderingContext2D;
  sparks: Spark[] = [];
  rockets: Rocket[] = [];
  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
  }
}

export class Fireworks {
  private back: Layer;
  private front: Layer;
  private colours: string[] = [];
  private rare: string[] = [];
  /** How sparks mix with what's behind: "lighter" glows on a dark sky, but washes colours out to white on a bright one. */
  private blend: GlobalCompositeOperation = "lighter";
  /** Spark thickness multiplier: plain-painted sparks need more body than glowing ones to read. */
  private weight = 1;
  private w = 0; // CSS pixels
  private h = 0;
  private scale = 1; // canvas pixels per CSS pixel
  private lowPower = false;
  private frameAvg = 1 / 60;
  private runningFor = 0;
  private raf = 0;
  private last = 0;
  private nextShell = 1.5;
  private pending: { at: number; fn: () => void }[] = [];
  private clock = 0;
  private background: Background = "off";
  private celebrations = false;

  constructor(back: HTMLCanvasElement, front: HTMLCanvasElement) {
    this.back = new Layer(back);
    this.front = new Layer(front);
    this.readColours();
    this.resize();
  }

  /** Re-read the theme's spark colours (call when the theme changes). */
  readColours() {
    const css = getComputedStyle(document.documentElement);
    const list = (name: string) => css.getPropertyValue(name).trim().split(/\s+/).filter(Boolean);
    this.colours = list("--tv-sparks");
    this.rare = list("--tv-sparks-rare");
    if (!this.colours.length) this.colours = [css.getPropertyValue("--tv-ink").trim() || "white"];
    this.blend = (css.getPropertyValue("--tv-sparks-blend").trim() || "lighter") as GlobalCompositeOperation;
    this.weight = Number(css.getPropertyValue("--tv-sparks-weight").trim()) || 1;
  }

  resize() {
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    // Large screens draw at reduced resolution: sparks are soft anyway.
    const maxPixels = this.lowPower ? 960 : 1920;
    this.scale = Math.min(window.devicePixelRatio || 1, maxPixels / Math.max(1, this.w));
    for (const l of [this.back, this.front]) {
      l.canvas.width = Math.round(this.w * this.scale);
      l.canvas.height = Math.round(this.h * this.scale);
    }
  }

  set(background: Background, celebrations: boolean) {
    const was = this.background;
    this.background = background;
    this.celebrations = celebrations;
    if (background !== was) this.nextShell = this.clock + (background === "calm" ? rand(3, 6) : rand(1, 2.5));
    if (background === "off" && !celebrations) {
      this.pending = [];
      this.back.rockets = [];
      this.back.sparks = [];
      this.front.sparks = [];
    }
    this.ensureRunning();
  }

  celebrate(c: Celebration) {
    if (!this.celebrations) return;
    if (c.kind === "answer") {
      this.burst(this.front, c.x, c.y, {
        count: 34,
        speed: 0.2,
        life: 1.1,
        alpha: 0.95,
        colour: this.colours[0]!,
      });
    } else {
      this.winnerDisplay();
    }
    this.ensureRunning();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  // ---- scheduling ----

  private ensureRunning() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    // Hidden tabs get no frames; on return, carry on rather than catch up.
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.clock += dt;
    this.watchPerformance(dt);

    this.scheduleBackground();
    for (const p of this.pending.filter((p) => p.at <= this.clock)) p.fn();
    this.pending = this.pending.filter((p) => p.at > this.clock);

    this.step(this.back, dt);
    this.step(this.front, dt);
    this.draw(this.back);
    this.draw(this.front);

    const idle =
      this.background === "off" &&
      !this.pending.length &&
      !this.back.sparks.length &&
      !this.back.rockets.length &&
      !this.front.sparks.length;
    this.raf = idle ? 0 : requestAnimationFrame(this.frame);
  };

  /** If the device struggles, halve resolution and spark counts for the rest of the night. */
  private watchPerformance(dt: number) {
    if (this.lowPower || dt <= 0) return;
    this.runningFor += dt;
    this.frameAvg += (dt - this.frameAvg) * 0.05;
    if (this.runningFor > 3 && this.frameAvg > 1 / 40) {
      this.lowPower = true;
      this.resize();
    }
  }

  private scheduleBackground() {
    if (this.background === "off" || this.clock < this.nextShell) return;
    if (this.background === "calm") {
      // Rare, dim, unhurried: a bloom near the top, no rocket.
      this.burst(this.back, rand(0.15, 0.85) * this.w, rand(0.08, 0.3) * this.h, {
        count: 34,
        speed: 0.16,
        life: 2.8,
        alpha: 0.32,
        colour: this.pickColour(),
      });
      this.nextShell = this.clock + rand(10, 16);
      return;
    }
    this.launch();
    if (Math.random() < 0.18) this.later(rand(0.3, 0.7), () => this.launch());
    this.nextShell = this.clock + rand(3.5, 7);
  }

  private later(seconds: number, fn: () => void) {
    this.pending.push({ at: this.clock + seconds, fn });
  }

  /** A shell in the top third or up one side, leaving the middle of the screen clear. */
  private launch(big = false, anywhere = false) {
    const side = Math.random() < 0.3;
    const x = anywhere ? rand(0.1, 0.9) : side ? (Math.random() < 0.5 ? rand(0.04, 0.16) : rand(0.84, 0.96)) : rand(0.12, 0.88);
    const y = anywhere ? rand(0.12, 0.75) : side ? rand(0.15, 0.55) : rand(0.08, 0.32);
    const colour = this.pickColour();
    this.back.rockets.push({
      x: x * this.w,
      y: Math.min(this.h, (y + rand(0.25, 0.35)) * this.h),
      targetY: y * this.h,
      vy: -0.5 * this.h,
      colour,
      shell: { count: big ? 120 : 85, speed: big ? 0.4 : 0.3, life: big ? 2.6 : 2.2, alpha: 0.9, colour },
    });
  }

  private winnerDisplay() {
    const plan = [0, 0.35, 0.9, 1.3, 1.9, 2.4, 3.1, 3.8];
    // Panels hide whatever lands behind them, so the display can use the whole screen.
    plan.forEach((t, i) => this.later(t, () => this.launch(i % 3 === 0, true)));
    this.nextShell = this.clock + 6;
  }

  private pickColour() {
    if (this.rare.length && Math.random() < 1 / 6) return this.rare[Math.floor(Math.random() * this.rare.length)]!;
    return this.colours[Math.floor(Math.random() * this.colours.length)]!;
  }

  private burst(layer: Layer, x: number, y: number, o: ShellOptions) {
    const factor = this.lowPower ? 0.5 : 1;
    const room = MAX_SPARKS - this.back.sparks.length - this.front.sparks.length;
    const n = Math.min(room, Math.round(o.count * factor));
    const glitter = this.colours[1] ?? o.colour;
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * Math.PI * 2 + rand(-0.08, 0.08);
      // Mostly an even sphere, with some sparks inside so it reads as a bloom, not a ring.
      const speed = o.speed * this.h * (Math.random() < 0.7 ? rand(0.85, 1) : Math.sqrt(Math.random()));
      const sparkle = Math.random() < 0.15;
      layer.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: o.life * rand(0.8, 1.1),
        colour: sparkle ? glitter : o.colour,
        width: (sparkle ? 1.4 : 2.1) * this.weight * Math.max(1, this.h / 720),
        alpha: o.alpha,
        twinkle: sparkle || Math.random() < 0.25,
        drag: 1.7,
        gravity: 0.1 * this.h,
      });
    }
  }

  // ---- physics and drawing ----

  private step(layer: Layer, dt: number) {
    for (const r of layer.rockets) {
      r.y += r.vy * dt;
      r.vy *= Math.exp(-0.9 * dt);
    }
    for (const r of layer.rockets.filter((r) => r.y <= r.targetY)) this.burst(layer, r.x, r.y, r.shell);
    layer.rockets = layer.rockets.filter((r) => r.y > r.targetY);

    for (const s of layer.sparks) {
      s.age += dt;
      const k = Math.exp(-s.drag * dt);
      s.vx *= k;
      s.vy = s.vy * k + s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    layer.sparks = layer.sparks.filter((s) => s.age < s.life);
  }

  private draw(layer: Layer) {
    const { ctx, canvas } = layer;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!layer.sparks.length && !layer.rockets.length) return;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.globalCompositeOperation = this.blend;
    ctx.lineCap = "round";

    for (const r of layer.rockets) {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = r.colour;
      ctx.lineWidth = Math.max(1, this.h / 720);
      ctx.beginPath();
      ctx.moveTo(r.x, r.y);
      ctx.lineTo(r.x, r.y - r.vy * 0.06);
      ctx.stroke();
    }

    for (const s of layer.sparks) {
      const t = s.age / s.life;
      let a = s.alpha * Math.pow(1 - t, 1.4);
      if (s.twinkle && t > 0.55) a *= 0.35 + 0.65 * Math.abs(Math.sin(s.age * 28 + s.x));
      if (a <= 0.01) continue;
      ctx.globalAlpha = a;
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * 0.1, s.y - s.vy * 0.1);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
}
