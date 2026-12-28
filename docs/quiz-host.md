# The quiz host

**Two styles.** The default is *pictures*: ten poses cut from Josh's character sheet
(`public/host/poses/*.webp`, about 300 KB), cross-faded with breathing, sway, a pop on each change and a
lean towards the pointer (`pictureHost.ts`, sequences in `pictureSequences.ts`). Pass `kind="3d"` to
`QuizHost` for the rigged model described below. Both take the same actions from `characterController`.
To change a pose, replace its WebP (transparent background, about 390×560, figure at the bottom).

A rigged 3D cartoon of the quiz master, in black tie with a glass of champagne, standing in the
bottom-right corner of the TV and the team phones. He reacts to the quiz as it happens. The quiz
master turns him on per quiz with **Quiz host** in the admin theme settings. It is off by default.

Try every reaction at **/host** (buttons for each action, motion level, TV/phone sizes). Load a
different model there with `/host?model=/host/other.glb`.

## Files

| File | What it does |
| --- | --- |
| `src/web/components/QuizHost.svelte` | The corner widget: lazy-loads the 3D code, sizing per screen, hide and restore, hover and click, pauses when hidden. |
| `src/web/lib/character/characterTypes.ts` | `CharacterAction`, `CharacterLevel`, `HostModelConfig`, the `CharacterView` interface. |
| `src/web/lib/character/characterController.ts` | `characterController.play(action)`: the one entry point the app uses. Priorities stop a minor cue cutting off a big one. |
| `src/web/lib/character/hostCues.ts` | Turns TV and phone state changes into actions (pure functions, unit tested). |
| `src/web/lib/character/characterAnimations.ts` | The reactions as procedural clips: pose, gesture and face over time. |
| `src/web/lib/character/characterExpressions.ts` | Faces as ARKit blendshape weights. |
| `src/web/lib/character/characterTracking.ts` | Where to look for a pointer position. |
| `src/web/lib/character/characterRig.ts` | Finds the bones in any MakeHuman/MPFB or Mixamo-style rig. |
| `src/web/lib/character/characterScene.ts` | Three.js: loads the GLB, lights, IK for both arms, the glass, blinks, idle life, render loop. |
| `src/web/theme/host-look.ts` | Light and glass colours. |
| `public/host/quiz-host.glb` (+ `.json`) | The model and its optional settings. |
| `scripts/host-model/` | The Blender pipeline that builds the free model. |
| `test/host-cues.test.ts` | Tests for the quiz cues. |

## Actions and when they play

`welcome | idle | thinking | correct | incorrect | surprised | celebrate | toast`

- **TV:** welcome when the quiz starts, thinking on each new question (back to idle after 7 s),
  surprised on each answer reveal, celebrate on scoreboards and round dividers, toast when the
  final scoreboard is complete.
- **Phones:** thinking when a round opens, surprised when it locks, correct/incorrect when marks
  arrive (by majority), celebrate on a run of 3 correct, celebrate (then toast) for 1st place,
  toast for any other finish.

Anything else in the app can call `characterController.play("…")`.

Idle: breathing, blinks (some double), wandering gaze, small head drift, passing expressions,
a sip every 25 to 45 s (the glass slowly empties), and eyes and head follow the pointer.

## Swapping in another model

Drop a new file at `public/host/quiz-host.glb`. No code changes are needed if it meets this:

- **Format:** binary glTF 2.0 (`.glb`), Y up, metres, facing +Z, one skinned character.
- **Skeleton:** humanoid. Bone names from MakeHuman/MPFB (`spine01`, `neck01`, `head`,
  `upperarm01.L`…) or Mixamo (`mixamorig:Spine2`, `mixamorig:Head`, `mixamorig:LeftArm`…) are
  found automatically. Anything else: name the bones in the `.json` (below).
- **Face:** ARKit blendshape names on the face mesh (`eyeBlinkLeft`, `mouthSmileLeft`,
  `jawOpen`, `browInnerUp`, …). Missing shapes are skipped.
- **Eyes:** eye bones (`eye.L`/`eye.R`, `LeftEye`/`RightEye`) are best. Without them the
  `eyeLook…` blendshapes are used.
- **Glass:** a node named `glass` or `flute` in the right hand is used as is; otherwise a flute is added.
- **Pose:** the right arm and hand are posed by IK, so any rest pose (T, A or relaxed) works.

Blender export settings (File › Export › glTF 2.0): format glTF Binary; Include › Selected
objects or Visible; Transform › +Y Up; Data › Mesh › Apply Modifiers, UVs, Normals; Data ›
Shape Keys on, Shape Key Normals off; Armature › Deform bones only; Skinning on; Animation off;
Compression off (do it next).

Then compress (about 8 MB down to under 1 MB):

```
npx -y @gltf-transform/cli optimize in.glb public/host/quiz-host.glb \
  --compress meshopt --texture-compress webp --texture-size 1024
```

Optional `public/host/quiz-host.json` (all keys optional, see `HostModelConfig`):

```json
{
  "headScale": 1.3,
  "camera": { "target": [0, 1.45, 0], "distance": 2.6, "fov": 22 },
  "mouthOffset": [0, -0.06, 0.09],
  "glass": { "add": true, "scale": 1.35, "offset": [0, -0.07, 0.012] },
  "fingerCurl": { "axis": [1, 0, 0], "left": 1, "right": 1 },
  "restFace": { "mouthSmileLeft": 0.2, "mouthSmileRight": 0.2 },
  "bones": { "head": "MyRig_Head" }
}
```

A Mixamo-rigged model with ARKit blendshapes (for example from MetaPerson Creator, or Character
Creator/Ready Player style exports) is the quickest route to a better likeness: export GLB,
compress as above, drop it in, check it at `/host?model=…`, and adjust `fingerCurl`,
`mouthOffset` and `camera` in the `.json` if the hands or the sip look off.

## The free model pipeline

`scripts/host-model/build.py` runs in Blender 4.5 with the MPFB 2 add-on (MakeHuman, CC0 assets):

```
python3 scripts/host-model/make_eye.py          # writes textures/brown_eye_toon.png
blender -b -P scripts/host-model/build.py -- out.glb scripts/host-model/host.json
```

`host.json` holds the body and face shape, caricature settings (bigger eyes, geometry brows,
hair volume), the ARKit face keys to bake, and texture paths (relative to the config). It makes a
clean-shaven face; there is no facial hair in the pipeline.

## Performance

- Three.js and the model load only when the host is switched on (separate chunk, about 175 KB
  gzipped, and the model under 1 MB, cached).
- Draws at up to 30 fps and stops completely when minimised, off screen or the tab is hidden.
- Pixel ratio capped; shadows off; one environment map.
- Motion "calm" damps the movement and stops the sips; "off" holds a still pose. These follow
  the quiz's motion setting.
- No WebGL: the widget doesn't appear.
- Everything is disposed when the widget is removed.

## Later

The controller and `CharacterView` leave room for speech: a TTS/lip sync layer would drive the
`jawOpen`/`viseme` shapes through `applyFace`, a speech bubble would sit in `QuizHost.svelte`,
and outfits are just another GLB.
