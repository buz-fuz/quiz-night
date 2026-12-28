// Which pictures from the character sheet the host shows for each reaction. No DOM here, so tests can check it.

import type { CharacterAction } from "./characterTypes";

export const POSES = ["smile", "delighted", "glance", "gesture", "card", "thinking", "wink", "laugh", "surprised", "toast"] as const;
export type PoseName = (typeof POSES)[number];

export const POSE_DIR = "/host/poses/";

/** How each pose moves while it's showing, on top of breathing and sway. */
export type Motion = "none" | "nod" | "bob" | "shake" | "lift" | "hop";

/** One step of a reaction: show this pose for this long (Infinity holds it until the next action). */
export interface Beat {
  pose: PoseName;
  secs: number;
  motion?: Motion;
}

/** Which poses each reaction runs through. Missing poses are stood in for by the nearest one. */
export const SEQUENCES: Record<Exclude<CharacterAction, "idle">, Beat[]> = {
  welcome: [{ pose: "gesture", secs: 2.2, motion: "nod" }, { pose: "delighted", secs: 1.4 }],
  // Reads the question card, then ponders until something else happens.
  thinking: [{ pose: "card", secs: 2.6 }, { pose: "thinking", secs: 20 }],
  correct: [{ pose: "wink", secs: 2.6, motion: "nod" }],
  incorrect: [{ pose: "surprised", secs: 0.8 }, { pose: "glance", secs: 2.2, motion: "shake" }],
  surprised: [{ pose: "surprised", secs: 2.2, motion: "hop" }],
  celebrate: [{ pose: "laugh", secs: 3.2, motion: "bob" }],
  toast: [{ pose: "toast", secs: 6.5, motion: "lift" }],
};

/** Idle: mostly smiling, now and then looking up or to the side. */
export const IDLE_LOOKS: Beat[] = [
  { pose: "delighted", secs: 2.4 },
  { pose: "glance", secs: 2.2 },
  { pose: "gesture", secs: 1.8 },
];

