// Facial expressions as ARKit face-shape weights (the 52 standard names), plus brow lift for
// models whose brows are separate bones. Models only need the shapes they have; missing ones
// are skipped.

import type { Expression } from "./characterTypes";

export interface Face {
  shapes: Record<string, number>;
  /** Brow lift, -1 (frown) .. 1 (raised), for brow bones. */
  brow: number;
}

export const EXPRESSIONS: Record<Expression, Face> = {
  neutral: { shapes: {}, brow: 0 },
  smile: { shapes: { mouthSmileLeft: 0.7, mouthSmileRight: 0.7, cheekSquintLeft: 0.2, cheekSquintRight: 0.2 }, brow: 0.1 },
  grin: {
    shapes: { mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.14, cheekSquintLeft: 0.45, cheekSquintRight: 0.45, eyeSquintLeft: 0.25, eyeSquintRight: 0.25, mouthDimpleLeft: 0.3, mouthDimpleRight: 0.3 },
    brow: 0.45,
  },
  laugh: {
    shapes: { mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.32, cheekSquintLeft: 0.6, cheekSquintRight: 0.6, eyeSquintLeft: 0.45, eyeSquintRight: 0.45 },
    brow: 0.6,
  },
  think: { shapes: { mouthPressLeft: 0.4, mouthPressRight: 0.4, mouthLeft: 0.35, browInnerUp: 0.35, browOuterUpLeft: 0.5, eyeSquintRight: 0.2 }, brow: 0.55 },
  pout: { shapes: { mouthFrownLeft: 0.55, mouthFrownRight: 0.55, mouthShrugUpper: 0.35, mouthPucker: 0.25, browInnerUp: 0.7 }, brow: 0.25 },
  surprised: { shapes: { jawOpen: 0.32, mouthFunnel: 0.45, eyeWideLeft: 0.9, eyeWideRight: 0.9, browInnerUp: 1, browOuterUpLeft: 0.9, browOuterUpRight: 0.9 }, brow: 1 },
  wink: { shapes: { eyeBlinkLeft: 1, cheekSquintLeft: 0.5, mouthSmileLeft: 1, mouthSmileRight: 0.6, jawOpen: 0.08 }, brow: 0.3 },
};

/** Mix two faces: a + (b - a) * t, shape by shape. */
export function mixFaces(a: Face, b: Face, t: number): Face {
  const shapes: Record<string, number> = { ...a.shapes };
  for (const k of new Set([...Object.keys(a.shapes), ...Object.keys(b.shapes)])) {
    const x = a.shapes[k] ?? 0;
    shapes[k] = x + ((b.shapes[k] ?? 0) - x) * t;
  }
  return { shapes, brow: a.brow + (b.brow - a.brow) * t };
}
