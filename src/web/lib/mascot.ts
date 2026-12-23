// The TV mascot: a stylised 3D head and shoulders, built from simple shapes in Three.js,
// holding a flute of champagne. It idles (breathes, blinks, glances round, sips) and reacts
// to the quiz. Loaded on the TV only, as its own chunk, so phones never download Three.js.

import {
  ACESFilmicToneMapping,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { DEFAULT_APPEARANCE, MASCOT_COLOURS as C, type Appearance } from "../theme/mascot-look";

export { DEFAULT_APPEARANCE, type Appearance };

/** full: idles and reacts. calm: blinks, glances and the odd sip, no reactions. off: a still pose. */
export type MascotLevel = "full" | "calm" | "off";

/** look: glance at new content. surprise: answers revealed. cheers: glass raised, then a gulp. */
export type Reaction = "look" | "surprise" | "cheers";

type Mouth = "smile" | "grin" | "o" | "sip";

const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** Frame-rate independent easing of `from` towards `to`; higher rate is quicker. */
const damp = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Pose of the glass hand: rest by the chest, at the lips, raised for a toast. */
const HAND = {
  rest: { pos: new Vector3(0.62, 0.42, 0.8), rot: new Vector3(0, 0, -0.08) },
  sip: { pos: new Vector3(0.46, 1.24, 1.08), rot: new Vector3(-0.3, 0, 1.12) },
  toast: { pos: new Vector3(0.98, 1.5, 0.75), rot: new Vector3(0.05, 0, -0.18) },
};
const SHOULDER = new Vector3(0.78, 0.6, 0.05);

export class Mascot {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(30, 1, 0.1, 50);
  private frame = 0;
  private last = 0;
  private level: MascotLevel = "full";
  private materials: Material[] = [];

  // Rig parts.
  private torso!: Mesh;
  private headPivot = new Group();
  private eyeGroups: Group[] = [];
  private lids: Mesh[] = [];
  private brows: Mesh[] = [];
  private mouths = {} as Record<Mouth, Mesh>;
  private hand = new Group();
  private arm!: Mesh;
  private liquid!: Mesh;
  private bubbles: Mesh[] = [];

  // Animated values (current) and where they're heading (target).
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private gazeX = 0;
  private gazeY = 0;
  private lid = 0; // 0 open, 1 shut
  private browUp = 0;
  private mouth: Mouth = "smile";
  private lean = 0;
  private target = { yaw: 0, pitch: 0, roll: 0, gazeX: 0, gazeY: 0, browUp: 0, lean: 0 };

  // Timers, in seconds of animation time.
  private time = 0;
  private nextBlink = rand(1, 3);
  private blinkStart = -1;
  private nextGlance = rand(2, 5);
  private glanceUntil = 0;
  private nextSip = rand(8, 14);
  private expressionUntil = 0;
  /** The current hand move: from, to, start time, length; with an optional hold at the end. */
  private move: { kind: "sip" | "toast"; start: number; length: number } | null = null;
  private level0 = 0.9; // champagne level, 0 empty .. 1 full
  private refillFrom = -1;

  constructor(
    private canvas: HTMLCanvasElement,
    private look: Appearance = DEFAULT_APPEARANCE,
  ) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.setClearColor(0, 0);

    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();

    this.scene.add(new HemisphereLight(C.skyLight, C.groundLight, 0.6));
    const key = new DirectionalLight(C.keyLight, 1.8);
    key.position.set(2.5, 4, 5);
    const rim = new DirectionalLight(C.rimLight, 1.3);
    rim.position.set(-4, 3, -3);
    const fill = new DirectionalLight(C.fillLight, 0.6);
    fill.position.set(-4, 0.5, 3);
    this.scene.add(key, rim, fill);

    this.camera.position.set(0.1, 1.45, 7);
    this.camera.lookAt(0.12, 1.22, 0);

    this.build();
    this.resize();
    this.update(0);
    this.render();
  }

  // ---- building ----

  private mat(color: string, opts: Partial<ConstructorParameters<typeof MeshPhysicalMaterial>[0]> = {}) {
    const m = new MeshPhysicalMaterial({ color: new Color(color), roughness: 0.55, ...opts });
    this.materials.push(m);
    return m;
  }

  private mesh(geo: ConstructorParameters<typeof Mesh>[0], mat: Material, x = 0, y = 0, z = 0) {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    return m;
  }

  private build() {
    const L = this.look;
    const skin = this.mat(L.skin, { roughness: 0.5, sheen: 0.4, sheenColor: new Color(C.skinSheen), clearcoat: 0.08 });
    const hair = this.mat(L.hair, { roughness: 0.6, sheen: 0.25, sheenColor: new Color(L.hair).offsetHSL(0, 0, 0.12), envMapIntensity: 0.4 });
    const jacket = this.mat(L.jacket, { roughness: 0.7, sheen: 0.5, sheenColor: new Color(C.jacketSheen) });
    const white = this.mat(C.eyeWhite, { roughness: 0.15, clearcoat: 1 });
    const dark = this.mat(C.pupil, { roughness: 0.2, clearcoat: 1 });
    const iris = this.mat(L.eyes, { roughness: 0.25, clearcoat: 1 });
    const lip = this.mat(C.lip, { roughness: 0.45 });
    const brow = this.mat(L.brows, { roughness: 0.8 });
    const blush = this.mat(C.blush, { transparent: true, opacity: 0.18, roughness: 1, depthWrite: false });

    const root = new Group();
    this.scene.add(root);

    // Body: rounded shoulders in a waxed jacket with a corduroy collar, over a zip-neck top and a white T-shirt.
    this.torso = this.mesh(new SphereGeometry(1, 48, 32), jacket, 0, 0.05, 0);
    this.torso.scale.set(0.98, 0.78, 0.66);
    root.add(this.torso);
    const top = this.mat(L.top, { roughness: 0.85, sheen: 0.4, sheenColor: new Color(L.top).offsetHSL(0, 0, 0.2) });
    const tee = this.mesh(new SphereGeometry(0.36, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), this.mat(C.shirt, { roughness: 0.7 }), 0, 0.62, 0.12);
    tee.scale.set(0.9, 0.5, 0.95);
    root.add(tee);
    root.add(this.mesh(new CylinderGeometry(0.27, 0.3, 0.4, 32), skin, 0, 0.82, 0.02));
    // Zip-neck: an open funnel collar round the neck.
    const funnel = this.mesh(new CylinderGeometry(0.36, 0.42, 0.3, 32, 1, true, Math.PI * 0.18, Math.PI * 1.64), top, 0, 0.74, 0.0);
    root.add(funnel);
    const cord = this.mat(L.collar, { roughness: 0.9, sheen: 0.7, sheenColor: new Color(L.collar).offsetHSL(0, 0, 0.2) });
    for (const sd of [-1, 1]) {
      const lapel = this.mesh(new CapsuleGeometry(0.1, 0.5, 8, 16), cord, sd * 0.46, 0.55, 0.3);
      lapel.scale.set(1, 1, 0.45);
      lapel.rotation.set(-0.25, sd * 0.35, sd * 0.75);
      root.add(lapel);
    }
    if (L.bowTie) {
      const bow = this.mat(L.bowTie, { roughness: 0.4, clearcoat: 0.6 });
      for (const sd of [-1, 1]) {
        const wing = this.mesh(new SphereGeometry(0.12, 24, 16), bow, sd * 0.12, 0.76, 0.5);
        wing.scale.set(1.1, 0.75, 0.5);
        wing.rotation.z = sd * 0.25;
        root.add(wing);
      }
      root.add(this.mesh(new SphereGeometry(0.055, 16, 12), bow, 0, 0.76, 0.55));
    }

    // Head: everything above the neck turns and nods from this pivot.
    this.headPivot.position.set(0, 0.92, 0);
    root.add(this.headPivot);
    const head = new Group();
    head.position.set(0, 0.82, 0);
    this.headPivot.add(head);

    const skull = this.mesh(new SphereGeometry(0.85, 64, 48), skin);
    skull.scale.set(0.96, 1.1, 0.95);
    head.add(skull);
    const jaw = this.mesh(new SphereGeometry(0.6, 48, 32), skin, 0, -0.36, 0.1);
    jaw.scale.set(1.12, 0.8, 1.02);
    head.add(jaw);

    for (const s of [-1, 1]) {
      const ear = this.mesh(new SphereGeometry(0.19, 24, 16), skin, s * 0.8, 0.0, -0.04);
      ear.scale.set(0.45, 1, 0.75);
      head.add(ear);
      head.add(this.mesh(new SphereGeometry(0.12, 16, 12), blush, s * 0.45, -0.18, 0.62));
    }

    // Hair: short back and sides, tousled volume on top, a forelock with the temples set back.
    const cap = this.mesh(new SphereGeometry(0.87, 64, 32, 0, Math.PI * 2, 0, 1.6), hair, 0, 0.06, -0.04);
    cap.scale.set(1.0, 1.1, 1.0);
    cap.rotation.x = -0.72;
    head.add(cap);
    const tufts: [number, number, number, number, number][] = [
      // x, y, z, size, tilt
      [-0.05, 0.86, 0.22, 0.34, 0.3], [0.25, 0.82, 0.2, 0.3, -0.4], [-0.32, 0.78, 0.12, 0.28, 0.5],
      [0.05, 0.9, -0.12, 0.36, 0.1], [0.4, 0.7, -0.05, 0.26, -0.6], [-0.45, 0.68, -0.1, 0.26, 0.6],
      [0.02, 0.7, 0.5, 0.26, 0.2],
    ];
    for (const [x, y, z, r, tilt] of tufts) {
      const t = this.mesh(new SphereGeometry(r, 32, 16), hair, x, y, z);
      t.scale.set(1.15, 0.55, 0.9);
      t.rotation.set(-0.4, 0, tilt);
      head.add(t);
    }
    if (L.stubble) {
      const stub = this.mat(L.hair, { transparent: true, opacity: 0.13, roughness: 1, depthWrite: false });
      const beard = this.mesh(new SphereGeometry(0.62, 48, 24, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.58), stub, 0, -0.34, 0.12);
      beard.scale.set(1.15, 0.84, 1.05);
      head.add(beard);
    }

    // Eyes: white, then iris, pupil and catchlight in a group that turns to look about.
    for (const s of [-1, 1]) {
      const eye = new Group();
      eye.position.set(s * 0.3, 0.1, 0.6);
      head.add(eye);
      eye.add(this.mesh(new SphereGeometry(0.19, 32, 24), white));
      const gaze = new Group();
      eye.add(gaze);
      const ir = this.mesh(new SphereGeometry(0.125, 32, 16), iris, 0, 0, 0.14);
      ir.scale.z = 0.45;
      gaze.add(ir);
      const pu = this.mesh(new SphereGeometry(0.058, 24, 12), dark, 0, 0, 0.185);
      pu.scale.z = 0.4;
      gaze.add(pu);
      gaze.add(this.mesh(new SphereGeometry(0.022, 12, 8), white, 0.035, 0.04, 0.2));
      this.eyeGroups.push(gaze);
      // Upper lid: a skin-coloured cap that swings down over the eye to blink.
      const lid = this.mesh(new SphereGeometry(0.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), skin);
      eye.add(lid);
      this.lids.push(lid);
      const br = this.mesh(new CapsuleGeometry(0.05, 0.24, 6, 12), brow, s * 0.31, 0.33, 0.74);
      br.scale.z = 0.6;
      br.rotation.z = Math.PI / 2 + s * 0.06;
      head.add(br);
      this.brows.push(br);
    }

    const bridge = this.mesh(new CapsuleGeometry(0.07, 0.24, 8, 16), skin, 0, 0.0, 0.8);
    bridge.rotation.x = -0.25;
    head.add(bridge);
    const nose = this.mesh(new SphereGeometry(0.12, 24, 16), skin, 0, -0.14, 0.86);
    nose.scale.set(1.05, 0.9, 0.95);
    head.add(nose);

    // Mouths: one shown at a time.
    const smile = this.mesh(new TorusGeometry(0.14, 0.024, 12, 32, Math.PI), lip, 0, -0.4, 0.74);
    smile.rotation.set(-0.35, 0, Math.PI);
    head.add(smile);
    const grin = this.mesh(new SphereGeometry(0.17, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), this.mat(C.mouthInside, { roughness: 0.6 }), 0, -0.36, 0.71);
    grin.scale.set(1.1, 0.75, 0.5);
    grin.rotation.x = -0.25;
    head.add(grin);
    const o = this.mesh(new SphereGeometry(0.085, 24, 16), this.mat(C.mouthInside, { roughness: 0.6 }), 0, -0.42, 0.75);
    o.scale.set(0.9, 1.15, 0.45);
    head.add(o);
    const sip = this.mesh(new SphereGeometry(0.06, 24, 16), lip, 0, -0.41, 0.77);
    sip.scale.set(1.3, 0.75, 0.6);
    head.add(sip);
    this.mouths = { smile, grin, o, sip };

    if (L.glasses) {
      const frame = this.mat(C.glassesFrame, { roughness: 0.3, clearcoat: 1 });
      for (const s of [-1, 1]) {
        const ring = this.mesh(new TorusGeometry(0.2, 0.022, 12, 40), frame, s * 0.3, 0.1, 0.8);
        head.add(ring);
        const arm = this.mesh(new CylinderGeometry(0.015, 0.015, 0.75, 8), frame, s * 0.55, 0.12, 0.42);
        arm.rotation.x = Math.PI / 2;
        arm.rotation.z = s * 0.25;
        head.add(arm);
      }
      const bridge = this.mesh(new TorusGeometry(0.06, 0.018, 8, 16, Math.PI), frame, 0, 0.12, 0.84);
      head.add(bridge);
    }

    // The glass hand: a sleeve from the shoulder, a hand, and a champagne flute.
    this.arm = this.mesh(new CapsuleGeometry(0.17, 1, 8, 16), jacket);
    root.add(this.arm);
    root.add(this.hand);
    const palm = this.mesh(new SphereGeometry(0.15, 24, 16), skin);
    palm.scale.set(1, 1.05, 0.85);
    this.hand.add(palm);
    const thumb = this.mesh(new CapsuleGeometry(0.045, 0.1, 6, 12), skin, -0.1, 0.06, 0.07);
    thumb.rotation.z = -0.6;
    this.hand.add(thumb);

    const glass = new Group();
    glass.position.set(0, -0.28, 0);
    glass.scale.setScalar(1.4);
    this.hand.add(glass);
    const profile = [
      [0, 0], [0.13, 0], [0.135, 0.012], [0.03, 0.03], [0.016, 0.06], [0.016, 0.3],
      [0.03, 0.33], [0.068, 0.4], [0.085, 0.5], [0.09, 0.6], [0.092, 0.7],
    ].map(([x, y]) => new Vector2(x, y));
    const crystal = new MeshStandardMaterial({ color: C.crystal, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.28, side: DoubleSide, depthWrite: false });
    this.materials.push(crystal);
    glass.add(new Mesh(new LatheGeometry(profile, 40), crystal));
    // Champagne: the bowl's shape a touch smaller, scaled from the bottom of the bowl to show the level.
    const bowl = profile.slice(6).map((p) => new Vector2(p.x * 0.9, p.y - 0.33));
    bowl.unshift(new Vector2(0, 0));
    const fizz = new MeshPhysicalMaterial({ color: C.champagne, emissive: C.champagneGlow, roughness: 0.1, transparent: true, opacity: 0.85, clearcoat: 1 });
    this.materials.push(fizz);
    this.liquid = new Mesh(new LatheGeometry(bowl, 40), fizz);
    this.liquid.position.y = 0.335;
    glass.add(this.liquid);
    const bubble = new MeshStandardMaterial({ color: C.bubble, emissive: C.bubbleGlow, roughness: 0.2, transparent: true, opacity: 0.9 });
    this.materials.push(bubble);
    for (let i = 0; i < 7; i++) {
      const b = new Mesh(new SphereGeometry(0.008 + Math.random() * 0.006, 8, 6), bubble);
      b.userData = { phase: Math.random(), speed: rand(0.25, 0.45), x: rand(-0.035, 0.035), z: rand(-0.035, 0.035) };
      glass.add(b);
      this.bubbles.push(b);
    }
  }

  // ---- control ----

  setLevel(level: MascotLevel) {
    this.level = level;
    if (level === "off") {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.move = null;
      this.target = { yaw: -0.12, pitch: -0.04, roll: 0.04, gazeX: -0.1, gazeY: 0.05, browUp: 0, lean: 0 };
      this.settle();
    } else if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  react(kind: Reaction) {
    if (this.level !== "full") return;
    const t = this.time;
    if (kind === "look") {
      this.glanceAt(rand(-0.45, -0.25), rand(-0.22, -0.1), 2.5);
      this.target.browUp = 0.5;
      this.expression("smile", 2.5);
    } else if (kind === "surprise") {
      this.glanceAt(-0.3, -0.12, 2.2);
      this.target.browUp = 1;
      this.target.lean = 1;
      this.expression("o", 1.6);
    } else if (kind === "cheers") {
      this.move = { kind: "toast", start: t, length: 4.2 };
      this.target.browUp = 0.8;
      this.expression("grin", 2.2);
      this.nextSip = t + rand(18, 30);
    }
  }

  resize() {
    const w = this.canvas.clientWidth || 240;
    const h = this.canvas.clientHeight || 280;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.level === "off") this.render();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.scene.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }

  // ---- animation ----

  private tick = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.update(dt);
    this.render();
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Ease every value straight to its target (for the still pose). */
  private settle() {
    for (let i = 0; i < 40; i++) this.update(0.1, true);
    this.render();
  }

  private glanceAt(yaw: number, pitch: number, hold: number) {
    this.target.yaw = yaw * 0.6;
    this.target.pitch = pitch * 0.6;
    this.target.gazeX = yaw;
    this.target.gazeY = pitch;
    this.glanceUntil = this.time + hold;
    this.nextGlance = this.glanceUntil + rand(3, 8);
  }

  private expression(mouth: Mouth, hold: number) {
    this.mouth = mouth;
    this.expressionUntil = this.time + hold;
  }

  private update(dt: number, still = false) {
    this.time += dt;
    const t = this.time;
    const calm = this.level === "calm";

    if (!still) {
      // Blinks every few seconds, now and then a double.
      if (t >= this.nextBlink && this.blinkStart < 0) {
        this.blinkStart = t;
        this.nextBlink = t + (Math.random() < 0.2 ? 0.35 : rand(2.5, 6));
      }
      // Glances round the room, then back to the front.
      if (t >= this.nextGlance && !this.move) {
        const side = Math.random();
        this.glanceAt(side < 0.45 ? rand(-0.5, -0.2) : side < 0.85 ? rand(0.2, 0.45) : rand(-0.1, 0.1), rand(-0.2, 0.12), rand(1.2, 3));
      }
      if (t >= this.glanceUntil && this.glanceUntil > 0) {
        this.glanceUntil = 0;
        this.target.yaw = this.target.pitch = this.target.gazeX = this.target.gazeY = 0;
        this.target.browUp = 0;
        this.target.lean = 0;
      }
      if (this.expressionUntil && t >= this.expressionUntil) {
        this.expressionUntil = 0;
        this.mouth = "smile";
        this.target.browUp = 0;
        this.target.lean = 0;
      }
      // A sip every so often.
      if (t >= this.nextSip && !this.move) {
        this.move = { kind: "sip", start: t, length: 3.4 };
        this.nextSip = t + (calm ? rand(60, 110) : rand(22, 45));
      }
    }

    // Hand: 0 at rest .. 1 at the pose, eased in, held, eased out.
    let reach = 0;
    let pose = HAND.sip;
    if (this.move) {
      const p = (t - this.move.start) / this.move.length;
      if (p >= 1) {
        if (this.move.kind === "toast") this.move = { kind: "sip", start: t, length: 3.4 };
        else this.move = null;
      } else {
        pose = this.move.kind === "sip" ? HAND.sip : HAND.toast;
        reach = smooth(clamp01(p < 0.3 ? p / 0.3 : p > 0.75 ? (1 - p) / 0.25 : 1));
        if (this.move.kind === "sip") {
          const drinking = p > 0.32 && p < 0.72;
          if (drinking) this.level0 = Math.max(0.12, this.level0 - dt * 0.06);
          this.mouth = drinking ? "sip" : this.expressionUntil ? this.mouth : "smile";
        } else if (p > 0.15 && p < 0.8) {
          // A little wave of the glass at the room.
          pose = { pos: HAND.toast.pos.clone().add(new Vector3(Math.sin(t * 7) * 0.03, Math.sin(t * 14) * 0.02, 0)), rot: HAND.toast.rot };
        }
      }
    }
    // Refill when nearly empty and back at rest.
    if (this.level0 < 0.3 && !this.move && this.refillFrom < 0) this.refillFrom = t;
    if (this.refillFrom >= 0) {
      this.level0 = Math.min(0.92, this.level0 + dt * 0.5);
      if (this.level0 >= 0.92) this.refillFrom = -1;
    }

    const rate = still ? 30 : 4;
    const sipping = this.move?.kind === "sip" ? reach : 0;
    const tgt = this.target;
    this.yaw = damp(this.yaw, tgt.yaw + sipping * 0.18, rate, dt);
    this.pitch = damp(this.pitch, tgt.pitch - sipping * 0.22, rate, dt);
    this.roll = damp(this.roll, tgt.roll + sipping * 0.08 + Math.sin(t * 0.6) * 0.02, rate * 0.6, dt);
    this.gazeX = damp(this.gazeX, sipping ? 0.15 : tgt.gazeX, rate * 3, dt);
    this.gazeY = damp(this.gazeY, sipping ? 0.1 : tgt.gazeY, rate * 3, dt);
    this.browUp = damp(this.browUp, tgt.browUp, rate * 1.5, dt);
    this.lean = damp(this.lean, tgt.lean, rate, dt);

    // Blink: shut quickly, open a little slower. Eyes half close with contentment mid-sip.
    let blink = 0;
    if (this.blinkStart >= 0) {
      const b = (t - this.blinkStart) / 0.18;
      blink = b < 0.4 ? b / 0.4 : Math.max(0, 1 - (b - 0.4) / 0.6);
      if (b >= 1) this.blinkStart = -1;
    }
    const content = this.mouth === "sip" ? 0.75 : this.mouth === "grin" ? 0.35 : 0.22;
    const wide = this.mouth === "o" ? -0.45 : 0;
    this.lid = Math.max(blink, damp(this.lid, content + wide, 8, dt));

    // Apply.
    const breathe = Math.sin(t * 1.4);
    this.torso.scale.y = 0.78 * (1 + breathe * 0.012);
    this.headPivot.position.y = 0.92 + breathe * 0.008;
    this.headPivot.rotation.set(this.pitch - this.lean * 0.12, this.yaw, this.roll);
    this.headPivot.position.z = this.lean * 0.12;
    for (const g of this.eyeGroups) g.rotation.set(this.gazeY, this.gazeX, 0);
    // Lid angle: -1.0 rad is tucked back (open), +1.6 covers the front (shut).
    for (const lid of this.lids) lid.rotation.x = -1.0 + Math.max(-0.25, this.lid) * 2.6;
    this.brows.forEach((b, i) => {
      b.position.y = 0.33 + this.browUp * 0.07;
      b.rotation.z = Math.PI / 2 + (i ? 1 : -1) * (0.06 - this.browUp * 0.08);
    });
    for (const [k, m] of Object.entries(this.mouths)) m.visible = k === this.mouth;

    const pos = HAND.rest.pos.clone().lerp(pose.pos, reach);
    const rot = HAND.rest.rot.clone().lerp(pose.rot, reach);
    this.hand.position.copy(pos);
    this.hand.rotation.set(rot.x, rot.y, rot.z);
    // Sleeve from the shoulder to the wrist.
    const wrist = pos.clone().add(new Vector3(0.05, -0.12, -0.05));
    const dir = wrist.clone().sub(SHOULDER);
    const len = dir.length();
    this.arm.position.copy(SHOULDER).addScaledVector(dir, 0.5);
    this.arm.scale.set(1, Math.max(0.2, len - 0.2), 1);
    this.arm.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize()));

    this.liquid.scale.y = Math.max(0.05, this.level0);
    const top = 0.335 + 0.37 * this.level0;
    for (const b of this.bubbles) {
      const d = b.userData as { phase: number; speed: number; x: number; z: number };
      const y = 0.34 + (((t * d.speed + d.phase) % 1) * (top - 0.34));
      b.position.set(d.x * (0.5 + (y - 0.33) * 2), y, d.z);
      b.visible = this.level !== "off";
    }
  }

  private render() {
    this.renderer.render(this.scene, this.camera);
  }
}
