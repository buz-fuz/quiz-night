<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { api, ApiError } from "../lib/api";
  import { navigate } from "../lib/router.svelte";
  import { joinKey, joinRequest, pendingEmoji, takeFromHash, teamCredential, type JoinRequestCredential } from "../lib/storage";
  import EmojiPicker from "../components/EmojiPicker.svelte";
  import { useQuizTheme } from "../lib/theme.svelte";
  import type { ThemeId } from "../../shared/themes";

  const { code }: { code: string } = $props();

  let title = $state<string | null>(null);
  let theme = $state<ThemeId | undefined>(undefined);
  useQuizTheme(untrack(() => code), () => theme); // page remounts if the code changes
  let loadError = $state("");
  let name = $state("");
  let error = $state("");
  let busy = $state(false);
  let mode = $state<"name" | "rejoin">("name");
  let rejoinCode = $state("");
  /** The team's emoji, if they pick one here (sent once the phone connects). Otherwise the quiz gives them a spare one. */
  let emoji = $state(pendingEmoji.get(untrack(() => code)) ?? "");
  let pickingEmoji = $state(false);
  $effect(() => pendingEmoji.set(code, emoji || null));

  // Scanning the TV's QR code brings the quiz's join key in the fragment. Keep it for this tab only,
  // and take it out of the address bar so a shared link doesn't carry it.
  const initialCode = untrack(() => code);
  const fromQr = takeFromHash("k");
  if (fromQr) joinKey.set(initialCode, fromQr);
  let key = $state(fromQr ?? joinKey.get(initialCode));

  /** Typed the code instead of scanning: waiting for the quiz master to let the team in. */
  // Scanning the QR code after asking replaces the request: the team can go straight in.
  if (fromQr) joinRequest.set(initialCode, null);
  let waiting = $state<JoinRequestCredential | null>(joinRequest.get(initialCode));
  let declined = $state(false);
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(pollTimer));

  async function poll() {
    const w = waiting;
    if (!w) return;
    try {
      const r = await api<{ status: string; team?: { id: string; name: string }; token?: string }>(
        `/api/quizzes/${code}/requests/${encodeURIComponent(w.id)}`,
        { token: w.secret },
      );
      if (waiting !== w) return;
      if (r.status === "approved" && r.team && r.token) {
        joinRequest.set(code, null);
        teamCredential.set(code, { teamId: r.team.id, name: r.team.name, token: r.token });
        navigate(`/team/${code}`, true);
        return;
      }
      if (r.status === "declined") {
        joinRequest.set(code, null);
        waiting = null;
        declined = true;
        return;
      }
    } catch {
      // No signal for a moment: keep trying.
    }
    pollTimer = setTimeout(poll, 3000);
  }

  function cancelRequest() {
    clearTimeout(pollTimer);
    joinRequest.set(code, null);
    waiting = null;
  }

  $effect(() => {
    if (teamCredential.get(code)) {
      navigate(`/team/${code}`, true);
      return;
    }
    if (untrack(() => waiting)) void poll();
    api<{ quiz: { title: string; theme: ThemeId } }>(`/api/quizzes/${code}`)
      .then((r) => {
        title = r.quiz.title;
        theme = r.quiz.theme;
      })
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
    declined = false;
    try {
      if (key) {
        try {
          const r = await api<{ team: { id: string; name: string }; token: string }>(`/api/quizzes/${code}/teams`, {
            method: "POST",
            body: JSON.stringify({ name, key }),
          });
          teamCredential.set(code, { teamId: r.team.id, name: r.team.name, token: r.token });
          navigate(`/team/${code}`, true);
          return;
        } catch (err) {
          // A QR code from before the quiz master made a new one: fall back to asking.
          if ((err as ApiError).code !== "bad_key") throw err;
          joinKey.set(code, null);
          key = null;
        }
      }
      const r = await api<{ request: { id: string; name: string }; secret: string }>(`/api/quizzes/${code}/requests`, {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      waiting = { id: r.request.id, secret: r.secret, name: r.request.name };
      joinRequest.set(code, waiting);
      pollTimer = setTimeout(poll, 3000);
    } catch (err) {
      error = (err as ApiError).message;
    } finally {
      busy = false;
    }
  }
</script>

<main class="page">
  <div class="stack" style="gap: 4px">
    <h1>Joshy’s New Year’s Quiz 2026</h1>
    <p class="muted">{title ?? ""}{title ? " · " : ""}Quiz code {code}</p>
  </div>

  {#if loadError}
    <div class="card stack">
      <p class="error" role="alert">{loadError}</p>
      <a href="/">Enter a different code</a>
    </div>
  {:else if waiting}
    <div class="card stack" data-testid="join-waiting">
      <h2 style="margin: 0">Waiting to be let in</h2>
      <p style="margin: 0">
        <b>{waiting.name}</b> has asked to join. The quiz master will let you in shortly; keep this page open.
      </p>
      <p class="muted" style="margin: 0">Quicker: scan the QR code on the TV instead.</p>
      <button type="button" onclick={cancelRequest}>Cancel and start again</button>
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
      <div class="name-row">
        <button
          type="button"
          class="emoji-btn"
          onclick={() => (pickingEmoji = !pickingEmoji)}
          aria-expanded={pickingEmoji}
          class:empty={!emoji}
          aria-label={emoji ? `Team emoji ${emoji}. Tap to change` : "Pick a team emoji"}
          data-testid="emoji-button">{emoji || "＋"}</button
        >
        <input id="team" type="text" bind:value={name} maxlength="30" autocomplete="off" placeholder="e.g. Quizteama Aguilera" />
      </div>
      {#if pickingEmoji}
        <EmojiPicker selected={emoji} onpick={(e) => ((emoji = e), (pickingEmoji = false))} />
      {:else}
        <span class="muted" style="font-size: 13px; margin-top: -6px">{emoji ? "Tap the emoji to change it." : "Tap ＋ to pick a team emoji, or we'll give you one."}</span>
      {/if}
      {#if declined}<p class="error" role="alert">The quiz master didn't let that team in. Have a word with them.</p>{/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="primary" type="submit" disabled={busy || title === null}>
        {busy ? "Joining…" : key ? "Join quiz" : "Ask to join"}
      </button>
      {#if !key}
        <p class="muted" style="margin: 0">You typed the code, so the quiz master lets you in. Scanning the QR code on the
          TV gets you straight in.</p>
      {/if}
    </form>
    <p class="card" style="background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-deep); margin: 0">
      One phone per team. This phone becomes your team's answer sheet. If it runs out of battery, ask the quiz master for a
      rejoin code and use it on another phone.
    </p>
    <button type="button" onclick={() => ((mode = "rejoin"), (error = ""))}>Got a rejoin code?</button>
  {/if}
</main>

<style>
  .name-row { display: flex; gap: 8px; align-items: stretch; }
  .name-row input { flex: 1; min-width: 0; }
  .emoji-btn.empty { font-size: 22px; color: var(--muted); border-style: dashed; }
  .emoji-btn { flex: none; width: 52px; min-height: 0; padding: 0; font-size: 28px; line-height: 1; }
</style>
