<script lang="ts">
  import { onDestroy } from "svelte";
  import type { StateSync } from "../../shared/protocol";
  import { api, ApiError } from "../lib/api";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";
  import { adminToken } from "../lib/storage";

  const { code }: { code: string } = $props();

  const token = adminToken.get();
  let sync = $state<StateSync | null>(null);
  let socket = $state<QuizSocket | null>(null);

  if (!token) {
    navigate("/admin", true);
  } else {
    // Check the login is still valid before opening the socket.
    api("/api/quizzes", { token })
      .then(() => {
        socket = new QuizSocket(code, "admin", token, (msg) => {
          if (msg.type === "state.sync") sync = msg;
        });
      })
      .catch((e: ApiError) => {
        if (e.status === 401) {
          adminToken.set(null);
          navigate("/admin", true);
        }
      });
  }
  onDestroy(() => socket?.close());
</script>

<main class="page" style="max-width: 960px">
  <div class="row" style="justify-content: space-between">
    <div class="stack" style="gap: 4px">
      <h1>{sync?.quiz.title ?? "Quiz"}</h1>
      <p class="muted">Code {code} · Phase: {sync?.quiz.phase ?? "…"}</p>
    </div>
    <span class="muted row" style="gap: 6px; font-size: 14px">
      <span class="status-dot" class:on={socket?.status === "open"}></span>
      {socket?.status === "open" ? "Live" : "Connecting…"}
    </span>
  </div>

  <div class="row">
    <a href={`/tv/${code}`} target="_blank" rel="noopener">Open TV screen</a>
    <span class="muted">Join link: {location.origin}/join/{code}</span>
    <a href="/admin">All quizzes</a>
  </div>

  <section class="card stack">
    <h2 style="font-size: 18px">Teams ({sync?.teams.length ?? 0})</h2>
    {#if sync && sync.teams.length === 0}
      <p class="muted">No teams yet. Put the TV screen up so teams can scan the QR code.</p>
    {/if}
    {#each sync?.teams ?? [] as t (t.id)}
      <div class="row" style="gap: 8px">
        <span class="status-dot" class:on={t.connected}></span>
        {t.name}
        {#if !t.connected}<span class="muted" style="font-size: 13px">offline</span>{/if}
      </div>
    {/each}
  </section>

  <p class="muted">Quiz setup, rounds, live answers and marking are built in the next milestones.</p>
</main>
