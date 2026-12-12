<script lang="ts">
  import { untrack } from "svelte";
  import { formatDuration, type AdminMessage, type StateSync } from "../../shared/protocol";

  const { sync, send }: { sync: StateSync; send: (m: AdminMessage) => void } = $props();

  const rounds = $derived(sync.setup?.rounds ?? []);
  let selectedId = $state<number | null>(untrack(() => sync.current?.id ?? sync.setup?.rounds[0]?.id ?? null));
  let awayDetail = $state<string | null>(null);
  /** Cells that changed recently, for a brief highlight. */
  let flash = $state<Record<string, number>>({});
  let seen = new Map<string, number>();

  const selected = $derived(rounds.find((r) => r.id === selectedId) ?? rounds[0] ?? null);
  const openCount = $derived(rounds.filter((r) => r.status === "open").length);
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
            onclick={() => send({ type: "round.open", roundId: r.id })}>{r.status === "pending" ? "Open" : "Reopen"}</button
          >
        {/if}
      </div>
    {:else}
      <p class="muted">Add rounds on the Questions tab first.</p>
    {/each}
    <button disabled={openCount === 0} onclick={() => send({ type: "round.lockAll" })}>Lock all open rounds</button>
    <p class="muted" style="font-size: 13px">Teams can change answers while a round is open. Reopening a locked round lets them edit again.</p>
  </aside>

  <section class="stack" style="gap: 10px; min-width: 0">
    {#if selected}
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
                  <th title={q.text}>Q{q.number}</th>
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
