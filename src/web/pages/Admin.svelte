<script lang="ts">
  import { api, ApiError } from "../lib/api";
  import { adminDevice, adminToken } from "../lib/storage";
  import SchemeToggle from "../components/SchemeToggle.svelte";
  import { useAdminScheme } from "../lib/scheme.svelte";
  import { navigate } from "../lib/router.svelte";

  useAdminScheme();

  interface Quiz { code: string; title: string; createdAt: number }

  let token = $state(adminToken.get());
  let pin = $state("");
  let loginError = $state("");
  let quizzes = $state<Quiz[] | null>(null);
  let newTitle = $state("");
  let createError = $state("");
  let busy = $state(false);

  async function load() {
    try {
      quizzes = (await api<{ quizzes: Quiz[] }>("/api/quizzes", { token })).quizzes;
    } catch (e) {
      if ((e as ApiError).status === 401) logout();
      else loginError = (e as ApiError).message;
    }
  }

  $effect(() => {
    if (token) load();
  });

  async function login(e: SubmitEvent) {
    e.preventDefault();
    loginError = "";
    busy = true;
    try {
      const r = await api<{ token: string; device?: string }>("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ pin, device: adminDevice.get() ?? undefined }),
      });
      adminToken.set(r.token);
      if (r.device) adminDevice.set(r.device);
      token = r.token;
      pin = "";
    } catch (err) {
      loginError = (err as ApiError).message;
    } finally {
      busy = false;
    }
  }

  function logout() {
    adminToken.set(null);
    token = null;
    quizzes = null;
  }

  let duplicating = $state<string | null>(null);
  let listError = $state("");

  /** A copy of the quiz's questions, pictures and settings, with no teams or scores, e.g. for a test run. */
  async function duplicateQuiz(q: Quiz) {
    listError = "";
    duplicating = q.code;
    try {
      const r = await api<{ quiz: Quiz }>(`/api/quizzes/${q.code}/duplicate`, { method: "POST", token, body: "{}" });
      navigate(`/admin/${r.quiz.code}`);
    } catch (err) {
      listError = (err as ApiError).message;
    } finally {
      duplicating = null;
    }
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    createError = "";
    busy = true;
    try {
      await api("/api/quizzes", { method: "POST", token, body: JSON.stringify({ title: newTitle }) });
      newTitle = "";
      await load();
    } catch (err) {
      createError = (err as ApiError).message;
    } finally {
      busy = false;
    }
  }
</script>

<main class="page" style="max-width: 760px">
  <h1>Quiz master</h1>

  {#if !token}
    <form class="card stack" onsubmit={login}>
      <label for="pin">PIN</label>
      <input id="pin" type="password" bind:value={pin} autocomplete="current-password" inputmode="numeric" />
      {#if loginError}<p class="error" role="alert">{loginError}</p>{/if}
      <button class="primary" type="submit" disabled={busy}>Log in</button>
    </form>
  {:else}
    <form class="card stack" onsubmit={create}>
      <label for="title">New quiz</label>
      <div class="row">
        <input id="title" type="text" bind:value={newTitle} maxlength="80" placeholder="e.g. Christmas Quiz 2026" style="flex: 1; min-width: 200px" />
        <button class="primary" type="submit" disabled={busy}>Create</button>
      </div>
      {#if createError}<p class="error" role="alert">{createError}</p>{/if}
    </form>

    <section class="stack">
      <h2 style="font-size: 18px">Quizzes</h2>
      {#if listError}<p class="error" role="alert">{listError}</p>{/if}
      {#if quizzes === null}
        <p class="muted">Loading…</p>
      {:else if quizzes.length === 0}
        <p class="muted">No quizzes yet.</p>
      {:else}
        {#each quizzes as q (q.code)}
          <div class="card row" style="justify-content: space-between; padding: 14px 16px">
            <div>
              <b>{q.title}</b>
              <div class="muted" style="font-size: 14px">
                Code {q.code} · created {new Date(q.createdAt).toLocaleDateString("en-GB")}
              </div>
            </div>
            <div class="row">
              <a href={`/tv/${q.code}`} target="_blank" rel="noopener">Open TV</a>
              <button class="link" disabled={duplicating !== null} onclick={() => duplicateQuiz(q)}
                title="Makes a new quiz with the same questions, pictures and settings, and no teams or scores. Use it for a test run.">
                {duplicating === q.code ? "Copying…" : "Duplicate"}
              </button>
              <a href={`/admin/${q.code}`}>Manage</a>
            </div>
          </div>
        {/each}
      {/if}
    </section>

  {/if}

  <footer class="foot row">
    {#if token}<button class="logout" onclick={logout}>Log out</button>{/if}
    <span class="spacer"></span>
    <SchemeToggle />
  </footer>
</main>

<style>
  .foot { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); }
  .spacer { flex: 1; }
  .link { min-height: 0; padding: 0; border: 0; background: none; color: var(--link); font: inherit; text-decoration: underline; cursor: pointer; }
  .link:disabled { opacity: 0.6; cursor: default; }
  .logout { min-height: 36px; font-size: 14px; padding: 0 14px; }
</style>
