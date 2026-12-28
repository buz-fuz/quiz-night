// The quiz host's 3D scene: loads the GLB, finds its skeleton and face shapes, and acts out the
// clips in characterAnimations.ts. Loaded lazily, only where the host is shown, so pages without
// it never download Three.js or the model.

import {
  ACESFilmicToneMapping,
  Bone,
  Box3,
  DirectionalLight,
  DoubleSide,
  Euler,
  Group,
  HemisphereLight,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Material,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { HOST_COLOURS as C } from "../../theme/host-look";
import { CLIPS, restPose, SIP, sipEyes, type Clip, type LeftHand, type Pose, type RightHand } from "./characterAnimations";
import { EXPRESSIONS, mixFaces, type Face } from "./characterExpressions";
import { findRig, type Joint, type Rig } from "./characterRig";
import { gazeAt } from "./characterTracking";
import type { CharacterAction, CharacterLevel, CharacterView, HostModelConfig } from "./characterTypes";

export const HOST_MODEL_URL = "/host/quiz-host.glb";

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const damp = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Body frame: positions are given from the middle of the shoulders, in metres for a body with
 * shoulders 0.36 m apart (MakeHuman's), and scaled to the model. +x is the host's left (your
 * right), +y up, +z towards you.
 */
const SHOULDER_SPAN = 0.36;
const RIGHT_REST = v3(-0.12, -0.21, 0.22); // the glass hand, by the chest
const RIGHT_RIM: Record<Exclude<RightHand, "rest" | "sip">, { at: Vector3; tilt: Euler; fromRest?: boolean }> = {
  lift: { at: v3(0, 0.09, 0.06), tilt: new Euler(0.1, 0, -0.1), fromRest: true },
  toast: { at: v3(-0.2, 0.19, 0.3), tilt: new Euler(0.15, 0, -0.15) },
  raise: { at: v3(-0.27, 0.44, 0.14), tilt: new Euler(0.1, 0, -0.25) },
};
const SIP_RIM = { at: v3(0.012, -0.012, 0.05), tilt: new Euler(-1.05, 0, -0.5) };

/** Left hand: where the wrist goes, which way the fingers point, which way the palm faces, how curled. */
const LEFT: Record<LeftHand, { at: Vector3 | "chin"; fingers: Vector3; palm: Vector3; curl: number }> = {
  rest: { at: v3(0.25, -0.52, 0.06), fingers: v3(0.1, -1, 0.15), palm: v3(-1, 0, 0.1), curl: 0.35 },
  wave: { at: v3(0.3, 0.26, 0.12), fingers: v3(0.12, 1, 0.05), palm: v3(0, 0, 1), curl: 0.05 },
  chin: { at: "chin", fingers: v3(-0.35, 0.8, 0.45), palm: v3(-0.6, 0, -0.8), curl: 0.75 },
  fist: { at: v3(0.2, 0.06, 0.26), fingers: v3(0, 1, 0.25), palm: v3(-1, 0, 0), curl: 1.15 },
  shrug: { at: v3(0.27, -0.22, 0.26), fingers: v3(0.45, 0, 1), palm: v3(0, 1, 0), curl: 0.15 },
  open: { at: v3(0.17, -0.06, 0.28), fingers: v3(0.15, 1, 0.3), palm: v3(0, 0, 1), curl: 0.1 },
};

/** Faces the host makes while idle, now and then. */
const IDLE_MOODS: Face[] = [EXPRESSIONS.smile, mixFaces(EXPRESSIONS.smile, EXPRESSIONS.grin, 0.5), { ...EXPRESSIONS.smile, brow: 0.6 }];

interface Rigged {
  bone: Bone;
  rest: Quaternion;
  restPos: Vector3;
  restWorld: Quaternion;
}

/** Everything the bones are steered towards, eased frame by frame. */
interface Solved {
  yaw: number;
  pitch: number;
  roll: number;
  lean: number;
  bounce: number;
  eyeX: number;
  eyeY: number;
  shapes: Record<string, number>;
  brow: number;
  rim: Vector3;
  tilt: Quaternion;
  wristL: Vector3;
  handL: Quaternion;
  curlL: number;
}

export interface HostSceneOptions {
  modelUrl?: string;
  /** Frames per second at most (lower on phones). */
  maxFps?: number;
  /** Rendering resolution cap. */
  maxPixelRatio?: number;
  onReady?: () => void;
  onError?: (e: unknown) => void;
}

export class HostScene implements CharacterView {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(22, 1, 0.05, 30);
  private materials: Material[] = [];
  private frame = 0;
  private last = 0;
  private sinceDraw = 0;
  private active = true;
  private disposed = false;
  private ready = false;
  private level: CharacterLevel = "full";
  private maxFps: number;
  private maxPixelRatio: number;
  private config: HostModelConfig = {};

  // Model.
  private model: Object3D | null = null;
  private rig: Rig | null = null;
  private joints = new Map<Joint, Rigged>();
  private fingerRest = new Map<Bone, Quaternion>();
  private morphMeshes: Mesh[] = [];
  private clips: AnimationClip[] = [];
  private unit = 1;
  private shoulderMid = new Vector3();
  private mouthLocal = new Vector3();
  private chinLocal = new Vector3();
  private headScale = 1;
  private handRest = { L: { fingers: new Vector3(), palm: new Vector3(), world: new Quaternion() }, R: { fingers: new Vector3(), palm: new Vector3(), world: new Quaternion() } };
  private glassHold: { restWorld: Quaternion; restRim: Vector3; rimLocal: Vector3 } | null = null;
  private liquid: Mesh | null = null;
  private bubbles: Mesh[] = [];
  private modelBase = new Vector3();

  // Behaviour.
  private time = 0;
  private clip: Clip | null = null;
  private clipStart = 0;
  private clipAction: CharacterAction | null = null;
  private nextBlink = rand(1, 3);
  private blinkStart = -1;
  private nextWander = rand(2, 4);
  private wander: [number, number] = [0, 0];
  private mood: Face = EXPRESSIONS.smile;
  private nextMood = rand(6, 12);
  private moodUntil = 0;
  private nextSip = rand(14, 22);
  private pointer: { x: number; y: number } | null = null;
  private pointerAt = -99;
  private level0 = 0.88;
  private cur: Solved | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private options: HostSceneOptions = {},
  ) {
    this.maxFps = options.maxFps ?? 30;
    this.maxPixelRatio = options.maxPixelRatio ?? 2;
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.setClearColor(0, 0);

    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.65;
    pmrem.dispose();
    this.scene.add(new HemisphereLight(C.skyLight, C.groundLight, 0.6));
    const key = new DirectionalLight(C.keyLight, 2.2);
    key.position.set(-2, 3, 4);
    const rim = new DirectionalLight(C.rimLight, 1.5);
    rim.position.set(3, 3, -3);
    const fill = new DirectionalLight(C.fillLight, 0.6);
    fill.position.set(3, 1.5, 2);
    this.scene.add(key, rim, fill);
    this.resize();

    const url = options.modelUrl ?? HOST_MODEL_URL;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    Promise.all([
      loader.loadAsync(url),
      fetch(url.replace(/\.glb$/, ".json"))
        .then((r) => (r.ok ? (r.json() as Promise<HostModelConfig>) : {}))
        .catch(() => ({})),
    ])
      .then(([gltf, config]) => {
        if (this.disposed) return;
        this.config = config;
        this.clips = gltf.animations;
        this.setUp(gltf.scene);
        this.ready = true;
        options.onReady?.();
        this.kick();
      })
      .catch((e) => options.onError?.(e));
  }

  // ---- building ----

  private setUp(model: Object3D) {
    this.model = model;
    this.scene.add(model);
    this.modelBase.copy(model.position);
    let hasGlass = false;
    model.traverse((o) => {
      if (/glass|flute/i.test(o.name)) hasGlass = true;
      if (!(o instanceof Mesh)) return;
      o.frustumCulled = false;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as MeshStandardMaterial[]) {
        this.materials.push(m);
        // Exporters often mark everything as blended, which sorts the inside of the mouth over
        // the face. Only strands (lashes, brows) and glass need anything but opaque.
        if (/glass|crystal/i.test(m.name)) continue;
        // Strand cards (lashes, brows) and layered eyes (a clear cornea over the iris) need cut-outs.
        const strands = /lash|brow|hair.*card|eye|cornea|high-poly/i.test(m.name + " " + o.name) && !!m.map;
        m.transparent = false;
        m.depthWrite = true;
        m.alphaTest = strands ? 0.5 : 0;
        if (strands) m.side = DoubleSide;
      }
      if (o.morphTargetDictionary && Object.keys(o.morphTargetDictionary).length) this.morphMeshes.push(o);
    });

    this.rig = findRig(model, this.config.bones);
    for (const [joint, bone] of Object.entries(this.rig.bones) as [Joint, Bone][]) {
      this.joints.set(joint, { bone, rest: bone.quaternion.clone(), restPos: bone.position.clone(), restWorld: new Quaternion() });
    }
    for (const side of ["L", "R"] as const) for (const chain of this.rig.fingers[side]) for (const b of chain) this.fingerRest.set(b, b.quaternion.clone());
    model.updateMatrixWorld(true);
    for (const r of this.joints.values()) r.bone.getWorldQuaternion(r.restWorld);

    // Measure the body, so poses fit any model's size.
    const at = (j: Joint) => this.joints.get(j)?.bone.getWorldPosition(new Vector3());
    const sL = at("armL"), sR = at("armR"), head = at("head");
    if (sL && sR) {
      this.shoulderMid.copy(sL).add(sR).multiplyScalar(0.5);
      this.unit = sL.distanceTo(sR) / SHOULDER_SPAN;
    }
    const headBone = this.joints.get("head")?.bone;
    if (headBone && head) {
      const lo = at("lipLower"), up = at("lipUpper");
      const mouth = lo && up ? lo.lerp(up, 0.5) : this.config.mouthOffset ? null : head.clone().add(v3(0, 0.045, 0.095).multiplyScalar(this.unit));
      if (mouth) this.mouthLocal.copy(headBone.worldToLocal(mouth.clone()));
      else this.mouthLocal.fromArray(this.config.mouthOffset!);
      this.chinLocal.copy(headBone.worldToLocal(headBone.localToWorld(this.mouthLocal.clone()).add(v3(0.025, -0.135, 0.03).multiplyScalar(this.unit))));
    }
    this.headScale = this.config.headScale ?? (this.rig.family === "mpfb" ? 1.3 : 1);
    headBone?.scale.setScalar(this.headScale);
    model.updateMatrixWorld(true);

    // How each hand sits at rest: which way its fingers point and its palm faces.
    for (const side of ["L", "R"] as const) {
      const hand = this.joints.get(side === "L" ? "handL" : "handR")?.bone;
      const fingers = this.rig.fingers[side];
      if (!hand || fingers.length < 5) continue;
      const w = hand.getWorldPosition(new Vector3());
      const mid = fingers[2]![0]!.getWorldPosition(new Vector3());
      const index = fingers[1]![0]!.getWorldPosition(new Vector3());
      const pinky = fingers[4]![0]!.getWorldPosition(new Vector3());
      const dir = mid.sub(w).normalize();
      const across = index.sub(pinky).normalize();
      // Palm normal: for the right hand, index-to-pinky × fingers points out of the palm.
      const palm = new Vector3().crossVectors(across, dir).multiplyScalar(side === "R" ? 1 : -1).normalize();
      const r = this.handRest[side];
      r.fingers.copy(dir);
      r.palm.copy(palm);
      hand.getWorldQuaternion(r.world);
    }

    this.curl("R", 1);
    this.poseLeft(this.body(LEFT.rest.at as Vector3), this.handQuat("L", LEFT.rest.fingers, LEFT.rest.palm), 1);
    this.reach("R", this.body(RIGHT_REST));
    this.setHand("R", this.handQuat("R", v3(0.25, 0.1, 1), v3(1, 0, 0.1)));
    model.updateMatrixWorld(true);
    if (this.config.glass?.add ?? !hasGlass) this.addGlass();
    this.frameCamera();
  }

  /** A body-frame point (see SHOULDER_SPAN) in model space. */
  private body(p: Vector3): Vector3 {
    return p.clone().multiplyScalar(this.unit).add(this.shoulderMid);
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  /** A champagne flute in the right hand, with champagne that goes down as it's drunk. */
  private addGlass() {
    const wrist = this.joints.get("handR")?.bone;
    if (!wrist || !this.model) return;
    const s = (this.config.glass?.scale ?? 1.35) * this.unit;
    const glass = new Group();
    glass.name = "ChampagneFlute";
    const profile = [
      [0, 0], [0.032, 0], [0.033, 0.003], [0.008, 0.008], [0.004, 0.015], [0.004, 0.075],
      [0.008, 0.083], [0.017, 0.1], [0.021, 0.125], [0.0225, 0.15], [0.023, 0.175],
    ].map(([x, y]) => new Vector2(x, y));
    const crystal = this.mat(new MeshPhysicalMaterial({ color: C.crystal, roughness: 0.04, transparent: true, opacity: 0.3, side: DoubleSide, depthWrite: false, clearcoat: 1 }));
    glass.add(new Mesh(new LatheGeometry(profile, 40), crystal));
    const bowl = profile.slice(6).map((p) => new Vector2(p.x * 0.9, p.y - 0.083));
    bowl.unshift(new Vector2(0, 0));
    const fizz = this.mat(new MeshPhysicalMaterial({ color: C.champagne, emissive: C.champagneGlow, roughness: 0.1, transparent: true, opacity: 0.85, clearcoat: 1 }));
    this.liquid = new Mesh(new LatheGeometry(bowl, 40), fizz);
    this.liquid.position.y = 0.084;
    glass.add(this.liquid);
    const bubble = this.mat(new MeshStandardMaterial({ color: C.bubble, emissive: C.bubbleGlow, roughness: 0.2, transparent: true, opacity: 0.9 }));
    for (let i = 0; i < 7; i++) {
      const b = new Mesh(new SphereGeometry(0.002 + Math.random() * 0.0015, 8, 6), bubble);
      b.userData = { phase: Math.random(), speed: rand(0.25, 0.45), x: rand(-0.009, 0.009), z: rand(-0.009, 0.009) };
      glass.add(b);
      this.bubbles.push(b);
    }
    // Upright, the stem in the fingers: most of the way from the wrist to the knuckles.
    const palm = wrist.getWorldPosition(new Vector3());
    const knuckle = this.rig?.fingers.R[2]?.[0];
    if (knuckle) palm.lerp(knuckle.getWorldPosition(new Vector3()), 0.75);
    const off = this.config.glass?.offset ?? [0, -0.07, 0.012];
    glass.position.copy(palm).add(v3(off[0], off[1], off[2]).multiplyScalar(this.unit));
    glass.scale.setScalar(s);
    this.scene.add(glass);
    wrist.attach(glass);
    this.model.updateMatrixWorld(true);
    const rimWorld = glass.localToWorld(v3(0, 0.175, 0));
    const wristPos = wrist.getWorldPosition(new Vector3());
    const restWorld = wrist.getWorldQuaternion(new Quaternion());
    this.glassHold = { restWorld, restRim: rimWorld.clone(), rimLocal: rimWorld.sub(wristPos).applyQuaternion(restWorld.clone().invert()) };
  }

  /** Frame head and shoulders, with room for the glass going up. */
  private frameCamera() {
    const head = this.joints.get("head")?.bone.getWorldPosition(new Vector3()) ?? this.shoulderMid.clone().add(v3(0, 0.25, 0));
    const top = head.y + (head.y - this.shoulderMid.y) * 1.25 * this.headScale;
    const bottom = this.shoulderMid.y - 0.42 * this.unit;
    const fov = this.config.camera?.fov ?? 22;
    const span = (top - bottom) * 1.06;
    const distance = this.config.camera?.distance ?? span / 2 / Math.tan((fov * Math.PI) / 360);
    const target = this.config.camera?.target ?? [this.shoulderMid.x - 0.04 * this.unit, (top + bottom) / 2, this.shoulderMid.z];
    this.camera.fov = fov;
    this.camera.position.set(target[0], target[1] + 0.02 * this.unit, target[2] + distance);
    this.camera.lookAt(target[0], target[1], target[2]);
    this.camera.updateProjectionMatrix();
  }

  // ---- control ----

  play(action: CharacterAction) {
    if (!this.ready) return;
    if (action === "idle") {
      if (this.clipAction === "thinking" || this.clip === SIP) this.clip = null;
      this.clipAction = null;
      this.kick();
      return;
    }
    if (this.level === "off") return;
    this.clip = CLIPS[action];
    this.clipAction = action;
    this.clipStart = this.time;
    this.blinkStart = -1;
    if (action === "toast") this.nextSip = this.time + rand(30, 50);
    this.kick();
  }

  /** What the host is doing now, for the controller's priorities. */
  get current(): CharacterAction | null {
    return this.clipAction;
  }

  setLevel(level: CharacterLevel) {
    this.level = level;
    if (level === "off") {
      this.clip = null;
      this.clipAction = null;
    }
    this.kick();
  }

  look(at: { x: number; y: number } | null) {
    this.pointer = at;
    if (at) this.pointerAt = this.time;
  }

  setActive(active: boolean) {
    this.active = active;
    if (!active) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    } else this.kick();
  }

  resize() {
    const w = this.canvas.clientWidth || 160;
    const h = this.canvas.clientHeight || 190;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxPixelRatio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.ready && !this.frame) this.draw();
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.scene.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    for (const m of this.materials) {
      for (const v of Object.values(m)) if (v && typeof v === "object" && "isTexture" in v) (v as { dispose(): void }).dispose();
      m.dispose();
    }
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }

  // ---- animation ----

  /** Start the loop (or, when still, draw one settled frame). */
  private kick() {
    if (!this.ready || this.disposed || !this.active) return;
    if (this.level === "off") {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      for (let i = 0; i < 40; i++) this.update(0.1, true);
      this.draw();
      return;
    }
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.sinceDraw += dt;
    // Animate every frame (cheap), draw at most maxFps (the expensive part).
    this.update(dt);
    if (this.sinceDraw >= 1 / this.maxFps - 0.002) {
      this.sinceDraw = 0;
      this.draw();
    }
  };

  /** Step the behaviour and pose the bones. `still` eases straight to the pose. */
  private update(dt: number, still = false) {
    this.time += dt;
    const t = this.time;
    const full = this.level === "full";

    // Idle life: glances, moods, the odd sip.
    if (!still) {
      if (t >= this.nextBlink && this.blinkStart < 0) {
        this.blinkStart = t;
        this.nextBlink = t + (Math.random() < 0.2 ? 0.32 : rand(2.4, 6));
      }
      if (t >= this.nextWander) {
        const r = Math.random();
        this.wander = r < 0.5 ? [0, 0] : [rand(-0.35, 0.35), rand(-0.12, 0.15)];
        this.nextWander = t + rand(1.5, 4.5);
      }
      if (t >= this.nextMood) {
        this.mood = IDLE_MOODS[Math.floor(Math.random() * IDLE_MOODS.length)]!;
        this.moodUntil = t + rand(1.2, 2.6);
        this.nextMood = t + rand(7, 14);
      }
      if (t >= this.moodUntil) this.mood = EXPRESSIONS.smile;
      if (!this.clip && t >= this.nextSip && full) {
        this.clip = SIP;
        this.clipStart = t;
        this.nextSip = t + rand(25, 45);
      }
    }

    // The current clip, or idle.
    let pose: Pose;
    let clipT = 0;
    if (this.clip) {
      clipT = t - this.clipStart;
      if (clipT >= this.clip.duration) {
        this.clip = null;
        this.clipAction = null;
      }
    }
    if (this.clip) pose = this.clip.sample(clipT);
    else {
      pose = restPose(this.mood);
      pose.yaw = 0.05 * Math.sin(t * 0.31) + 0.03 * Math.sin(t * 0.83);
      pose.pitch = 0.03 * Math.sin(t * 0.47 + 1);
      pose.roll = 0.025 * Math.sin(t * 0.23 + 2);
    }
    if (this.level === "off") pose = restPose(EXPRESSIONS.smile);

    // Eyes: the clip's, else the pointer's (for a few seconds after it moves), else wandering.
    const tracking = this.pointer && t - this.pointerAt < 4 ? gazeAt(this.pointer.x, this.pointer.y) : null;
    const gaze = pose.gaze ?? (tracking ? [tracking.eyeX, tracking.eyeY] : this.wander);
    const headFollow = !pose.gaze && tracking ? [tracking.headX, tracking.headY] : [0, 0];

    const target = this.solve(pose, gaze as [number, number], headFollow as [number, number]);
    if (!this.cur || still) this.cur = target;
    else this.ease(this.cur, target, dt);
    const c = this.cur;

    // Blinks, plus eyes closing contentedly during a sip.
    let blink = 0;
    if (this.blinkStart >= 0) {
      const b = (t - this.blinkStart) / 0.17;
      blink = b < 0.4 ? b / 0.4 : Math.max(0, 1 - (b - 0.4) / 0.6);
      if (b >= 1) this.blinkStart = -1;
    }
    const sipShut = this.clip ? sipEyes(clipT, this.clip) : 0;
    const sipping = this.clip === SIP || (this.clipAction === "toast" && pose.right === "sip");
    if (sipping && clipT > 1 && this.clip) this.level0 = Math.max(0.15, this.level0 - dt * 0.05);
    if (!this.clip && this.level0 < 0.35) this.level0 = Math.min(0.9, this.level0 + dt * 0.4);

    this.applyFace(c, Math.max(blink, sipShut, this.clipAction === "toast" && pose.right === "sip" ? smooth((clipT - 4.0) / 0.3) * (1 - smooth((clipT - 5.0) / 0.3)) : 0));
    this.applyBody(c, t);
    this.updateGlass(t);
  }

  /** Turn a symbolic pose into concrete targets for this model. */
  private solve(pose: Pose, gaze: [number, number], follow: [number, number]): Solved {
    const face = mixFaces({ shapes: this.config.restFace ?? {}, brow: 0 }, pose.face, 1);
    // Right hand: the glass rim's position and the glass's tilt.
    let rim: Vector3;
    let tilt: Euler;
    const hold = this.glassHold;
    if (pose.right === "sip") {
      rim = this.mouth().add(SIP_RIM.at.clone().multiplyScalar(this.unit));
      tilt = SIP_RIM.tilt;
    } else if (pose.right === "rest" || !hold) {
      rim = hold ? hold.restRim.clone() : new Vector3();
      tilt = new Euler();
    } else {
      const p = RIGHT_RIM[pose.right];
      rim = p.fromRest && hold ? hold.restRim.clone().add(p.at.clone().multiplyScalar(this.unit)) : this.body(p.at);
      tilt = p.tilt;
    }
    rim.add(v3(pose.rightWobble[0], pose.rightWobble[1], 0).multiplyScalar(this.unit));
    // Left hand: blend between hanging at rest and the gesture.
    const g = LEFT[pose.left];
    const rest = LEFT.rest;
    const k = pose.left === "rest" ? 0 : pose.leftAmount;
    const gestureAt = g.at === "chin" ? this.chin() : this.body(g.at);
    const wristL = this.body(rest.at as Vector3).lerp(gestureAt, k).add(v3(pose.leftWobble[0], pose.leftWobble[1], 0).multiplyScalar(this.unit));
    const handL = this.handQuat("L", rest.fingers, rest.palm).slerp(this.handQuat("L", g.fingers, g.palm), k);
    return {
      yaw: pose.yaw + follow[0],
      pitch: pose.pitch - follow[1],
      roll: pose.roll,
      lean: pose.lean,
      bounce: this.level === "full" ? pose.bounce : pose.bounce * 0.3,
      eyeX: gaze[0],
      eyeY: gaze[1],
      shapes: face.shapes,
      brow: face.brow,
      rim,
      tilt: new Quaternion().setFromEuler(tilt),
      wristL,
      handL,
      curlL: rest.curl + (g.curl - rest.curl) * k,
    };
  }

  private ease(c: Solved, to: Solved, dt: number) {
    const r = 7;
    c.yaw = damp(c.yaw, to.yaw, r, dt);
    c.pitch = damp(c.pitch, to.pitch, r, dt);
    c.roll = damp(c.roll, to.roll, r, dt);
    c.lean = damp(c.lean, to.lean, r, dt);
    c.bounce = damp(c.bounce, to.bounce, 14, dt);
    c.eyeX = damp(c.eyeX, to.eyeX, 18, dt);
    c.eyeY = damp(c.eyeY, to.eyeY, 18, dt);
    for (const k of new Set([...Object.keys(c.shapes), ...Object.keys(to.shapes)])) c.shapes[k] = damp(c.shapes[k] ?? 0, to.shapes[k] ?? 0, 12, dt);
    c.brow = damp(c.brow, to.brow, 12, dt);
    const a = 1 - Math.exp(-6 * dt);
    c.rim.lerp(to.rim, a);
    c.tilt.slerp(to.tilt, a);
    c.wristL.lerp(to.wristL, a);
    c.handL.slerp(to.handL, a);
    c.curlL = damp(c.curlL, to.curlL, 8, dt);
  }

  private applyFace(c: Solved, shut: number) {
    const shapes: Record<string, number> = { ...c.shapes };
    shapes.eyeBlinkLeft = Math.max(shapes.eyeBlinkLeft ?? 0, shut);
    shapes.eyeBlinkRight = Math.max(shapes.eyeBlinkRight ?? 0, shut);
    // Wide eyes and blinks fight; a blink wins.
    shapes.eyeWideLeft = (shapes.eyeWideLeft ?? 0) * (1 - shapes.eyeBlinkLeft);
    shapes.eyeWideRight = (shapes.eyeWideRight ?? 0) * (1 - shapes.eyeBlinkRight);
    // Brow shapes from the brow value, for models without brow bones.
    if (!this.joints.has("browL")) {
      shapes.browInnerUp = Math.max(shapes.browInnerUp ?? 0, c.brow * 0.8);
      shapes.browOuterUpLeft = Math.max(shapes.browOuterUpLeft ?? 0, c.brow * 0.6);
      shapes.browOuterUpRight = Math.max(shapes.browOuterUpRight ?? 0, c.brow * 0.6);
    }
    // Eyes by face shapes too, for models without eye bones.
    if (!this.joints.has("eyeL")) {
      const x = c.eyeX / 0.42, y = c.eyeY / 0.28;
      shapes.eyeLookOutRight = shapes.eyeLookInLeft = Math.max(0, -x);
      shapes.eyeLookInRight = shapes.eyeLookOutLeft = Math.max(0, x);
      shapes.eyeLookUpLeft = shapes.eyeLookUpRight = Math.max(0, y);
      shapes.eyeLookDownLeft = shapes.eyeLookDownRight = Math.max(0, -y);
    }
    for (const m of this.morphMeshes) {
      const dict = m.morphTargetDictionary!;
      const inf = m.morphTargetInfluences!;
      for (const [k, v] of Object.entries(shapes)) {
        const i = dict[k];
        if (i !== undefined) inf[i] = Math.min(1, Math.max(0, v));
      }
    }
  }

  private applyBody(c: Solved, t: number) {
    if (!this.model) return;
    const breathe = Math.sin(t * 1.4);
    this.model.position.copy(this.modelBase).add(v3(0, c.bounce * 0.025 * this.unit, 0));
    this.turn("chest", new Euler(-0.015 * breathe + c.lean * 0.06, c.yaw * 0.15, -c.roll * 0.15));
    this.turn("neck", new Euler(c.pitch * 0.3 + c.lean * 0.04, c.yaw * 0.3, -c.roll * 0.3));
    this.turn("head", new Euler(c.pitch * 0.7, c.yaw * 0.7, -c.roll * 0.7));
    this.turn("eyeL", new Euler(-c.eyeY, c.eyeX, 0));
    this.turn("eyeR", new Euler(-c.eyeY, c.eyeX, 0));
    for (const j of ["browL", "browR"] as const) {
      const r = this.joints.get(j);
      if (r) {
        r.bone.position.copy(r.restPos);
        r.bone.quaternion.copy(r.rest);
        // Up in the head's frame, whichever way the bone itself points.
        const up = v3(0, 1, 0).applyQuaternion(r.restWorld.clone().invert());
        r.bone.position.addScaledVector(up.applyQuaternion(r.rest), (c.brow * 0.0055 * this.unit) / this.headScale);
      }
    }
    this.model.updateMatrixWorld(true);
    this.holdGlass(c.rim, c.tilt);
    this.poseLeft(c.wristL, c.handL, c.curlL);
  }

  private updateGlass(t: number) {
    if (this.liquid) this.liquid.scale.y = Math.max(0.05, this.level0);
    const top = 0.084 + 0.09 * this.level0;
    for (const b of this.bubbles) {
      const d = b.userData as { phase: number; speed: number; x: number; z: number };
      const y = 0.085 + ((t * d.speed + d.phase) % 1) * (top - 0.085);
      b.position.set(d.x * (0.5 + (y - 0.083) * 8), y, d.z);
      b.visible = this.level !== "off";
    }
  }

  // ---- rig helpers ----

  private mouth(): Vector3 {
    const head = this.joints.get("head")?.bone;
    return head ? head.localToWorld(this.mouthLocal.clone()) : this.shoulderMid.clone().add(v3(0, 0.25, 0.1));
  }

  private chin(): Vector3 {
    const head = this.joints.get("head")?.bone;
    return head ? head.localToWorld(this.chinLocal.clone()) : this.shoulderMid.clone().add(v3(0, 0.18, 0.12));
  }

  /** Rotate a bone from its rest pose by a turn given in model axes (x nods, y turns, z tilts). */
  private turn(joint: Joint, e: Euler) {
    const r = this.joints.get(joint);
    if (!r) return;
    const q = new Quaternion().setFromEuler(e);
    const local = r.restWorld.clone().invert().multiply(q).multiply(r.restWorld);
    r.bone.quaternion.copy(r.rest).multiply(local);
    r.bone.updateMatrixWorld(true);
  }

  /** The world rotation that turns a hand from rest so its fingers point along `fingers` with the palm facing `palm`. */
  private handQuat(side: "L" | "R", fingers: Vector3, palm: Vector3): Quaternion {
    const r = this.handRest[side];
    const f = fingers.clone().normalize();
    const p = palm.clone().sub(f.clone().multiplyScalar(palm.dot(f))).normalize();
    const basis = (a: Vector3, b: Vector3) => {
      const c = new Vector3().crossVectors(a, b);
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(a, b, c));
    };
    const from = basis(r.fingers, r.palm.clone().sub(r.fingers.clone().multiplyScalar(r.palm.dot(r.fingers))).normalize());
    const to = basis(f, p);
    return to.multiply(from.invert()).multiply(r.world);
  }

  private setHand(side: "L" | "R", world: Quaternion) {
    const hand = this.joints.get(side === "L" ? "handL" : "handR")?.bone;
    if (!hand?.parent) return;
    const parentQ = hand.parent.getWorldQuaternion(new Quaternion());
    hand.quaternion.copy(parentQ.invert().multiply(world));
    hand.updateMatrixWorld(true);
  }

  /** Curl a hand's fingers: 0 open, 1 a loose fist. */
  private curl(side: "L" | "R", amount: number) {
    const cfg = this.config.fingerCurl;
    const axis = cfg?.axis ? new Vector3().fromArray(cfg.axis) : this.rig?.family === "mixamo" ? v3(0, 0, 1) : v3(1, 0, 0);
    const sign = side === "L" ? (cfg?.left ?? (this.rig?.family === "mixamo" ? 1 : 1)) : (cfg?.right ?? (this.rig?.family === "mixamo" ? -1 : 1));
    for (const [f, chain] of (this.rig?.fingers[side] ?? []).entries()) {
      chain.forEach((b, seg) => {
        const rest = this.fingerRest.get(b);
        if (!rest) return;
        const a = amount * (f === 0 ? 0.45 : 1.1) * (seg === 0 ? 0.8 : 1) * sign;
        b.quaternion.copy(rest).multiply(new Quaternion().setFromAxisAngle(axis, a));
      });
    }
  }

  /** Glass rim to `rim`, glass turned by `tilt` from how it's held at rest; the arm follows. */
  private holdGlass(rim: Vector3, tilt: Quaternion) {
    const hold = this.glassHold;
    if (!hold) return;
    const wristWorld = tilt.clone().multiply(hold.restWorld);
    this.reach("R", rim.clone().sub(hold.rimLocal.clone().applyQuaternion(wristWorld)));
    this.setHand("R", wristWorld);
  }

  private poseLeft(wrist: Vector3, hand: Quaternion, curl: number) {
    this.reach("L", wrist);
    this.setHand("L", hand);
    this.curl("L", curl);
  }

  /** Two-bone reach of a wrist to `target`, elbow out and down. */
  private reach(side: "L" | "R", target: Vector3) {
    const upper = this.joints.get(side === "L" ? "armL" : "armR");
    const lower = this.joints.get(side === "L" ? "foreL" : "foreR");
    const wrist = this.joints.get(side === "L" ? "handL" : "handR");
    if (!upper || !lower || !wrist || !this.model) return;
    for (const r of [upper, lower]) r.bone.quaternion.copy(r.rest);
    upper.bone.updateMatrixWorld(true);

    const s = upper.bone.getWorldPosition(new Vector3());
    const e = lower.bone.getWorldPosition(new Vector3());
    const w = wrist.bone.getWorldPosition(new Vector3());
    const a = s.distanceTo(e);
    const b = e.distanceTo(w);
    const toT = target.clone().sub(s);
    const d = Math.min(toT.length(), a + b - 1e-4);
    const dir = toT.normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, a * a - along * along));
    const pole = this.body(v3(side === "L" ? 0.75 : -0.75, -0.6, -0.25)).sub(s);
    const sideDir = pole.sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
    const elbow = s.clone().addScaledVector(dir, along).addScaledVector(sideDir, h);
    this.aim(upper.bone, e, elbow);
    upper.bone.updateMatrixWorld(true);
    const e2 = lower.bone.getWorldPosition(new Vector3());
    const w2 = wrist.bone.getWorldPosition(new Vector3());
    this.aim(lower.bone, w2, e2.clone().add(target.clone().sub(e2).normalize().multiplyScalar(b)));
    lower.bone.updateMatrixWorld(true);
  }

  /** Rotate `bone` so the point now at `from` swings round to `to`. */
  private aim(bone: Object3D, from: Vector3, to: Vector3) {
    const pivot = bone.getWorldPosition(new Vector3());
    const q = new Quaternion().setFromUnitVectors(from.clone().sub(pivot).normalize(), to.clone().sub(pivot).normalize());
    const world = bone.getWorldQuaternion(new Quaternion());
    const parentQ = bone.parent!.getWorldQuaternion(new Quaternion());
    bone.quaternion.copy(parentQ.invert().multiply(q).multiply(world));
  }

  private draw() {
    this.renderer.render(this.scene, this.camera);
  }

  /** For the demo page: the model's measured size. */
  debugInfo() {
    return { family: this.rig?.family, joints: [...this.joints.keys()], unit: this.unit, morphs: this.morphMeshes.length, box: this.model ? new Box3().setFromObject(this.model) : null };
  }
}
