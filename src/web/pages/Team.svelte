<script lang="ts">
  import PhoneScenario from "../components/PhoneScenario.svelte";
  import { onDestroy, tick, untrack } from "svelte";
  import { LIMITS, WINE_FIELD_MAX, WINE_FIELDS, formatMarks, formatWine, imageUrl, ordinal, parseWine, questionLabel, roundIcon, roundName, type StateSync, type TeamRound } from "../../shared/protocol";
  import { api, ApiError } from "../lib/api";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";
  import { useQuizTheme } from "../lib/theme.svelte";
  import { useWakeLock } from "../lib/wakeLock.svelte";
  import { answerDrafts, teamCredential } from "../lib/storage";
  import { Tween } from "svelte/motion";
  import { backOut, cubicOut } from "svelte/easing";
  import { scale } from "svelte/transition";
  import Confetti from "../components/Confetti.svelte";
  import SaveIcon from "../components/SaveIcon.svelte";
  import { playLockSound, unlockAudio } from "../lib/lockSound";
  import { pendingEmoji, soundSetting } from "../lib/storage";
  import EmojiPicker from "../components/EmojiPicker.svelte";
  import QuizHost from "../components/QuizHost.svelte";
  import { characterController } from "../lib/character/characterController";
  import { teamCue } from "../lib/character/hostCues";

  const props: { code: string } = $props();
  // The page is remounted when the code changes (see App.svelte), so read it once.
  const code = untrack(() => props.code);
  const SAVE_DELAY_MS = 500;

  const cred = teamCredential.get(code);
  let sync = $state<StateSync | null>(null);
  useQuizTheme(code, () => sync?.quiz.theme);
  let socket = $state<QuizSocket | null>(null);
  /** What the team has typed, by question id. */
  let drafts = $state<Record<number, string>>({});
  /** Wine rounds: the five boxes as typed (drafts holds them joined, trimmed, as they're saved). */
  let wineBoxes = $state<Record<number, string[]>>({});
  function wineBox(questionId: number, i: number): string {
    return wineBoxes[questionId]?.[i] ?? parseWine(drafts[questionId])[i] ?? "";
  }
  function onWineInput(questionId: number, i: number, value: string) {
    const boxes = wineBoxes[questionId] ?? parseWine(drafts[questionId]);
    boxes[i] = value.replace(/\|/g, "/");
    wineBoxes[questionId] = boxes;
    onInput(questionId, formatWine(boxes));
  }
  /** What the server last confirmed, by question id. */
  let saved = $state<Record<number, string>>({});
  let selectedRoundId = $state<number | null>(null);
  /** Rounds that opened while the team was typing: highlighted rather than jumped to. */
  let freshRounds = $state<Record<number, true>>({});
  let lastTyped = 0;
  /** Typing an answer (box focused, or a key in the last few seconds): don't move the screen under them. */
  function typing(): boolean {
    const a = document.activeElement;
    return (a instanceof HTMLInputElement && !!a.closest(".round-body")) || Date.now() - lastTyped < 8000;
  }
  let lastError = $state<string | null>(null);
  /** Thumbnail being shown larger (tap to open, tap to close). */
  let zoomed = $state<{ key: string; number: number } | null>(null);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Glowing ring round the screen when the quiz master locks a round; n restarts the animation. */
  let lockFlash = $state<{ n: number; title: string } | null>(null);
  let lockFlashTimer: ReturnType<typeof setTimeout> | undefined;
  const LOCK_FLASH_MS = 4500;
  /** Tie-breaker: what the team has typed (sent when they tap Send). */
  let tbDraft = $state("");
  let tbSending = $state(false);
  const fmtNum = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 6 });
  function sendTiebreak(e: SubmitEvent) {
    e.preventDefault();
    if (!tbDraft.trim()) return;
    tbSending = true;
    socket?.send({ type: "tiebreak.answer", guess: tbDraft.trim() });
  }

  // ---- answers typed but not yet confirmed: kept on the phone so a reload loses nothing ----
  const pendingDrafts: Record<number, string> = answerDrafts.get(code);
  function keepDraft(questionId: number, text: string | null) {
    if (text === null) delete pendingDrafts[questionId];
    else pendingDrafts[questionId] = text;
    answerDrafts.set(code, pendingDrafts);
  }

  // ---- reveals: marks pop in, the score counts up, the winners' phones get confetti ----
  /** Question ids marked since the last update, so their ✓/✗ pops in (and only theirs). */
  let freshMarks = $state<Record<number, boolean>>({});
  const scoreTween = new Tween(0, { duration: 1100, easing: cubicOut });
  /** Bumped each time the score goes up, to replay the pulse on the total. */
  let scoreBump = $state(0);
  /** The place counts down from last to the team's own place when the final result arrives. */
  const placeTween = new Tween(0, { duration: 1600, easing: cubicOut });
  let confetti = $state(0);
  const motionOk = typeof matchMedia !== "function" || !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const marked = $derived(Object.keys(sync?.myMarks ?? {}).length > 0 || (sync?.myDeductions?.length ?? 0) > 0);
  const shownScore = $derived(
    Math.abs(scoreTween.current - (sync?.myScore ?? 0)) < 0.01 ? formatMarks(sync?.myScore ?? 0) : String(Math.round(scoreTween.current)),
  );

  // ---- lock sound: phones only allow sound after a tap, so wake the audio on the first one ----
  let soundOn = $state(soundSetting.get());
  function toggleSound() {
    soundOn = !soundOn;
    soundSetting.set(soundOn);
    if (soundOn) {
      unlockAudio();
      playLockSound(); // a preview, so they know what to listen for
    }
  }
  const onGesture = () => unlockAudio();
  document.addEventListener("pointerdown", onGesture, { capture: true });
  document.addEventListener("keydown", onGesture, { capture: true });

  // ---- switching rounds: the old round slides out and the new one in (where the browser can) ----
  function selectRound(id: number | null) {
    if (id !== null) delete freshRounds[id];
    if (id === selectedRoundId) return;
    const from = rounds.findIndex((r) => r.id === selectedRoundId);
    const to = rounds.findIndex((r) => r.id === id);
    const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => unknown };
    if (!motionOk || !doc.startViewTransition || from < 0 || to < 0 || document.visibilityState !== "visible") {
      selectedRoundId = id;
      return;
    }
    document.documentElement.dataset.roundDir = to > from ? "next" : "prev";
    doc.startViewTransition(async () => {
      selectedRoundId = id;
      await tick();
    });
  }

  // ---- team emoji: picked on the join page (sent on first connect), changeable from the header ----
  const myEmoji = $derived(sync?.teams.find((t) => t.id === sync?.you?.teamId)?.emoji ?? "");
  let pickingEmoji = $state(false);
  function pickEmoji(e: string) {
    pickingEmoji = false;
    if (!sync) return;
    socket?.send({ type: "team.emoji", emoji: e });
    // Show it straight away; the server's teams.updated confirms it.
    const me = sync.teams.find((t) => t.id === sync?.you?.teamId);
    if (me) me.emoji = e;
  }

  // ---- away reporting ----
  let hiddenAt: number | null = null;
  let pendingAwayEnd: number | null = null;

  const rounds = $derived<TeamRound[]>(sync?.rounds ?? []);
  const scoring = $derived(sync?.quiz.phase === "answers" || sync?.quiz.phase === "finished");
  const docksByQuestion = $derived.by(() => {
    const m = new Map<number, { points: number; reason: string }[]>();
    for (const d of sync?.myDeductions ?? []) {
      if (d.questionId === null) continue;
      const list = m.get(d.questionId) ?? [];
      list.push(d);
      m.set(d.questionId, list);
    }
    return m;
  });

  function result(q: TeamRound["questions"][number]): { cls: string; label: string } | null {
    const m = sync?.myMarks?.[q.id];
    if (m === undefined) return null;
    if (m === 0) return { cls: "wrong", label: "✗" };
    if (m >= q.maxMarks) return { cls: "right", label: q.maxMarks === 1 ? "✓" : `✓ ${formatMarks(m)}` };
    return { cls: "part", label: `${formatMarks(m)} / ${formatMarks(q.maxMarks)}` };
  }
  const anyOpen = $derived(rounds.some((r) => r.status === "open"));
  /** More than one round open (a picture round kept up all quiz): tabs mark the ones still taking answers. */
  const openCount = $derived(rounds.filter((r) => r.status === "open").length);
  // A phone left on the table would auto-lock, which counts as leaving the page: keep the screen on during a round.
  useWakeLock(() => anyOpen);
  const selected = $derived(rounds.find((r) => r.id === selectedRoundId) ?? null);
  const unsaved = $derived(
    rounds
      .filter((r) => r.status === "open")
      .flatMap((r) => r.questions)
      .filter((q) => (drafts[q.id] ?? "") !== (saved[q.id] ?? "")).length,
  );

  if (!cred) {
    navigate(`/join/${code}`, true);
  } else {
    socket = new QuizSocket(code, "team", cred.token, (msg) => {
      if (msg.type === "state.sync") onState(msg);
      else if (msg.type === "teams.updated" && sync) sync.teams = msg.teams;
      else if (msg.type === "answer.saved") {
        // An answer is in: the host stops pondering.
        if (msg.text.trim()) characterController.play("idle");
        saved[msg.questionId] = msg.text;
        if (pendingDrafts[msg.questionId]?.slice(0, LIMITS.answer) === msg.text) keepDraft(msg.questionId, null);
        // If they typed nothing new meanwhile, take the server's version (it may have been trimmed).
        if (!timers.has(msg.questionId) && drafts[msg.questionId]?.slice(0, LIMITS.answer) === msg.text) {
          drafts[msg.questionId] = msg.text;
        }
      } else if (msg.type === "error") {
        lastError = msg.message;
      }
    });
  }

  function onState(msg: StateSync) {
    const firstSync = sync === null;
    const hostCue = teamCue(sync ? $state.snapshot(sync) as StateSync : null, msg);
    const prevTb = sync?.myTiebreak;
    const prevCurrent = sync?.current?.id;
    const prevOpen = new Set((sync?.rounds ?? []).filter((r) => r.status === "open").map((r) => r.id));
    const prevMarks = sync?.myMarks ?? {};
    const prevScore = sync?.myScore ?? 0;
    const prevPosition = sync?.myPosition;
    sync = msg;
    lastError = null;
    if (msg.you && msg.you.name !== cred!.name) teamCredential.set(code, { ...cred!, name: msg.you.name });
    const wanted = pendingEmoji.get(code);
    if (wanted !== null) {
      pendingEmoji.set(code, null);
      if (wanted !== msg.teams.find((t) => t.id === msg.you?.teamId)?.emoji) socket?.send({ type: "team.emoji", emoji: wanted });
    }

    const server = msg.myAnswers ?? {};
    const openIds = new Set((msg.rounds ?? []).filter((r) => r.status === "open").flatMap((r) => r.questions.map((q) => q.id)));
    for (const r of msg.rounds ?? []) {
      for (const q of r.questions) {
        const serverText = server[q.id] ?? "";
        const dirty = (drafts[q.id] ?? "") !== (saved[q.id] ?? "");
        saved[q.id] = serverText;
        if (!dirty || !openIds.has(q.id)) drafts[q.id] = serverText;
        else if (!timers.has(q.id)) sendAnswer(q.id); // unsaved edit from before a reconnect
      }
    }
    // Answers typed before a reload that never reached the server: put them back and send them.
    for (const id of Object.keys(pendingDrafts).map(Number)) {
      const text = pendingDrafts[id]!;
      if (!openIds.has(id) || text === (server[id] ?? "")) keepDraft(id, null);
      else if (firstSync) {
        drafts[id] = text;
        sendAnswer(id);
      }
    }

    // Reveals: newly marked questions pop, the score counts up to its new total.
    const marks = msg.myMarks ?? {};
    const fresh = Object.keys(marks).map(Number).filter((id) => !(id in prevMarks));
    const score = msg.myScore ?? 0;
    if (firstSync) scoreTween.set(score, { duration: 0 });
    else {
      if (fresh.length) {
        for (const id of fresh) freshMarks[id] = true;
        setTimeout(() => {
          for (const id of fresh) delete freshMarks[id];
        }, 1500);
      }
      if (score > prevScore) scoreBump++;
      scoreTween.set(score, { duration: motionOk ? 1100 : 0 });
    }
    // Final place: count down to it; winners get confetti.
    if (msg.myPosition && !prevPosition) {
      placeTween.set(msg.myPosition.of, { duration: 0 });
      placeTween.set(msg.myPosition.position, { duration: motionOk ? 1600 : 0 });
    } else if (msg.myPosition) placeTween.set(msg.myPosition.position, { duration: 0 });
    if (msg.myPosition?.position === 1 && prevPosition?.position !== 1) confetti++;

    // Buzz the phone when the quiz master locks a round the team could still answer. Android only:
    // iPhone browsers have no vibration API, and Chrome ignores it until the page has been tapped once.
    // Every phone also gets a ring round the screen (iPhones can't buzz).
    const newlyLocked = (msg.rounds ?? []).filter((r) => r.status === "locked" && prevOpen.has(r.id));
    if (newlyLocked.length && !firstSync) {
      navigator.vibrate?.([200, 100, 200]);
      if (soundOn) playLockSound();
      const noneOpen = !(msg.rounds ?? []).some((r) => r.status === "open");
      const title = newlyLocked.length === 1 ? `${roundName(newlyLocked[0]!)} locked` : noneOpen ? "All rounds locked" : "Rounds locked";
      lockFlash = { n: (lockFlash?.n ?? 0) + 1, title };
      clearTimeout(lockFlashTimer);
      lockFlashTimer = setTimeout(() => (lockFlash = null), LOCK_FLASH_MS);
    }

    // Jump to a newly opened round; otherwise keep the team where they are.
    const newlyOpened = (msg.rounds ?? []).filter((r) => r.status === "open" && !prevOpen.has(r.id));
    const stillThere = (msg.rounds ?? []).some((r) => r.id === selectedRoundId);
    const openedId = newlyOpened.at(-1)?.id;
    // Mid-answer, stay put (or the next letters land in the new round's boxes) and flag the new tab.
    if (openedId !== undefined && !firstSync && stillThere && typing()) freshRounds[openedId] = true;
    else if (openedId !== undefined && !firstSync) selectRound(openedId);
    else if (!stillThere || firstSync) selectedRoundId = msg.current?.id ?? msg.rounds?.at(-1)?.id ?? null;
    // During the answers, follow the round on the TV.
    else if (msg.quiz.phase === "answers" && msg.current && msg.current.id !== prevCurrent) selectRound(msg.current.id);

    tbSending = false;
    // The tie-breaker has just been put to this team: buzz (Android) and start with an empty box.
    if (msg.myTiebreak?.inIt && msg.myTiebreak.status === "open" && prevTb?.status !== "open") {
      if (!firstSync) navigator.vibrate?.([200, 100, 200]);
      tbDraft = msg.myTiebreak.guess !== undefined ? String(msg.myTiebreak.guess) : "";
    }

    if (pendingAwayEnd !== null && socket?.send({ type: "away.end", hiddenMs: pendingAwayEnd })) pendingAwayEnd = null;
    if (hostCue) {
      characterController.play(hostCue);
      // The winners' toast follows their celebration.
      if (hostCue === "celebrate" && msg.myPosition?.position === 1) setTimeout(() => characterController.play("toast"), 3500);
    }
  }

  function onInput(questionId: number, text: string) {
    lastTyped = Date.now();
    drafts[questionId] = text;
    keepDraft(questionId, text);
    clearTimeout(timers.get(questionId));
    timers.set(
      questionId,
      setTimeout(() => {
        timers.delete(questionId);
        sendAnswer(questionId);
      }, SAVE_DELAY_MS),
    );
  }

  function flush(questionId: number) {
    if (!timers.has(questionId)) return;
    clearTimeout(timers.get(questionId));
    timers.delete(questionId);
    sendAnswer(questionId);
  }

  function sendAnswer(questionId: number) {
    const text = (drafts[questionId] ?? "").slice(0, LIMITS.answer);
    if (text === (saved[questionId] ?? "")) return;
    socket?.send({ type: "answer.save", questionId, text }); // if offline, resent on the next state.sync
  }

  function onVisibility() {
    if (!socket || socket.status === "rejected" || socket.status === "moved") return;
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      for (const id of [...timers.keys()]) flush(id);
      if (anyOpen) socket.send({ type: "away.start" });
    } else if (hiddenAt !== null) {
      const hiddenMs = Date.now() - hiddenAt;
      hiddenAt = null;
      if (!socket.send({ type: "away.end", hiddenMs })) pendingAwayEnd = hiddenMs;
    }
  }
  document.addEventListener("visibilitychange", onVisibility);

  onDestroy(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("pointerdown", onGesture, { capture: true });
    document.removeEventListener("keydown", onGesture, { capture: true });
    for (const id of [...timers.keys()]) flush(id);
    clearTimeout(lockFlashTimer);
    socket?.close();
  });

  function rejoin() {
    teamCredential.set(code, null);
    answerDrafts.set(code, {});
    navigate(`/join/${code}`, true);
  }

  // ---- team moved to another phone: no "Join again" (that would make a second team) ----
  let movedBackOpen = $state(false);
  let movedBackCode = $state("");
  let movedBackError = $state("");
  let movedBackBusy = $state(false);

  async function moveBack(e: SubmitEvent) {
    e.preventDefault();
    movedBackError = "";
    movedBackBusy = true;
    try {
      const r = await api<{ team: { id: string; name: string }; token: string }>(`/api/quizzes/${code}/rejoin`, {
        method: "POST",
        body: JSON.stringify({ rejoinCode: movedBackCode }),
      });
      teamCredential.set(code, { teamId: r.team.id, name: r.team.name, token: r.token });
      answerDrafts.set(code, {});
      location.reload();
    } catch (err) {
      movedBackError = (err as ApiError).message;
    } finally {
      movedBackBusy = false;
    }
  }
