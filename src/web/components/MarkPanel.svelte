<script lang="ts">
  import { isTyping } from "../lib/keys";
  import NextBar from "./NextBar.svelte";
  import { formatMarks, imageUrl, LIMITS, parseWine, questionTag, WINE_FIELDS, wineFieldMatches, type AdminMessage, type RevealCard, type StateSync, roundLabel } from "../../shared/protocol";

  const { sync, send }: { sync: StateSync; send: (m: AdminMessage) => void } = $props();

  const view = $derived(sync.answersView!);
  const q = $derived(view.question);
  const cards = $derived(view.cards ?? []);
  const revealedSet = $derived(new Set(sync.revealed ?? []));
  const teamCount = $derived(sync.teams.length);

  /** Asked rounds and their questions, for the jump list, in the order they were asked (as the answers go). */
  const asked = $derived(
    (sync.setup?.rounds ?? [])
      .filter((r) => r.status === "locked")
      .sort((a, b) => (a.openedAt ?? Infinity) - (b.openedAt ?? Infinity) || a.number - b.number),
  );
  const markedCount = $derived.by(() => {
    const m = new Map<number, number>();
    for (const a of sync.answers ?? []) if (a.marks !== null) m.set(a.questionId, (m.get(a.questionId) ?? 0) + 1);
    return m;
  });
  const unmarked = $derived(cards.filter((c) => c.marks === null).length);
  const blanksUnmarked = $derived(cards.filter((c) => c.marks === null && !(c.text ?? "").trim()));

  /** Phones: the question list folds away so the team answers get the screen. Desktop always shows it. */
  let jumpOpen = $state(false);

  let dockFor = $state<string | null>(null);
  let dockPoints = $state("1");
  let dockReason = $state("");

  /** Wine rounds: the five details, and per team which ones match (a hint; the quiz master decides). */
  const wine = $derived(view.round.type === "wine");

  // Phones: when the question changes and the quiz master has scrolled down the team cards, bring
  // the new question back to the top so it is in view without scrolling.
  let mainEl = $state<HTMLElement | null>(null);
  let lastQuestion: number | undefined;
  $effect(() => {
    const id = q.id;
    if (lastQuestion !== undefined && id !== lastQuestion && mainEl && window.matchMedia("(max-width: 600px)").matches) {
      if (mainEl.getBoundingClientRect().top < 0) mainEl.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    lastQuestion = id;
  });
  const wineCorrect = $derived(wine ? parseWine(q.correct) : []);
  function wineMatches(text: string | null): boolean[] {
    const given = parseWine(text);
    return WINE_FIELDS.map((_, i) => wineFieldMatches(given[i] ?? "", wineCorrect[i] ?? ""));
  }
  /** Marks for the matching details, at an equal share of the question's marks each, rounded down to a half. */
  function suggested(text: string | null): number {
    const n = wineMatches(text).filter(Boolean).length;
    return Math.floor(((n * q.maxMarks) / WINE_FIELDS.length) * 2) / 2;
  }

  const halfSteps = $derived(Array.from({ length: q.maxMarks * 2 + 1 }, (_, i) => i / 2));

  function mark(teamId: string, marks: number | null) {
    send({ type: "mark.set", teamId, questionId: q.id, marks });
  }

  function markBlanksWrong() {
    for (const c of blanksUnmarked) mark(c.teamId, 0);
  }

  function openDock(teamId: string) {
    dockFor = dockFor === teamId ? null : teamId;
    dockPoints = "1";
    dockReason = "";
  }

  function submitDock(e: SubmitEvent, teamId: string) {
    e.preventDefault();
    send({ type: "deduction.add", teamId, questionId: q.id, points: Number(dockPoints), reason: dockReason });
    dockFor = null;
  }

  function cardStatus(c: RevealCard): "none" | "right" | "part" | "wrong" {
    if (c.marks === null) return "none";
    if (c.marks === 0) return "wrong";
    return c.marks >= q.maxMarks ? "right" : "part";
  }

  function stop() {
    if (confirm("Go back to asking questions? Marks are kept. Use this to reopen a round.")) send({ type: "answers.stop" });
  }

  function onKey(e: KeyboardEvent) {
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight") send({ type: "answers.step", step: 1 });
    else if (e.key === "ArrowLeft") send({ type: "answers.step", step: -1 });
    else if ((e.key === "r" || e.key === "R") && !view.revealed) send({ type: "answers.reveal" });
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="mark">
  <aside class="jump" class:open={jumpOpen} aria-label="Questions">
    <button class="jump-toggle" aria-expanded={jumpOpen} onclick={() => (jumpOpen = !jumpOpen)} data-testid="jump-toggle">
      <span>{jumpOpen ? "Hide question list" : "Jump to another question"}</span>
      <span aria-hidden="true">{jumpOpen ? "▲" : "▼"}</span>
    </button>
    <div class="jump-list">
    {#each asked as r (r.id)}
      <div class="jr">
        <div class="jr-title">{roundLabel(r)}</div>
        <div class="jq">
          {#each r.questions as qq (qq.id)}
            {@const done = (markedCount.get(qq.id) ?? 0) >= teamCount && teamCount > 0}
            <button
              class:cur={qq.id === q.id}
              class:rev={revealedSet.has(qq.id)}
              class:done
              title={`${revealedSet.has(qq.id) ? "Revealed" : "Not revealed"}${done ? " · all marked" : ""}`}
              onclick={() => {
                send({ type: "answers.goto", questionId: qq.id });
                jumpOpen = false;
              }}>{questionTag(r.type, qq.number)}</button
            >
          {/each}
        </div>
      </div>
    {/each}
    <p class="muted key">Grey: not revealed · blue: revealed · green: all marked. Keys: ← → move, R reveal.</p>
    <button class="back" onclick={stop}>Back to asking questions</button>
    </div>
  </aside>

  <section class="main" bind:this={mainEl}>
    <div class="bar">
      <button onclick={() => send({ type: "answers.step", step: -1 })} disabled={view.index === 0} aria-label="Previous question">◀</button>
      <div class="pos">
        <b>Round {view.round.number} · {wine ? q.text || `Wine ${q.number}` : `Question ${questionTag(view.round.type, q.number)}`}</b>
        <span class="muted">{view.index + 1} of {view.total}</span>
      </div>
      <button onclick={() => send({ type: "answers.step", step: 1 })} disabled={view.index === view.total - 1} aria-label="Next question">▶</button>
      <span class="spacer"></span>
      {#if view.revealed}
        <span class="on-tv" data-testid="revealed">✓ Answers on the TV</span>
      {:else}
        <span class="hidden-tv" data-testid="not-revealed">Answers hidden on the TV</span>
      {/if}
    </div>

    <div class="qbox">
      {#if q.image}<img class="qimg" src={imageUrl(sync.quiz.code, q.image, "thumb")} alt="" />{/if}
      {#if q.answerImage}<img class="qimg" src={imageUrl(sync.quiz.code, q.answerImage, "thumb")} alt="" title="Answer: goes up on the TV with the answer" />{/if}
      <div class="stack" style="gap: 4px">
        <div>{q.text || "(no question text)"}</div>
        {#if wine}
          <div class="wine-key" data-testid="mark-wine-correct">
            {#each WINE_FIELDS as f, i (f.key)}<span><span class="muted">{f.label}:</span> <b>{wineCorrect[i] || "—"}</b></span>{/each}
          </div>
          <div class="muted">{formatMarks(q.maxMarks)} marks. Green details match the answer; check the rest yourself (spellings, near misses).</div>
        {:else}
        <div><span class="muted">Correct answer:</span> <b>{q.correct || "—"}</b> <span class="muted">· {formatMarks(q.maxMarks)} mark{q.maxMarks === 1 ? "" : "s"}</span></div>
        {/if}
      </div>
    </div>

    <div class="row">
      {#if unmarked === 0}
        <span class="all-marked" data-testid="mark-status">✓ All marked</span>
      {:else}
        <span class="to-mark" data-testid="mark-status">{unmarked} to mark</span>
      {/if}
      {#if !view.revealed}<span class="muted">Hide anything you don't want on the TV, then press Reveal the answers.</span>{/if}
      {#if blanksUnmarked.length}
        <button class="small" onclick={markBlanksWrong}>Mark {blanksUnmarked.length} blank{blanksUnmarked.length === 1 ? "" : "s"} ✗</button>
      {/if}
    </div>

    <div class="cards">
      {#each cards as c (c.teamId)}
        <div class="card {cardStatus(c)}" data-testid="card-{c.teamName}">
          <div class="chead">
            <b>{c.teamName}</b>
            {#if c.away}<span class="away" title="Left the quiz page during this round">Left quiz {c.away}×</span>{/if}
            <span class="spacer"></span>
            <button
              class="small ghost"
              class:active={c.hidden}
              title={c.hidden ? "Hidden from the TV" : "Hide this answer from the TV"}
              onclick={() => send({ type: "answer.hide", teamId: c.teamId, questionId: q.id, hidden: !c.hidden })}
              >{c.hidden ? "Hidden" : "Hide"}</button
            >
          </div>
          {#if wine}
            {@const given = parseWine(c.text)}
            {@const hits = wineMatches(c.text)}
            <dl class="wine-given" class:hidden-text={c.hidden} data-testid="mark-wine-{c.teamName}">
              {#each WINE_FIELDS as f, i (f.key)}
                <dt>{f.label}</dt>
                <dd class:hit={hits[i]} class:blank={!given[i]}>{given[i] || "—"}{hits[i] ? " ✓" : ""}</dd>
              {/each}
            </dl>
            {#if (c.text ?? "").trim() && c.marks !== suggested(c.text)}
              <button class="small" onclick={() => mark(c.teamId, suggested(c.text))} data-testid="mark-suggest-{c.teamName}"
                >Give {formatMarks(suggested(c.text))} for {hits.filter(Boolean).length} matching</button
              >
            {/if}
          {:else}
          <div class="text" class:blank={!(c.text ?? "").trim()} class:hidden-text={c.hidden}>{(c.text ?? "").trim() || "—"}</div>
          {/if}

          {#if q.maxMarks === 1}
            <div class="marks">
              <button class="m right" class:sel={c.marks === 1} onclick={() => mark(c.teamId, 1)} aria-label="Right">✓</button>
              <button class="m part" class:sel={c.marks === 0.5} onclick={() => mark(c.teamId, 0.5)} aria-label="Half">½</button>
              <button class="m wrong" class:sel={c.marks === 0} onclick={() => mark(c.teamId, 0)} aria-label="Wrong">✗</button>
              {#if c.marks !== null}<button class="small ghost" onclick={() => mark(c.teamId, null)}>Clear</button>{/if}
            </div>
          {:else if q.maxMarks <= 5}
            <div class="marks wrap">
              {#each halfSteps as m}
                <button class="m chip" class:sel={c.marks === m} onclick={() => mark(c.teamId, m)}>{formatMarks(m)}</button>
              {/each}
              {#if c.marks !== null}<button class="small ghost" onclick={() => mark(c.teamId, null)}>Clear</button>{/if}
            </div>
          {:else}
            <div class="marks">
              <button class="m wrong" class:sel={c.marks === 0} onclick={() => mark(c.teamId, 0)}>✗</button>
              <button class="m" disabled={(c.marks ?? 0) <= 0} onclick={() => mark(c.teamId, Math.max(0, (c.marks ?? 0) - 0.5))}>−</button>
              <span class="val">{c.marks === null ? "–" : formatMarks(c.marks)} / {formatMarks(q.maxMarks)}</span>
              <button class="m" disabled={(c.marks ?? 0) >= q.maxMarks} onclick={() => mark(c.teamId, Math.min(q.maxMarks, (c.marks ?? 0) + 0.5))}>+</button>
              <button class="m right" class:sel={c.marks === q.maxMarks} onclick={() => mark(c.teamId, q.maxMarks)}>✓</button>
            </div>
          {/if}

          <div class="docks">
            {#each c.deductions as d (d.id)}
              <span class="dock">
                −{formatMarks(d.points)}{d.reason ? ` · ${d.reason}` : ""}
                <button class="x" aria-label="Remove deduction" onclick={() => send({ type: "deduction.remove", id: d.id })}>✕</button>
              </span>
            {/each}
            <button class="small ghost dock-btn" onclick={() => openDock(c.teamId)}>Dock…</button>
          </div>
          {#if dockFor === c.teamId}
            <form class="dock-form" onsubmit={(e) => submitDock(e, c.teamId)}>
              <select bind:value={dockPoints} aria-label="Points to dock">
                {#each Array.from({ length: LIMITS.maxDeduction * 2 }, (_, i) => (i + 1) / 2) as p}
                  <option value={String(p)}>−{formatMarks(p)}</option>
                {/each}
              </select>
              <input type="text" bind:value={dockReason} maxlength={LIMITS.deductionReason} placeholder="Reason (optional, shown on TV)" />
              <button class="primary small" type="submit">Dock</button>
            </form>
          {/if}
        </div>
      {:else}
        <p class="muted">No teams.</p>
      {/each}
    </div>
    <div class="bottom-next"><NextBar {sync} {send} /></div>
  </section>
</div>

<style>
  .wine-key { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  .wine-given { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 0; font-size: 15px; }
  .wine-given dt { color: var(--muted); font-size: 13px; align-self: center; }
  .wine-given dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  .wine-given dd.hit { color: var(--good); }
  .wine-given dd.blank { color: var(--muted); font-weight: 400; }
  .hidden-tv { color: var(--muted); font-weight: 600; }
  .to-mark { padding: 4px 10px; border-radius: 6px; background: var(--warn-faint); border: 1px solid var(--warn-line); color: var(--warn-deep); font-weight: 700; }
  .all-marked { color: var(--good, inherit); font-weight: 700; }
  .mark { display: grid; grid-template-columns: 220px 1fr; gap: 24px; align-items: start; }
  .jump { position: sticky; top: 12px; }
  .jump-list { display: flex; flex-direction: column; gap: 10px; }
  .jump-toggle { display: none; }
  /* Phones: the list sits in the page (not stuck over the answers) and folds away behind one big button. */
  @media (max-width: 800px) {
    .mark { grid-template-columns: 1fr; gap: 12px; }
    .jump { position: static; }
    .jump-toggle { display: flex; width: 100%; justify-content: space-between; align-items: center; min-height: 48px; font-size: 16px; font-weight: 600; }
    .jump:not(.open) .jump-list { display: none; }
    .jump.open .jump-list { margin-top: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
    .jq button { min-height: 40px; min-width: 44px; font-size: 15px; }
  }
  .jr-title { font-size: 13px; font-weight: 600; margin-bottom: 4px; }
  .jq { display: flex; flex-wrap: wrap; gap: 4px; }
  .jq button { min-height: 30px; min-width: 32px; padding: 0 6px; font-size: 13px; background: var(--fill); }
  .jq button.rev { background: var(--accent-tint); border-color: var(--accent-line-strong); }
  .jq button.done { background: var(--good-soft); border-color: var(--good-line); }
  .jq button.cur { outline: 3px solid var(--accent); outline-offset: 1px; font-weight: 700; }
  .key { font-size: 12px; margin: 0; }
  .back { font-size: 13px; min-height: 36px; color: var(--muted); }
  /* Phones: the Next bar is pinned to the bottom of the screen instead (see NextBar dock). */
  @media (max-width: 600px) {
    .bottom-next { display: none; }
    .main { padding-bottom: 120px; scroll-margin-top: 8px; }
  }
  .main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .pos { display: flex; flex-direction: column; line-height: 1.2; }
  .spacer { flex: 1; }
  .on-tv { color: var(--good); font-weight: 600; }
  .qbox { display: flex; gap: 14px; align-items: center; padding: 12px 14px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
  .qimg { width: 96px; height: 72px; object-fit: cover; border-radius: 6px; }
  .small { min-height: 30px; padding: 0 10px; font-size: 13px; }
  .ghost { background: transparent; }
  .ghost.active { background: var(--bad-soft); border-color: var(--bad-line); color: var(--bad); }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .card { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 2px solid var(--line); border-radius: 10px; background: var(--card); }
  .card.right { border-color: var(--good-edge); background: var(--good-faint); }
  .card.part { border-color: var(--warn-edge); background: var(--warn-faint); }
  .card.wrong { border-color: var(--bad-edge); background: var(--bad-faint); }
  .chead { display: flex; gap: 8px; align-items: center; }
  .away { font-size: 12px; padding: 1px 8px; border-radius: 999px; background: var(--warn-soft); color: var(--warn-deep); }
  .text { font-size: 18px; overflow-wrap: anywhere; min-height: 1.4em; }
  .text.blank { color: var(--muted); }
  .text.hidden-text { text-decoration: line-through; color: var(--muted); }
  .marks { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .marks.wrap { flex-wrap: wrap; }
  .m { min-width: 48px; min-height: 44px; padding: 0 10px; font-size: 18px; font-weight: 600; }
  .m.chip { min-width: 42px; font-size: 15px; }
  .m.right.sel, .m.chip.sel { background: var(--good-solid); color: var(--on-solid); border-color: var(--good-solid); }
  .m.part.sel { background: var(--warn-solid); color: var(--on-solid); border-color: var(--warn-solid); }
  .m.wrong.sel { background: var(--bad-solid); color: var(--on-solid); border-color: var(--bad-solid); }
  .val { min-width: 64px; text-align: center; font-weight: 600; }
  .docks { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .dock { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border-radius: 999px; background: var(--bad-solid); color: var(--on-solid); font-size: 13px; font-weight: 600; }
  .dock .x { min-height: 22px; min-width: 22px; padding: 0; border: none; background: transparent; color: var(--on-solid); font-size: 12px; }
  .dock-btn { margin-left: auto; }
  .dock-form { display: flex; gap: 6px; flex-wrap: wrap; }
  .dock-form select { min-height: 36px; border: 1px solid var(--line); border-radius: 6px; font: inherit; }
  .dock-form input { flex: 1; min-width: 120px; min-height: 36px !important; padding: 6px 8px !important; }
</style>
