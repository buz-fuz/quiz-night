<script lang="ts">
  import Mascot from "../components/Mascot.svelte";
  import type { MascotLevel, Reaction } from "../lib/mascot";

  // A test page for the mascot: /mascot. Try the reactions and animation levels without running a quiz.
  let level = $state<MascotLevel>("full");
  let small = $state(false);
  let cue = $state<{ kind: Reaction; n: number } | null>(null);
  let n = 0;
  const fire = (kind: Reaction) => (cue = { kind, n: ++n });
</script>

<main class="tv preview" data-theme="nye">
  <header><h1>Mascot preview</h1></header>
  <div class="controls">
    <button onclick={() => fire("look")}>Look</button>
    <button onclick={() => fire("surprise")}>Surprise</button>
    <button onclick={() => fire("cheers")}>Cheers</button>
    <label>Animation
      <select bind:value={level}>
        <option value="full">Full</option>
        <option value="calm">Calm</option>
        <option value="off">Off</option>
      </select>
    </label>
    <label><input type="checkbox" bind:checked={small} /> Tucked away</label>
  </div>
  <Mascot {level} {small} {cue} />
</main>

<style>
  .preview { min-height: 100vh; padding: 3vh 3vw; background: var(--tv-bg); color: var(--tv-ink); }
  .controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 18px; }
  button, select { font: inherit; padding: 6px 14px; }
</style>
