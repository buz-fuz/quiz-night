<script lang="ts">
  import { normaliseQuizCode, QUIZ_CODE_PATTERN } from "../../shared/protocol";
  import { navigate } from "../lib/router.svelte";

  let code = $state("");
  let error = $state("");

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const c = normaliseQuizCode(code);
    if (!QUIZ_CODE_PATTERN.test(c)) {
      error = "Quiz codes are 4 letters, as shown on the TV.";
      return;
    }
    navigate(`/join/${c}`);
  }
</script>

<main class="page">
  <h1>Joshy’s New Year’s Quiz 2026</h1>
  <form class="card stack" onsubmit={submit}>
    <label for="code">Quiz code</label>
    <input id="code" type="text" bind:value={code} autocomplete="off" autocapitalize="characters" maxlength="4" placeholder="ABCD" />
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="primary" type="submit">Join</button>
  </form>
  <p class="muted">Scan the QR code on the TV to go straight in. Can't scan? Type the code shown on the TV and the quiz master will let you in.</p>
  <p class="muted"><a href="/admin">Quiz master</a> · <a href="/tv">TV screen</a></p>
</main>
