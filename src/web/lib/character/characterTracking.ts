// Follows the pointer with the eyes and, more lightly, the head. Pure maths, no Three.js.

export interface Gaze {
  /** Eye turn, radians: x across (positive towards the viewer's left), y up. */
  eyeX: number;
  eyeY: number;
  /** Head turn that goes with it. */
  headX: number;
  headY: number;
}

export const NO_GAZE: Gaze = { eyeX: 0, eyeY: 0, headX: 0, headY: 0 };

/** Limits, so the eyes don't roll back and the head doesn't spin. */
const EYE_MAX = { x: 0.42, y: 0.28 };
const HEAD_SHARE = 0.35;

/**
 * Where to look for a pointer at (x, y), measured from the host's own box: 0,0 is the face,
 * 1 is about one box away. Far-off points are softened rather than clipped.
 */
export function gazeAt(x: number, y: number): Gaze {
  const soft = (v: number, max: number) => max * Math.tanh(v / 1.4);
  const eyeX = soft(x, EYE_MAX.x);
  const eyeY = soft(y, EYE_MAX.y);
  return { eyeX, eyeY, headX: eyeX * HEAD_SHARE * 1.6, headY: eyeY * HEAD_SHARE };
}
