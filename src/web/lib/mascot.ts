// The TV mascot: a cartoon head (a flat picture, given depth for small turns and a second
// picture for blinks) on a live 3D body in black tie, made with MakeHuman (MPFB in Blender, CC0
// assets) and loaded as a rigged GLB. It idles (breathes, blinks, glances round, sips champagne)
// and reacts to the quiz. Loaded on the TV only, as its own chunk, so phones never download
// Three.js or the model.

import {
  ACESFilmicToneMapping,
  Bone,
  Color,
  DirectionalLight,
  DoubleSide,
  Euler,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  ShaderMaterial,
  Shape,
  ExtrudeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { MASCOT_COLOURS as C } from "../theme/mascot-look";

/** The body, built by scripts/mascot/build.py. */
export const MASCOT_MODEL_URL = "/mascot/mascot.glb";
/** The head pictures and their measurements, made by scripts/mascot/puppet.py. */
export const MASCOT_HEAD_URL = "/mascot/";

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
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Where the right wrist sits at rest (model space, metres; the model faces +z): glass by the chest. */
const WRIST_AT_REST = v3(-0.12, 1.24, 0.2);
/**
 * Where the rim of the glass goes, and how the glass tilts (x: top towards the face is negative;
 * z: top out to the side). Rest is wherever the rim ends up with the wrist at WRIST_AT_REST; the
 * sip rim is placed on the lips at run time.
 */
const GLASS_POSES = {
  sip: { rim: v3(0.025, -0.012, 0.05), tilt: new Euler(-0.9, 0, -0.6) },
  toast: { rim: v3(-0.34, 1.78, 0.3), tilt: new Euler(0.15, 0, -0.15) },
};
/** Elbow hint: out to the side and down. */
const ELBOW_POLE = v3(-0.6, 0.7, -0.1);
/** The model's own head is shrunk out of sight under the picture. */
const HEAD_SCALE = 0.02;
/** The neck is thickened so the collar fits round the picture's (caricature) neck. */
const NECK_SCALE = v3(1.8, 1, 1.6);
/** Where the picture's neck point sits, from the top neck bone (model space). */
const HEAD_AT = v3(0, -0.058, 0.0);
/** Bow tie position, from the bow tie the model would have had: forward of the thicker neck. */
const BOW_TIE_AT = v3(0, 1.466, 0.14);
/** The flute, bigger than life to suit the head. */
const GLASS_SCALE = 1.4;
/** Nudges the glass from the palm so the stem sits in the fingers. */
const GLASS_OFFSET = v3(0, -0.07, 0.01);
/** The model's own neck is hidden inside this box (model space), behind the picture. */
const NECK_HIDE = { x: 0.14, y: 1.4, z: 0.15 };

interface HeadInfo {
  width: number;
  height: number;
  /** Pixel points: where the neck meets the collar, and the middle of the mouth. */
  neck: [number, number];
  mouth: [number, number];
  /** Millimetres per pixel. */
  mmPerPx: number;
}

/**
 * The picture shader. Depth in the data map shifts near parts (the nose) further than far ones
 * (the ears) as the head turns, a cheap parallax that reads as a small 3D turn. The blink
 * picture is mixed in over the lids, and the brows can lift.
 */
const HEAD_VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const HEAD_FRAGMENT = `
uniform sampler2D map; uniform sampler2D closed; uniform sampler2D data;
uniform float blink; uniform vec2 turn; uniform float brow;
varying vec2 vUv;
void main() {
  vec3 d0 = texture2D(data, vUv).rgb;
  vec2 uv = vUv - (d0.r - 0.45) * turn;
  vec3 d = texture2D(data, uv).rgb;
  uv.y -= d.g * brow;
  vec4 c = texture2D(map, uv);
  vec4 k = texture2D(closed, uv);
  c.rgb = mix(c.rgb, k.rgb, d.b * blink);
  gl_FragColor = c;
  #include <colorspace_fragment>
}`;
/** Finger curl per joint, in radians about each finger bone's own axis. */
const FINGER_CURL = { axis: v3(1, 0, 0), finger: 1.1, thumb: 0.5, relaxed: 0.35 };

/** Mouth shapes as ARKit face-unit weights. Every shape sits on top of a soft closed smile. */
const MOUTHS: Record<Mouth, Record<string, number>> = {
  smile: { mouthSmileLeft: 0.45, mouthSmileRight: 0.45 },
  grin: { mouthSmileLeft: 0.95, mouthSmileRight: 0.95, jawOpen: 0.12, cheekSquintLeft: 0.4, cheekSquintRight: 0.4 },
  o: { jawOpen: 0.3, mouthFunnel: 0.55 },
  sip: { mouthPucker: 0.85, mouthSmileLeft: 0.15, mouthSmileRight: 0.15 },
};
const FACE_KEYS = [
  "eyeBlinkLeft", "eyeBlinkRight", "eyeWideLeft", "eyeWideRight", "eyeSquintLeft", "eyeSquintRight",
  "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "mouthSmileLeft", "mouthSmileRight",
  "cheekSquintLeft", "cheekSquintRight", "jawOpen", "mouthFunnel", "mouthPucker",
];

/** A bone with what it looked like at rest, so each frame starts from the rest pose. */
interface Rigged {
  bone: Bone;
  rest: Quaternion;
  restWorld: Quaternion;
}

export class Mascot {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(26, 1, 0.05, 20);
  private frame = 0;
  private last = 0;
  private level: MascotLevel = "full";
  private disposed = false;
  private materials: Material[] = [];
  private ready = false;

  // Rig.
  private model: Object3D | null = null;
  private bones = new Map<string, Rigged>();
  private morphMeshes: Mesh[] = [];
  private liquid: Mesh | null = null;
  /** The wrist's rest orientation, the rim's rest position, and the rim relative to the wrist. */
  private glassHold: { restWorld: Quaternion; restRim: Vector3; rimLocal: Vector3 } | null = null;
  private bubbles: Mesh[] = [];
  private head: Mesh | null = null;
  private headInfo: HeadInfo | null = null;
  private headUniforms = { map: { value: null as Texture | null }, closed: { value: null as Texture | null }, data: { value: null as Texture | null }, blink: { value: 0 }, turn: { value: new Vector2() }, brow: { value: 0 } };

  // Animated values (current) and where they're heading (target).
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private gazeX = 0;
  private gazeY = 0;
  private lid = 0;
  private browUp = 0;
  private mouth: Mouth = "smile";
  private mouthMix: Record<string, number> = {};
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
  private move: { kind: "sip" | "toast"; start: number; length: number } | null = null;
  private level0 = 0.9; // champagne level, 0 empty .. 1 full
  private refilling = false;

  constructor(
    private canvas: HTMLCanvasElement,
    modelUrl = MASCOT_MODEL_URL,
    headUrl = MASCOT_HEAD_URL,
  ) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setClearColor(0, 0);

    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.6;
    pmrem.dispose();

    this.scene.add(new HemisphereLight(C.skyLight, C.groundLight, 0.5));
    // Key light from our left, as in the head picture.
    const key = new DirectionalLight(C.keyLight, 2.1);
    key.position.set(-2, 3, 4);
    const rim = new DirectionalLight(C.rimLight, 1.4);
    rim.position.set(3, 3, -3);
    const fill = new DirectionalLight(C.fillLight, 0.6);
    fill.position.set(3, 1.5, 2);
    this.scene.add(key, rim, fill);

    this.camera.position.set(-0.08, 1.66, 2.25);
    this.camera.lookAt(-0.08, 1.62, 0);
    this.resize();

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const tex = (name: string, colour: boolean) =>
      new TextureLoader().loadAsync(headUrl + name).then((t) => {
        if (colour) t.colorSpace = SRGBColorSpace;
        return t;
      });
    Promise.all([
      loader.loadAsync(modelUrl),
      fetch(headUrl + "head.json").then((r) => r.json() as Promise<HeadInfo>),
      tex("head.webp", true),
      tex("head-closed.webp", true),
      tex("head-data.png", false),
    ]).then(([gltf, info, map, closed, data]) => {
      if (this.disposed) return;
      this.headInfo = info;
      Object.assign(this.headUniforms, { map: { value: map }, closed: { value: closed }, data: { value: data } });
      this.setUp(gltf.scene);
      this.ready = true;
      this.setLevel(this.level);
    });
  }

  // ---- building ----

  private setUp(model: Object3D) {
    this.model = model;
    this.scene.add(model);
    model.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.frustumCulled = false;
      const m = o.material as MeshStandardMaterial;
      this.materials.push(m);
      // The exporter marks everything as alpha-blended; only strand-like parts need a cut-out.
      const cutout = /eyebrow|eyelash|high-poly/i.test(o.name);
      m.transparent = false;
      m.depthWrite = true;
      m.alphaTest = cutout ? 0.5 : 0;
      if (/eyebrow|eyelash/i.test(o.name)) m.side = DoubleSide;
      if (/eyebrow/i.test(o.name)) m.color.set(C.brows);
      if (/hair/i.test(o.name)) {
        m.color.set(C.hair);
        m.roughness = 0.55;
        m.metalness = 0;
      }
      if (o.name === "Human") {
        m.color.set(C.skinTint);
        m.roughness = 0.45;
        m.normalMap = null;
        hideNeck(m);
      }
      if (/suit/i.test(o.name)) {
        // A dinner jacket: deep black with a soft sheen, not grey from reflections.
        m.roughness = 0.6;
        m.envMapIntensity = 0.3;
      }
      // The model's own face parts would poke through the picture.
      if (/eyebrow|eyelash|high-poly|teeth|tongue|hair/i.test(o.name)) o.visible = false;
      if (o.morphTargetDictionary) this.morphMeshes.push(o);
    });

    for (const name of ["spine01", "neck01", "neck02", "head", "eyeL", "eyeR", "upperarm01R", "lowerarm01R", "wristR", "upperarm01L", "lowerarm01L"]) {
      const bone = model.getObjectByName(name) as Bone | undefined;
      if (bone) this.bones.set(name, { bone, rest: bone.quaternion.clone(), restWorld: new Quaternion() });
    }
    this.bones.get("head")?.bone.scale.setScalar(HEAD_SCALE);
    this.bones.get("neck01")?.bone.scale.copy(NECK_SCALE);
    model.updateMatrixWorld(true);
    for (const r of this.bones.values()) r.bone.getWorldQuaternion(r.restWorld);

    this.addHead();
    this.addBowTie();
    this.curlFingers();
    // Pose the arm at rest before fitting the glass into the hand.
    this.reachWrist(WRIST_AT_REST);
    this.addGlass();
  }

  /** Close the right hand round the stem (and relax the left), once: the fingers don't move after. */
  private curlFingers() {
    if (!this.model) return;
    for (const side of ["R", "L"]) {
      for (let f = 1; f <= 5; f++) {
        for (let seg = 1; seg <= 3; seg++) {
          const bone = this.model.getObjectByName(`finger${f}-${seg}${side}`);
          if (!bone) continue;
          const amount = side === "R" ? (f === 1 ? FINGER_CURL.thumb : FINGER_CURL.finger) : FINGER_CURL.relaxed;
          bone.quaternion.multiply(new Quaternion().setFromAxisAngle(FINGER_CURL.axis, amount * (seg === 1 ? 0.8 : 1)));
        }
      }
    }
    this.model.updateMatrixWorld(true);
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  /** The cartoon head: a picture on a plane facing the camera, pivoting at the neck. */
  private addHead() {
    const info = this.headInfo;
    if (!info) return;
    const k = info.mmPerPx / 1000;
    const geo = new PlaneGeometry(info.width * k, info.height * k);
    // Put the neck point at the plane's origin, so it turns about the neck.
    geo.translate((info.width / 2 - info.neck[0]) * k, (info.neck[1] - info.height / 2) * k, 0);
    const mat = this.mat(new ShaderMaterial({ uniforms: this.headUniforms, vertexShader: HEAD_VERTEX, fragmentShader: HEAD_FRAGMENT, transparent: true, depthWrite: false, toneMapped: false }));
    this.head = new Mesh(geo, mat);
    this.head.frustumCulled = false;
    this.scene.add(this.head);
  }

  /** Where the middle of the mouth is now, in front of the picture. */
  private mouthAt(): Vector3 {
    const info = this.headInfo;
    if (!this.head || !info) return v3(0, 1.65, 0.05);
    const k = info.mmPerPx / 1000;
    return this.head.localToWorld(v3((info.mouth[0] - info.neck[0]) * k, (info.neck[1] - info.mouth[1]) * k, 0));
  }

  /** A self-tied bow tie at the collar, riding on the upper spine. */
  private addBowTie() {
    const spine = this.bones.get("spine01")?.bone;
    if (!spine) return;
    const silk = this.mat(new MeshPhysicalMaterial({ color: new Color(C.bowTie), roughness: 0.4, envMapIntensity: 0.4 }));
    const tie = new Group();
    // Each wing: narrow at the knot, flaring out to a rounded end.
    const wing = new Shape();
    wing.moveTo(0, -0.008);
    wing.bezierCurveTo(0.02, -0.012, 0.035, -0.026, 0.05, -0.024);
    wing.bezierCurveTo(0.062, -0.02, 0.062, 0.02, 0.05, 0.024);
    wing.bezierCurveTo(0.035, 0.026, 0.02, 0.012, 0, 0.008);
    wing.lineTo(0, -0.008);
    const wingGeo = new ExtrudeGeometry(wing, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 6, curveSegments: 24 });
    wingGeo.translate(0, 0, -0.003);
    for (const s of [-1, 1]) {
      const w = new Mesh(wingGeo, silk);
      w.scale.x = s;
      w.rotation.y = -s * 0.25;
      tie.add(w);
    }
    const knot = new Mesh(new SphereGeometry(0.011, 20, 14), silk);
    knot.scale.set(0.85, 1.05, 0.75);
    knot.position.z = 0.006;
    tie.add(knot);
    tie.scale.setScalar(1.05);
    tie.position.copy(BOW_TIE_AT);
    this.scene.add(tie);
    spine.attach(tie);
  }

  /** A champagne flute in the right hand, with champagne whose level drops as it's drunk. */
  private addGlass() {
    const wrist = this.bones.get("wristR")?.bone;
    if (!wrist || !this.model) return;
    const glass = new Group();
    const profile = [
      [0, 0], [0.032, 0], [0.033, 0.003], [0.008, 0.008], [0.004, 0.015], [0.004, 0.075],
      [0.008, 0.083], [0.017, 0.1], [0.021, 0.125], [0.0225, 0.15], [0.023, 0.175],
    ].map(([x, y]) => new Vector2(x, y));
    const crystal = this.mat(new MeshStandardMaterial({ color: C.crystal, roughness: 0.05, transparent: true, opacity: 0.28, side: DoubleSide, depthWrite: false }));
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
    // Upright, with the stem in the palm: just past the wrist, towards the fingers.
    const palm = new Vector3();
    const finger = this.model.getObjectByName("finger3-1R");
    wrist.getWorldPosition(palm);
    if (finger) palm.lerp(finger.getWorldPosition(new Vector3()), 0.7);
    glass.position.copy(palm).add(GLASS_OFFSET);
    glass.scale.setScalar(GLASS_SCALE);
    this.scene.add(glass);
    wrist.attach(glass);
    // Remember how the glass sits in the hand, so poses can be given for the glass itself.
    this.model.updateMatrixWorld(true);
    const rimWorld = glass.localToWorld(v3(0, 0.175, 0));
    const wristPos = wrist.getWorldPosition(new Vector3());
    const restWorld = wrist.getWorldQuaternion(new Quaternion());
    this.glassHold = { restWorld, restRim: rimWorld.clone(), rimLocal: rimWorld.sub(wristPos).applyQuaternion(restWorld.clone().invert()) };
  }

  // ---- control ----

  setLevel(level: MascotLevel) {
    this.level = level;
    if (!this.ready) return;
    if (level === "off") {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.move = null;
      this.target = { yaw: 0.12, pitch: -0.02, roll: -0.03, gazeX: 0.12, gazeY: 0, browUp: 0, lean: 0 };
      this.settle();
    } else if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  react(kind: Reaction) {
    if (this.level !== "full" || !this.ready) return;
    const t = this.time;
    if (kind === "look") {
      // Content is up and to the mascot's left (our left), so it turns that way.
      this.glanceAt(rand(0.25, 0.45), rand(-0.18, -0.08), 2.5);
      this.target.browUp = 0.5;
      this.expression("smile", 2.5);
    } else if (kind === "surprise") {
      this.glanceAt(0.3, -0.1, 2.2);
      this.target.browUp = 1;
      this.target.lean = 1;
      this.expression("o", 1.6);
    } else if (kind === "cheers") {
      this.move = { kind: "toast", start: t, length: 4.2 };
      this.target.browUp = 0.7;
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
    if (this.level === "off" && this.ready) this.render();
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
      if (t >= this.nextBlink && this.blinkStart < 0) {
        this.blinkStart = t;
        this.nextBlink = t + (Math.random() < 0.2 ? 0.35 : rand(2.5, 6));
      }
      if (t >= this.nextGlance && !this.move) {
        const side = Math.random();
        this.glanceAt(side < 0.45 ? rand(0.2, 0.45) : side < 0.85 ? rand(-0.4, -0.15) : rand(-0.08, 0.08), rand(-0.15, 0.1), rand(1.2, 3));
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
      if (t >= this.nextSip && !this.move) {
        this.move = { kind: "sip", start: t, length: 3.6 };
        this.nextSip = t + (calm ? rand(60, 110) : rand(22, 45));
      }
    }

    // Hand: 0 at rest .. 1 at the pose, eased in, held, eased out.
    let reach = 0;
    let pose: { rim: Vector3; tilt: Euler } = { rim: this.mouthAt().add(GLASS_POSES.sip.rim), tilt: GLASS_POSES.sip.tilt };
    let mouth = this.mouth;
    if (this.move) {
      const p = (t - this.move.start) / this.move.length;
      if (p >= 1) {
        this.move = this.move.kind === "toast" ? { kind: "sip", start: t, length: 3.6 } : null;
      } else {
        reach = smooth(clamp01(p < 0.3 ? p / 0.3 : p > 0.75 ? (1 - p) / 0.25 : 1));
        if (this.move.kind === "sip") {
          const drinking = p > 0.33 && p < 0.72;
          if (drinking) {
            this.level0 = Math.max(0.12, this.level0 - dt * 0.06);
            mouth = "sip";
          }
        } else {
          const wave = p > 0.15 && p < 0.8 ? 1 : 0;
          pose = { rim: GLASS_POSES.toast.rim.clone().add(v3(Math.sin(t * 7) * 0.01 * wave, Math.sin(t * 14) * 0.006 * wave, 0)), tilt: GLASS_POSES.toast.tilt };
        }
      }
    }
    if (this.level0 < 0.3 && !this.move) this.refilling = true;
    if (this.refilling) {
      this.level0 = Math.min(0.92, this.level0 + dt * 0.5);
      if (this.level0 >= 0.92) this.refilling = false;
    }

    const rate = still ? 30 : 4;
    const sipping = this.move?.kind === "sip" ? reach : 0;
    const tgt = this.target;
    this.yaw = damp(this.yaw, tgt.yaw - sipping * 0.1, rate, dt);
    this.pitch = damp(this.pitch, tgt.pitch - sipping * 0.3, rate, dt);
    this.roll = damp(this.roll, tgt.roll + Math.sin(t * 0.6) * 0.02, rate * 0.6, dt);
    this.gazeX = damp(this.gazeX, sipping ? -0.1 : tgt.gazeX, rate * 3, dt);
    this.gazeY = damp(this.gazeY, sipping ? 0.15 : tgt.gazeY, rate * 3, dt);
    this.browUp = damp(this.browUp, tgt.browUp, rate * 1.5, dt);
    this.lean = damp(this.lean, tgt.lean, rate, dt);

    let blink = 0;
    if (this.blinkStart >= 0) {
      const b = (t - this.blinkStart) / 0.18;
      blink = b < 0.4 ? b / 0.4 : Math.max(0, 1 - (b - 0.4) / 0.6);
      if (b >= 1) this.blinkStart = -1;
    }
    const content = mouth === "sip" ? 1 : 0;
    this.lid = damp(this.lid, content, 8, dt);

    // Face.
    const face: Record<string, number> = {};
    for (const k of FACE_KEYS) face[k] = 0;
    const shape = MOUTHS[mouth];
    for (const k of new Set([...Object.keys(this.mouthMix), ...Object.keys(shape)])) {
      this.mouthMix[k] = damp(this.mouthMix[k] ?? 0, shape[k] ?? 0, still ? 30 : 12, dt);
      face[k] = this.mouthMix[k]!;
    }
    const shut = Math.max(blink, this.lid);
    face.eyeBlinkLeft = face.eyeBlinkRight = shut;
    const wide = mouth === "o" ? 0.7 : 0;
    face.eyeWideLeft = face.eyeWideRight = wide * (1 - shut);
    face.browInnerUp = this.browUp * 0.8 + wide * 0.3;
    face.browOuterUpLeft = face.browOuterUpRight = this.browUp * 0.6;
    this.applyFace(face);

    // Body.
    const breathe = Math.sin(t * 1.4);
    this.turn("spine01", new Euler(-0.015 * breathe - this.lean * 0.06, this.yaw * 0.15, 0));
    this.turn("neck01", new Euler(this.pitch * 0.3 - this.lean * 0.05, this.yaw * 0.3, this.roll * 0.3));
    this.turn("head", new Euler(this.pitch * 0.7, this.yaw * 0.7, this.roll * 0.7));
    this.placeHead(shut);

    this.holdGlass(pose.rim, pose.tilt, reach);

    if (this.liquid) this.liquid.scale.y = Math.max(0.05, this.level0);
    const top = 0.084 + 0.09 * this.level0;
    for (const b of this.bubbles) {
      const d = b.userData as { phase: number; speed: number; x: number; z: number };
      const y = 0.085 + ((t * d.speed + d.phase) % 1) * (top - 0.085);
      b.position.set(d.x * (0.5 + (y - 0.083) * 8), y, d.z);
      b.visible = this.level !== "off";
    }
  }

  /** Sit the picture on the neck, facing the camera, and turn it by parallax. */
  private placeHead(shut: number) {
    const neck = this.bones.get("neck02")?.bone;
    if (!this.head || !neck) return;
    neck.getWorldPosition(this.head.position).add(HEAD_AT);
    // A turn also slides the head a little, as a real head would.
    this.head.position.x -= this.yaw * 0.05;
    this.head.position.y -= Math.max(0, this.pitch) * 0.04;
    this.head.quaternion.copy(this.camera.quaternion).multiply(new Quaternion().setFromEuler(new Euler(0, 0, -this.roll * 1.2 - this.yaw * 0.08)));
    const u = this.headUniforms;
    u.turn.value.set(this.yaw * 0.06, -this.pitch * 0.06);
    u.blink.value = shut;
    u.brow.value = this.browUp * 0.008;
  }

  private applyFace(face: Record<string, number>) {
    for (const m of this.morphMeshes) {
      const dict = m.morphTargetDictionary!;
      const inf = m.morphTargetInfluences!;
      for (const [k, v] of Object.entries(face)) {
        const i = dict[k];
        if (i !== undefined) inf[i] = v;
      }
    }
  }

  /** Rotate a bone from its rest pose by a turn given in model axes (x nods, y turns, z tilts). */
  private turn(name: string, e: Euler) {
    const r = this.bones.get(name);
    if (!r) return;
    const qWorld = new Quaternion().setFromEuler(e);
    // Express the model-space turn in the bone's own rest frame, then apply it on top of rest.
    const local = r.restWorld.clone().invert().multiply(qWorld).multiply(r.restWorld);
    r.bone.quaternion.copy(r.rest).multiply(local);
    r.bone.updateMatrixWorld(true);
  }

  /**
   * Move the glass: `reach` 0 holds it at rest, 1 puts its rim at `rim` with the glass turned by
   * `tilt`. The wrist follows from the glass, and the arm from the wrist.
   */
  private holdGlass(rim: Vector3, tilt: Euler, reach: number) {
    const wrist = this.bones.get("wristR");
    if (!wrist || !this.glassHold) return;
    const { restWorld, rimLocal, restRim } = this.glassHold;
    const turn = new Quaternion().slerp(new Quaternion().setFromEuler(tilt), reach);
    const wristWorld = turn.multiply(restWorld);
    const rimAt = restRim.clone().lerp(rim, reach);
    this.reachWrist(rimAt.sub(rimLocal.clone().applyQuaternion(wristWorld)));
    const parentQ = wrist.bone.parent!.getWorldQuaternion(new Quaternion());
    wrist.bone.quaternion.copy(parentQ.invert().multiply(wristWorld));
    this.model!.updateMatrixWorld(true);
  }

  /** Two-bone reach: the right wrist to `target`, elbow out; the left arm hangs relaxed. */
  private reachWrist(target: Vector3) {
    const upper = this.bones.get("upperarm01R");
    const lower = this.bones.get("lowerarm01R");
    const wrist = this.bones.get("wristR");
    if (!upper || !lower || !wrist || !this.model) return;
    for (const r of [upper, lower, wrist]) r.bone.quaternion.copy(r.rest);
    this.model.updateMatrixWorld(true);

    const s = upper.bone.getWorldPosition(new Vector3());
    const e = lower.bone.getWorldPosition(new Vector3());
    const w = wrist.bone.getWorldPosition(new Vector3());
    const a = s.distanceTo(e);
    const b = e.distanceTo(w);
    const toT = target.clone().sub(s);
    const d = Math.min(toT.length(), a + b - 1e-4);
    const dir = toT.normalize();
    // Elbow: along the reach by the law of cosines, pushed towards the pole.
    const along = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, a * a - along * along));
    const pole = ELBOW_POLE.clone().sub(s);
    const side = pole.sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
    const elbow = s.clone().addScaledVector(dir, along).addScaledVector(side, h);

    this.aim(upper.bone, e, elbow);
    this.model.updateMatrixWorld(true);
    const e2 = lower.bone.getWorldPosition(new Vector3());
    const w2 = wrist.bone.getWorldPosition(new Vector3());
    this.aim(lower.bone, w2, e2.clone().add(target.clone().sub(e2).normalize().multiplyScalar(b)));

    // Left arm: drop it from the A-pose to hang by the side.
    this.turn("upperarm01L", new Euler(0.1, 0, -0.75));
    this.turn("lowerarm01L", new Euler(-0.25, 0, 0));
    this.model.updateMatrixWorld(true);
  }

  /** Rotate `bone` so the point now at `from` (a child joint) swings round to `to`. */
  private aim(bone: Object3D, from: Vector3, to: Vector3) {
    const pivot = bone.getWorldPosition(new Vector3());
    const q = new Quaternion().setFromUnitVectors(from.clone().sub(pivot).normalize(), to.clone().sub(pivot).normalize());
    const world = bone.getWorldQuaternion(new Quaternion());
    const parentQ = bone.parent!.getWorldQuaternion(new Quaternion());
    bone.quaternion.copy(parentQ.invert().multiply(q).multiply(world));
  }

  private render() {
    this.renderer.render(this.scene, this.camera);
  }
}

/** Cut the model's own neck away inside NECK_HIDE, so the picture's neck shows instead. */
function hideNeck(m: MeshStandardMaterial) {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHidePos;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvHidePos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHidePos;")
      .replace(
        "void main() {",
        `void main() {\n  if (abs(vHidePos.x) < ${NECK_HIDE.x.toFixed(3)} && vHidePos.y > ${NECK_HIDE.y.toFixed(3)} && vHidePos.z < ${NECK_HIDE.z.toFixed(3)}) discard;`,
      );
  };
}
