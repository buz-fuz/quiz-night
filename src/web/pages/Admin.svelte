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

  let backingUp = $state<string | null>(null);

  /** Saves the whole quiz (setup, pictures and the night so far) as one file on this device. */
  async function backupQuiz(q: Quiz) {
    listError = "";
    backingUp = q.code;
    try {
      const res = await fetch(`/api/quizzes/${q.code}/backup`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) throw new Error("Your login has expired. Log in again.");
      if (!res.ok) throw new Error(`Backup failed (${res.status})`);
      const blob = await res.blob();
      const slug = q.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "quiz";
      const day = new Date().toLocaleDateString("en-CA");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug}-${q.code}-backup-${day}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      listError = err instanceof Error ? err.message : "Backup failed";
    } finally {
      backingUp = null;
    }
  }

  interface BackupPicture {
    round: number;
    question: number;
    slot: "question" | "answer";
    variants: { variant: "tv" | "thumb"; mime: string; width: number; height: number; data: string }[];
  }

  let restoring = $state("");
  let restoreError = $state("");
  let restoreInput = $state<HTMLInputElement | null>(null);

  function decode(data: string, mime: string): Blob {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  /** Restores a backup file as a new quiz: the setup first, then each picture through the usual upload. */
  async function restore(file: File) {
    restoreError = "";
    restoring = "Reading the file…";
    let code: string | null = null;
    try {
      let backup: { format?: unknown; pictures?: unknown } & Record<string, unknown>;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        throw new Error("That isn't a quiz backup file");
      }
      if (backup?.format !== "quiz-night-backup") throw new Error("That isn't a quiz backup file");
      const pictures = (Array.isArray(backup.pictures) ? backup.pictures : []) as BackupPicture[];
      const { pictures: _p, results: _r, ...rest } = backup;
      restoring = "Making the quiz…";
      const r = await api<{ quiz: Quiz; questions: { round: number; question: number; id: number }[] }>("/api/quizzes/restore", {
        method: "POST",
        token,
        body: JSON.stringify(rest),
      });
      code = r.quiz.code;
      const ids = new Map(r.questions.map((x) => [`${x.round}:${x.question}`, x.id]));
      let done = 0;
      for (const p of pictures) {
        restoring = `Adding pictures (${++done} of ${pictures.length})…`;
        const id = ids.get(`${p?.round}:${p?.question}`);
        const tv = p?.variants?.find((v) => v.variant === "tv");
        const thumb = p?.variants?.find((v) => v.variant === "thumb");
        if (id === undefined || !tv || !thumb) throw new Error(`Picture ${done} in the file is damaged`);
        const f = new FormData();
        f.set("tv", decode(tv.data, tv.mime), "tv");
        f.set("tvWidth", String(tv.width));
        f.set("tvHeight", String(tv.height));
        f.set("thumb", decode(thumb.data, thumb.mime), "thumb");
        f.set("thumbWidth", String(thumb.width));
        f.set("thumbHeight", String(thumb.height));
        const kind = p.slot === "answer" ? "answer-image" : "image";
        await api(`/api/quizzes/${code}/questions/${id}/${kind}`, { method: "PUT", token, body: f });
      }
      navigate(`/admin/${code}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Restore failed";
      restoreError = code
        ? `${msg}. The restore stopped partway: quiz ${code} has the questions but not every picture.`
        : msg;
      if (code) await load();
    } finally {
      restoring = "";
      if (restoreInput) restoreInput.value = "";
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
      <div class="restore">
        {#if restoring}
          <span class="muted">{restoring}</span>
        {:else}
          <button type="button" class="link" onclick={() => restoreInput?.click()}
            title="Makes a new quiz from a backup file, with its questions, answers, pictures and settings. Teams and scores are not brought back.">
            Restore from a backup file
          </button>
        {/if}
        <input bind:this={restoreInput} type="file" accept=".json,application/json" hidden
          onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) restore(f); }} />
      </div>
      {#if restoreError}<p class="error" role="alert">{restoreError}</p>{/if}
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
              <button class="link" disabled={backingUp !== null} onclick={() => backupQuiz(q)}
                title="Saves the whole quiz to this device as one file: questions, answers, pictures, settings, and any teams and scores.">
                {backingUp === q.code ? "Saving…" : "Back up"}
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
  .restore { font-size: 14px; }
  .logout { min-height: 36px; font-size: 14px; padding: 0 14px; }
</style>
