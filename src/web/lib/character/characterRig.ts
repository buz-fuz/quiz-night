// Finds the bones the host needs in whatever skeleton the model has. Works with MakeHuman/MPFB
// and Mixamo-style names (which most rigging tools, including MetaPerson, export), and can be
// overridden by name in quiz-host.json.

import type { Bone, Object3D } from "three";

/** The joints the animation uses, with the names they go by in common rigs (lower case, no punctuation). */
export const RIG_JOINTS = {
  chest: ["spine01", "spine2", "upperchest", "chest", "spine1"],
  neck: ["neck01", "neck", "neck1"],
  neck2: ["neck02", "neck2"],
  head: ["head"],
  eyeL: ["eyel", "lefteye", "eyeleft"],
  eyeR: ["eyer", "righteye", "eyeright"],
  browL: ["browl"],
  browR: ["browr"],
  armL: ["upperarm01l", "leftarm", "upperarml", "lupperarm"],
  foreL: ["lowerarm01l", "leftforearm", "lowerarml", "forearml"],
  handL: ["wristl", "lefthand", "handl"],
  armR: ["upperarm01r", "rightarm", "upperarmr", "rupperarm"],
  foreR: ["lowerarm01r", "rightforearm", "lowerarmr", "forearmr"],
  handR: ["wristr", "righthand", "handr"],
  lipLower: ["oris01"],
  lipUpper: ["oris05"],
} as const;

export type Joint = keyof typeof RIG_JOINTS;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^(mixamorig\d*|ccbase|rig|def|bip0?1)/, "");

export interface Rig {
  bones: Partial<Record<Joint, Bone>>;
  /** Finger bones per hand, base to tip, five fingers (thumb first). */
  fingers: { L: Bone[][]; R: Bone[][] };
  family: "mpfb" | "mixamo" | "other";
}

export function findRig(model: Object3D, overrides: Record<string, string> = {}): Rig {
  const byName = new Map<string, Bone>();
  model.traverse((o) => {
    if ((o as Bone).isBone && !byName.has(norm(o.name))) byName.set(norm(o.name), o as Bone);
  });
  const bones: Rig["bones"] = {};
  for (const [joint, names] of Object.entries(RIG_JOINTS) as [Joint, readonly string[]][]) {
    const forced = overrides[joint];
    const b = forced ? byName.get(norm(forced)) : names.map((n) => byName.get(n)).find(Boolean);
    if (b) bones[joint] = b;
  }
  const family = byName.has("upperarm01r") ? "mpfb" : byName.has("rightarm") ? "mixamo" : "other";
  const fingers = { L: [] as Bone[][], R: [] as Bone[][] };
  for (const side of ["L", "R"] as const) {
    const word = side === "L" ? "left" : "right";
    const mix = ["thumb", "index", "middle", "ring", "pinky"];
    for (let f = 1; f <= 5; f++) {
      const chain: Bone[] = [];
      for (let seg = 1; seg <= 3; seg++) {
        const b = byName.get(`finger${f}${seg}${side.toLowerCase()}`) ?? byName.get(`${word}hand${mix[f - 1]}${seg}`);
        if (b) chain.push(b);
      }
      if (chain.length) fingers[side].push(chain);
    }
  }
  return { bones, fingers, family };
}
