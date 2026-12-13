<script lang="ts">
  import { imageUrl, type QuestionAdmin } from "../../shared/protocol";
  import { api, ApiError } from "../lib/api";
  import { preparePicture } from "../lib/images";

  const {
    code,
    token,
    question,
    onerror,
  }: { code: string; token: string; question: QuestionAdmin; onerror: (message: string) => void } = $props();

  let busy = $state(false);
  let dragging = $state(false);
  let input: HTMLInputElement;

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    busy = true;
    try {
      const body = await preparePicture(file);
      await api(`/api/quizzes/${code}/questions/${question.id}/image`, { method: "PUT", token, body });
    } catch (e) {
      onerror(e instanceof ApiError || e instanceof Error ? e.message : "Upload failed");
    } finally {
      busy = false;
      if (input) input.value = "";
    }
  }

  async function remove() {
    if (busy || !confirm(`Remove the picture for question ${question.number}?`)) return;
    busy = true;
    try {
      await api(`/api/quizzes/${code}/questions/${question.id}/image`, { method: "DELETE", token });
    } catch (e) {
      onerror(e instanceof Error ? e.message : "Couldn't remove the picture");
    } finally {
      busy = false;
    }
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    void upload(e.dataTransfer?.files[0]);
  }
</script>

<div
  class="cell"
  class:dragging
  role="group"
  aria-label={`Picture for question ${question.number}`}
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={() => (dragging = false)}
  ondrop={drop}
>
  {#if question.image}
    <a href={imageUrl(code, question.image, "tv")} target="_blank" rel="noopener" title="Open full size">
      <img src={imageUrl(code, question.image, "thumb")} alt={`Picture ${question.number}`} />
    </a>
  {:else}
    <div class="empty">{busy ? "…" : "No picture"}</div>
  {/if}
  <div class="actions">
    <button type="button" disabled={busy} onclick={() => input.click()} data-testid="upload-{question.number}">
      {busy ? "Uploading…" : question.image ? "Replace" : "Upload"}
    </button>
    {#if question.image}
      <button type="button" class="link" disabled={busy} onclick={remove}>Remove</button>
    {/if}
  </div>
  <input
    bind:this={input}
    type="file"
    accept="image/*"
    hidden
    onchange={(e) => upload(e.currentTarget.files?.[0])}
    data-testid="file-{question.number}"
  />
</div>

<style>
  .cell { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; border-radius: 8px; padding: 4px; border: 2px dashed transparent; }
  .cell.dragging { border-color: var(--accent); background: var(--accent-soft); }
  img, .empty { width: 120px; height: 80px; border-radius: 6px; object-fit: cover; display: block; background: var(--fill); }
  .empty { display: grid; place-items: center; font-size: 12px; color: var(--muted); border: 1px dashed var(--line-strong); }
  .actions { display: flex; gap: 6px; align-items: center; }
  .actions button { min-height: 32px; padding: 0 10px; font-size: 13px; }
  .link { border: none; background: none; color: var(--bad); padding: 0 4px; }
</style>
