<script lang="ts">
  import { isTyping } from "../lib/keys";
  import { offlineWarning } from "../lib/offline";
  import { untrack } from "svelte";
  import { roundStatusText } from "../lib/stage";
  import { IMAGE, formatDuration, imageUrl, questionLabel, questionTag, type AdminMessage, type StateSync, type TvLayout, roundLabel } from "../../shared/protocol";

  const { sync, send }: { sync: StateSync; send: (m: AdminMessage) => void } = $props();

  const rounds = $derived(sync.setup?.rounds ?? []);
  let selectedId = $state<number | null>(untrack(() => sync.current?.id ?? sync.setup?.rounds[0]?.id ?? null));
  // Follow the round on the TV: when a new round is opened, show it (the quiz master can still look back at others).
  let followedId = untrack(() => sync.current?.id ?? null);
  $effect(() => {
    const id = sync.current?.id ?? null;
    if (id !== null && id !== followedId) {
      followedId = id;
      selectedId = id;
    }
  });
  let awayDetail = $state<string | null>(null);
  /** Round open/lock buttons: the Next button does this in order, so they're tucked away. */
  let manual = $state(false);
  /** Cells that changed recently, for a brief highlight. */
  let flash = $state<Record<string, number>>({});
  let seen = new Map<string, number>();

  const selected = $derived(rounds.find((r) => r.id === selectedId) ?? rounds[0] ?? null);
  const openCount = $derived(rounds.filter((r) => r.status === "open").length);
  const lockedCount = $derived(rounds.filter((r) => r.status === "locked").length);
  const pendingCount = $derived(rounds.filter((r) => r.status === "pending").length);

  /** Manual lock: same offline check as the Next button. */
  function lock(m: AdminMessage) {
    const w = offlineWarning(sync.teams);
    if (w && !confirm(`Lock anyway?\n\n${w}`)) return;
    send(m);
  }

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
  const shownIds = $derived(new Set(isCurrent ? (sync.current?.shown ?? []).map((s) => s.questionId) : []));
  /** The picture round on the TV: one kept there while other rounds are asked, or else the current round. */
  const tvPictures = $derived(sync.pinned ?? (sync.current?.type === "picture" ? sync.current : null));
  const tvRound = $derived(rounds.find((r) => r.id === tvPictures?.id) ?? null);
  const onTv = $derived(!!selected && tvPictures?.id === selected.id);
  const tvIndex = $derived(onTv ? (tvPictures?.tvPicture ?? 0) : 0);

  // Arrow keys step the pictures on the TV, whichever round is selected here.
  function step(delta: number) {
    if (tvRound?.tvLayout === "single") send({ type: "tv.picture", step: delta });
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
          <span>{roundLabel(r)}</span>
          <span class="chip {r.status}">{roundStatusText[r.status] ?? r.status}</span>
        </button>
        {#if !manual}
          <!-- open/lock under Manual controls -->
        {:else if r.status === "open"}
          <button onclick={() => lock({ type: "round.lock", roundId: r.id })}>Lock</button>
        {:else}
          <button
            class:primary={r.status === "pending"}
            disabled={sync.quiz.phase === "answers" || sync.quiz.phase === "finished" || r.questions.length === 0}
            onclick={() => send({ type: "round.open", roundId: r.id })}>{r.status === "pending" ? "Open" : "Reopen"}</button
          >
        {/if}
      </div>
    {:else}
      <p class="muted">Add rounds on the Questions tab first.</p>
    {/each}
    <button class="manual-toggle" aria-expanded={manual} onclick={() => (manual = !manual)} data-testid="manual">
      {manual ? "▾" : "▸"} Manual controls
    </button>
    {#if manual}
    <button disabled={openCount === 0} onclick={() => lock({ type: "round.lockAll" })}>Lock all open rounds</button>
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
    {/if}
  </aside>

  <section class="stack" style="gap: 10px; min-width: 0">
    {#if selected}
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
            <button disabled={!onTv} onclick={() => step(-1)} aria-label="Previous picture">◀</button>
            <span data-testid="tv-picture-pos">
              {onTv ? `Picture ${tvIndex + 1} of ${selected.questions.length}` : "Open this round to step through"}
            </span>
            <button disabled={!onTv} onclick={() => step(1)} aria-label="Next picture">▶</button>
            <span class="muted" style="font-size: 13px">or ← / → keys</span>
          {/if}
        </div>
        <label class="keep" data-testid="keep-on-tv">
          <input
            type="checkbox"
            checked={selected.keepOnTv}
            disabled={selected.status === "locked" || sync.quiz.phase === "answers" || sync.quiz.phase === "finished"}
            onchange={(e) => send({ type: "round.update", roundId: selected.id, keepOnTv: e.currentTarget.checked })}
          />
          Keep on the TV for the rest of the quiz: the pictures stay up while the other rounds are asked
        </label>
        {#if missingPictures > 0}
          <p class="warn">{missingPictures} question{missingPictures === 1 ? " has" : "s have"} no picture. Add them on the Questions tab.</p>
        {/if}
        {#if selected.questions.length}
          <!-- Quiz master only: every picture with its question and answer (the TV shows all pictures at once, so no Show buttons). -->
          <h3>Round {selected.number}{selected.title ? ` · ${selected.title}` : ""} — pictures and answers</h3>
          <ol class="qlist" data-testid="piclist">
            {#each selected.questions as q (q.id)}
              <li class:on={onTv && selected.tvLayout === "single" && tvIndex === q.number - 1}>
                <span class="qn">{q.number}</span>
                {#if q.image}
                  <img class="pthumb" src={imageUrl(sync.quiz.code, q.image, "thumb")} alt="Picture {q.number}" />
                {:else}
                  <span class="pthumb none">No picture</span>
                {/if}
                <span class="qt">
                  {#if q.text}{q.text}{:else}<span class="muted">Picture {q.number}</span>{/if}
                  <span class="ans" data-testid="pic-answer-{q.number}">Answer: {q.expectedAnswer || "not set"}</span>
                </span>
              </li>
            {/each}
          </ol>
        {/if}
      {/if}
      {#if selected.type !== "picture" && selected.questions.length}
        {#if selected.type === "scenario"}
          <p class="scenario" data-testid="run-scenario"><b>📜 Scenario</b> (on the TV and phones as soon as the round opens): {selected.scenario?.trim() || "not written yet, add it on the Questions tab"}</p>
        {/if}
        <h3>Round {selected.number}{selected.title ? ` · ${selected.title}` : ""} — questions on screen</h3>
        {#if !isCurrent || selected.status === "pending"}
          <p class="muted" style="margin: 0; font-size: 14px">Open this round to put its questions on the TV and phones.</p>
        {/if}
        <ol class="qlist" data-testid="qlist">
          {#each selected.questions as q (q.id)}
            {@const on = shownIds.has(q.id)}
            <li class:on>
              <span class="qn">{questionTag(selected.type, q.number)}</span>
              <span class="qt">{q.text || "(no question text)"}</span>
              <button
                class="small"
                class:primary={!on}
                disabled={!isCurrent || selected.status === "pending"}
                onclick={() => send({ type: "question.show", questionId: q.id, shown: !on })}
                data-testid="show-{q.number}">{on ? "Hide" : "Show"}</button
              >
            </li>
          {/each}
        </ol>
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
                    {questionLabel(selected.type, q.number)}
                  </th>
                {/each}
                <th>Done</th>
                <th>Left quiz</th>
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
        <p class="muted" style="font-size: 13px">Switching away for under 1 second, or losing the connection for under 5 seconds (a reload or Wi-Fi blip), is ignored. Nothing is deducted automatically.</p>
      {/if}
    {/if}
  </section>
</div>

<style>
  .scenario { margin: 0; font-size: 14px; white-space: pre-line; padding: 10px 12px; border: 1px dashed var(--line-strong); border-radius: 8px; background: var(--card); }
  .run { display: grid; grid-template-columns: 280px 1fr; gap: 24px; align-items: start; }
  @media (max-width: 800px) { .run { grid-template-columns: minmax(0, 1fr); } }
  h3 { font-size: 16px; }
  .round { display: flex; gap: 6px; align-items: center; }
  .round .pick { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: 8px; text-align: left; background: var(--card); }
  .round.sel .pick { border-color: var(--accent); }
  .chip { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: var(--line-soft); color: var(--muted); }
  .chip.open { background: var(--good-soft); color: var(--good); }
  .chip.locked { background: var(--locked-soft); color: var(--locked-deep); }
  .manual-toggle { background: transparent; border-color: transparent; color: var(--muted); font-size: 14px; text-align: left; justify-content: flex-start; padding-left: 4px; }
  .qlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  .qlist li { display: flex; gap: 10px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--line); }
  .qlist li:last-child { border-bottom: none; }
  .qlist li.on { background: var(--good-faint); }
  .qlist .qn { width: 1.6em; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
  .qlist .qt { flex: 1; min-width: 0; font-size: 14px; }
  .qlist .small { min-height: 32px; padding: 0 12px; font-size: 13px; min-width: 64px; }
  .answers-box { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  .pic-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pic-controls > button { min-height: 36px; }
  .seg { display: flex; }
  .seg button { border-radius: 0; min-height: 36px; font-size: 14px; }
  .seg button:first-child { border-radius: 8px 0 0 8px; }
  .seg button:last-child { border-radius: 0 8px 8px 0; }
  .seg button + button { border-left: none; }
  .seg button.on { background: var(--ink); color: var(--on-ink); border-color: var(--ink); }
  .keep { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; }
  .keep input { margin-top: 3px; }
  .warn { color: var(--bad); margin: 0; font-size: 14px; }
  .pthumb { width: 72px; height: 54px; object-fit: cover; border-radius: 4px; flex: none; }
  .pthumb.none { display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--muted); background: var(--line-soft); }
  .qlist .ans { display: block; color: var(--muted); font-size: 13px; }
  .hthumb { display: block; width: 48px; height: 36px; object-fit: cover; border-radius: 4px; margin-bottom: 2px; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  td { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: background 0.6s; }
  td.flash { background: var(--flash); }
  th.team { white-space: nowrap; }
  th.team.offline { color: var(--muted); font-weight: 400; }
  .num { white-space: nowrap; }
  .away { min-height: 30px; padding: 2px 10px; font-size: 13px; background: var(--warn-soft); border-color: var(--warn-edge); color: var(--warn-deep); white-space: nowrap; }
  .away.now { background: var(--bad-soft); border-color: var(--bad-edge); color: var(--bad); }
  tr.detail td { white-space: normal; max-width: none; background: var(--warn-faint); }
  tr.detail ul { margin: 6px 0 0 18px; }
</style>
