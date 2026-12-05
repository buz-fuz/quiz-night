<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import QRCode from "qrcode";
  import { normaliseQuizCode, QUIZ_CODE_PATTERN, type StateSync } from "../../shared/protocol";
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
    });
    QRCode.toString(joinUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then((svg) => (qrSvg = svg));
  }
  onDestroy(() => socket?.close());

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
  <main class="tv">
    <header>
      <h1>Quiz Night</h1>
      <div class="sub">
        {sync?.quiz.title ?? ""} · Lobby
        <span class="status-dot" class:on={socket?.status === "open"} title={socket?.status}></span>
        <button class="fs" onclick={fullscreen}>Full screen</button>
      </div>
    </header>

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
  footer { font-size: 1.3rem; color: #d1d5db; border-top: 1px solid #374151; padding-top: 14px; }
</style>
