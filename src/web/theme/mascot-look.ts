// Colours of the TV mascot. They belong to the character, not to a quiz theme, so they live
// here with the other fixed colours.

/** What the mascot looks like: a stylised likeness of the quiz master. */
export interface Appearance {
  skin: string;
  hair: string;
  eyes: string;
  brows: string;
  /** Waxed jacket, its corduroy collar, and the zip-neck top underneath. */
  jacket: string;
  collar: string;
  top: string;
  /** A party bow tie, or null for none. */
  bowTie: string | null;
  glasses: boolean;
  stubble: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  skin: "#cf8f66",
  hair: "#1a110b",
  eyes: "#2b170c",
  brows: "#1f140d",
  jacket: "#4d5031",
  collar: "#4e2a22",
  top: "#1d3324",
  bowTie: null,
  glasses: false,
  stubble: true,
};

/** Fixed colours: lights, eyes, mouth, glass and champagne. */
export const MASCOT_COLOURS = {
  skyLight: "#fff4e8",
  groundLight: "#2a2a40",
  keyLight: "#fff1e0",
  rimLight: "#ffd9a0",
  fillLight: "#bfd4ff",
  skinSheen: "#ffd0c0",
  jacketSheen: "#5a6a99",
  eyeWhite: "#fbfbf8",
  pupil: "#141018",
  lip: "#6a2420",
  mouthInside: "#4a1418",
  blush: "#ff8a80",
  shirt: "#f4f1ea",
  glassesFrame: "#1c1c22",
  crystal: "#ffffff",
  champagne: "#f6d36a",
  champagneGlow: "#5a3c00",
  bubble: "#fff8dc",
  bubbleGlow: "#806020",
};