</script>

<main class="page team">
  <div class="row" style="justify-content: space-between">
    <h1 class="team-name" style="font-size: 22px; flex: 1; min-width: 0">
      {#if myEmoji}<button
          type="button"
          class="my-emoji"
          onclick={() => (pickingEmoji = !pickingEmoji)}
          aria-expanded={pickingEmoji}
          aria-label={`Team emoji ${myEmoji}. Tap to change`}
          data-testid="my-emoji">{myEmoji}</button
        >{/if}{sync?.you?.name ?? cred?.name ?? ""}
    </h1>
    {#if socket}
      <span class="row" style="gap: 10px; flex: none">
      <button
        type="button"
        class="sound"
        onclick={toggleSound}
        aria-pressed={soundOn}
        aria-label={soundOn ? "Lock sound on. Tap to mute" : "Lock sound off. Tap to turn on"}
        title={soundOn ? "Lock sound on" : "Lock sound off"}
        data-testid="sound-toggle">{soundOn ? "🔔" : "🔕"}</button
      >
      <span class="muted row" style="gap: 6px; font-size: 14px" data-testid="save-status">
        <span class="status-dot" class:on={socket.status === "open"}></span>
        {#if socket.status === "moved"}
          On another phone
        {:else if socket.status === "rejected"}
          Not registered
        {:else if socket.status !== "open"}
          Offline — reconnecting…
        {:else if unsaved > 0}
          Saving…
        {:else if anyOpen}
          <SaveIcon status="saved" size={16} /> All saved
        {:else}
          Connected
        {/if}
      </span>
      </span>
    {/if}
  </div>

  {#if pickingEmoji && sync}
    <div class="card stack" data-testid="emoji-card">
      <b>Pick your team's emoji</b>
      <EmojiPicker
        selected={myEmoji}
        taken={sync.teams.filter((t) => t.id !== sync?.you?.teamId).map((t) => t.emoji)}
        onpick={pickEmoji}
      />
      <span class="muted" style="font-size: 13px">It shows beside your name on the TV. Faded ones are already taken.</span>
    </div>
  {/if}
  {#if socket?.status === "moved"}
    <div class="card stack" data-testid="team-moved">
      <p style="margin: 0"><b>{sync?.you?.name ?? cred?.name ?? "Your team"}</b> is now playing on another phone. Carry on
        there; this phone is no longer your answer sheet.</p>
      {#if movedBackOpen}
        <form class="stack" onsubmit={moveBack}>
          <label for="move-back">Rejoin code from the quiz master</label>
          <input id="move-back" type="text" inputmode="numeric" autocomplete="one-time-code" bind:value={movedBackCode} maxlength="7" placeholder="123 456" />
          {#if movedBackError}<p class="error" role="alert">{movedBackError}</p>{/if}
          <button class="primary" type="submit" disabled={movedBackBusy}>{movedBackBusy ? "Checking…" : "Move my team back here"}</button>
        </form>
      {:else}
        <p class="muted" style="margin: 0">Need this phone back? Ask the quiz master for a rejoin code.</p>
        <button type="button" onclick={() => (movedBackOpen = true)}>Got a rejoin code?</button>
      {/if}
    </div>
  {:else if socket?.status === "rejected"}
    <div class="card stack">
      <p class="error" role="alert">This phone is no longer registered for quiz {code}.</p>
      <button class="primary" onclick={rejoin}>Join again</button>
    </div>
  {:else if sync && rounds.length === 0}
    <div class="card stack">
      <p>You're in as <b>{sync.you?.name}</b> for <b>{sync.quiz.title}</b>.</p>
      <p class="muted">Waiting for the quiz master to open the first round. Keep this page open; it reconnects on its own if your phone locks.</p>
    </div>
    <section class="lobby stack" data-testid="lobby">
      <div class="lobby-head">
        <h2 style="font-size: 18px">Who's here</h2>
        {#key sync.teams.length}
          <span class="lobby-count" in:scale={{ start: 0.6, duration: motionOk ? 350 : 0, easing: backOut }} data-testid="lobby-count">
            {sync.teams.length} team{sync.teams.length === 1 ? "" : "s"} in
          </span>
        {/key}
      </div>
      <ul class="lobby-teams">
        {#each sync.teams as t, i (t.id)}
          <li
            class:me={t.id === sync.you?.teamId}
            class:offline={!t.connected}
            in:scale={{ start: 0.4, duration: motionOk ? 450 : 0, delay: motionOk ? Math.min(i, 12) * 40 : 0, easing: backOut }}
            data-testid="lobby-team"
          >
            {#if t.emoji}<span class="chip-emoji" aria-hidden="true">{t.emoji}</span>{/if}{t.name}{#if t.id === sync.you?.teamId}<span class="you">you</span>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {:else if sync}
    {#if sync.myTiebreak}
      {@const tb = sync.myTiebreak}
      <div class="tiebreak card stack" data-testid="my-tiebreak">
        {#if !tb.inIt}
          <b>Tie-breaker for 1st place</b>
          <span class="muted">The top teams are level. Watch the TV.</span>
        {:else}
          <div class="tb-title">⚖️ Tie-breaker for 1st place</div>
          <p class="tb-q" data-testid="tiebreak-question">{tb.text}</p>
          {#if tb.status === "open"}
            <form class="tb-form" onsubmit={sendTiebreak}>
              <input
                type="text"
                inputmode="decimal"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                bind:value={tbDraft}
                maxlength="20"
                placeholder="A number"
                aria-label="Your tie-breaker answer"
                data-testid="tiebreak-input"
              />
              <button class="primary" type="submit" disabled={tbSending || !tbDraft.trim()}>Send</button>
            </form>
            <span class="muted" data-testid="tiebreak-status">
              {#if tb.guess !== undefined}Sent: <b>{fmtNum(tb.guess)}</b>. You can change it until the quiz master locks it.{:else}Nearest answer wins. Over or under doesn't matter.{/if}
            </span>
          {:else if tb.status === "locked"}
            <span>🔒 Locked. Your answer: <b>{tb.guess === undefined ? "none" : fmtNum(tb.guess)}</b></span>
          {:else}
            <span>Answer: <b>{tb.answer === undefined ? "?" : fmtNum(tb.answer)}</b> · you said <b>{tb.guess === undefined ? "nothing" : fmtNum(tb.guess)}</b></span>
            <b class="tb-result">{tb.closest ? "You were nearest! 🎉" : "Not quite. Watch the TV for the result."}</b>
          {/if}
        {/if}
      </div>
    {/if}
    {#if sync.myPosition}
      <div class="final card" data-testid="my-position">
        <div class="place" class:settled={Math.round(placeTween.current) === sync.myPosition.position}>{sync.myPosition.joint ? "Joint " : ""}{ordinal(Math.max(1, Math.round(placeTween.current)))}</div>
        <div>of {sync.myPosition.of} teams · final score <b>{formatMarks(sync.myScore ?? 0)}</b></div>
        {#if sync.myPosition.position === 1}<div class="trophy">🏆 Winners!</div>{/if}
        <div class="muted" style="font-size: 13px">Thanks for playing.</div>
      </div>
    {:else if scoring}
      <div class="score card" data-testid="my-score">
        {#if marked}
          <span>Answers are being revealed on the TV</span>
          <span class="total">Score
            {#key scoreBump}<b class="score-num" class:bump={scoreBump > 0} data-testid="my-score-total">{shownScore}</b>{/key}
          </span>
        {:else}
          <span data-testid="score-pending">Your score builds as answers are revealed on the TV.</span>
        {/if}
      </div>
    {/if}
    {#if rounds.length > 1}
      <div class="round-tabs" role="tablist">
        {#each rounds as r (r.id)}
          <button
            role="tab"
            aria-selected={r.id === selectedRoundId}
            class:active={r.id === selectedRoundId}
            class:picture={r.type === "picture"}
            class:fresh={freshRounds[r.id] && r.id !== selectedRoundId}
            title={`Round ${r.number}: ${roundName(r)}`}
            data-testid="round-tab"
            onclick={() => selectRound(r.id)}
          >
            <span class="tab-no">{r.number}</span>
            {#if roundIcon(r.type)}<span class="tab-icon" aria-hidden="true">{roundIcon(r.type)}</span>{/if}
            <span class="tab-name">{roundName(r)}</span>
            {#if r.status === "locked"}<span aria-label="locked">🔒</span>{/if}
            {#if r.status === "open" && openCount > 1}<span aria-label="still open">✎</span>{/if}
          </button>
        {/each}
      </div>
    {/if}

    {#each rounds.filter((r) => freshRounds[r.id] && r.id !== selectedRoundId && r.status === "open") as r (r.id)}
      <button class="fresh-round" data-testid="fresh-round" onclick={() => selectRound(r.id)}>
        <span aria-hidden="true">🔔</span> {roundName(r)} is now open · Go to it
      </button>
    {/each}

    {#if selected}
      <section class="stack round-body">
        <div>
          <div class="round-head">
            <h2 style="font-size: 18px">{roundIcon(selected.type) ? `${roundIcon(selected.type)} ` : ""}Round {selected.number}{selected.title ? ` · ${selected.title}` : selected.type !== "standard" ? ` · ${roundName(selected)}` : ""}</h2>
            {#if selected.status === "locked"}
              <span class="locked-badge" data-testid="locked-note"><span aria-hidden="true">🔒</span> Answers are final</span>
            {/if}
          </div>
          {#if selected.status !== "locked"}
            <p class="muted" style="font-size: 14px">Answers save as you type. You can change them until the round is locked.</p>
          {/if}
        </div>

        {#if openCount > 1}
          <p class="muted" style="font-size: 14px" data-testid="also-open">
            Still open, marked ✎: {rounds
              .filter((r) => r.status === "open" && r.id !== selected.id)
              .map((r) => `${roundIcon(r.type) ? `${roundIcon(r.type)} ` : ""}${roundName(r)}`)
              .join(", ")}. You can switch tabs and answer any time until it's locked.
          </p>
        {/if}
        {#if selected.type === "picture" && selected.status === "open"}
          <p class="muted" style="font-size: 14px">Look at the TV for the full-size pictures.</p>
        {/if}
        {#if selected.type === "scenario" && selected.scenario}
          {#key selected.id}<PhoneScenario scenario={selected.scenario} />{/key}
        {/if}
        {#each selected.questions as q (q.id)}
          <div class="answer">
            <span class="answer-head">
              {#if selected.type === "picture"}
                {#if q.image}
                  <button class="thumb-btn" onclick={() => (zoomed = { key: q.image!, number: q.number })} aria-label={`Show picture ${q.number} larger`}>
                    <img class="thumb" src={imageUrl(code, q.image, "thumb")} alt="" loading="lazy" data-testid="thumb-{q.number}" />
                  </button>
                {:else}
                  <span class="thumb empty" aria-hidden="true">{q.number}</span>
                {/if}
              {/if}
              {#if selected.type === "wine"}
                <b>{q.text || `Wine ${q.number}`}</b>
              {:else}
                <label for="answer-{q.id}"><b>{questionLabel(selected.type, q.number)}</b></label>
              {/if}
              <span class="muted">{formatMarks(q.maxMarks)} mark{q.maxMarks === 1 ? "" : "s"}</span>
              {#if selected.status === "open" && (drafts[q.id] ?? "") !== (saved[q.id] ?? "")}
                <span class="pending"><SaveIcon status="saving" /></span>
              {:else if selected.status === "open" && (saved[q.id] ?? "") !== ""}
                <span class="pending"><SaveIcon status="saved" /></span>
              {/if}
              {#if scoring}
                {@const r = result(q)}
                {#if r}<span class="result {r.cls}" class:pop={freshMarks[q.id]} data-testid="result-{q.number}">{r.label}</span>{/if}
              {/if}
            </span>
            {#if selected.type === "wine"}
              <div class="wine-boxes" data-testid="wine-boxes-{q.number}">
                {#each WINE_FIELDS as f, i (f.key)}
                  <label class="wine-box">
                    <span>{f.label}</span>
                    <input
                      type="text"
                      autocomplete="off"
                      autocapitalize="words"
                      autocorrect="off"
                      spellcheck="false"
                      inputmode={f.key === "year" ? "numeric" : "text"}
                      maxlength={WINE_FIELD_MAX}
                      value={wineBox(q.id, i)}
                      disabled={selected.status !== "open"}
                      oninput={(e) => onWineInput(q.id, i, e.currentTarget.value)}
                      onblur={() => flush(q.id)}
                      data-testid="wine-{q.number}-{f.key}"
                    />
                  </label>
                {/each}
              </div>
            {:else}
            {#if q.text}<p class="qtext" data-testid="qtext-{q.number}">{q.text}</p>{/if}
            <input
              id="answer-{q.id}"
              type="text"
              autocomplete="off"
              autocapitalize="sentences"
              autocorrect="off"
              spellcheck="false"
              maxlength={LIMITS.answer}
              value={drafts[q.id] ?? ""}
              disabled={selected.status !== "open"}
              oninput={(e) => onInput(q.id, e.currentTarget.value)}
              onblur={() => flush(q.id)}
              data-testid="answer-{q.number}"
            />
            {/if}
            {#each docksByQuestion.get(q.id) ?? [] as d}
              <span class="dock">−{formatMarks(d.points)} docked{d.reason ? `: ${d.reason}` : ""}</span>
            {/each}
          </div>
        {/each}
      </section>
    {/if}

    {#if lastError}<p class="error" role="alert">{lastError}</p>{/if}
    {#if zoomed}
      <button class="zoom" onclick={() => (zoomed = null)} aria-label="Close picture">
        <img src={imageUrl(code, zoomed.key, "thumb")} alt={`Picture ${zoomed.number}`} />
        <span>Picture {zoomed.number} · tap to close</span>
      </button>
    {/if}
    {#if anyOpen}
      <p class="muted away-note">The screen stays on while a round is open. Leaving this page (or locking the phone) is logged and shown on the TV.</p>
    {/if}
  {:else}
    <p class="muted">Connecting…</p>
  {/if}
  <Confetti fire={confetti} />
  {#if sync?.quiz.mascot}
    <QuizHost level={sync.quiz.motion} place="phone" />
  {/if}
  {#if lockFlash}
    {#key lockFlash.n}
      <div class="lock-flash" role="status" data-testid="lock-flash">
        <div class="lock-ring" aria-hidden="true"></div>
        <div class="lock-pill">
          <span class="lock-title">🔒 {lockFlash.title}</span>
          <span class="lock-sub">Answers are final</span>
        </div>
      </div>
    {/key}
  {/if}
</main>

<style>
  /* Round locked: one flash of a glowing ring hugging the screen edge, plus a note at the top. Taps go through it. */
  .lock-flash {
    --lock-colour: #e8650c; /* colour-ok: dark orange in every theme, Josh's pick */
    position: fixed;
    inset: 0;
    z-index: 20;
    pointer-events: none;
    animation: lock-fade 4.5s ease-out forwards;
  }
  .lock-ring {
    position: absolute;
    inset: 0;
    border: 5px solid var(--lock-colour);
    border-radius: 22px;
    box-shadow:
      inset 0 0 6px 1px var(--lock-colour),
      inset 0 0 24px 2px var(--lock-colour);
  }
  .lock-pill {
    position: absolute;
    top: 50%;
    left: 0;
    right: 0;
    margin: 0 auto;
    width: fit-content;
    transform: translateY(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    max-width: calc(100vw - 48px);
    padding: 14px 26px;
    border-radius: 999px;
    border: 2px solid var(--lock-colour);
    background: var(--accent);
    color: var(--accent-ink);
    box-shadow: 0 4px 24px var(--overlay);
    text-align: center;
  }
  .lock-title {
    font-size: 17px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .lock-sub {
    font-size: 13px;
    opacity: 0.85;
  }
  @keyframes lock-fade {
    0% { opacity: 0; }
    4% { opacity: 1; }
    85% { opacity: 1; }
    100% { opacity: 0; }
  }
  /* A grid rather than a scrolling strip, so every round (the picture round above all) stays in view. */
  .round-tabs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
    gap: 6px;
  }
  .round-tabs button {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding: 4px 8px;
    font-size: 14px;
    line-height: 1.2;
    text-align: left;
  }
  .round-tabs .tab-no {
    font-size: 12px;
    opacity: 0.7;
  }
  .round-tabs .tab-name {
    flex: 1;
    min-width: 0;
    /* Long names wrap to two lines before they're cut short. */
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .round-tabs button.picture:not(.active) {
    border-color: var(--accent);
  }
  .round-tabs button.fresh {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent);
    animation: fresh-pulse 1.4s ease-in-out infinite;
  }
  @keyframes fresh-pulse {
    50% { box-shadow: 0 0 0 4px var(--accent); }
  }
  @media (prefers-reduced-motion: reduce) {
    .round-tabs button.fresh { animation: none; }
  }
  /* Fixed, so it never shifts the answer boxes under a finger mid-answer. */
  .fresh-round {
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: calc(12px + env(safe-area-inset-bottom));
    z-index: 20;
    box-shadow: 0 4px 16px color-mix(in srgb, var(--accent) 40%, transparent);
    background: var(--accent);
    color: var(--accent-ink);
    border-color: transparent;
    font-weight: 600;
  }
  .round-tabs button.active {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: transparent;
  }
  .round-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }
  .locked-badge {
    flex-shrink: 0;
    font-size: 13px;
    color: var(--muted);
    white-space: nowrap;
  }
  .answer {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .answer-head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }
  .wine-boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .wine-box { display: flex; flex-direction: column; gap: 2px; font-size: 13px; font-weight: 600; color: var(--muted); min-width: 0; }
  .wine-box:last-child { grid-column: 1 / -1; }
  .answer input {
    font-size: 17px;
    padding: 10px 12px;
  }
  .answer input:disabled {
    opacity: 0.75;
  }
  /* Bold, so the team name stands out from the round title below it. */
  .team-name {
    font-family: var(--team-name-font, var(--font-display));
    font-weight: var(--team-name-weight, bold);
  }
  .tiebreak { border: 2px solid var(--accent-line-strong); gap: 10px; }
  .tb-title { font-weight: 700; font-size: 18px; }
  .tb-q { margin: 0; font-family: var(--qtext-font, inherit); font-size: 20px; line-height: 1.3; }
  .tb-form { display: flex; gap: 8px; }
  .tb-form input { flex: 1; min-width: 0; font-size: 20px; }
  .tb-result { font-size: 18px; }
  .final {
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .final .place {
    font-family: var(--font-figures, var(--font-display));
    font-size: 40px;
    font-weight: var(--figures-weight, var(--display-weight, 800));
    font-variant-numeric: var(--display-numerals, normal);
  }
  .trophy {
    font-size: 22px;
    font-weight: 700;
    color: var(--highlight);
  }
  .score {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: 14px;
  }
  .score .total {
    font-size: 18px;
    white-space: nowrap;
  }
  .result {
    margin-left: auto;
    padding: 2px 10px;
    border-radius: 999px;
    font-weight: 700;
    color: var(--on-solid);
  }
  .result.right {
    background: var(--good-solid);
  }
  .result.part {
    background: var(--warn-solid);
  }
  .result.wrong {
    background: var(--bad-solid);
  }
  .dock {
    align-self: flex-start;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--bad-solid);
    color: var(--on-solid);
    font-size: 13px;
    font-weight: 600;
  }
  .pending {
    margin-left: auto;
    display: inline-flex;
  }
  .my-emoji { min-height: 0; padding: 0 6px 0 0; margin: 0; border: none; background: none; font-size: 1em; line-height: 1; vertical-align: baseline; }
  .chip-emoji { margin-right: 6px; }
  .sound { min-height: 0; padding: 2px 6px; font-size: 16px; line-height: 1; background: none; border: none; }
  /* Switching rounds (View Transitions): the round slides out one way and the next slides in. */
  .round-body { view-transition-name: round-body; }
  :global(::view-transition-old(round-body)) { animation: 220ms cubic-bezier(0.4, 0, 1, 1) both vt-out; }
  :global(::view-transition-new(round-body)) { animation: 320ms cubic-bezier(0, 0, 0.2, 1) both vt-in; }
  :global(:root[data-round-dir="prev"]::view-transition-old(round-body)) { animation-name: vt-out-prev; }
  :global(:root[data-round-dir="prev"]::view-transition-new(round-body)) { animation-name: vt-in-prev; }
  :global(::view-transition-group(root)) { animation-duration: 250ms; }
  @keyframes -global-vt-out { to { opacity: 0; transform: translateX(-18%); } }
  @keyframes -global-vt-in { from { opacity: 0; transform: translateX(18%); } }
  @keyframes -global-vt-out-prev { to { opacity: 0; transform: translateX(18%); } }
  @keyframes -global-vt-in-prev { from { opacity: 0; transform: translateX(-18%); } }
  /* A newly revealed mark springs in. */
  .result.pop { animation: mark-pop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
  @keyframes mark-pop {
    0% { transform: scale(0.2) rotate(-12deg); opacity: 0; }
    60% { transform: scale(1.18) rotate(3deg); opacity: 1; }
    100% { transform: none; }
  }
  .score-num { display: inline-block; font-variant-numeric: tabular-nums; }
  .score-num.bump { animation: score-bump 0.7s ease-out; }
  @keyframes score-bump {
    0% { transform: scale(1); }
    30% { transform: scale(1.35); color: var(--good); }
    100% { transform: scale(1); }
  }
  .final .place:not(.settled) { opacity: 0.7; }
  .final .place.settled { animation: place-land 0.5s cubic-bezier(0.34, 1.56, 0.64, 1); }
  @keyframes place-land { from { transform: scale(1.25); } to { transform: none; } }
  .lobby-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
  .lobby-count { display: inline-block; font-size: 14px; color: var(--muted); }
  .lobby-teams { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .lobby-teams li {
    padding: 6px 12px;
    border-radius: 999px;
    background: var(--card);
    border: 1px solid var(--line);
    font-size: 15px;
    overflow-wrap: anywhere;
    transition: opacity 0.4s;
  }
  .lobby-teams li.me { border-color: var(--accent); background: var(--accent-soft); font-weight: 600; }
  .lobby-teams li.offline { opacity: 0.45; }
  .lobby-teams .you { margin-left: 6px; font-size: 12px; font-weight: 400; color: var(--muted); }
  @media (prefers-reduced-motion: reduce) {
    .result.pop, .score-num.bump, .final .place.settled { animation: none; }
  }
  .thumb {
    width: 64px;
    height: 48px;
    border-radius: 6px;
    object-fit: cover;
    display: block;
    background: var(--line-soft);
  }
  .thumb.empty {
    display: inline-grid;
    place-items: center;
    font-size: 12px;
    color: var(--faint);
  }
  .thumb-btn {
    min-height: 0;
    padding: 0;
    border: none;
    background: none;
  }
  .zoom {
    position: fixed;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    border: none;
    border-radius: 0;
    background: var(--overlay);
    color: var(--overlay-ink);
  }
  .zoom img {
    width: min(90vw, 480px);
    border-radius: 8px;
  }
  .away-note {
    font-size: 13px;
  }
  .qtext { margin: 0; font-family: var(--qtext-font, inherit); font-size: var(--qtext-size, 15px); line-height: 1.35; color: var(--ink-2); }
</style>
