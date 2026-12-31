<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import QRCode from "qrcode";
  import { formatDuration, KEPT_TV, normaliseQuizCode, QUIZ_CODE_PATTERN, type StateSync } from "../../shared/protocol";
  import { animationOf } from "../../shared/themes";
  import FlippingFlakes from "../components/FlippingFlakes.svelte";
  import Fireworks from "../components/Fireworks.svelte";
  import QuizHost from "../components/QuizHost.svelte";
  import { characterController } from "../lib/character/characterController";
  import { tvCue, tvMoment, type TvMoment } from "../lib/character/hostCues";
  import Snowfall from "../components/Snowfall.svelte";
  import TvAnswers from "../components/TvAnswers.svelte";
  import TvExplainer from "../components/TvExplainer.svelte";
  import TvDivider from "../components/TvDivider.svelte";
  import TvQuestions from "../components/TvQuestions.svelte";
  import TvPictures from "../components/TvPictures.svelte";
  import TvScoreboard from "../components/TvScoreboard.svelte";
  import TvStats from "../components/TvStats.svelte";
  import TvTiebreak from "../components/TvTiebreak.svelte";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";
  import { adminToken, takeFromHash, tvKey } from "../lib/storage";
  import { useQuizTheme } from "../lib/theme.svelte";
  import { useWakeLock } from "../lib/wakeLock.svelte";

  const props: { code?: string } = $props();
  // The page is remounted when the code changes (see App.svelte), so read it once.
  const code = untrack(() => props.code);

  let sync = $state<StateSync | null>(null);
  if (code) useQuizTheme(code, () => sync?.quiz.theme);
  // The TV is left alone for long stretches: stop the laptop's screensaver or sleep.
  if (code) useWakeLock();
  let qrSvg = $state("");
  let entered = $state("");
  let socket = $state<QuizSocket | null>(null);

  if (code) {
    // The admin page's link carries the TV key in the fragment; keep it so a reload still works.
    const fromLink = takeFromHash("key");
    if (fromLink) tvKey.set(code, fromLink);
    socket = new QuizSocket(
      code,
      "tv",
      adminToken.get(),
      (msg) => {
        if (msg.type === "state.sync") sync = msg;
        else if (msg.type === "teams.updated" && sync) sync.teams = msg.teams;
        else if (msg.type === "away.updated" && sync) sync.away = msg.away;
      },
      fromLink ?? tvKey.get(code),
    );
  }
  onDestroy(() => socket?.close());

  /** Joining by QR code: the code carries the quiz's join key, which the server checks. */
  const joinOpen = $derived(sync?.joining?.open ?? false);
  /** The quiz master has put the QR code up over whatever is on screen. */
  const qrOverlay = $derived(joinOpen && !!sync?.joining?.showQr);
  const joinUrl = $derived(
    code && sync?.joining?.key ? `${location.origin}/join/${code}#k=${encodeURIComponent(sync.joining.key)}` : "",
  );
  $effect(() => {
    const url = joinUrl;
    if (!url) {
      qrSvg = "";
      return;
    }
    QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then((svg) => {
      if (url === joinUrl) qrSvg = svg;
    });
  });

  const current = $derived(sync?.current ?? null);
  /** A picture round kept on the TV while other rounds are asked takes over from the current round. */
  const pictureRound = $derived(sync?.pinned ?? current);
  const pictureMode = $derived(
    !!pictureRound && pictureRound.type === "picture" && pictureRound.status === "open" && !!pictureRound.pictures?.length,
  );
  /**
   * With a kept picture round up: the round being played now (the one opened most recently). Its
   * questions take the left of the screen and the pictures move to the right. Not when that round is
   * itself a kept picture round.
   */
  const alsoAsking = $derived(
    sync?.pinned && current && current.id !== sync.pinned.id && current.status !== "pending" &&
      !(sync.keptTv?.rounds ?? []).some((r) => r.id === current.id)
      ? current
      : null,
  );
  /** What the left side says before there's a question to list. */
  const alsoWaiting = $derived(
    !alsoAsking ? "" : alsoAsking.status === "locked" ? "Answers locked" : alsoAsking.type === "picture" ? "Answer on your phones" : "First question coming up",
  );
  /** Several kept picture rounds taking turns on the TV: the turn order, and which is up. */
  const turns = $derived(sync?.keptTv && sync.pinned ? sync.keptTv : null);
  const turnAt = $derived(turns ? turns.rounds.findIndex((r) => r.id === sync!.pinned!.id) : -1);
  const teamName = $derived(new Map((sync?.teams ?? []).map((t) => [t.id, t.name])));
  /** Team emojis by team id, for the answer cards and the scoreboard. */
  const emojis = $derived(Object.fromEntries((sync?.teams ?? []).filter((t) => t.emoji).map((t) => [t.id, t.emoji])));
  /** Away counts for the round on screen, most absences first. */
  const AWAY_CHIPS = 8;
  const awayRows = $derived(
    (sync?.away ?? [])
      .filter((a) => a.roundId === current?.id && teamName.has(a.teamId))
      .sort((a, b) => b.count - a.count || b.totalMs - a.totalMs),
  );

  /** The waiting screen with the big QR code, before Round 1: the quiz host stands bottom right here even when "Quiz host" is off. */
  const lobby = $derived(
    !!sync && !sync.stats && !sync.tiebreak && !sync.scoreboard && !sync.divider && !sync.answersView && !pictureMode && !current,
  );
  const theme = $derived(sync?.quiz.theme);
  const motion = $derived(sync?.quiz.motion ?? "off");
  /** Questions on screen as they're read out (standard rounds); a scenario round's scenario is up from the start. */
  const questionList = $derived(
    !!current && current.type !== "picture" && (!!current.shown?.length || (current.type === "scenario" && !!current.scenario)),
  );
  /** While answers, pictures or questions are up the backdrop drops to Calm; holding screens get the full show. */
  const busy = $derived(!sync?.divider && !sync?.scoreboard && (pictureMode || questionList || !!sync?.answersView));
  const background = $derived(motion === "off" ? "off" : motion === "calm" || busy ? "calm" : "full");

  /** Quiz host reactions: thinking at each new question, surprise at each reveal, cheers for dividers and scoreboards, a toast for the winners. */
  let moment: TvMoment | null = null;
  let thinkTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!sync) return;
    const now = tvMoment(sync, current?.shown?.length ?? 0, current?.id ?? 0);
    const cue = tvCue(moment, now);
    moment = now;
    if (!cue) return;
    untrack(() => {
      characterController.play(cue);
      clearTimeout(thinkTimer);
      // Nobody answers on the TV, so the host stops pondering after a while.
      if (cue === "thinking") thinkTimer = setTimeout(() => characterController.play("idle"), 7000);
    });
  });
  onDestroy(() => clearTimeout(thinkTimer));

  function pick(e: SubmitEvent) {
    e.preventDefault();
    const c = normaliseQuizCode(entered);
    if (QUIZ_CODE_PATTERN.test(c)) navigate(`/tv/${c}`);
  }

  function fullscreen() {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
</script>

{#if code && socket?.status === "rejected"}
  <main class="page">
    <h1>TV screen</h1>
    <div class="card stack">
      <p class="error" role="alert">This screen isn't set up to show quiz {code}.</p>
      <p>On the quiz master page, use <b>Open TV screen</b>, or copy that link to this screen's browser.</p>
    </div>
  </main>
{:else if !code}
  <main class="page">
    <h1>TV screen</h1>
    <p class="muted">Easiest: on the quiz master page, use <b>Open TV screen</b>. Typing the code here only works in a browser
      signed in as quiz master.</p>
    <form class="card stack" onsubmit={pick}>
      <label for="tvcode">Quiz code</label>
      <input id="tvcode" type="text" bind:value={entered} maxlength="4" autocapitalize="characters" placeholder="ABCD" />
      <button class="primary" type="submit">Show on this screen</button>
    </form>
  </main>
{:else}
  {#snippet awayStrip()}
    <footer class="away" data-testid="tv-away">
      <span class="away-label">Left quiz:</span>
      {#if awayRows.length === 0}
        <span class="muted-tv">nobody</span>
      {:else}
        <!-- Kept to a couple of lines so the questions or pictures above keep their room. -->
        {#each awayRows.slice(0, AWAY_CHIPS) as a (a.teamId)}
          <span class="away-chip" class:now={a.awayNow} title={formatDuration(a.totalMs)}>
            {teamName.get(a.teamId)} <b>{a.count}×</b>{a.awayNow ? " · now" : ""}
          </span>
        {/each}
        {#if awayRows.length > AWAY_CHIPS}<span class="muted-tv">and {awayRows.length - AWAY_CHIPS} more</span>{/if}
      {/if}
    </footer>
  {/snippet}
  <main class="tv" class:pictures={pictureMode || questionList || !!sync?.answersView || !!sync?.scoreboard || !!sync?.divider || !!sync?.tiebreak || !!sync?.stats}>
    {#if theme && animationOf(theme) === "fireworks"}
      <Fireworks {background} celebrations={motion === "full"} {theme} />
    {:else if theme && animationOf(theme) === "flakes"}
      <FlippingFlakes {background} />
      <Snowfall {background} />
      <Fireworks background="off" celebrations={motion === "full"} {theme} only="winner" />
    {/if}
    {#if sync?.quiz.mascot || lobby}
      <QuizHost level={motion} place="tv" tucked={busy} />
    {/if}
    {#if sync?.explainer}
      <TvExplainer teams={sync.teams} />
    {/if}
    {#if qrOverlay}
      <div class="qr-overlay" data-testid="tv-qr-overlay">
        <div class="qr-card">
          <div class="qr big" aria-label="QR code to join" role="img">{@html qrSvg}</div>
          <div class="qr-text">
            <div class="qr-title">Scan to join</div>
            <div>New phone for your team? Scan, then tap <b>Got a rejoin code?</b></div>
            <div class="qr-code">Can't scan? Go to {location.host} and ask to join with code <b>{code}</b></div>
          </div>
        </div>
      </div>
    {/if}
    <header>
      <h1>Joshy’s New Year’s Quiz 2026</h1>
      <div class="sub">
        {sync?.quiz.title ?? ""} · {sync?.allLocked ? "All rounds locked" : current ? `Round ${current.number}` : "Lobby"}
        <span class="status-dot" class:on={socket?.status === "open"} title={socket?.status}></span>
        <button class="fs" onclick={fullscreen}>Full screen</button>
      </div>
    </header>

    {#if sync?.stats}
      <TvStats stats={sync.stats} emojis={Object.fromEntries((sync.teams ?? []).filter((t) => t.emoji).map((t) => [t.name, t.emoji]))} />
    {:else if sync?.tiebreak}
      <TvTiebreak tb={sync.tiebreak} />
    {:else if sync?.scoreboard}
      <TvScoreboard board={sync.scoreboard} {emojis} />
    {:else if sync?.divider}
      <TvDivider divider={sync.divider} />
    {:else if sync?.answersView}
      <TvAnswers code={code!} view={sync.answersView} {emojis} />
    {:else if pictureRound && pictureMode}
      <section class="picture-round">
        {#if alsoAsking}
          <div class="now-playing" data-testid="tv-also-asking">
            <span class="np-label">Now playing</span>
            {#if alsoAsking.type !== "picture" && (alsoAsking.shown?.length || alsoAsking.scenario)}
              <TvQuestions current={alsoAsking} />
            {:else}
              <div class="np-waiting">
                <span class="np-round">Round {alsoAsking.number}</span>
                {#if alsoAsking.title}<span class="np-title">{alsoAsking.title}</span>{/if}
                <span class="np-line">{alsoWaiting}</span>
              </div>
            {/if}
          </div>
        {/if}
        <div class="pic-col" class:side={!!alsoAsking}>
          <div class="pic-head">
            <span>
              <b>Round {pictureRound.number}</b>{pictureRound.title ? ` · ${pictureRound.title}` : ""} — {alsoAsking ? "keep guessing" : sync?.pinned ? "answer on your phones any time" : "write your answers on your phones"}
            </span>
            {#if turns && turnAt >= 0}
              <span class="turns" data-testid="tv-kept-turns" aria-label={`Picture round ${turnAt + 1} of ${turns.rounds.length}`}>
                {#each turns.rounds as r, i (r.id)}<span class="dot" class:on={i === turnAt}></span>{/each}
              </span>
            {/if}
            <span class="late">
              {#if joinOpen}Late? Join at {location.host} · code <b>{code}</b>{:else}Joining is closed{/if}
              <span class="status-dot" class:on={socket?.status === "open"} title={socket?.status}></span>
            </span>
          </div>
          {#if turns?.swapInMs != null}
            {#key `${pictureRound.id}:${turns.swapInMs}`}
              <div class="turn-bar" aria-hidden="true">
                <div style:--from={1 - turns.swapInMs / (KEPT_TV.swapSeconds * 1000)} style:animation-duration={`${turns.swapInMs}ms`}></div>
              </div>
            {/key}
          {/if}
          {#key pictureRound.id}
            <div class="turn"><TvPictures code={code!} current={pictureRound} /></div>
          {/key}
        </div>
      </section>
      {@render awayStrip()}
    {:else if current && sync?.allLocked}
      <section class="asking" data-testid="tv-all-locked">
        <div class="round-no">Answers are in</div>
        <div class="round-title">All {sync.allLocked} rounds are locked</div>
        <div class="round-state" data-testid="tv-round-state">🔒 No more changes · the answers are next</div>
      </section>
      {@render awayStrip()}
    {:else if current && questionList}
      <TvQuestions {current} />
      {@render awayStrip()}
    {:else if current}
      <section class="asking">
        <div class="round-no">Round {current.number}</div>
        {#if current.title}<div class="round-title">{current.title}</div>{/if}
        {#if current.status === "open"}
          <div class="round-state open" data-testid="tv-round-state">Answers open on your phones</div>
        {:else}
          <div class="round-state" data-testid="tv-round-state">Round {current.number} locked — answers are in</div>
        {/if}
        {#if joinOpen}
          <div class="mini-join">
            <div class="qr small" aria-label="QR code to join" role="img">{@html qrSvg}</div>
            <div>Late? Scan to join<br /><b>{code}</b></div>
          </div>
        {/if}
      </section>
      {@render awayStrip()}
    {:else}
      <section class="body">
        <div class="join">
          {#if joinOpen || !sync}
            <div class="qr" aria-label="QR code to join" role="img">{@html qrSvg}</div>
            <div class="url">Scan to join</div>
            <div class="code">Can't scan? Go to <b class="host">{location.host}</b><br />and ask to join with code <b>{code}</b></div>
          {:else}
            <div class="url">Joining is closed</div>
            <div class="code">Arrived late? Ask the quiz master.</div>
          {/if}
        </div>
        <div class="teams">
          <h2>Teams joined ({sync?.teams.length ?? 0})</h2>
          <div class="grid">
            {#each sync?.teams ?? [] as t (t.id)}
              <div class="team" class:offline={!t.connected}>{#if t.emoji}<span class="team-emoji" aria-hidden="true">{t.emoji}</span>{/if}{t.name}</div>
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
    background: var(--tv-bg);
    background-image: var(--tv-pattern);
    background-size: var(--tv-pattern-size);
    isolation: isolate; /* keeps the frame below the content */
    color: var(--tv-ink);
    display: flex;
    flex-direction: column;
    gap: 3vh;
  }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 1vh 3vw; }
  /* Theme frame and corner ornaments; sits behind all content. */
  .tv::before { content: ""; position: fixed; inset: 1vh; z-index: -1; pointer-events: none; border: var(--tv-frame); background: var(--tv-corners); }
  header h1 { font-size: clamp(3.2rem, 4.6vw, 6rem); line-height: 1.05; color: var(--tv-heading); }
  .sub { font-size: 1.4rem; color: var(--tv-ink-3); display: flex; gap: 12px; align-items: center; text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .fs { min-height: 36px; font-size: 0.9rem; background: transparent; color: var(--tv-muted); border-color: var(--tv-line); }
  .body { display: flex; gap: 5vw; flex: 1; }
  .join { display: flex; flex-direction: column; align-items: center; gap: 16px; width: 30vw; min-width: 280px; }
  .qr { width: min(36vh, 28vw); aspect-ratio: 1; background: var(--tv-qr-bg); border-radius: 16px; padding: 12px; }
  .qr :global(svg) { width: 100%; height: 100%; display: block; }
  .url { font-size: 1.4rem; text-align: center; }
  .code { font-size: 1.3rem; color: var(--tv-ink-3); }
  .code { text-align: center; line-height: 1.5; }
  .code b.host { font-size: inherit; letter-spacing: normal; margin: 0; }
  .code b { font-size: 2.2rem; color: var(--tv-ink); letter-spacing: 0.3em; margin-left: 8px; }
  .teams { flex: 1; display: flex; flex-direction: column; gap: 16px; }
  .teams h2 { font-size: 1.8rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .team { padding: 16px 20px; background: var(--tv-panel); border: 1px solid var(--tv-line); border-radius: 12px; font-size: 1.5rem; overflow-wrap: anywhere; }
  .team.offline { opacity: 0.55; }
  .team-emoji { margin-right: 0.4em; }
  .tv.pictures { height: 100vh; overflow: hidden; padding: var(--tv-compact-pad); gap: 1.5vh; }
  .tv.pictures::before { background: var(--tv-corners-compact); }
  .tv.pictures header { display: none; }
  .picture-round { flex: 1; min-height: 0; display: flex; gap: 2.5vw; }
  .pic-col { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 1.5vh; }
  .pic-head { display: flex; justify-content: space-between; align-items: baseline; gap: 2vw; font-size: 1.5rem; color: var(--tv-ink-2); }
  /* Beside another round's questions the pictures are the narrow column: title, then the join line. */
  .pic-col.side .pic-head { flex-wrap: wrap; gap: 0.6vh 1vw; font-size: 1.3rem; }
  .pic-col.side .late { flex-basis: 100%; order: 1; font-size: 1rem; }
  /* The round being played while a kept picture round holds the screen: the left, wider side. */
  .now-playing { flex: 0 0 60%; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 1.2vh; }
  .np-label { font-size: 1.15rem; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--tv-gold-text); }
  .np-waiting { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5vh; text-align: center; }
  .np-round { font-family: var(--font-display); font-weight: var(--display-weight, 800); font-variant-numeric: var(--display-numerals, normal); font-size: 5rem; line-height: 1.05; color: var(--tv-heading); }
  .np-title { font-family: var(--font-display); font-style: var(--tv-subtitle-style, normal); font-size: 2.6rem; line-height: 1.15; color: var(--tv-ink); overflow-wrap: anywhere; }
  .np-line { font-size: 1.9rem; font-weight: 700; color: var(--tv-ink); }
  .pic-head .turns { flex-shrink: 0; display: flex; gap: 0.6vw; align-items: center; align-self: center; }
  .pic-head .dot { width: 1.1vw; height: 1.1vw; min-width: 10px; min-height: 10px; border-radius: 50%; border: 2px solid var(--tv-ink-2); opacity: 0.6; }
  .pic-head .dot.on { background: var(--tv-ink); border-color: var(--tv-ink); opacity: 1; }
  /* Time left in this picture round's turn on the TV, before the next kept round takes over. */
  .turn-bar { height: 4px; margin-top: -1vh; border-radius: 2px; background: color-mix(in srgb, var(--tv-ink-2) 20%, transparent); overflow: hidden; }
  .turn-bar > div { height: 100%; background: var(--tv-ink-2); transform-origin: left; animation: turn-fill linear forwards; }
  @keyframes turn-fill { from { transform: scaleX(var(--from)); } to { transform: scaleX(1); } }
  .turn { flex: 1; min-height: 0; display: flex; flex-direction: column; animation: turn-in 0.6s ease-out; }
  @keyframes turn-in { from { opacity: 0; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .turn { animation: none; } }
  .pic-head .late { font-size: 1.1rem; color: var(--tv-muted); }
  .asking { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2vh; position: relative; text-align: center; }
  .round-no { font-family: var(--font-display); font-size: 7rem; font-weight: var(--display-weight, 800); letter-spacing: var(--display-tracking, normal); font-variant-numeric: var(--display-numerals, normal); line-height: 1; color: var(--tv-heading); }
  .round-title { font-family: var(--font-display); font-style: var(--tv-subtitle-style, normal); font-size: 3rem; color: var(--tv-ink-2); }
  .round-state { font-size: 2rem; color: var(--tv-muted); margin-top: 2vh; text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .round-state.open { color: var(--tv-good-text); }
  .mini-join { position: absolute; right: 0; bottom: 0; display: flex; gap: 14px; align-items: center; font-size: 1.1rem; color: var(--tv-ink-3); text-align: left; }
  .mini-join b { font-size: 1.6rem; letter-spacing: 0.2em; color: var(--tv-ink); }
  .qr-overlay { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; background: color-mix(in srgb, var(--tv-bg) 75%, transparent); }
  .qr-card { display: flex; gap: 4vw; align-items: center; max-width: 86vw; padding: 4vh 4vw; background: var(--tv-panel); border: 1px solid var(--tv-line); border-radius: 20px; color: var(--tv-ink); }
  .qr.big { width: min(56vh, 40vw); flex: none; }
  .qr-text { display: flex; flex-direction: column; gap: 2vh; font-size: 1.6rem; max-width: 34vw; }
  .qr-title { font-family: var(--font-display); font-size: 3.4rem; color: var(--tv-heading); line-height: 1.1; }
  .qr-code { color: var(--tv-ink-3); font-size: 1.3rem; }
  .qr-code b { font-size: 2rem; letter-spacing: 0.2em; color: var(--tv-ink); }
  .qr.small { width: 14vh; padding: 6px; border-radius: 8px; }
  .away { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; font-size: 1.05rem; }
  .away-label { color: var(--tv-muted); }
  .muted-tv { color: var(--tv-faint); }
  .away-chip { padding: 2px 10px; border-radius: 999px; background: var(--tv-away-bg); border: 1px solid var(--tv-away-edge); color: var(--tv-away-ink); }
  .away-chip.now { background: var(--tv-bad-bg); border-color: var(--tv-bad-edge); color: var(--tv-bad-text); }
  footer { font-size: 1.3rem; color: var(--tv-ink-3); border-top: 1px solid var(--tv-rule); padding-top: 14px; }
</style>
