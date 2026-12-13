<script lang="ts">
  import { onDestroy } from "svelte";
  import { LIMITS, type AdminMessage, type TeamSummary } from "../../shared/protocol";

  let { teams, send }: { teams: TeamSummary[]; send: (m: AdminMessage) => void } = $props();

  let editingId = $state<string | null>(null);
  let draft = $state("");
  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 15_000);
  onDestroy(() => clearInterval(tick));

  function startRename(t: TeamSummary) {
    editingId = t.id;
    draft = t.name;
  }

  function saveRename(e: SubmitEvent, t: TeamSummary) {
    e.preventDefault();
    if (draft.trim() && draft.trim() !== t.name) send({ type: "team.rename", teamId: t.id, name: draft });
    editingId = null;
  }

  function remove(t: TeamSummary) {
    if (confirm(`Remove ${t.name}? Their answers and any docked points are deleted, and their phone is disconnected.`)) {
      send({ type: "team.remove", teamId: t.id });
    }
  }

  // Refresh the clock whenever the team list changes, so a fresh code reads "15 min".
  $effect.pre(() => {
    void teams;
    now = Date.now();
  });
  const minutesLeft = (expiresAt: number) => Math.max(1, Math.round((expiresAt - now) / 60_000));
</script>

<section class="stack">
  {#if teams.length === 0}
    <p class="muted">No teams yet. Put the TV screen up so teams can scan the QR code.</p>
  {/if}
  {#each teams as t (t.id)}
    <div class="team card">
      <div class="row" style="gap: 8px; flex: 1; min-width: 200px">
        <span class="status-dot" class:on={t.connected} title={t.connected ? "Connected" : "Offline"}></span>
        {#if editingId === t.id}
          <form class="row" style="flex: 1" onsubmit={(e) => saveRename(e, t)}>
            <input type="text" aria-label="New team name" bind:value={draft} maxlength={LIMITS.teamName} style="flex: 1; min-height: 40px" />
            <button class="primary" type="submit">Save</button>
            <button type="button" onclick={() => (editingId = null)}>Cancel</button>
          </form>
        {:else}
          <b>{t.name}</b>
          {#if !t.connected}<span class="muted" style="font-size: 13px">offline</span>{/if}
        {/if}
      </div>
      {#if editingId !== t.id}
        <div class="row" style="gap: 8px">
          <button onclick={() => startRename(t)}>Rename</button>
          <button onclick={() => send({ type: "team.rejoinCode", teamId: t.id })}>
            {t.rejoin ? "New rejoin code" : "Rejoin code"}
          </button>
          <button class="danger" onclick={() => remove(t)}>Remove</button>
        </div>
      {/if}
      {#if t.rejoin}
        <div class="rejoin">
          Rejoin code <b>{t.rejoin.code.slice(0, 3)} {t.rejoin.code.slice(3)}</b>
          <span class="muted">· expires in {minutesLeft(t.rejoin.expiresAt)} min · on the new phone: scan the QR code, tap
            "Got a rejoin code?" and enter it. The old phone is disconnected.</span>
        </div>
      {/if}
    </div>
  {/each}
</section>

<style>
  .team { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 12px 16px; }
  .rejoin { flex-basis: 100%; padding: 10px 12px; background: var(--accent-soft); border: 1px solid var(--accent-line); border-radius: 8px; color: var(--accent-deep); }
  .rejoin b { font-size: 22px; letter-spacing: 0.08em; margin: 0 6px; }
  .danger { color: var(--bad); }
</style>
