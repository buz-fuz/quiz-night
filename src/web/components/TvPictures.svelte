<script lang="ts">
  import { IMAGE, imageUrl, type CurrentRound } from "../../shared/protocol";

  const { code, current }: { code: string; current: CurrentRound } = $props();

  const pictures = $derived(current.pictures ?? []);
  let width = $state(0);
  let height = $state(0);

  // ---- grid: pick the column count that makes the pictures largest (assuming 4:3) ----
  const cols = $derived.by(() => {
    const n = pictures.length;
    if (!n || !width || !height) return Math.max(1, Math.ceil(Math.sqrt(n)));
    let best = 1;
    let bestSize = 0;
    for (let c = 1; c <= n; c++) {
      const rows = Math.ceil(n / c);
      const size = Math.min(width / c, ((height / rows) * 4) / 3);
      if (size > bestSize) {
        bestSize = size;
        best = c;
      }
    }
    return best;
  });
  const rows = $derived(Math.max(1, Math.ceil(pictures.length / cols)));

  // ---- single / cycle ----
  let cycleIndex = $state(0);
  $effect(() => {
    if (current.tvLayout !== "cycle" || pictures.length < 2) return;
    cycleIndex = current.tvPicture;
    const t = setInterval(() => (cycleIndex = (cycleIndex + 1) % pictures.length), IMAGE.cycleSeconds * 1000);
    return () => clearInterval(t);
  });
  const index = $derived(
    pictures.length ? (current.tvLayout === "cycle" ? cycleIndex : current.tvPicture) % pictures.length : 0,
  );
  const shown = $derived(pictures[index]);
  const next = $derived(pictures[(index + 1) % Math.max(1, pictures.length)]);
</script>

<div class="pics" bind:clientWidth={width} bind:clientHeight={height} data-testid="tv-pictures" data-layout={current.tvLayout}>
  {#if current.tvLayout === "grid"}
    <div class="grid" style:grid-template-columns={`repeat(${cols}, 1fr)`} style:grid-template-rows={`repeat(${rows}, 1fr)`}>
      {#each pictures as p (p.questionId)}
        <figure>
          <div class="frame" class:empty={!p.image}>
            {#if p.image}
              <img src={imageUrl(code, p.image, "tv")} alt={`Picture ${p.number}`} />
            {:else}
              <div class="missing">No picture</div>
            {/if}
            <span class="badge">{p.number}</span>
          </div>
        </figure>
      {/each}
    </div>
  {:else if shown}
    {#key shown.questionId}
      <figure class="single">
        <div class="frame" class:empty={!shown.image}>
          {#if shown.image}
            <img src={imageUrl(code, shown.image, "tv")} alt={`Picture ${shown.number}`} />
          {:else}
            <div class="missing">No picture</div>
          {/if}
          <span class="badge">{shown.number}<span class="of"> / {pictures.length}</span></span>
        </div>
      </figure>
    {/key}
    {#if next?.image && next !== shown}
      <!-- Preload the next picture so it appears instantly. -->
      <link rel="preload" as="image" href={imageUrl(code, next.image, "tv")} />
    {/if}
  {/if}
</div>

<style>
  .pics { flex: 1; min-height: 0; position: relative; }
  .grid { position: absolute; inset: 0; display: grid; gap: 1.2vh 1vw; }
  /* Each cell is a size container so the picture can fit it exactly and the badge sits on the picture. */
  figure { margin: 0; position: relative; min-width: 0; min-height: 0; display: flex; align-items: center; justify-content: center; container-type: size; }
  .frame { position: relative; display: inline-block; line-height: 0; }
  .frame.empty { width: 100cqw; height: 100cqh; }
  img { max-width: 100cqw; max-height: 100cqh; object-fit: contain; border-radius: 8px; display: block; }
  .badge {
    position: absolute;
    top: 0.8vh;
    left: 0.8vh;
    line-height: 1.3;
    min-width: 2.6em;
    padding: 0.1em 0.5em;
    border-radius: 999px;
    background: var(--tv-scrim);
    border: 2px solid var(--tv-ink);
    color: var(--tv-ink);
    font-weight: 800;
    font-size: clamp(1.2rem, 2.6vh, 2.4rem);
    text-align: center;
  }
  .single { position: absolute; inset: 0; }
  .single .badge { font-size: clamp(2rem, 5vh, 4rem); }
  .of { font-weight: 400; color: var(--tv-ink-3); font-size: 0.6em; }
  .missing { width: 100%; height: 100%; display: grid; place-items: center; border: 2px dashed var(--tv-line-dashed); border-radius: 8px; color: var(--tv-faint); font-size: 1.4rem; }
</style>
