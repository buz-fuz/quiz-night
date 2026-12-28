// The host's moves, as procedural clips: each samples a pose for a moment in time. Poses are
// symbolic (which gesture, how far, which face); the scene turns them into bone positions for
// whatever model is loaded, so the same clips drive any rig. No Three.js here.
//
// Directions: yaw > 0 turns towards the viewer's right; pitch < 0 looks up; roll > 0 tips the
// head towards the viewer's right shoulder. Gaze is [across, up] in radians, same sense as yaw.

import type { CharacterAction } from "./characterTypes";
import { EXPRESSIONS, mixFaces, type Face } from "./characterExpressions";

export type RightHand = "rest" | "lift" | "toast" | "raise" | "sip";
export type LeftHand = "rest" | "wave" | "chin" | "fist" | "shrug" | "open";

export interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
  /** Lean: forward > 0. Bounce: a little hop up > 0. */
  lean: number;
  bounce: number;
  /** Eyes: null means free to follow the pointer or wander. */
  gaze: [number, number] | null;
  face: Face;
  right: RightHand;
  /** Extra movement of the glass, [across, up] in metres-ish (scaled to the model). */
  rightWobble: [number, number];
  left: LeftHand;
  leftAmount: number;
  /** Extra movement of the left hand, [across, up]. */
  leftWobble: [number, number];
}

