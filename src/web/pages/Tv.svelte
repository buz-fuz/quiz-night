<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import QRCode from "qrcode";
  import { formatDuration, normaliseQuizCode, QUIZ_CODE_PATTERN, type StateSync } from "../../shared/protocol";
  import TvAnswers from "../components/TvAnswers.svelte";
  import TvPictures from "../components/TvPictures.svelte";
  import TvScoreboard from "../components/TvScoreboard.svelte";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";

  const props: { code?: string } = $props();
  // The page is remounted when the code changes (see App.svelte), so read it once.
  const code = untrack(() => props.code);

  let sync = $state<StateSync | null>(null);
  let qrSvg = $state("");
  let entered = $state("");
  let socket = $state<QuizSocket | null>(null);

  const joinUrl = code ? `${location.origin}/join/${code}` : "";

  if (code) {
    socket = new QuizSocket(code, "tv", null, (msg) => {
      if (msg.type === "state.sync") sync = msg;
      else if (msg.type === "teams.updated" && sync) sync.teams = msg.teams;
      else if (msg.type === "away.updated" && sync) sync.away = msg.away;
    });
    QRCode.toString(joinUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then((svg) => (qrSvg = svg));
  }
  onDestroy(() => socket?.close());

  const current = $derived(sync?.current ?? null);
  const pictureMode = $derived(
    !!current && current.type === "picture" && current.status === "open" && !!current.pictures?.length,
  );
  const teamName = $derived(new Map((sync?.teams ?? []).map((t) => [t.id, t.name])));
  /** Away counts for the round on screen, most absences first. */
  const awayRows = $derived(
    (sync?.away ?? [])
      .filter((a) => a.roundId === current?.id && teamName.has(a.teamId))
      .sort((a, b) => b.count - a.count || b.totalMs - a.totalMs),
  );

  function pick(e: SubmitEvent) {
    e.preventDefault();
    const c = normaliseQuizCode(entered);
    if (QUIZ_CODE_PATTERN.test(c)) navigate(`/tv/${c}`);
  }

  function fullscreen() {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
</script>

{#if !code}
  <main class="page">
    <h1>TV screen</h1>
    <form class="card stack" onsubmit={pick}>
      <label for="tvcode">Quiz code</label>
      <input id="tvcode" type="text" bind:value={entered} maxlength="4" autocapitalize="characters" placeholder="ABCD" />
      <button class="primary" type="submit">Show on this screen</button>
    </form>
  </main>
{:else}
  {#snippet awayStrip()}
    <footer class="away" data-testid="tv-away">
      <span class="away-label">Away from the quiz page:</span>
      {#if awayRows.length === 0}
        <span class="muted-tv">nobody</span>
      {:else}
        {#each awayRows as a (a.teamId)}
          <span class="away-chip" class:now={a.awayNow} title={formatDuration(a.totalMs)}>
            {teamName.get(a.teamId)} <b>{a.count}×</b>{a.awayNow ? " · away now" : ""}
          </span>
        {/each}
      {/if}
    </footer>
  {/snippet}
  <main class="tv" class:pictures={pictureMode || !!sync?.answersView || !!sync?.scoreboard}>
    <header>
      <h1>Quiz Night</h1>
      <div class="sub">
        {sync?.quiz.title ?? ""} · {current ? `Round ${current.number}` : "Lobby"}
        <span class="status-dot" class:on={socket?.status === "open"} title={socket?.status}></span>
        <button class="fs" onclick={fullscreen}>Full screen</button>
      </div>
    </header>

    {#if sync?.scoreboard}
      <TvScoreboard board={sync.scoreboard} />
    {:else if sync?.answersView}
      <TvAnswers code={code!} view={sync.answersView} />
    {:else if current && pictureMode}
      <section class="picture-round">
        <div class="pic-head">
          <span><b>Round {current.number}</b>{current.title ? ` · ${current.title}` : ""} — write your answers on your phones</span>
          <span class="late">
            Late? Join at {location.host} · code <b>{code}</b>
            <span class="status-dot" class:on={socket?.status === "open"} title={socket?.status}></span>
          </span>
        </div>
        <TvPictures code={code!} {current} />
      </section>
      {@render awayStrip()}
    {:else if current}
      <section class="asking">
        {#if current.status === "open" && current.question}
          <div class="q-where">Round {current.number}{current.title ? ` · ${current.title}` : ""}</div>
          <div class="q-no" data-testid="tv-question-no">Question {current.question.number}<span class="q-of"> of {current.question.of}</span></div>
          {#if current.question.text}
            <div class="q-text" class:long={current.question.text.length > 120} data-testid="tv-question-text">{current.question.text}</div>
          {/if}
          <div class="round-state open">Answer on your phones</div>
        {:else}
        <div class="round-no">Round {current.number}</div>
        {#if current.title}<div class="round-title">{current.title}</div>{/if}
        {#if current.status === "open"}
          <div class="round-state open" data-testid="tv-round-state">Answers open on your phones</div>
        {:else}
          <div class="round-state" data-testid="tv-round-state">Round {current.number} locked — answers are in</div>
        {/if}
        {/if}
        <div class="mini-join">
          <div class="qr small" aria-label={`QR code for ${joinUrl}`} role="img">{@html qrSvg}</div>
          <div>Late? Scan to join<br /><b>{code}</b></div>
        </div>
      </section>
      {@render awayStrip()}
    {:else}
      <section class="body">
        <div class="join">
          <div class="qr" aria-label={`QR code for ${joinUrl}`} role="img">{@html qrSvg}</div>
          <div class="url">Scan to join, or go to<br /><b>{location.host}</b></div>
          <div class="code">Quiz code <b>{code}</b></div>
        </div>
        <div class="teams">
          <h2>Teams joined ({sync?.teams.length ?? 0})</h2>
          <div class="grid">
            {#each sync?.teams ?? [] as t (t.id)}
              <div class="team" class:offline={!t.connected}>{t.name}</div>
            {/each}
          </div>
        </div>
      </section>

      <footer>Waiting for the quiz master to open Round 1</footer>
    {/if}
  </main>
{/if}

<style>
  .tv {
    min-height: 100vh;
    padding: 4vh 5vw;
    background: #111827;
    color: #f9fafb;
    display: flex;
    flex-direction: column;
    gap: 3vh;
  }
  header { display: flex; justify-content: space-between; align-items: baseline; }
  header h1 { font-size: 3.2rem; }
  .sub { font-size: 1.4rem; color: #d1d5db; display: flex; gap: 12px; align-items: center; }
  .fs { min-height: 36px; font-size: 0.9rem; background: transparent; color: #9ca3af; border-color: #374151; }
  .body { display: flex; gap: 5vw; flex: 1; }
  .join { display: flex; flex-direction: column; align-items: center; gap: 16px; width: 30vw; min-width: 280px; }
  .qr { width: min(36vh, 28vw); aspect-ratio: 1; background: #fff; border-radius: 16px; padding: 12px; }
  .qr :global(svg) { width: 100%; height: 100%; display: block; }
  .url { font-size: 1.4rem; text-align: center; }
  .code { font-size: 1.3rem; color: #d1d5db; }
  .code b { font-size: 2.2rem; color: #f9fafb; letter-spacing: 0.3em; margin-left: 8px; }
  .teams { flex: 1; display: flex; flex-direction: column; gap: 16px; }
  .teams h2 { font-size: 1.8rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .team { padding: 16px 20px; background: #1f2937; border: 1px solid #374151; border-radius: 12px; font-size: 1.5rem; overflow-wrap: anywhere; }
  .team.offline { opacity: 0.55; }
  .tv.pictures { height: 100vh; overflow: hidden; padding: 2vh 2.5vw; gap: 1.5vh; }
  .tv.pictures header { display: none; }
  .picture-round { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 1.5vh; }
  .pic-head { display: flex; justify-content: space-between; align-items: baseline; gap: 2vw; font-size: 1.5rem; color: #e5e7eb; }
  .pic-head .late { font-size: 1.1rem; color: #9ca3af; }
  .asking { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2vh; position: relative; text-align: center; }
  .round-no { font-size: 7rem; font-weight: 800; line-height: 1; }
  .q-where { font-size: 1.8rem; color: #9ca3af; }
  .q-no { font-size: 3.4rem; font-weight: 800; }
  .q-of { font-size: 0.5em; font-weight: 400; color: #9ca3af; }
  .q-text { font-size: clamp(2rem, 6vh, 4.2rem); line-height: 1.2; max-width: 85vw; font-weight: 600; margin: 2vh 0; overflow-wrap: anywhere; }
  .q-text.long { font-size: clamp(1.6rem, 4.5vh, 3rem); }
  .round-title { font-size: 3rem; color: #e5e7eb; }
  .round-state { font-size: 2rem; color: #9ca3af; margin-top: 2vh; }
  .round-state.open { color: #86efac; }
  .mini-join { position: absolute; right: 0; bottom: 0; display: flex; gap: 14px; align-items: center; font-size: 1.1rem; color: #d1d5db; text-align: left; }
  .mini-join b { font-size: 1.6rem; letter-spacing: 0.2em; color: #f9fafb; }
  .qr.small { width: 14vh; padding: 6px; border-radius: 8px; }
  .away { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; }
  .away-label { color: #9ca3af; }
  .muted-tv { color: #6b7280; }
  .away-chip { padding: 4px 12px; border-radius: 999px; background: #422006; border: 1px solid #a16207; color: #fde68a; }
  .away-chip.now { background: #7f1d1d; border-color: #ef4444; color: #fecaca; }
  footer { font-size: 1.3rem; color: #d1d5db; border-top: 1px solid #374151; padding-top: 14px; }
</style>
