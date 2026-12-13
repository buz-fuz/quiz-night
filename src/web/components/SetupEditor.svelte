<script lang="ts">
  import { untrack } from "svelte";
  import { formatMarks, LIMITS, type AdminMessage, type RoundAdmin } from "../../shared/protocol";
  import EditableText from "./EditableText.svelte";
  import PictureCell from "./PictureCell.svelte";

  let {
    rounds,
    send,
    code,
    token,
    onerror,
  }: {
    rounds: RoundAdmin[];
    send: (m: AdminMessage) => void;
    code: string;
    token: string;
    onerror: (message: string) => void;
  } = $props();

  let selectedId = $state<number | null>(null);
  const selected = $derived(rounds.find((r) => r.id === selectedId) ?? rounds[0] ?? null);
  const locked = $derived(selected ? selected.status !== "pending" : false);
  const isPicture = $derived(selected?.type === "picture");
  const missingPictures = $derived(isPicture ? selected!.questions.filter((q) => !q.image).length : 0);
  const totalMarks = $derived(selected ? selected.questions.reduce((a, q) => a + q.maxMarks, 0) : 0);

  let pendingAddCount = untrack(() => rounds.length);
  function addRound(roundType: "standard" | "picture") {
    pendingAddCount = rounds.length;
    send({ type: "round.add", roundType });
  }
  // After adding a round, select the new one.
  $effect(() => {
    if (rounds.length > pendingAddCount) {
      selectedId = rounds[rounds.length - 1]!.id;
      pendingAddCount = rounds.length;
    }
  });

  function deleteRound(r: RoundAdmin) {
    if (confirm(`Delete Round ${r.number}${r.title ? ` (${r.title})` : ""} and its ${r.questions.length} questions?`)) {
      send({ type: "round.delete", roundId: r.id });
      selectedId = null;
    }
  }

  function setMarks(questionId: number, raw: string) {
    const n = Number(raw);
    send({ type: "question.update", questionId, maxMarks: n });
  }

  const statusLabel: Record<string, string> = {
    pending: "not started",
    open: "open",
    locked: "locked",
    revealing: "answers",
    done: "done",
  };
</script>

