<script lang="ts">
  import { imageUrl, type QuestionAdmin } from "../../shared/protocol";
  import { api, ApiError } from "../lib/api";
  import { preparePicture } from "../lib/images";

  const {
    code,
    token,
    question,
    onerror,
    slot = "question",
  }: {
    code: string;
    token: string;
    question: QuestionAdmin;
    onerror: (message: string) => void;
    /** "answer": the picture shown on the TV with the correct answer (e.g. the wine). */
    slot?: "question" | "answer";
  } = $props();

  const isAnswer = $derived(slot === "answer");
  const key = $derived(isAnswer ? question.answerImage : question.image);
  const path = $derived(`/api/quizzes/${code}/questions/${question.id}/${isAnswer ? "answer-image" : "image"}`);
  const what = $derived(isAnswer ? "answer picture" : "picture");
  const testid = $derived(`${isAnswer ? "answer-" : ""}${question.number}`);

  let busy = $state(false);
  let dragging = $state(false);
  let input: HTMLInputElement;

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    busy = true;
    try {
      const body = await preparePicture(file);
      await api(path, { method: "PUT", token, body });
    } catch (e) {
      onerror(e instanceof ApiError || e instanceof Error ? e.message : "Upload failed");
    } finally {
      busy = false;
      if (input) input.value = "";
    }
  }

  async function remove() {
    if (busy || !confirm(`Remove the ${what} for question ${question.number}?`)) return;
    busy = true;
    try {
      await api(path, { method: "DELETE", token });
    } catch (e) {
      onerror(e instanceof Error ? e.message : `Couldn't remove the ${what}`);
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
  class:compact={isAnswer && !key}
  role="group"
  aria-label={`${isAnswer ? "Answer picture" : "Picture"} for question ${question.number}`}
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={() => (dragging = false)}
  ondrop={drop}
>
  {#if key}
    <a href={imageUrl(code, key, "tv")} target="_blank" rel="noopener" title="Open full size">
      <img src={imageUrl(code, key, "thumb")} alt={`${isAnswer ? "Answer picture" : "Picture"} ${question.number}`} />
    </a>
  {:else if !isAnswer}
    <div class="empty">{busy ? "…" : "No picture"}</div>
  {/if}
  <div class="actions">
    <button
      type="button"
      disabled={busy}
      onclick={() => input.click()}
      data-testid="upload-{testid}"
      title={isAnswer && !key ? "A picture shown on the TV with the correct answer, e.g. the bottle in a wine tasting" : undefined}
    >
      {busy ? "Uploading…" : key ? "Replace" : isAnswer ? "+ Answer picture" : "Upload"}
    </button>
    {#if key}
      <button type="button" class="link" disabled={busy} onclick={remove}>Remove</button>
    {/if}
  </div>
  <input
    bind:this={input}
    type="file"
    accept="image/*"
    hidden
    onchange={(e) => upload(e.currentTarget.files?.[0])}
    data-testid="file-{testid}"
  />
</div>

<style>
  .cell { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; border-radius: 8px; padding: 4px; border: 2px dashed transparent; }
  .cell.compact { padding: 0; }
  .cell.dragging { border-color: var(--accent); background: var(--accent-soft); }
  img, .empty { width: 120px; height: 80px; border-radius: 6px; object-fit: cover; display: block; background: var(--fill); }
  .empty { display: grid; place-items: center; font-size: 12px; color: var(--muted); border: 1px dashed var(--line-strong); }
  .actions { display: flex; gap: 6px; align-items: center; }
  .actions button { min-height: 32px; padding: 0 10px; font-size: 13px; }
  .compact .actions button { min-height: 28px; font-size: 12px; color: var(--muted); border-style: dashed; }
  .link { border: none; background: none; color: var(--bad); padding: 0 4px; }
</style>
