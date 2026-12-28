// The quiz host as cut-out pictures from Josh's character sheet: one picture per pose, cross-faded,
// with breathing, sway, a pop on each change and a lean towards the pointer so it feels alive.
// Same interface as the 3D HostScene, so QuizHost and the quiz cues drive either one.

import type { CharacterAction, CharacterLevel, CharacterView } from "./characterTypes";

import { IDLE_LOOKS, POSE_DIR, POSES, SEQUENCES, type Beat, type Motion, type PoseName } from "./pictureSequences";

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class PictureHost implements CharacterView {
  current: CharacterAction | null = null;
  private stage: HTMLDivElement;
  private layers: HTMLImageElement[] = [];
  private front = 0;
  private shown: PoseName | null = null;
  private beats: Beat[] = [];
  private beatAt = 0;
  private motion: Motion = "none";
  private changedAt = -10;
  private nextLook = 0;
  private level: CharacterLevel = "full";
  private active = true;
  private frame = 0;
  private start = performance.now();
  private pointer = { x: 0, y: 0, at: -10 };
  private lean = { x: 0, y: 0 };
  private last = 0;

  constructor(
    private host: HTMLElement,
    private options: { onReady?: () => void; onError?: () => void; dir?: string } = {},
  ) {
    this.stage = document.createElement("div");
    this.stage.className = "pose-stage";
    Object.assign(this.stage.style, { position: "absolute", inset: "0", transformOrigin: "50% 100%", willChange: "transform" });
    for (let i = 0; i < 2; i++) {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      Object.assign(img.style, {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        objectFit: "contain",
        objectPosition: "50% 100%",
        opacity: "0",
        transition: "opacity 0.18s ease",
      });
      this.layers.push(img);
      this.stage.appendChild(img);
    }
    host.appendChild(this.stage);
    // Load every pose up front (about 300 KB) so changes are instant.
    const dir = options.dir ?? POSE_DIR;
    Promise.all(
      POSES.map(
        (p) =>
          new Promise<void>((ok, fail) => {
            const im = new Image();
            im.onload = () => ok();
            im.onerror = () => fail(new Error(p));
            im.src = `${dir}${p}.webp`;
          }),
      ),
    )
      .then(() => {
        this.show("smile");
        this.nextLook = this.now() + rand(5, 9);
        options.onReady?.();
        this.kick();
      })
      .catch(() => options.onError?.());
  }

  private now() {
    return (performance.now() - this.start) / 1000;
  }

  play(action: CharacterAction) {
    if (action === "idle") {
      this.current = null;
      this.beats = [];
      this.show("smile");
      return;
    }
    this.current = action;
    this.beats = SEQUENCES[action].slice();
    this.beatAt = this.now();
    this.show(this.beats[0]!.pose, this.beats[0]!.motion);
    this.kick();
  }

  setLevel(level: CharacterLevel) {
    this.level = level;
    this.kick();
  }

  look(p: { x: number; y: number }) {
    this.pointer = { x: p.x, y: p.y, at: this.now() };
  }

  setActive(on: boolean) {
    this.active = on;
    this.kick();
  }

  resize() {}

  destroy() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.stage.remove();
  }

  /** For the demo page and tests. */
  get pose() {
    return this.shown;
  }

  private show(pose: PoseName, motion: Motion = "none") {
    this.motion = motion;
    if (pose === this.shown) return;
    const dir = this.options.dir ?? POSE_DIR;
    this.front = 1 - this.front;
    const next = this.layers[this.front]!;
    const prev = this.layers[1 - this.front]!;
    next.src = `${dir}${pose}.webp`;
    next.style.opacity = "1";
    prev.style.opacity = "0";
    next.style.zIndex = "1";
    prev.style.zIndex = "0";
    this.shown = pose;
    this.changedAt = this.now();
  }

  private kick() {
    if (this.active && !this.frame) {
      this.last = this.now();
      this.frame = requestAnimationFrame(this.tick);
    }
    if (!this.active && this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  private tick = () => {
    this.frame = this.active ? requestAnimationFrame(this.tick) : 0;
    const t = this.now();
    const dt = Math.min(0.1, t - this.last);
    this.last = t;
    this.step(t);
    this.draw(t, dt);
  };

  /** Move through the current reaction's beats, or idle about. */
  private step(t: number) {
    if (this.beats.length) {
      const beat = this.beats[0]!;
      if (t - this.beatAt >= beat.secs) {
        this.beats.shift();
        this.beatAt = t;
        const next = this.beats[0];
        if (next) this.show(next.pose, next.motion);
        else {
          this.current = null;
          this.show("smile");
          this.nextLook = t + rand(4, 8);
        }
      }
      return;
    }
    if (this.level === "off") return;
    if (t >= this.nextLook) {
      const look = IDLE_LOOKS[Math.floor(Math.random() * IDLE_LOOKS.length)]!;
      this.beats = [look];
      this.beatAt = t;
      this.show(look.pose);
      this.nextLook = t + look.secs + rand(6, 12);
    }
  }

  private draw(t: number, dt: number) {
    const amp = this.level === "full" ? 1 : this.level === "calm" ? 0.45 : 0;
    // Leans towards the pointer for a few seconds after it moves.
    const tracking = t - this.pointer.at < 4 ? 1 : 0;
    const k = 1 - Math.exp(-5 * dt);
    this.lean.x += (Math.tanh(this.pointer.x * 1.5) * tracking - this.lean.x) * k;
    this.lean.y += (Math.tanh(this.pointer.y * 1.5) * tracking - this.lean.y) * k;

    const since = t - this.changedAt;
    // A little pop each time the pose changes.
    const pop = since < 0.45 ? Math.sin(smooth(since / 0.45) * Math.PI) : 0;
    let x = 0;
    let y = -Math.sin(t * 1.4) * 0.8 * amp; // breathing, in % of the height
    let rot = Math.sin(t * 0.5) * 0.9 * amp + Math.sin(t * 1.3) * 0.3 * amp;
    let scale = 1 + 0.004 * Math.sin(t * 1.4) * amp + 0.035 * pop * amp;
    const m = Math.max(0, 1 - since / 2.4);
    switch (this.motion) {
      case "nod":
        y += Math.max(0, Math.sin(since * 9)) * 1.6 * m * amp;
        break;
      case "bob":
        y -= Math.abs(Math.sin(since * 8)) * 2.4 * Math.min(1, m * 1.5) * amp;
        rot += Math.sin(since * 8) * 1.2 * amp;
        break;
      case "shake":
        rot += Math.sin(since * 14) * 2.2 * m * amp;
        break;
      case "lift":
        y -= 2.5 * smooth(since / 0.6) * amp;
        rot += Math.sin(since * 1.6) * 0.8 * amp;
        break;
      case "hop":
        y -= Math.sin(smooth(since / 0.35) * Math.PI) * 4 * amp;
        scale += 0.02 * pop * amp;
        break;
    }
    x += this.lean.x * 2.2 * amp;
    rot += this.lean.x * 2.5 * amp;
    const tiltY = this.lean.x * 9 * amp;
    const tiltX = this.lean.y * 5 * amp;
    this.stage.style.transform = `perspective(900px) translate(${x.toFixed(2)}%, ${y.toFixed(2)}%) rotateY(${tiltY.toFixed(2)}deg) rotateX(${tiltX.toFixed(2)}deg) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
  }
}