<div class="editor">
  <nav class="rounds" aria-label="Rounds">
    {#each rounds as r (r.id)}
      <button class="round" class:active={selected?.id === r.id} onclick={() => (selectedId = r.id)}>
        <span>Round {r.number}{r.title ? ` · ${r.title}` : ""}</span>
        <span class="meta">
          {r.type === "picture" ? "Pictures · " : ""}{r.questions.length} Qs · {statusLabel[r.status]}
        </span>
      </button>
    {/each}
    <button class="add" onclick={() => addRound("standard")}>+ Add round</button>
    <button class="add" onclick={() => addRound("picture")}>+ Add picture round</button>
  </nav>

  <section class="main">
    {#if !selected}
      <p class="muted">No rounds yet. Add one to start writing questions.</p>
    {:else}
      <div class="row head">
        <h2>Round {selected.number}</h2>
        <div class="title-input">
          <EditableText
            label="Round title"
            placeholder="Round title (optional), e.g. Science"
            value={selected.title}
            maxlength={LIMITS.roundTitle}
            onsave={(v) => send({ type: "round.update", roundId: selected.id, title: v })}
          />
        </div>
        <div class="seg" role="group" aria-label="Round type">
          <button
            class:on={selected.type === "standard"}
            disabled={locked}
            onclick={() => send({ type: "round.update", roundId: selected.id, roundType: "standard" })}>Standard</button
          >
          <button
            class:on={selected.type === "picture"}
            disabled={locked}
            onclick={() => send({ type: "round.update", roundId: selected.id, roundType: "picture" })}>Picture</button
          >
        </div>
      </div>

      {#if locked}
        <p class="note">This round has been opened, so questions can't be added or removed. Wording, answers and marks can still be corrected.</p>
      {/if}

      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            {#if isPicture}<th class="pic">Picture</th>{/if}
            <th>Question (optional; shown on the TV at the answers stage)</th>
            <th class="ans">Correct answer (admin only)</th>
            <th class="marks">Marks</th>
            <th class="del"><span class="sr">Delete</span></th>
          </tr>
        </thead>
        <tbody>
          {#each selected.questions as q (q.id)}
            <tr>
              <td class="num">{q.number}</td>
              {#if isPicture}
                <td class="pic"><PictureCell {code} {token} question={q} {onerror} /></td>
              {/if}
              <td>
                <EditableText
                  label={`Question ${q.number}`}
                  value={q.text}
                  multiline
                  maxlength={LIMITS.questionText}
                  onsave={(v) => send({ type: "question.update", questionId: q.id, text: v })}
                />
              </td>
              <td>
                <EditableText
                  label={`Answer ${q.number}`}
                  value={q.expectedAnswer}
                  maxlength={LIMITS.expectedAnswer}
                  onsave={(v) => send({ type: "question.update", questionId: q.id, expectedAnswer: v })}
                />
              </td>
              <td class="marks">
                <select
                  aria-label={`Marks for question ${q.number}`}
                  value={String(q.maxMarks)}
                  onchange={(e) => setMarks(q.id, e.currentTarget.value)}
                >
                  {#each Array.from({ length: LIMITS.maxMarks * 2 }, (_, i) => (i + 1) / 2) as m}
                    <option value={String(m)}>{formatMarks(m)}</option>
                  {/each}
                </select>
              </td>
              <td class="del">
                <button
                  aria-label={`Delete question ${q.number}`}
                  disabled={locked || selected.questions.length <= 1}
                  onclick={() => send({ type: "question.delete", questionId: q.id })}>✕</button
                >
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      <div class="row">
        <button disabled={locked} onclick={() => send({ type: "question.add", roundId: selected.id })}>+ Add question</button>
        <span class="muted">{selected.questions.length} questions · {formatMarks(totalMarks)} marks</span>
        <span class="spacer"></span>
        <button disabled={selected.number === 1} onclick={() => send({ type: "round.move", roundId: selected.id, direction: "up" })}>Move up</button>
        <button
          disabled={selected.number === rounds.length}
          onclick={() => send({ type: "round.move", roundId: selected.id, direction: "down" })}>Move down</button
        >
        <button class="danger" disabled={locked} onclick={() => deleteRound(selected)}>Delete round</button>
      </div>

      {#if isPicture}
        <div class="note">
          <b>Picture round.</b> Upload one picture per question: click Upload, or drag a file onto the cell. Pictures are
          shrunk in your browser first (TV version up to 1920 px, small thumbnail for phones). Nobody but you can see
          them until the round is opened.
          {#if missingPictures > 0}<br /><b class="warn">{missingPictures} question{missingPictures === 1 ? " has" : "s have"} no picture yet.</b>{/if}
        </div>
      {/if}
    {/if}
  </section>
</div>

<style>
  .editor { display: flex; gap: 24px; flex-wrap: wrap; align-items: flex-start; }
  .rounds { flex: 0 1 240px; display: flex; flex-direction: column; gap: 6px; }
  .round { text-align: left; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 10px 12px; height: auto; }
  .round.active { background: var(--accent-soft); border-color: var(--accent-line-strong); color: var(--accent-deep); font-weight: 600; }
  .round .meta { font-size: 13px; font-weight: 400; color: var(--muted); }
  .add { border-style: dashed; }
  .main { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  .head { flex-wrap: wrap; }
  .head h2 { font-size: 22px; white-space: nowrap; }
  .title-input { flex: 1; min-width: 200px; }
  .seg { display: flex; }
  .seg button { border-radius: 0; }
  .seg button:first-child { border-radius: 8px 0 0 8px; }
  .seg button:last-child { border-radius: 0 8px 8px 0; border-left: none; }
  .seg button.on { background: var(--ink); color: var(--on-solid); border-color: var(--ink); }
  table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
  th, td { padding: 6px 8px; border-bottom: 1px solid var(--line-soft); text-align: left; vertical-align: top; }
  th { font-size: 13px; color: var(--muted); font-weight: 600; }
  .num { width: 36px; padding-top: 14px; }
  .ans { width: 30%; }
  .marks { width: 84px; }
  .pic { width: 140px; }
  .warn { color: var(--bad); }
  .marks select { min-height: 40px; width: 100%; border: 1px solid var(--line); border-radius: 6px; background: var(--card); font: inherit; }
  .del { width: 48px; }
  .del button { min-width: 40px; padding: 0; }
  .spacer { flex: 1; }
  .danger { color: var(--bad); }
  .note { padding: 12px 14px; border: 1px dashed var(--line-strong); border-radius: 8px; background: var(--card); font-size: 14px; color: var(--ink-2); margin: 0; }
  .sr { position: absolute; left: -9999px; }
  @media (max-width: 700px) {
    .ans { width: auto; }
    table, thead, tbody, tr, td, th { display: block; }
    thead { display: none; }
    tr { padding: 8px 0; border-bottom: 1px solid var(--line); }
    td { border: none; }
    .num, .marks, .del { width: auto; padding-top: 6px; }
  }
</style>
