<script lang="ts">
  import QuizHost from "../components/QuizHost.svelte";
  import { characterController } from "../lib/character/characterController";
  import { CHARACTER_ACTIONS, type CharacterLevel } from "../lib/character/characterTypes";

  // A test page for the quiz host: /host. Try each reaction, the animation levels and the three
  // placements without running a quiz. ?model=/path/to.glb tries a different model.
  let level = $state<CharacterLevel>("full");
  let place = $state<"tv" | "phone" | "demo">("demo");
  let tucked = $state(false);
  const params = new URLSearchParams(location.search);
  const model = params.get("model") ?? undefined;
  let kind = $state<"pictures" | "3d">(params.get("kind") === "3d" || model ? "3d" : "pictures");
</script>

<main class="tv preview" data-theme="nye">
  <header><h1>Quiz host</h1></header>
  <p>Move the pointer around: he leans towards it. Tap the face to say hello.</p>
  <div class="controls">
    {#each CHARACTER_ACTIONS as a (a)}
      <button onclick={() => characterController.play(a)} data-testid={`host-${a}`}>{a[0]!.toUpperCase() + a.slice(1)}</button>
    {/each}
  </div>
  <div class="controls">
    <label>Animation
      <select bind:value={level}>
        <option value="full">Full</option>
        <option value="calm">Calm</option>
        <option value="off">Off</option>
      </select>
    </label>
    <label>Size
      <select bind:value={place}>
        <option value="demo">Desktop</option>
        <option value="tv">TV</option>
        <option value="phone">Phone</option>
      </select>
    </label>
    <label>Style
      <select bind:value={kind} data-testid="host-kind">
        <option value="pictures">Pictures</option>
        <option value="3d">3D model</option>
      </select>
    </label>
    <label><input type="checkbox" bind:checked={tucked} /> Tucked away</label>
  </div>
  {#key `${place}-${kind}`}
    <QuizHost {level} {place} {tucked} {kind} modelUrl={model} />
  {/key}
</main>

<style>
  .preview { min-height: 100vh; padding: 3vh 3vw; background: var(--tv-bg); color: var(--tv-ink); }
  .controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 18px; margin-bottom: 12px; }
  button, select { font: inherit; padding: 6px 14px; }
</style>
