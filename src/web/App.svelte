<script lang="ts">
  import { normaliseQuizCode } from "../shared/protocol";
  import { route } from "./lib/router.svelte";
  import Admin from "./pages/Admin.svelte";
  import AdminQuiz from "./pages/AdminQuiz.svelte";
  import Home from "./pages/Home.svelte";
  import Join from "./pages/Join.svelte";
  import MascotPreview from "./pages/MascotPreview.svelte";
  import Team from "./pages/Team.svelte";
  import Tv from "./pages/Tv.svelte";

  type Match = { page: "home" | "tv" | "join" | "team" | "admin" | "adminQuiz" | "mascot" | "notFound"; code?: string };

  function match(path: string): Match {
    const parts = path.split("/").filter(Boolean);
    const code = parts[1] ? normaliseQuizCode(decodeURIComponent(parts[1])) : undefined;
    if (parts.length === 0) return { page: "home" };
    if (parts[0] === "tv" && parts.length <= 2) return { page: "tv", code };
    if (parts[0] === "join" && code && parts.length === 2) return { page: "join", code };
    if (parts[0] === "team" && code && parts.length === 2) return { page: "team", code };
    if (parts[0] === "admin" && parts.length === 1) return { page: "admin" };
    if (parts[0] === "mascot" && parts.length === 1) return { page: "mascot" };
    if (parts[0] === "admin" && code && parts.length === 2) return { page: "adminQuiz", code };
    return { page: "notFound" };
  }

  const m = $derived(match(route.path));
</script>

{#key `${m.page}:${m.code ?? ""}`}
  {#if m.page === "home"}
    <Home />
  {:else if m.page === "tv"}
    <Tv code={m.code} />
  {:else if m.page === "join" && m.code}
    <Join code={m.code} />
  {:else if m.page === "team" && m.code}
    <Team code={m.code} />
  {:else if m.page === "admin"}
    <Admin />
  {:else if m.page === "adminQuiz" && m.code}
    <AdminQuiz code={m.code} />
  {:else if m.page === "mascot"}
    <MascotPreview />
  {:else}
    <main class="page">
      <h1>Page not found</h1>
      <a href="/">Go to the start</a>
    </main>
  {/if}
{/key}
