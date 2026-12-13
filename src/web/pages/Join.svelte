<script lang="ts">
  import { api, ApiError } from "../lib/api";
  import { navigate } from "../lib/router.svelte";
  import { teamCredential } from "../lib/storage";

  const { code }: { code: string } = $props();

  let title = $state<string | null>(null);
  let loadError = $state("");
  let name = $state("");
  let error = $state("");
  let busy = $state(false);
  let mode = $state<"name" | "rejoin">("name");
  let rejoinCode = $state("");

  $effect(() => {
    if (teamCredential.get(code)) {
      navigate(`/team/${code}`, true);
      return;
    }
    api<{ quiz: { title: string } }>(`/api/quizzes/${code}`)
      .then((r) => (title = r.quiz.title))
      .catch((e: ApiError) => (loadError = e.status === 404 ? `There's no quiz with the code ${code}.` : e.message));
  });

  async function rejoin(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    busy = true;
    try {
      const r = await api<{ team: { id: string; name: string }; token: string }>(`/api/quizzes/${code}/rejoin`, {
        method: "POST",
        body: JSON.stringify({ rejoinCode }),
      });
      teamCredential.set(code, { teamId: r.team.id, name: r.team.name, token: r.token });
      navigate(`/team/${code}`, true);
    } catch (err) {
      error = (err as ApiError).message;
    } finally {
      busy = false;
    }
  }

  async function join(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    if (!name.trim()) {
      error = "Enter a team name.";
      return;
    }
    busy = true;
    try {
      const r = await api<{ team: { id: string; name: string }; token: string }>(`/api/quizzes/${code}/teams`, {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      teamCredential.set(code, { teamId: r.team.id, name: r.team.name, token: r.token });
      navigate(`/team/${code}`, true);
    } catch (err) {
      error = (err as ApiError).message;
    } finally {
      busy = false;
    }
  }
</script>

<main class="page">
  <div class="stack" style="gap: 4px">
    <h1>Quiz Night</h1>
    <p class="muted">{title ?? ""}{title ? " · " : ""}Quiz code {code}</p>
  </div>

  {#if loadError}
    <div class="card stack">
      <p class="error" role="alert">{loadError}</p>
      <a href="/">Enter a different code</a>
    </div>
  {:else if mode === "rejoin"}
    <form class="card stack" onsubmit={rejoin}>
      <label for="rejoin">Rejoin code from the quiz master</label>
      <input id="rejoin" type="text" inputmode="numeric" autocomplete="one-time-code" bind:value={rejoinCode} maxlength="7" placeholder="123 456" />
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="primary" type="submit" disabled={busy}>{busy ? "Checking…" : "Rejoin my team"}</button>
      <button type="button" onclick={() => ((mode = "name"), (error = ""))}>Back to joining as a new team</button>
    </form>
  {:else}
    <form class="card stack" onsubmit={join}>
      <label for="team">Team name</label>
      <input id="team" type="text" bind:value={name} maxlength="30" autocomplete="off" placeholder="e.g. Quizteama Aguilera" />
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="primary" type="submit" disabled={busy || title === null}>{busy ? "Joining…" : "Join quiz"}</button>
    </form>
    <p class="card" style="background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-deep); margin: 0">
      One phone per team. This phone becomes your team's answer sheet. If it runs out of battery, ask the quiz master for a
      rejoin code and use it on another phone.
    </p>
    <button type="button" onclick={() => ((mode = "rejoin"), (error = ""))}>Got a rejoin code?</button>
  {/if}
</main>