export interface Clip {
  /** Seconds; Infinity loops until something else is played. */
  duration: number;
  sample(t: number): Pose;
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 → 1 over [a, b], held, then 1 → 0 over [c, d]. */
const span = (t: number, a: number, b: number, c = Infinity, d = Infinity) =>
  smooth((t - a) / (b - a)) * (c === Infinity ? 1 : 1 - smooth((t - c) / (d - c)));

export function restPose(face: Face = EXPRESSIONS.smile): Pose {
  return { yaw: 0, pitch: 0, roll: 0, lean: 0, bounce: 0, gaze: null, face, right: "rest", rightWobble: [0, 0], left: "rest", leftAmount: 0, leftWobble: [0, 0] };
}

const E = EXPRESSIONS;

export const CLIPS: Record<Exclude<CharacterAction, "idle">, Clip> = {
  /** Looks at you, smiles and waves. */
  welcome: {
    duration: 3.4,
    sample(t) {
      const wave = span(t, 0.15, 0.6, 2.6, 3.2);
      return {
        ...restPose(mixFaces(E.smile, E.grin, span(t, 0.1, 0.5, 2.6, 3.3))),
        gaze: [0, 0],
        roll: 0.08 * Math.sin(t * 2.2) * wave,
        pitch: -0.04 * wave + 0.05 * Math.sin(t * 5) * span(t, 0.3, 0.5, 0.9, 1.1),
        bounce: 0.3 * span(t, 0.1, 0.4, 0.6, 0.9),
        left: "wave",
        leftAmount: wave,
        leftWobble: [Math.sin(t * 11) * 0.045 * wave, 0],
      };
    },
  },

  /** Looks up and to the side, brows up, hand to chin; holds until the next move. */
  thinking: {
    duration: Infinity,
    sample(t) {
      const on = span(t, 0, 0.5);
      const tap = Math.max(0, Math.sin(t * 3.1)) ** 4 * span(t, 1.2, 1.6);
      return {
        ...restPose(mixFaces(E.smile, E.think, on)),
        yaw: -0.18 * on + 0.03 * Math.sin(t * 0.7),
        pitch: -0.12 * on,
        roll: 0.1 * on,
        gaze: [-0.32 * on + 0.04 * Math.sin(t * 0.9), 0.22 * on],
        left: "chin",
        leftAmount: span(t, 0.15, 0.75),
        leftWobble: [0, tap * 0.012],
      };
    },
  },

  /** Beams, brows up, nods, and lifts the glass a little. */
  correct: {
    duration: 2.8,
    sample(t) {
      const on = span(t, 0, 0.25, 2.0, 2.7);
      return {
        ...restPose(mixFaces(E.smile, E.grin, on)),
        gaze: [0, 0],
        pitch: 0.09 * Math.sin(t * 9) * span(t, 0.2, 0.35, 1.2, 1.6) - 0.03 * on,
        roll: -0.05 * on,
        bounce: 0.5 * span(t, 0.05, 0.25, 0.35, 0.6),
        right: on > 0.5 ? "lift" : "rest",
        rightWobble: [0, 0.02 * Math.sin(t * 8) * on],
        left: "fist",
        leftAmount: span(t, 0.15, 0.45, 1.6, 2.4),
        leftWobble: [0, Math.max(0, Math.sin(t * 9)) * 0.03 * span(t, 0.4, 0.6, 1.4, 1.8)],
      };
    },
  },

  /** A playful "oh dear": pout, a little head shake, palm up, then a forgiving smile. */
  incorrect: {
    duration: 2.6,
    sample(t) {
      const on = span(t, 0, 0.25, 1.7, 2.4);
      const shake = Math.sin(t * 10) * 0.16 * span(t, 0.2, 0.35, 1.0, 1.5);
      return {
        ...restPose(mixFaces(E.smile, E.pout, on)),
        yaw: shake,
        pitch: 0.06 * on,
        roll: 0.1 * on,
        gaze: [shake * 0.5, -0.05 * on],
        left: "shrug",
        leftAmount: span(t, 0.2, 0.6, 1.6, 2.3),
      };
    },
  },

  /** Eyes wide, brows up, mouth open, a little start backwards. */
  surprised: {
    duration: 2.0,
    sample(t) {
      const on = span(t, 0, 0.12, 1.3, 1.9);
      return {
        ...restPose(mixFaces(E.smile, E.surprised, on)),
        gaze: [0, 0.04 * on],
        pitch: -0.1 * on,
        lean: -0.8 * on,
        bounce: 0.25 * span(t, 0, 0.1, 0.2, 0.45),
        left: "open",
        leftAmount: 0.6 * on,
      };
    },
  },

  /** Laughs, glass up high, fist pump, a little bounce. */
  celebrate: {
    duration: 3.4,
    sample(t) {
      const on = span(t, 0, 0.3, 2.6, 3.3);
      const pump = Math.max(0, Math.sin(t * 8)) * span(t, 0.4, 0.6, 2.0, 2.5);
      return {
        ...restPose(mixFaces(E.smile, E.laugh, on)),
        gaze: [0, 0.03 * on],
        pitch: -0.06 * on,
        roll: 0.07 * Math.sin(t * 4) * on,
        bounce: 0.35 * pump,
        right: on > 0.3 ? "raise" : "rest",
        rightWobble: [0.015 * Math.sin(t * 6) * on, 0.02 * pump],
        left: "fist",
        leftAmount: span(t, 0.2, 0.5, 2.4, 3.0),
        leftWobble: [0, pump * 0.05],
      };
    },
  },

  /** Raises the glass to you, holds it, then takes a sip. */
  toast: {
    duration: 6.2,
    sample(t) {
      const toast = t < 3.6;
      return {
        ...restPose(toast ? mixFaces(E.smile, E.grin, span(t, 0.2, 0.7, 2.8, 3.4)) : E.smile),
        gaze: toast ? [0, 0] : [-0.05, 0.12],
        pitch: toast ? -0.04 * span(t, 0.3, 0.8) : -0.25 * span(t, 3.8, 4.4, 5.3, 5.9),
        roll: toast ? 0.06 * span(t, 0.3, 0.8, 2.8, 3.4) : 0,
        right: toast ? (t > 0.05 && t < 3.3 ? "toast" : "rest") : t < 5.6 ? "sip" : "rest",
        rightWobble: toast ? [0.012 * Math.sin(t * 7) * span(t, 0.9, 1.1, 2.0, 2.4), 0.008 * Math.sin(t * 14) * span(t, 0.9, 1.1, 2.0, 2.4)] : [0, 0],
      };
    },
  },
};

/** Sipping in the idle: a short clip played now and then. */
export const SIP: Clip = {
  duration: 3.6,
  sample(t) {
    return {
      ...restPose(E.smile),
      gaze: [-0.06, 0.12],
      pitch: -0.25 * span(t, 0.9, 1.5, 2.6, 3.2),
      right: t > 0.05 && t < 3.0 ? "sip" : "rest",
    };
  },
};

/** How sips close the eyes: contentedly, for the middle of the sip. */
export function sipEyes(t: number, clip: Clip): number {
  return clip === SIP ? span(t, 1.1, 1.4, 2.4, 2.7) : 0;
}
