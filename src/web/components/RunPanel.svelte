<script lang="ts">
  import { isTyping } from "../lib/keys";
  import { untrack } from "svelte";
  import { IMAGE, formatDuration, imageUrl, type AdminMessage, type StateSync, type TvLayout } from "../../shared/protocol";

  const { sync, send }: { sync: StateSync; send: (m: AdminMessage) => void } = $props();

  const rounds = $derived(sync.setup?.rounds ?? []);
  let selectedId = $state<number | null>(untrack(() => sync.current?.id ?? sync.setup?.rounds[0]?.id ?? null));
  let awayDetail = $state<string | null>(null);
  /** Cells that changed recently, for a brief highlight. */
  let flash = $state<Record<string, number>>({});
  let seen = new Map<string, number>();

  const selected = $derived(rounds.find((r) => r.id === selectedId) ?? rounds[0] ?? null);
  const openCount = $derived(rounds.filter((r) => r.status === "open").length);
  const lockedCount = $derived(rounds.filter((r) => r.status === "locked").length);
  const pendingCount = $derived(rounds.filter((r) => r.status === "pending").length);

  function startAnswers() {
    const note = pendingCount ? ` ${pendingCount} unasked round${pendingCount === 1 ? "" : "s"} will be skipped.` : "";
    if (confirm(`Start the answers? Teams can't change anything now.${note}`)) send({ type: "answers.start" });
  }
  const answerMap = $derived(new Map((sync.answers ?? []).map((a) => [`${a.teamId}:${a.questionId}`, a])));
  const awayByTeam = $derived(
    new Map((sync.away ?? []).filter((a) => a.roundId === selected?.id).map((a) => [a.teamId, a])),
  );
  const teamName = $derived(new Map(sync.teams.map((t) => [t.id, t.name])));

  // Highlight answers that change while the page is open.
  $effect(() => {
    const now = Date.now();
    const next = new Map<string, number>();
    const changed: string[] = [];
    for (const a of sync.answers ?? []) {
      const key = `${a.teamId}:${a.questionId}`;
      next.set(key, a.updatedAt);
      const prev = seen.get(key);
      if (seen.size && prev !== a.updatedAt) changed.push(key);
    }
    seen = next;
    if (!changed.length) return;
    untrack(() => {
      for (const k of changed) flash[k] = now;
    });
    setTimeout(() => {
      for (const k of changed) if (flash[k] === now) delete flash[k];
    }, 1500);
  });

  const isCurrent = $derived(!!selected && sync.current?.id === selected.id);
  const missingPictures = $derived(
    selected?.type === "picture" ? selected.questions.filter((q) => !q.image).length : 0,
  );
  const tvIndex = $derived(isCurrent ? (sync.current?.tvPicture ?? 0) : 0);

  /** Standard round open and on the TV: the quiz master steps through its questions. */
  const questionControl = $derived(isCurrent && selected?.type === "standard" && selected.status === "open");
  const tvQuestion = $derived(questionControl ? sync.current?.question : undefined);

  function step(delta: number) {
    if (isCurrent && selected?.type === "picture" && selected.tvLayout === "single") send({ type: "tv.picture", step: delta });
    else if (questionControl) send({ type: "tv.question", step: delta });
  }

  function onKey(e: KeyboardEvent) {
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
  }

  const layouts: { value: TvLayout; label: string }[] = [
    { value: "grid", label: "All at once" },
    { value: "single", label: "One at a time" },
    { value: "cycle", label: `Auto-cycle (${IMAGE.cycleSeconds} s)` },
  ];

  function answeredCount(teamId: string): number {
    return (selected?.questions ?? []).filter((q) => (answerMap.get(`${teamId}:${q.id}`)?.text ?? "") !== "").length;
  }

  function absencesFor(teamId: string) {
    return (sync.absences ?? [])
      .filter((a) => a.teamId === teamId && a.roundId === selected?.id)
      .sort((a, b) => a.startedAt - b.startedAt);
  }

  function time(ms: number) {
    return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="run">
  <aside class="stack" style="gap: 8px">
    <h3>Rounds</h3>
    {#each rounds as r (r.id)}
      <div class="round" class:sel={r.id === selected?.id}>
        <button class="pick" onclick={() => (selectedId = r.id)}>
          <span>R{r.number}{r.title ? ` · ${r.title}` : ""}</span>
          <span class="chip {r.status}">{r.status}</span>
        </button>
        {#if r.status === "open"}
          <button onclick={() => send({ type: "round.lock", roundId: r.id })}>Lock</button>
        {:else}
          <button
            class:primary={r.status === "pending"}
            disabled={sync.quiz.phase === "answers" || sync.quiz.phase === "finished" || r.questions.length === 0}
            onclick={() => { selectedId = r.id; send({ type: "round.open", roundId: r.id }); }}>{r.status === "pending" ? "Open" : "Reopen"}</button
          >
        {/if}
      </div>
    {:else}
      <p class="muted">Add rounds on the Questions tab first.</p>
    {/each}
    <button disabled={openCount === 0} onclick={() => send({ type: "round.lockAll" })}>Lock all open rounds</button>
    <div class="answers-box">
      <button
        class="primary"
        disabled={openCount > 0 || lockedCount === 0}
        onclick={startAnswers}
        data-testid="start-answers">Start the answers</button
      >
      <p class="muted" style="font-size: 13px; margin: 0">
        {#if openCount > 0}Lock every round first.{:else if lockedCount === 0}Ask at least one round first.{:else}Goes through every asked round, question by question.{/if}
        {#if pendingCount > 0 && lockedCount > 0}
          <br /><b>{pendingCount} round{pendingCount === 1 ? " hasn't" : "s haven't"} been asked and will be skipped.</b>
        {/if}
      </p>
    </div>
    <p class="muted" style="font-size: 13px">Teams can change answers while a round is open. Reopening a locked round lets them edit again.</p>
  </aside>

  <section class="stack" style="gap: 10px; min-width: 0">
    {#if selected}
      {#if questionControl}
        <div class="q-controls" data-testid="tv-question-controls">
          <span class="muted">Question on the TV:</span>
          <button onclick={() => step(-1)} disabled={!tvQuestion || tvQuestion.number === 1} aria-label="Previous question">◀</button>
          <b data-testid="tv-question-pos">{tvQuestion ? `Q${tvQuestion.number} of ${tvQuestion.of}` : "none"}</b>
          <button onclick={() => step(1)} disabled={!!tvQuestion && tvQuestion.number === tvQuestion.of} aria-label="Next question">▶</button>
          {#if tvQuestion}
            <button class="small-btn" onclick={() => send({ type: "tv.question", questionId: null })}>Hide</button>
          {/if}
          <span class="muted" style="font-size: 13px">or ← / → keys</span>
        </div>
        {#if tvQuestion}
          <p class="q-preview">{tvQuestion.text || "(no question text: the TV shows just the number)"}</p>
        {/if}
      {/if}
      {#if selected.type === "picture"}
        <div class="pic-controls" data-testid="tv-controls">
          <span class="muted">Pictures on the TV:</span>
          <div class="seg" role="group" aria-label="TV picture layout">
            {#each layouts as l (l.value)}
              <button
                class:on={selected.tvLayout === l.value}
                onclick={() => send({ type: "round.update", roundId: selected.id, tvLayout: l.value })}>{l.label}</button
              >
            {/each}
          </div>
          {#if selected.tvLayout === "single"}
            <button disabled={!isCurrent} onclick={() => step(-1)} aria-label="Previous picture">◀</button>
            <span data-testid="tv-picture-pos">
              {isCurrent ? `Picture ${tvIndex + 1} of ${selected.questions.length}` : "Open this round to step through"}
            </span>
            <button disabled={!isCurrent} onclick={() => step(1)} aria-label="Next picture">▶</button>
            <span class="muted" style="font-size: 13px">or ← / → keys</span>
          {/if}
        </div>
        {#if missingPictures > 0}
          <p class="warn">{missingPictures} question{missingPictures === 1 ? " has" : "s have"} no picture. Add them on the Questions tab.</p>
        {/if}
      {/if}
      <h3>Round {selected.number}{selected.title ? ` · ${selected.title}` : ""} — answers</h3>
      {#if sync.teams.length === 0}
        <p class="muted">No teams yet.</p>
      {:else}
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>Team</th>
                {#each selected.questions as q (q.id)}
                  <th title={q.text}>
                    {#if selected.type === "picture" && q.image}
                      <img class="hthumb" src={imageUrl(sync.quiz.code, q.image, "thumb")} alt="" />
                    {/if}
                    Q{q.number}
                  </th>
                {/each}
                <th>Done</th>
                <th>Away</th>
              </tr>
            </thead>
            <tbody>
              {#each sync.teams as t (t.id)}
                {@const away = awayByTeam.get(t.id)}
                <tr>
                  <th class="team" class:offline={!t.connected}>{t.name}</th>
                  {#each selected.questions as q (q.id)}
                    {@const a = answerMap.get(`${t.id}:${q.id}`)}
                    <td class:flash={flash[`${t.id}:${q.id}`]} title={a?.text ?? ""}>
                      {#if a?.text}{a.text}{:else}<span class="muted">—</span>{/if}
                    </td>
                  {/each}
                  <td class="num">{answeredCount(t.id)}/{selected.questions.length}</td>
                  <td>
                    {#if away}
                      <button
                        class="away"
                        class:now={away.awayNow}
                        onclick={() => (awayDetail = awayDetail === t.id ? null : t.id)}
                        data-testid="away-{t.name}"
                      >
                        {away.count}× · {formatDuration(away.totalMs)}{away.awayNow ? " · now" : ""}
                      </button>
                    {:else}
                      <span class="muted">—</span>
                    {/if}
                  </td>
                </tr>
                {#if awayDetail === t.id}
                  <tr class="detail">
                    <td colspan={selected.questions.length + 3}>
                      <b>{teamName.get(t.id)}</b> left the quiz page:
                      <ul>
                        {#each absencesFor(t.id) as ab (ab.id)}
                          <li>
                            {time(ab.startedAt)} for {ab.endedAt ? formatDuration(ab.endedAt - ab.startedAt) : "— still away"}
                            <span class="muted">({ab.source === "hidden" ? "switched away" : "connection lost"})</span>
                          </li>
                        {/each}
                      </ul>
                    </td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        </div>
        <p class="muted" style="font-size: 13px">Absences under 5 seconds are ignored. Nothing is deducted automatically.</p>
      {/if}
    {/if}
  </section>
</div>

<style>
  .run { display: grid; grid-template-columns: 280px 1fr; gap: 24px; align-items: start; }
  @media (max-width: 800px) { .run { grid-template-columns: 1fr; } }
  h3 { font-size: 16px; }
  .round { display: flex; gap: 6px; align-items: center; }
  .round .pick { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: 8px; text-align: left; background: var(--card); }
  .round.sel .pick { border-color: var(--accent); }
  .chip { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #e5e7eb; color: var(--muted); }
  .chip.open { background: #dcfce7; color: var(--good); }
  .chip.locked { background: #e0e7ff; color: #3730a3; }
  .q-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .q-controls > button { min-height: 36px; }
  .small-btn { font-size: 13px; }
  .q-preview { margin: 0; padding: 8px 12px; border-left: 4px solid var(--accent); background: var(--card); }
  .answers-box { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  .pic-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pic-controls > button { min-height: 36px; }
  .seg { display: flex; }
  .seg button { border-radius: 0; min-height: 36px; font-size: 14px; }
  .seg button:first-child { border-radius: 8px 0 0 8px; }
  .seg button:last-child { border-radius: 0 8px 8px 0; }
  .seg button + button { border-left: none; }
  .seg button.on { background: var(--ink); color: #fff; border-color: var(--ink); }
  .warn { color: var(--bad); margin: 0; font-size: 14px; }
  .hthumb { display: block; width: 48px; height: 36px; object-fit: cover; border-radius: 4px; margin-bottom: 2px; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  td { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: background 0.6s; }
  td.flash { background: #fef9c3; }
  th.team { white-space: nowrap; }
  th.team.offline { color: var(--muted); font-weight: 400; }
  .num { white-space: nowrap; }
  .away { min-height: 30px; padding: 2px 10px; font-size: 13px; background: #fef3c7; border-color: #f59e0b; color: #92400e; white-space: nowrap; }
  .away.now { background: #fee2e2; border-color: #ef4444; color: var(--bad); }
  tr.detail td { white-space: normal; max-width: none; background: #fffbeb; }
  tr.detail ul { margin: 6px 0 0 18px; }
</style>
