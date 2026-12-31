<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { AdminMessage, StateSync } from "../../shared/protocol";
  import EditableText from "../components/EditableText.svelte";
  import NextBar from "../components/NextBar.svelte";
  import MarkPanel from "../components/MarkPanel.svelte";
  import RunPanel from "../components/RunPanel.svelte";
  import ScoresPanel from "../components/ScoresPanel.svelte";
  import SetupEditor from "../components/SetupEditor.svelte";
  import TeamsPanel from "../components/TeamsPanel.svelte";
  import ThemePicker from "../components/ThemePicker.svelte";
  import { api, ApiError } from "../lib/api";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";
  import { adminToken } from "../lib/storage";
  import SchemeToggle from "../components/SchemeToggle.svelte";
  import { useAdminScheme } from "../lib/scheme.svelte";
  import { stage } from "../lib/stage";

  useAdminScheme();

  const props: { code: string } = $props();
  // The page is remounted when the code changes (see App.svelte), so read it once.
  const code = untrack(() => props.code);

  const token = adminToken.get();
  let sync = $state<StateSync | null>(null);
  let socket = $state<QuizSocket | null>(null);
  let tab = $state<"setup" | "run" | "scores" | "teams">("setup");
  let notice = $state("");
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  /** Theme, quiz host, TV link and the TV diagram live in a pane that stays shut while the quiz runs. */
  let settingsOpen = $state(false);

  function showNotice(text: string) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice = ""), 6000);
  }

  if (!token) {
    navigate("/admin", true);
  } else {
    // Check the login is still valid before opening the socket.
    api("/api/quizzes", { token })
      .then(() => {
        socket = new QuizSocket(code, "admin", token, (msg) => {
          if (msg.type === "state.sync") {
            // Once the quiz is under way, start on the Run tab.
            if (!sync && msg.quiz.phase === "finished") tab = "scores";
            else if (!sync && (msg.current || msg.answersView)) tab = "run";
            sync = msg;
          } else if (msg.type === "error") showNotice(msg.message);
          else if (!sync) return;
          else if (msg.type === "teams.updated") sync.teams = msg.teams;
          else if (msg.type === "away.updated") {
            sync.away = msg.away;
            if (msg.absences) sync.absences = msg.absences;
          } else if (msg.type === "answer.updated") {
            const a = msg.answer;
            const list = sync.answers ?? (sync.answers = []);
            const i = list.findIndex((x) => x.teamId === a.teamId && x.questionId === a.questionId);
            if (i >= 0) list[i] = a;
            else list.push(a);
          }
        });
      })
      .catch((e: ApiError) => {
        if (e.status === 401) {
          adminToken.set(null);
          navigate("/admin", true);
        } else showNotice(e.message);
      });
  }
  // If the connection drops and won't come back, the login may have expired (the server refuses the
  // reconnect): check, and send the quiz master to the login page instead of "Connecting…" for ever.
  $effect(() => {
    if (!socket || socket.status === "open") return;
    const t = setInterval(() => {
      api("/api/quizzes", { token })
        .then(() => {})
        .catch((e: ApiError) => {
          if (e.status !== 401) return;
          adminToken.set(null);
          navigate("/admin", true);
        });
    }, 5000);
    return () => clearInterval(t);
  });
  onDestroy(() => {
    socket?.close();
    clearTimeout(noticeTimer);
  });

  function send(m: AdminMessage) {
    if (!socket?.send(m)) showNotice("Not connected, so that change wasn't saved. Reconnecting…");
  }
</script>

