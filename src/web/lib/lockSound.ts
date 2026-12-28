/**
 * The sound of a padlock snapping shut, synthesised with Web Audio (no file to download):
 * a quick metallic click as the shackle drops, then a heavier clunk with a short ring as it seats.
 *
 * Phones only let a page make sound after it has been tapped, so call unlockAudio() from the
 * first tap or key press. Every phone types answers, so in practice it is unlocked by round 1.
 * iPhones keep it silent when the ringer switch is on silent.
 */

let ctx: AudioContext | null = null;

/** Creates (or wakes) the audio context. Call from a tap or key press. */
export function unlockAudio(): void {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
    // iOS only truly unlocks once something has played inside the gesture: a silent blip.
    const b = ctx.createBuffer(1, 1, ctx.sampleRate);
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(ctx.destination);
    s.start();
  } catch {
    ctx = null;
  }
}

export function audioReady(): boolean {
  return !!ctx && ctx.state === "running";
}

function noise(c: AudioContext, seconds: number): AudioBuffer {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** A filtered burst of noise: the body of each click. */
function tick(c: AudioContext, out: AudioNode, at: number, freq: number, q: number, len: number, gain: number) {
  const src = c.createBufferSource();
  src.buffer = noise(c, len);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq;
  bp.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + len);
  src.connect(bp).connect(g).connect(out);
  src.start(at);
  src.stop(at + len);
}

/** A decaying tone: the ring of the steel, or the thud of the body. */
function tone(c: AudioContext, out: AudioNode, at: number, type: OscillatorType, from: number, to: number, len: number, gain: number) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + len);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + len + 0.02);
}

/** Plays the lock sound, if the page has been tapped since it loaded. */
export function playLockSound(): void {
  if (!ctx || ctx.state !== "running") return;
  const c = ctx;
  const out = c.createGain();
  out.gain.value = 0.9;
  out.connect(c.destination);
  const t = c.currentTime + 0.02;
  // 1. The shackle drops: a small bright click.
  tick(c, out, t, 4200, 6, 0.025, 0.5);
  // 2. It seats: a heavy clunk (low thud plus a mid knock)...
  const t2 = t + 0.09;
  tone(c, out, t2, "sine", 190, 70, 0.16, 0.9);
  tick(c, out, t2, 1300, 3, 0.06, 0.8);
  tick(c, out, t2 + 0.004, 3200, 8, 0.03, 0.35);
  // ...and the steel rings for a moment.
  tone(c, out, t2, "triangle", 2350, 2300, 0.22, 0.07);
  tone(c, out, t2, "sine", 3720, 3700, 0.15, 0.04);
}
