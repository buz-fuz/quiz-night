// Types shared by the quiz host: what the app can ask it to do, and how a model is described.
// Nothing here depends on Three.js, so the rest of the app can import it freely.

/** The reactions the app can trigger. */
export type CharacterAction = "welcome" | "idle" | "thinking" | "correct" | "incorrect" | "surprised" | "celebrate" | "toast";

export const CHARACTER_ACTIONS: readonly CharacterAction[] = ["welcome", "idle", "thinking", "correct", "incorrect", "surprised", "celebrate", "toast"];

/** full: idles, tracks and reacts. calm: idles gently and reacts, no big gestures. off: a still pose. */
export type CharacterLevel = "full" | "calm" | "off";

/** Named facial expressions, each a mix of ARKit face shapes (see characterExpressions.ts). */
export type Expression = "neutral" | "smile" | "grin" | "laugh" | "think" | "pout" | "surprised" | "wink";

/** Where the camera sits, in model units: looking at `target` from `distance` in front. */
export interface CameraFrame {
  target: [number, number, number];
  distance: number;
  fov: number;
}

/**
 * Optional settings that sit beside the model as quiz-host.json. Everything has a default, so a
 * new GLB with a standard skeleton (MakeHuman/MPFB or Mixamo naming) and ARKit face shapes works
 * without one; use it to fine-tune framing or the glass.
 */
export interface HostModelConfig {
  /** Scale the head bone for a caricature (1 = as modelled). */
  headScale?: number;
  /** Override the automatic framing. */
  camera?: Partial<CameraFrame>;
  /** Where the mouth is, from the head bone, in the head's own space (for the sip). */
  mouthOffset?: [number, number, number];
  /** Add a champagne flute in the right hand (default: only if the model has no node named glass/flute). */
  glass?: { add?: boolean; scale?: number; offset?: [number, number, number] };
  /** Finger curl axis and direction per hand, in each finger bone's own space. */
  fingerCurl?: { axis?: [number, number, number]; left?: number; right?: number };
  /** Resting face: added to every expression (e.g. a soft smile, eyes a little wider). */
  restFace?: Record<string, number>;
  /** Bone names, if the automatic matching gets one wrong. Keys as in RIG_JOINTS. */
  bones?: Record<string, string>;
}

/** What the host can be asked by the component that shows it. */
export interface CharacterView {
  play(action: CharacterAction): void;
  setLevel(level: CharacterLevel): void;
  /** Where the pointer is, from -1..1 across and up the host's own box (null: no pointer). */
  look(at: { x: number; y: number } | null): void;
  /** Stop drawing (hidden, minimised or off-screen) or start again. */
  setActive(active: boolean): void;
  resize(): void;
  destroy(): void;
}
