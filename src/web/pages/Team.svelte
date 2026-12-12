<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { StateSync } from "../../shared/protocol";
  import { navigate } from "../lib/router.svelte";
  import { QuizSocket } from "../lib/socket.svelte";
  import { teamCredential } from "../lib/storage";

  const props: { code: string } = $props();
  // The page is remounted when the code changes (see App.svelte), so read it once.
  const code = untrack(() => props.code);

  const cred = teamCredential.get(code);
  let sync = $state<StateSync | null>(null);
  let socket = $state<QuizSocket | null>(null);

  if (!cred) {
    navigate(`/join/${code}`, true);
  } else {
    socket = new QuizSocket(code, "team", cred.token, (msg) => {
      if (msg.type !== "state.sync") return;
      sync = msg;
      // Keep the stored name in step if the quiz master renames the team.
      if (msg.you && msg.you.name !== cred.name) teamCredential.set(code, { ...cred, name: msg.you.name });
    });
  }
  onDestroy(() => socket?.close());

  function rejoin() {
    teamCredential.set(code, null);
    navigate(`/join/${code}`, true);
  }
</script>

<main class="page">
  <div class="row" style="justify-content: space-between">
    <h1 style="font-size: 22px">{sync?.you?.name ?? cred?.name ?? ""}</h1>
    {#if socket}
      <span class="muted row" style="gap: 6px; font-size: 14px">
        <span class="status-dot" class:on={socket.status === "open"}></span>
        {socket.status === "open" ? "Connected" : socket.status === "rejected" ? "Not registered" : "Reconnecting…"}
      </span>
    {/if}
  </div>

  {#if socket?.status === "rejected"}
    <div class="card stack">
      <p class="error" role="alert">This phone is no longer registered for quiz {code}.</p>
      <button class="primary" onclick={rejoin}>Join again</button>
    </div>
  {:else if sync}
    <div class="card stack">
      <p>You're in as <b>{sync.you?.name}</b> for <b>{sync.quiz.title}</b>.</p>
      <p class="muted">Waiting for the quiz master to open the first round. Keep this page open; it reconnects on its own if your phone locks.</p>
    </div>
  {:else}
    <p class="muted">Connecting…</p>
  {/if}
</main>
