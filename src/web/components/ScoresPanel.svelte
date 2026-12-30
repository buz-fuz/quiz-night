<script lang="ts">
  import { formatMarks, LIMITS, ordinal, type AdminMessage, type StateSync } from "../../shared/protocol";

  const {
    sync,
    send,
    token,
    onerror,
  }: { sync: StateSync; send: (m: AdminMessage) => void; token: string; onerror: (message: string) => void } = $props();

  const standings = $derived(sync.standings ?? []);
  const asked = $derived((sync.setup?.rounds ?? []).filter((r) => r.status === "locked"));
  /** Docked and Adjust columns only when some team has one, so 10 rounds fit without scrolling. */
  const anyDocked = $derived(standings.some((s) => s.docked));
  const anyAdjusted = $derived(standings.some((s) => s.adjusted));
  const phase = $derived(sync.quiz.phase);
  const board = $derived(sync.scoreboard);
  const inAnswers = $derived(phase === "answers");
  const finished = $derived(phase === "finished");
  const teamName = $derived(new Map(sync.teams.map((t) => [t.id, t.name])));

  const revealedSet = $derived(new Set(sync.revealed ?? []));
  const unrevealed = $derived(asked.flatMap((r) => r.questions).filter((q) => !revealedSet.has(q.id)).length);
  const unmarked = $derived.by(() => {
    const marked = new Set((sync.answers ?? []).filter((a) => a.marks !== null).map((a) => `${a.teamId}:${a.questionId}`));
    let n = 0;
    for (const r of asked) for (const q of r.questions) if (revealedSet.has(q.id)) for (const t of sync.teams) if (!marked.has(`${t.id}:${q.id}`)) n++;
    return n;
  });

  let roundForBoard = $state<string>("");
  let adjTeam = $state("");
  let adjPoints = $state("1");
  let adjReason = $state("");

  function addAdjustment(e: SubmitEvent) {
    e.preventDefault();
    const points = Number(adjPoints);
    if (!adjTeam || !Number.isFinite(points)) return;
    send({ type: "adjustment.add", teamId: adjTeam, points, reason: adjReason });
    adjReason = "";
  }

  /** Next place to be revealed in the final, from the bottom. */
  const nextFinal = $derived.by(() => {
    if (board?.mode !== "final" || board.complete) return null;
    const shown = board.rows.length;
    const next = standings[standings.length - 1 - shown];
    if (!next) return null;
    const tied = standings.filter((s) => s.position === next.position);
    return { position: next.position, names: tied.map((t) => t.name) };
  });

  const tb = $derived(sync.tiebreak);
  const fmtNum = (n: number | undefined) => (n === undefined ? "?" : n.toLocaleString("en-GB", { maximumFractionDigits: 6 }));

  function revealNext() {
    if (nextFinal?.position === 1 && nextFinal.names.length > 1 &&
      !confirm(`Reveal the joint winners?\n\nTie for 1st: ${nextFinal.names.join(", ")}. This finishes the quiz.${sync.tiebreakSetup?.status === "none" && sync.tiebreakSetup.text && sync.tiebreakSetup.answer !== null ? " To ask your tie-breaker question instead, use the Next button." : " For a tie-breaker, run it now and add the points under Adjustments first."}`)) return;
    send({ type: "final.step" });
  }

  function startFinal() {
    const warn = [
      unrevealed ? `${unrevealed} question${unrevealed === 1 ? " hasn't" : "s haven't"} been revealed (their marks won't count)` : "",
      unmarked ? `${unmarked} revealed answer${unmarked === 1 ? " is" : "s are"} unmarked` : "",
    ].filter(Boolean);
    const top = standings.filter((s) => s.position === 1);
    if (top.length > 1) warn.push(`tie for 1st between ${top.map((t) => t.name).join(", ")}: run any tie-breaker before 1st is revealed`);
    if (confirm(`Start the final scoreboard on the TV?${warn.length ? `\n\nNote: ${warn.join("; ")}.` : ""}`)) send({ type: "final.start" });
  }

  async function download(kind: "answers" | "scores") {
    try {
      const res = await fetch(`/api/quizzes/${sync.quiz.code}/export/${kind}.csv`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(res.status === 401 ? "Your login has expired. Log in again." : `Download failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `quiz-${sync.quiz.code}-${kind}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      onerror(e instanceof Error ? e.message : "Download failed");
    }
  }

  const place = (p: number, joint: boolean) => `${joint ? "=" : ""}${ordinal(p)}`;
  const signed = (n: number) => (n > 0 ? `+${formatMarks(n)}` : n < 0 ? `−${formatMarks(-n)}` : "0");
</script>

<div class="scores">
  <section class="stack">
    <div class="row" style="justify-content: space-between">
      <h3>Standings</h3>
      <div class="row">
        <button class="small" onclick={() => download("scores")}>Download scores (CSV)</button>
        <button class="small" onclick={() => download("answers")}>Download all answers (CSV)</button>
      </div>
    </div>
    {#if unrevealed || unmarked}
      <p class="warn">
        {#if unrevealed}{unrevealed} asked question{unrevealed === 1 ? " hasn't" : "s haven't"} been revealed yet — marks only count once revealed.{/if}
        {#if unmarked}{unmarked} revealed answer{unmarked === 1 ? " is" : "s are"} unmarked.{/if}
      </p>
    {/if}
    {#if standings.length === 0}
      <p class="muted">No teams yet.</p>
    {:else}
      <div class="scroll">
        <table data-testid="standings">
          <thead>
            <tr>
              <th>Place</th>
              <th>Team</th>
              {#each asked as r (r.id)}<th class="num" title={r.title}>R{r.number}</th>{/each}
              <th class="num">Marks</th>
              {#if anyDocked}<th class="num">Docked</th>{/if}
              {#if anyAdjusted}<th class="num">Adjust</th>{/if}
              <th class="num total">Total</th>
            </tr>
          </thead>
          <tbody>
            {#each standings as s (s.teamId)}
              <tr>
                <td>{place(s.position, s.joint)}</td>
                <th class="team">{s.name}</th>
                {#each asked as r (r.id)}<td class="num">{formatMarks(s.byRound[r.id] ?? 0)}</td>{/each}
                <td class="num">{formatMarks(s.marks)}</td>
                {#if anyDocked}<td class="num">{s.docked ? `−${formatMarks(s.docked)}` : "—"}</td>{/if}
                {#if anyAdjusted}<td class="num">{s.adjusted ? signed(s.adjusted) : "—"}</td>{/if}
                <td class="num total">{formatMarks(s.total)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    <h3>Adjustments</h3>
    <p class="muted" style="font-size: 13px; margin: 0">For bonuses, corrections or a tie-breaker. Not shown on phones until the quiz finishes; included in every TV scoreboard.</p>
    <form class="row adj" onsubmit={addAdjustment}>
      <select bind:value={adjTeam} aria-label="Team" required>
        <option value="" disabled>Team…</option>
        {#each sync.teams as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
      </select>
      <input type="number" step="0.5" min={-LIMITS.maxAdjustment} max={LIMITS.maxAdjustment} bind:value={adjPoints} aria-label="Points (negative to take away)" />
      <input type="text" bind:value={adjReason} maxlength={LIMITS.adjustmentReason} placeholder="Reason, e.g. tie-breaker" aria-label="Reason" />
      <button class="primary" type="submit">Add</button>
    </form>
    {#each sync.adjustments ?? [] as a (a.id)}
      <div class="adj-item">
        <b>{teamName.get(a.teamId) ?? "?"}</b>
        <span class:pos={a.points > 0} class:neg={a.points < 0}>{signed(a.points)}</span>
        <span class="muted">{a.reason}</span>
        <button class="small ghost" onclick={() => send({ type: "adjustment.remove", id: a.id })} aria-label="Remove adjustment">✕</button>
      </div>
    {/each}
  </section>

  <aside class="stack tvbox">
    <h3>Scoreboard on the TV</h3>
    {#if !inAnswers && !finished}
      <p class="muted">Available once the answers have started.</p>
    {:else if finished}
      <p><b>The quiz has finished.</b> The final scoreboard is on the TV and teams can see their place.</p>
      <button onclick={() => confirm("Reopen marking? The TV goes back to the answers.") && send({ type: "quiz.reopen" })}>Reopen marking</button>
    {:else if board?.mode === "final"}
      <p>Final scoreboard on the TV: {board.rows.length} of {board.teams} places shown.</p>
      {#if tb}
        <div class="tiebreak stack" data-testid="admin-tiebreak">
          <b>Tie-breaker {tb.status === "open" ? "(teams answering)" : tb.status === "locked" ? "(locked)" : "(answer revealed)"}</b>
          <span class="muted" style="font-size: 13px">{tb.text} · Answer: <b>{fmtNum(tb.answer)}</b></span>
          <ul>
            {#each tb.teams as t (t.teamId)}
              <li class:best={tb.closest?.includes(t.teamId)}>
                {t.name}: {t.guess === undefined ? "no answer yet" : fmtNum(t.guess)}{t.distance !== undefined ? ` (${fmtNum(t.distance)} out)` : ""}
              </li>
            {/each}
          </ul>
          <div class="row">
            {#if tb.status === "open"}<button onclick={() => send({ type: "tiebreak.lock" })}>Lock</button>{/if}
            {#if tb.status !== "revealed"}<button onclick={() => send({ type: "tiebreak.reveal" })}>Reveal the answer</button>{/if}
            <button class="small ghost" onclick={() => confirm("Cancel the tie-breaker? The guesses are cleared and the TV goes back to the scores.") && send({ type: "tiebreak.cancel" })}>Cancel tie-breaker</button>
          </div>
        </div>
      {/if}
      {#if nextFinal && (!tb || tb.status === "revealed")}
        <button class="primary big" onclick={revealNext} data-testid="final-next">
          Reveal {ordinal(nextFinal.position)}{nextFinal.names.length > 1 ? " (tie)" : ""}
        </button>
        <p class="muted" style="font-size: 13px">Next up: {nextFinal.names.join(", ")}</p>
        <button onclick={() => confirm("Reveal every place at once, including the winner? This finishes the quiz.") && send({ type: "final.step", all: true })}>Reveal all</button>
      {/if}
      <button class="small ghost" onclick={() => confirm("Cancel the final scores and go back to the answers? The places revealed so far are hidden again.") && send({ type: "quiz.reopen" })}>Cancel final, back to answers</button>
    {:else}
      <p class="muted" style="font-size: 13px">TV now: {board ? (board.mode === "total" ? "running total" : `Round ${board.round?.number} scores`) : "the answers"}</p>
      <button class:on={board?.mode === "total"} onclick={() => send({ type: "scoreboard.show", mode: "total" })} data-testid="show-total">Show running total</button>
      <div class="row">
        <select bind:value={roundForBoard} aria-label="Round">
          <option value="" disabled>Round…</option>
          {#each asked as r (r.id)}<option value={String(r.id)}>Round {r.number}{r.title ? ` · ${r.title}` : ""}</option>{/each}
        </select>
        <button disabled={!roundForBoard} onclick={() => send({ type: "scoreboard.show", mode: "round", roundId: Number(roundForBoard) })}>Show round scores</button>
      </div>
      {#if board}<button onclick={() => send({ type: "scoreboard.hide" })}>Hide scoreboard (back to answers)</button>{/if}
      <hr />
      <button class="primary big" onclick={startFinal} data-testid="start-final">Start final scoreboard</button>
      <p class="muted" style="font-size: 13px">Revealed from the bottom, one place at a time. Showing 1st finishes the quiz.</p>
    {/if}
  </aside>
</div>

<style>
  /* minmax(0, ...): a wide score table scrolls inside its own box instead of stretching the page. */
  .scores { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 24px; align-items: start; }
  @media (max-width: 900px) { .scores { grid-template-columns: minmax(0, 1fr); } }
  .scores > section { min-width: 0; }
  h3 { font-size: 16px; }
  .small { min-height: 34px; padding: 0 12px; font-size: 13px; }
  .ghost { background: transparent; }
  .tiebreak { padding: 10px 12px; border: 1px solid var(--warn-line); border-radius: 8px; background: var(--warn-faint); gap: 6px; }
  .tiebreak ul { margin: 0; padding-left: 18px; font-size: 14px; }
  .tiebreak li.best { font-weight: 700; }
  .warn { margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--warn-faint); border: 1px solid var(--warn-line); color: var(--warn-deep); font-size: 14px; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { padding: 8px 6px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
  th:first-child, td:first-child { padding-left: 10px; }
  /* Long team names wrap rather than widen the table. */
  th.team { white-space: normal; min-width: 110px; overflow-wrap: anywhere; }
  /* Total stays in view at the right edge even when the table has to scroll (phones). */
  .total { position: sticky; right: 0; background: var(--card); padding-right: 10px; padding-left: 10px; box-shadow: -1px 0 0 var(--line); }
  thead th { font-size: 13px; color: var(--muted); }
  .num { text-align: right; }
  td.total { font-weight: 700; }
  .adj { flex-wrap: wrap; }
  .adj select, .adj input { min-height: 40px; border: 1px solid var(--line); border-radius: 6px; font: inherit; padding: 0 8px; background: var(--card); }
  .adj input[type="number"] { width: 90px; }
  .adj input[type="text"] { flex: 1; min-width: 160px; width: auto; min-height: 40px; }
  .adj-item { display: flex; gap: 10px; align-items: center; font-size: 14px; }
  .pos { color: var(--good); font-weight: 700; }
  .neg { color: var(--bad); font-weight: 700; }
  .tvbox { padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); gap: 10px; }
  .tvbox p { margin: 0; }
  .tvbox select { min-height: 40px; flex: 1 1 100%; min-width: 0; border: 1px solid var(--line); border-radius: 6px; font: inherit; }
  .tvbox button.on { background: var(--ink); color: var(--on-ink); }
  .big { min-height: 52px; font-size: 17px; }
  hr { border: none; border-top: 1px solid var(--line); width: 100%; margin: 4px 0; }
</style>
