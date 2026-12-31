<script lang="ts">
  import { ANIMATION_LABELS, animationOf, MOTIONS, THEMES, type MotionId, type ThemeId } from "../../shared/themes";

  const {
    value,
    onchange,
    motion,
    onmotion,
    mascot,
    onmascot,
  }: {
    value: ThemeId;
    onchange: (theme: ThemeId) => void;
    motion: MotionId;
    onmotion: (motion: MotionId) => void;
    mascot: boolean;
    onmascot: (on: boolean) => void;
  } = $props();
  const animation = $derived(animationOf(value));
</script>

<!-- Changes the TV and every phone straight away. The tiles preview the chosen theme. -->
<div class="picker row" data-testid="theme-picker">
  <label for="theme-select">Theme</label>
  <select id="theme-select" {value} onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value as ThemeId)}>
    {#each THEMES as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
  </select>
  {#if animation}
    <label for="motion-select" title={ANIMATION_LABELS[animation].hint}>{ANIMATION_LABELS[animation].label}</label>
    <select id="motion-select" value={motion} onchange={(e) => onmotion((e.currentTarget as HTMLSelectElement).value as MotionId)}>
      {#each MOTIONS as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
    </select>
  {/if}
  <label class="check" title="A 3D quiz host in the corner of the TV and the phones: waves, ponders, cheers right answers, toasts the winners. Untick to switch it off at once everywhere. Follows the animation setting.">
    <input type="checkbox" checked={mascot} onchange={(e) => onmascot((e.currentTarget as HTMLInputElement).checked)} />
    Quiz host
  </label>
  <div class="previews" data-theme={value} aria-hidden="true" title="Preview: TV and phone">
    <div class="tv-tile">
      <span class="q">Q1</span>
      <span class="cards"><i class="right"></i><i class="wrong"></i><i class="lead"></i></span>
    </div>
    <div class="phone-tile">
      <span class="bar"></span>
      <span class="btn"></span>
    </div>
  </div>
</div>

<style>
  .picker { gap: 8px; font-size: 14px; }
  label { font-weight: 600; }
  .check { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  select { flex: none; min-height: 32px; border: 1px solid var(--line); border-radius: 6px; font: inherit; background: var(--card); color: var(--ink); padding: 0 6px; }
  .previews { display: inline-flex; gap: 6px; align-items: flex-end; }
  .tv-tile { width: 64px; height: 36px; border-radius: 4px; background: var(--tv-bg); border: 1px solid var(--tv-line); padding: 3px 4px; display: flex; flex-direction: column; justify-content: space-between; }
  .q { font-family: var(--font-figures, var(--font-display)); font-size: 9px; font-weight: 700; line-height: 1; color: var(--tv-gold-text); }
  .cards { display: flex; gap: 3px; }
  .cards i { flex: 1; height: 12px; border-radius: 2px; border: 1px solid; }
  .cards .right { background: var(--tv-good-bg); border-color: var(--tv-good-edge); }
  .cards .wrong { background: var(--tv-bad-bg); border-color: var(--tv-bad-edge); }
  .cards .lead { background: var(--tv-leader-bg); border-color: var(--tv-gold); }
  .phone-tile { width: 22px; height: 36px; border-radius: 4px; background: var(--bg); border: 1px solid var(--line-strong); padding: 4px 3px; display: flex; flex-direction: column; justify-content: space-between; }
  .bar { height: 5px; border-radius: 2px; background: var(--card); border: 1px solid var(--line); }
  .btn { height: 6px; border-radius: 2px; background: var(--accent); }
</style>
