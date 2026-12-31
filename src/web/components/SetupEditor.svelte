<script lang="ts">
  import { untrack } from "svelte";
  import { IMPORT_EXAMPLE, parseImport } from "../../shared/importText";
  import { formatMarks, LIMITS, questionTag, type AdminMessage, type RoundAdmin, type TiebreakAdmin, type RoundType, roundLabel } from "../../shared/protocol";
  import EditableText from "./EditableText.svelte";
  import PictureCell from "./PictureCell.svelte";
  import WineAnswerEditor from "./WineAnswerEditor.svelte";

  let {
    rounds,
    tiebreak,
    send,
    code,
    token,
    onerror,
  }: {
    rounds: RoundAdmin[];
    tiebreak?: TiebreakAdmin;
    send: (m: AdminMessage) => void;
    code: string;
    token: string;
    onerror: (message: string) => void;
  } = $props();

  let selectedId = $state<number | null>(null);
  const selected = $derived(rounds.find((r) => r.id === selectedId) ?? rounds[0] ?? null);
  const locked = $derived(selected ? selected.status !== "pending" : false);
  const isPicture = $derived(selected?.type === "picture");
  const isScenario = $derived(selected?.type === "scenario");
  const isWine = $derived(selected?.type === "wine");
  const missingLabels = $derived(isWine ? selected!.questions.filter((q) => !q.answerImage).length : 0);
  const missingPictures = $derived(isPicture ? selected!.questions.filter((q) => !q.image).length : 0);
  const totalMarks = $derived(selected ? selected.questions.reduce((a, q) => a + q.maxMarks, 0) : 0);

  let pendingAddCount = untrack(() => rounds.length);
  function addRound(roundType: RoundType) {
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

  // Import box: paste rounds as text, see what will be added, then add them all.
  let importing = $state(false);
  /** Showing the tie-breaker question instead of a round. */
  let tiebreaking = $state(false);
  const tbReady = $derived(!!tiebreak?.text.trim() && tiebreak?.answer !== null && tiebreak?.answer !== undefined);
  const tbLocked = $derived(!!tiebreak && tiebreak.status !== "none");
  let importText = $state("");
  const parsed = $derived(parseImport(importText));
  const parsedQuestions = $derived(parsed.rounds.reduce((n, r) => n + r.questions.length, 0));
  const parsedMarks = $derived(parsed.rounds.reduce((n, r) => n + r.questions.reduce((m, q) => m + q.maxMarks, 0), 0));
  const tooManyRounds = $derived(rounds.length + parsed.rounds.length > LIMITS.maxRounds);

  function runImport() {
    if (parsed.errors.length || !parsed.rounds.length || tooManyRounds) return;
    pendingAddCount = rounds.length;
    for (const r of parsed.rounds) send({ type: "round.import", ...r });
    importText = "";
    importing = false;
  }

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

  // Drag and drop to reorder rounds. Pointer events so it works with a mouse (drag the whole row)
  // and on touch screens (drag the ⠿ handle; the rest of the row still scrolls).
  let dragId = $state<number | null>(null);
  /** Where the dragged round would land, 1-based, or null when it would stay put. */
  let dropAt = $state<number | null>(null);
  let dragStart: { id: number; y: number; pointer: number; mids: number[]; moved: boolean } | null = null;
  let suppressClick = false;
  let rowEls: Record<number, HTMLElement> = {};

  function dragBegin(e: PointerEvent, r: RoundAdmin, fromHandle: boolean) {
    if (e.button !== 0 || (!fromHandle && e.pointerType !== "mouse")) return;
    const mids = rounds.map((x) => {
      const b = rowEls[x.id]?.getBoundingClientRect();
      return b ? b.top + b.height / 2 : 0;
    });
    dragStart = { id: r.id, y: e.clientY, pointer: e.pointerId, mids, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (fromHandle) e.preventDefault();
  }
  function dragMove(e: PointerEvent) {
    const d = dragStart;
    if (!d || e.pointerId !== d.pointer) return;
    if (!d.moved && Math.abs(e.clientY - d.y) < 5) return;
    d.moved = true;
    dragId = d.id;
    const from = rounds.findIndex((x) => x.id === d.id);
    // Position among the other rounds: how many of their midpoints are above the pointer.
    let k = 0;
    d.mids.forEach((m, i) => {
      if (i !== from && m < e.clientY) k++;
    });
    dropAt = k === from ? null : k + 1;
  }
  function dragEnd(e: PointerEvent, cancelled = false) {
    const d = dragStart;
    if (!d || e.pointerId !== d.pointer) return;
    if (d.moved) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      if (!cancelled && dropAt !== null) send({ type: "round.move", roundId: d.id, to: dropAt });
    }
    dragStart = null;
    dragId = null;
    dropAt = null;
  }
  /** Index in `rounds` that the drop line sits above (rounds.length = after the last). */
  const dropLine = $derived.by(() => {
    if (dragId === null || dropAt === null) return null;
    const from = rounds.findIndex((x) => x.id === dragId);
    const others = rounds.map((_, i) => i).filter((i) => i !== from);
    return dropAt - 1 < others.length ? others[dropAt - 1]! : rounds.length;
  });

  // Drag and drop to reorder questions in a round, by the ⠿ grip in the # column (the rest of the row is inputs).
  let qDragId = $state<number | null>(null);
  let qDropAt = $state<number | null>(null);
  let qDrag: { id: number; y: number; pointer: number; mids: number[]; moved: boolean } | null = null;
  let qRowEls: Record<number, HTMLElement> = {};

  function qDragBegin(e: PointerEvent, id: number) {
    if (e.button !== 0 || !selected) return;
    const mids = selected.questions.map((x) => {
      const b = qRowEls[x.id]?.getBoundingClientRect();
      return b ? b.top + window.scrollY + b.height / 2 : 0;
    });
    qDrag = { id, y: e.clientY, pointer: e.pointerId, mids, moved: false };
    qLastY = e.clientY;
    requestAnimationFrame(qAutoScroll);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  let qLastY = 0;
  /** Wine rows are tall, so scroll the page while a dragged row is held near the top or bottom edge. */
  function qAutoScroll() {
    const d = qDrag;
    if (!d) return;
    if (d.moved) {
      const edge = 80;
      const dy = qLastY < edge ? -(edge - qLastY) / 4 : qLastY > window.innerHeight - edge ? (qLastY - (window.innerHeight - edge)) / 4 : 0;
      if (dy) {
        window.scrollBy(0, dy);
        qPlace(qLastY);
      }
    }
    requestAnimationFrame(qAutoScroll);
  }
  function qDragMove(e: PointerEvent) {
    const d = qDrag;
    if (!d || e.pointerId !== d.pointer || !selected) return;
    qLastY = e.clientY;
    if (!d.moved && Math.abs(e.clientY - d.y) < 5) return;
    d.moved = true;
    qPlace(e.clientY);
  }
  function qPlace(clientY: number) {
    const d = qDrag;
    if (!d || !selected) return;
    const y = clientY + window.scrollY;
    qDragId = d.id;
    const from = selected.questions.findIndex((x) => x.id === d.id);
    let k = 0;
    d.mids.forEach((m, i) => {
      if (i !== from && m < y) k++;
    });
    qDropAt = k === from ? null : k + 1;
  }
  function qDragEnd(e: PointerEvent, cancelled = false) {
    const d = qDrag;
    if (!d || e.pointerId !== d.pointer) return;
    if (d.moved && !cancelled && qDropAt !== null) send({ type: "question.move", questionId: d.id, to: qDropAt });
    qDrag = null;
    qDragId = null;
    qDropAt = null;
  }
  /** Row the drop line sits above (index into the round's questions), or questions.length for after the last. */
  const qDropLine = $derived.by(() => {
    if (qDragId === null || qDropAt === null || !selected) return null;
    const qs = selected.questions;
    const from = qs.findIndex((x) => x.id === qDragId);
    const others = qs.map((_, i) => i).filter((i) => i !== from);
    return qDropAt - 1 < others.length ? others[qDropAt - 1]! : qs.length;
  });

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
    {#each rounds as r, i (r.id)}
      <div class="drop" class:show={dropLine === i}></div>
      <button
        class="round"
        class:active={!importing && !tiebreaking && selected?.id === r.id}
        class:dragging={dragId === r.id}
        bind:this={rowEls[r.id]}
        data-testid="round-row"
        onclick={() => {
          if (suppressClick) return;
          selectedId = r.id;
          importing = false;
          tiebreaking = false;
        }}
        onpointerdown={(e) => dragBegin(e, r, false)}
        onpointermove={dragMove}
        onpointerup={(e) => dragEnd(e)}
        onpointercancel={(e) => dragEnd(e, true)}
      >
        <span
          class="grip"
          title="Drag to reorder"
          aria-hidden="true"
          onpointerdown={(e) => (e.stopPropagation(), dragBegin(e, r, true))}>⠿</span
        >
        <span>{roundLabel(r, "Round ")}</span>
        <span class="meta">
          {r.type === "picture" ? "Pictures · " : r.type === "wine" ? "Wine · " : r.type === "scenario" ? "Scenario · " : ""}{r.questions.length} {r.type === "wine" ? (r.questions.length === 1 ? "wine" : "wines") : "Qs"} · {statusLabel[r.status]}
        </span>
      </button>
    {/each}
    <div class="drop" class:show={dropLine === rounds.length}></div>
    <button class="add" onclick={() => addRound("standard")}>+ Add round</button>
    <button class="add" onclick={() => addRound("picture")}>+ Add picture round</button>
    <button class="add" onclick={() => addRound("wine")} data-testid="add-wine-round">+ Add wine round</button>
    <button class="add" onclick={() => addRound("scenario")} data-testid="add-scenario-round">+ Add scenario round</button>
    <button class="add" class:active={importing} onclick={() => ((importing = true), (tiebreaking = false))} data-testid="import-open">Import questions…</button>
    <button class="round tb" class:active={tiebreaking} onclick={() => ((tiebreaking = true), (importing = false))} data-testid="tiebreak-open">
      <span>Tie-breaker</span>
      <span class="meta">{tbReady ? "Nearest number · ready" : "Not written yet"}</span>
    </button>
  </nav>

  <section class="main">
    {#if tiebreaking}
      <div class="stack" data-testid="tiebreak-setup">
        <h2>Tie-breaker</h2>
        <p class="note">
          One <b>nearest number wins</b> question, used only if 1st place is tied. When the final scores get to 1st,
          Next puts it on the TV and on the tied teams' phones. They type a number, you lock it and reveal the answer, and
          the nearest takes 1st. Over or under doesn't matter. If you don't write one, the winners are revealed as joint
          winners.
        </p>
        <label class="field">
          <span>Question</span>
          <EditableText
            label="Tie-breaker question"
            placeholder="e.g. How many metres tall is the Shard?"
            value={tiebreak?.text ?? ""}
            multiline
            maxlength={LIMITS.questionText}
            disabled={tbLocked}
            onsave={(v) => send({ type: "tiebreak.update", text: v })}
          />
        </label>
        <label class="field answer">
          <span>Answer (a number; never shown until you reveal it)</span>
          <EditableText
            label="Tie-breaker answer"
            placeholder="e.g. 310"
            value={tiebreak?.answer === null || tiebreak?.answer === undefined ? "" : String(tiebreak.answer)}
            maxlength={20}
            disabled={tbLocked}
            onsave={(v) => send({ type: "tiebreak.update", answer: v.trim() })}
          />
        </label>
        {#if tbLocked}
          <p class="muted">It has been asked, so it can't be changed now. Cancel it from the Scores tab to edit it.</p>
        {:else if !tbReady}
          <p class="warn">{tiebreak?.text.trim() ? "Add the answer, as a number." : "Write the question and its answer."}</p>
        {/if}
      </div>
    {:else if importing}
      <div class="import stack" data-testid="import">
        <h2>Import questions</h2>
        <p class="muted">
          Start each round with <code>Round: title</code> (or <code>Picture round: title</code>), then one question per line as
          <code>question | answer | marks</code>. Marks can be left off (1) or written as ½. A <code>Wine round: title</code> takes one wine per
          line as <code>colour | grape | country | year | region | marks</code> (marks can be left off: 5). A <code>Scenario round: title</code>
          takes a <code>Scenario: …</code> line before its questions. The rounds are added after the existing ones.
        </p>
        <textarea bind:value={importText} rows="16" placeholder={IMPORT_EXAMPLE} spellcheck="false" aria-label="Questions to import"></textarea>
        {#if importText.trim()}
          {#if parsed.errors.length}
            <ul class="errors" role="alert">
              {#each parsed.errors.slice(0, 8) as e (e)}<li>{e}</li>{/each}
              {#if parsed.errors.length > 8}<li>…and {parsed.errors.length - 8} more</li>{/if}
            </ul>
          {:else if tooManyRounds}
            <p class="errors" role="alert">That would make more than {LIMITS.maxRounds} rounds.</p>
          {:else}
            <ul class="summary" data-testid="import-summary">
              {#each parsed.rounds as r, i (i)}
                <li>
                  <b>Round {rounds.length + i + 1}{r.title ? ` · ${r.title}` : ""}</b>{r.roundType === "picture" ? " (pictures)" : r.roundType === "wine" ? " (wine)" : r.roundType === "scenario" ? " (scenario)" : ""}:
                  {r.questions.length} {r.roundType === "wine" ? "wines" : "questions"}, {formatMarks(r.questions.reduce((m, q) => m + q.maxMarks, 0))} marks
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
        <div class="row">
          <button
            class="primary"
            disabled={!!parsed.errors.length || !parsed.rounds.length || tooManyRounds}
            onclick={runImport}
            data-testid="import-run"
          >
            Add {parsed.rounds.length === 1 ? "1 round" : `${parsed.rounds.length} rounds`} ({parsedQuestions} questions, {formatMarks(parsedMarks)} marks)
          </button>
          <button onclick={() => (importing = false)}>Cancel</button>
        </div>
      </div>
    {:else if !selected}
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
          <button
            class:on={selected.type === "wine"}
            disabled={locked}
            onclick={() => send({ type: "round.update", roundId: selected.id, roundType: "wine" })}>Wine</button
          >
          <button
            class:on={selected.type === "scenario"}
            disabled={locked}
            data-testid="type-scenario"
            onclick={() => send({ type: "round.update", roundId: selected.id, roundType: "scenario" })}>Scenario</button
          >
        </div>
      </div>

      {#if isScenario}
        <label class="field" data-testid="setup-scenario">
          <span>Scenario (on the TV and the phones from when the round opens; every question below is about it)</span>
          <EditableText
            label="Scenario"
            placeholder="e.g. You're throwing a New Year's party for 60 guests…"
            value={selected.scenario ?? ""}
            multiline
            rows={5}
            maxlength={LIMITS.scenario}
            onsave={(v) => send({ type: "round.update", roundId: selected.id, scenario: v })}
          />
        </label>
        {#if !selected.scenario?.trim()}<p class="warn">Write the scenario before opening this round.</p>{/if}
      {/if}

      {#if isPicture}
        <label class="keep" data-testid="setup-keep-on-tv">
          <input
            type="checkbox"
            checked={selected.keepOnTv}
            disabled={selected.status === "locked" || selected.status === "revealing" || selected.status === "done"}
            onchange={(e) => send({ type: "round.update", roundId: selected.id, keepOnTv: e.currentTarget.checked })}
          />
          Keep on the TV for the rest of the quiz. The pictures stay up and teams can answer them any time, while the other
          rounds' questions go to the phones as you read them out. Next locks every round after the last round.
        </label>
      {/if}

      {#if locked}
        <p class="note">This round has been opened, so questions can't be added or removed. Wording, answers and marks can still be corrected.</p>
      {/if}

      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            {#if isPicture}<th class="pic">Picture</th>{/if}
            {#if isWine}
              <th class="wine-name">Wine</th>
              <th>Correct answer and label picture (admin only until revealed)</th>
            {:else}
              <th>Question (optional; shown on the TV at the answers stage)</th>
              <th class="ans">Correct answer (admin only)</th>
            {/if}
            <th class="marks">Marks</th>
            <th class="del"><span class="sr">Delete</span></th>
          </tr>
        </thead>
        <tbody>
          {#each selected.questions as q, qi (q.id)}
            <tr
              bind:this={qRowEls[q.id]}
              class:qdragging={qDragId === q.id}
              class:drop-above={qDropLine === qi}
              class:drop-below={qDropLine === selected.questions.length && qi === selected.questions.length - 1}
              data-testid="question-row"
            >
              <td class="num">
                {#if !locked && selected.questions.length > 1}<span
                    class="qgrip"
                    title={isWine ? "Drag to reorder wines" : "Drag to reorder questions"}
                    aria-hidden="true"
                    onpointerdown={(e) => qDragBegin(e, q.id)}
                    onpointermove={qDragMove}
                    onpointerup={(e) => qDragEnd(e)}
                    onpointercancel={(e) => qDragEnd(e, true)}>⠿</span
                  >{/if}{isScenario ? questionTag("scenario", q.number) : q.number}
              </td>
              {#if isPicture}
                <td class="pic"><PictureCell {code} {token} question={q} {onerror} /></td>
              {/if}
              {#if isWine}
                <td class="wine-name">
                  <EditableText
                    label={`Wine ${q.number} name`}
                    value={q.text}
                    maxlength={LIMITS.questionText}
                    onsave={(v) => send({ type: "question.update", questionId: q.id, text: v })}
                  />
                </td>
                <td>
                  <WineAnswerEditor
                    value={q.expectedAnswer}
                    number={q.number}
                    onsave={(v) => send({ type: "question.update", questionId: q.id, expectedAnswer: v })}
                  />
                  <div class="answer-pic"><PictureCell {code} {token} question={q} {onerror} slot="answer" /></div>
                </td>
              {:else}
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
                <div class="answer-pic"><PictureCell {code} {token} question={q} {onerror} slot="answer" /></div>
              </td>
              {/if}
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
        <button disabled={locked} onclick={() => send({ type: "question.add", roundId: selected.id })}>{isWine ? "+ Add wine" : "+ Add question"}</button>
        <span class="muted">{selected.questions.length} {isWine ? (selected.questions.length === 1 ? "wine" : "wines") : "questions"} · {formatMarks(totalMarks)} marks</span>
        <span class="spacer"></span>
        <button disabled={selected.number === 1} onclick={() => send({ type: "round.move", roundId: selected.id, direction: "up" })}>Move up</button>
        <button
          disabled={selected.number === rounds.length}
          onclick={() => send({ type: "round.move", roundId: selected.id, direction: "down" })}>Move down</button
        >
        <button class="danger" disabled={locked} onclick={() => deleteRound(selected)}>Delete round</button>
      </div>

      {#if isWine}
        <div class="note" data-testid="wine-note">
          <b>Wine round.</b> Each wine is one question: its name (Wine 1, Wine 2...) goes on the TV as you show it, and
          each team fills in five boxes on their phone: colour, grape, country, year and region. When you reveal it, the
          TV shows all five details as bullet points beside the label picture. Marks default to one per detail; you give
          0 to 5 when marking, and the marking screen highlights the details that match.
          {#if missingLabels > 0}<br /><b class="warn">{missingLabels} wine{missingLabels === 1 ? " has" : "s have"} no label picture yet.</b> Upload it under the answer.{/if}
        </div>
      {:else if selected.questions.some((q) => q.answerImage)}
        <div class="note">
          <b>Answer pictures</b> go up on the TV with the correct answer, never before, and never on the phones. If several
          questions are about the same thing (grape, country and year of one wine), put the picture on the last of them.
        </div>
      {/if}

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
  .qgrip { display: inline-block; padding: 4px 6px 4px 0; color: var(--muted); cursor: grab; touch-action: none; user-select: none; }
  tr.qdragging { opacity: 0.45; }
  tr.drop-above td { box-shadow: inset 0 3px 0 var(--accent-deep); }
  tr.drop-below td { box-shadow: inset 0 -3px 0 var(--accent-deep); }
  .round { position: relative; padding-left: 28px; user-select: none; }
  .round.dragging { opacity: 0.45; }
  .grip { position: absolute; left: 6px; top: 50%; transform: translateY(-50%); padding: 6px 4px; font-size: 16px; line-height: 1; color: var(--muted); cursor: grab; touch-action: none; }
  .round.dragging .grip { cursor: grabbing; }
  .drop { height: 3px; margin: -4.5px 0; border-radius: 2px; background: transparent; pointer-events: none; }
  .drop.show { background: var(--accent-deep); }
  .add { border-style: dashed; }
  .tb { margin-top: 10px; }
  .field { display: flex; flex-direction: column; gap: 4px; font-size: 14px; font-weight: 600; }
  .field.answer { max-width: 320px; }
  .add.active { border-style: solid; background: var(--accent-soft); border-color: var(--accent-line-strong); color: var(--accent-deep); font-weight: 600; }
  .import h2 { font-size: 22px; }
  .import p { margin: 0; font-size: 14px; }
  .import code { font-size: 13px; background: var(--fill); padding: 1px 5px; border-radius: 4px; }
  .import textarea { width: 100%; box-sizing: border-box; font: 14px/1.5 ui-monospace, Menlo, Consolas, monospace; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--card); color: var(--ink); resize: vertical; }
  .errors { margin: 0; padding: 10px 14px 10px 28px; border-radius: 8px; background: var(--bad-soft); color: var(--bad); font-size: 14px; }
  .summary { margin: 0; padding-left: 20px; font-size: 14px; }
  .main { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  .head { flex-wrap: wrap; }
  .head h2 { font-size: 22px; white-space: nowrap; }
  .title-input { flex: 1; min-width: 200px; }
  .seg { display: flex; }
  .seg button { border-radius: 0; }
  .seg button:first-child { border-radius: 8px 0 0 8px; }
  .seg button:last-child { border-radius: 0 8px 8px 0; border-left: none; }
  .seg button.on { background: var(--ink); color: var(--on-ink); border-color: var(--ink); }
  table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
  th, td { padding: 6px 8px; border-bottom: 1px solid var(--line-soft); text-align: left; vertical-align: top; }
  th { font-size: 13px; color: var(--muted); font-weight: 600; }
  .num { width: 52px; padding-top: 14px; white-space: nowrap; }
  .ans { width: 30%; }
  .wine-name { width: 140px; }
  .marks { width: 84px; }
  .pic { width: 140px; }
  .answer-pic { margin-top: 4px; }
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
  .keep { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; margin: 4px 0 8px; }
  .keep input { margin-top: 3px; }
</style>