<main class="wrap">
  <header class="head">
    <div class="stack" style="gap: 2px; flex: 1 1 260px; min-width: 0">
      {#if sync}
        <div class="title">
          <EditableText label="Quiz title" value={sync.quiz.title} maxlength={80} onsave={(v) => send({ type: "quiz.update", title: v })} />
        </div>
      {:else}
        <h1>Quiz</h1>
      {/if}
      <p class="muted meta">Code <b>{code}</b> · <span data-testid="stage">{sync ? stage(sync) : "…"}</span> · <a href="/admin">All quizzes</a></p>
    </div>
    <div class="row controls">
      <span class="muted row" style="gap: 6px; font-size: 14px">
        <span class="status-dot" class:on={socket?.status === "open"}></span>
        {socket?.status === "open" ? "Live" : "Connecting…"}
      </span>
      {#if sync?.joining?.open}
        <button class:primary={sync.joining.showQr} onclick={() => send({ type: "tv.qr", show: !sync?.joining?.showQr })}
          title="Puts the join QR code on the TV over whatever is showing, for late teams and new phones">
          {sync.joining.showQr ? "Hide QR on TV" : "Show QR on TV"}
        </button>
      {/if}
      {#if sync?.explainer && !settingsOpen}
        <!-- The diagram is on the TV: keep a way to take it down without opening Settings. -->
        <button class="primary" data-testid="explainer-hide" onclick={() => send({ type: "tv.explainer", show: false })}>Hide how it works</button>
      {/if}
      <button class="gear" class:on={settingsOpen} aria-expanded={settingsOpen} aria-controls="quiz-settings" data-testid="settings-toggle"
        onclick={() => (settingsOpen = !settingsOpen)}>
        <span aria-hidden="true">⚙️</span> Settings
      </button>
    </div>
  </header>

  {#if settingsOpen}
    <section class="settings" id="quiz-settings" data-testid="settings-pane" aria-label="Quiz settings">
      <div class="settings-head">
        <h2>Settings</h2>
        <button class="link" onclick={() => (settingsOpen = false)}>Close</button>
      </div>
      <div class="group">
        <span class="label">Look of the TV and phones</span>
        {#if sync}<ThemePicker
            value={sync.quiz.theme}
            onchange={(theme) => send({ type: "quiz.theme", theme })}
            motion={sync.quiz.motion}
            onmotion={(motion) => send({ type: "quiz.motion", motion })}
            mascot={sync.quiz.mascot}
            onmascot={(on) => send({ type: "quiz.mascot", on })}
          />{/if}
      </div>
      <div class="group">
        <span class="label">TV screen</span>
        <div class="row">
          <a class="btn" href={sync?.tvKey ? `/tv/${code}#key=${encodeURIComponent(sync.tvKey)}` : `/tv/${code}`} target="_blank" rel="noopener"
            data-testid="open-tv" title="Opens the TV view. To use another screen, copy this link to it; keep the link private.">Open TV screen</a>
          {#if sync}
            <button class:primary={sync.explainer} data-testid="explainer-toggle" onclick={() => send({ type: "tv.explainer", show: !sync?.explainer })}
              title="Covers the TV with a diagram of how the quiz site works. Press again, or press Next, to go back to the quiz.">
              {sync.explainer ? "Hide how it works" : "How it works on TV"}
            </button>
          {/if}
        </div>
      </div>
    </section>
  {/if}

  {#if notice}<p class="notice" role="alert">{notice}</p>{/if}
  {#if sync?.joinRequests?.length && tab !== "teams"}
    <button class="waiting" onclick={() => (tab = "teams")}>
      {sync.joinRequests.length === 1 ? `${sync.joinRequests[0]!.name} is` : `${sync.joinRequests.length} teams are`} waiting to be let in · Teams tab
    </button>
  {/if}

  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === "setup"} class:on={tab === "setup"} onclick={() => (tab = "setup")}>
      Questions<span class="long">{" "}({sync?.setup?.rounds.length ?? 0} rounds)</span>
    </button>
    <button role="tab" aria-selected={tab === "run"} class:on={tab === "run"} onclick={() => (tab = "run")}>
      Run<span class="long">{" "}the quiz</span>{sync?.current?.status === "open" ? " ●" : ""}
    </button>
    <button role="tab" aria-selected={tab === "scores"} class:on={tab === "scores"} onclick={() => (tab = "scores")}>
      Scores
    </button>
    <button role="tab" aria-selected={tab === "teams"} class:on={tab === "teams"} onclick={() => (tab = "teams")}>
      Teams ({sync?.teams.length ?? 0}){sync?.joinRequests?.length ? ` · ${sync.joinRequests.length} waiting` : ""}
    </button>
  </div>

  {#if !sync}
    <p class="muted">Connecting…</p>
  {:else if tab === "setup"}
    <SetupEditor rounds={sync.setup?.rounds ?? []} tiebreak={sync.tiebreakSetup} {send} {code} token={token ?? ""} onerror={showNotice} />
  {:else if tab === "scores"}
    <ScoresPanel {sync} {send} token={token ?? ""} onerror={showNotice} />
  {:else if tab === "run" && sync.quiz.phase === "finished"}
    <NextBar {sync} {send} />
    <p class="muted">The quiz has finished. To change marks, use <b>Reopen marking</b> on the Scores tab.</p>
  {:else if tab === "run" && sync.quiz.phase === "answers" && sync.answersView}
    <NextBar {sync} {send} dock />
    <MarkPanel {sync} {send} />
  {:else if tab === "run"}
    <NextBar {sync} {send} />
    <RunPanel {sync} {send} />
  {:else}
    <TeamsPanel teams={sync.teams} joining={sync.joining} requests={sync.joinRequests ?? []} {send} />
  {/if}


  <footer class="page-foot">
    <SchemeToggle />
  </footer>
</main>

<style>
  .page-foot { display: flex; justify-content: flex-end; margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 16px 20px 48px; display: flex; flex-direction: column; gap: 14px; }
  .head { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; }
  .head h1 { font-size: 22px; margin: 0; }
  .meta { margin: 0; font-size: 14px; }
  .controls { gap: 8px; }
  .gear.on { border-color: var(--accent); color: var(--accent-deep); background: var(--accent-soft); }
  .settings { display: flex; flex-direction: column; gap: 14px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
  .settings-head { display: flex; align-items: center; justify-content: space-between; }
  .settings h2 { margin: 0; font-size: 18px; }
  .group { display: flex; flex-direction: column; gap: 6px; }
  .group .label { font-size: 13px; color: var(--muted); }
  .tabs button { white-space: nowrap; }
  .title :global(input) { font-size: 22px; font-weight: 700; border-color: transparent; background: transparent; padding-left: 0; }
  .title :global(input:hover), .title :global(input:focus) { border-color: var(--line); background: var(--card); padding-left: 10px; }
  .btn { display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border-radius: 8px; background: var(--accent); color: var(--accent-ink); text-decoration: none; font-weight: 600; }
  .waiting { align-self: flex-start; background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-deep); font-weight: 600; }
  .notice { padding: 10px 14px; border-radius: 8px; background: var(--bad-faint); border: 1px solid var(--bad-line); color: var(--bad); }
  .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--line); }
  .tabs button { border: none; border-bottom: 3px solid transparent; border-radius: 0; background: none; color: var(--muted); }
  .tabs button.on { border-bottom-color: var(--accent); color: var(--ink); font-weight: 600; }
  @media (max-width: 600px) {
    .wrap { padding: 12px 12px 40px; gap: 12px; }
    .tabs { gap: 0; }
    .tabs button { padding-left: 10px; padding-right: 10px; }
    .tabs .long { display: none; }
    .title :global(input) { font-size: 18px; }
    .head h1 { font-size: 18px; }
    .meta { font-size: 13px; }
  }
</style>
