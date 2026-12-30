<script lang="ts">
  // Setup: the five details of one wine (colour, grape, country, year, region), saved as one answer.
  import { formatWine, parseWine, WINE_FIELD_MAX, WINE_FIELDS } from "../../shared/protocol";
  import EditableText from "./EditableText.svelte";

  let { value, number, onsave }: { value: string; number: number; onsave: (v: string) => void } = $props();

  // Kept here, so two details typed in quick succession don't overwrite each other while the
  // first is still on its way to the server.
  let fields = $state<string[]>([]);
  let lastSent: string | null = null;
  $effect.pre(() => {
    const v = value;
    if (v !== lastSent || !fields.length) fields = parseWine(v);
  });

  function save(i: number, v: string) {
    fields[i] = v;
    lastSent = formatWine(fields);
    onsave(lastSent);
  }
</script>

<div class="wine" data-testid="wine-answer">
  {#each WINE_FIELDS as f, i (f.key)}
    <label>
      <span>{f.label}</span>
      <EditableText
        label={`Wine ${number} ${f.label.toLowerCase()}`}
        value={fields[i] ?? ""}
        maxlength={WINE_FIELD_MAX}
        onsave={(v) => save(i, v)}
      />
    </label>
  {/each}
</div>

<style>
  .wine { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 6px 8px; }
  label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; font-weight: 600; color: var(--muted); }
</style>
