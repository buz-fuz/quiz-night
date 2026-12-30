<script lang="ts">
  // A scenario round's scenario on a phone: a card above the answer boxes, and, once that card has
  // scrolled off the top (answering (c) on a small phone, or with the keyboard up), a slim bar pinned
  // to the top of the screen with the start of it. Tapping the bar opens the whole scenario there.
  import { onDestroy } from "svelte";

  const { scenario }: { scenario: string } = $props();

  let card = $state<HTMLElement>();
  /** The card is above the top of the screen. */
  let away = $state(false);
  let open = $state(false);
  /** How far the visible screen sits below the page's top edge (iOS with the keyboard up), so the bar stays in sight. */
  let offset = $state(0);
  const paras = $derived(scenario.split("\n\n"));

  function check() {
    if (!card) return;
    const r = card.getBoundingClientRect();
    const top = window.visualViewport?.offsetTop ?? 0;
    // Away once the card's last few lines have gone: the bar would only repeat what's still in view.
    away = r.bottom < top + 24;
    if (!away) open = false;
    offset = top;
    // Keep a focused answer box from scrolling in under the bar.
    document.documentElement.style.scrollPaddingTop = away ? "96px" : "";
  }

  $effect(() => {
    void card;
    check();
  });
  const vv = window.visualViewport;
  window.addEventListener("scroll", check, { passive: true });
  window.addEventListener("resize", check);
  vv?.addEventListener("scroll", check);
  vv?.addEventListener("resize", check);
  onDestroy(() => {
    document.documentElement.style.scrollPaddingTop = "";
    window.removeEventListener("scroll", check);
    window.removeEventListener("resize", check);
    vv?.removeEventListener("scroll", check);
    vv?.removeEventListener("resize", check);
  });
</script>

<div class="scenario card" bind:this={card} data-testid="phone-scenario">
  <span class="kicker">📜 Scenario</span>
  {#each paras as para, i (i)}<p>{para}</p>{/each}
</div>

{#if away}
  <button
    class="pinned"
    class:open
    style:top={`${offset}px`}
    aria-expanded={open}
    onpointerdown={(e) => e.preventDefault()}
    onclick={() => (open = !open)}
    data-testid="phone-scenario-pinned"
  >
    <span class="kicker">📜 Scenario <span class="hint">{open ? "tap to shrink" : "tap to read it all"}</span></span>
    <span class="text">{#each paras as para, i (i)}<span class="para">{para}</span>{/each}</span>
  </button>
{/if}

<style>
  .scenario { padding: 12px 14px; font-size: 15px; line-height: 1.4; white-space: pre-line; }
  .scenario p { margin: 0; }
  .scenario p + p { margin-top: 8px; }
  .kicker { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }
  /* Pinned to the top while answering: two lines, so the answer boxes keep the screen. */
  .pinned {
    position: fixed;
    left: 0;
    right: 0;
    z-index: 20;
    display: block;
    width: 100%;
    height: auto;
    min-height: 0;
    margin: 0;
    padding: 8px 16px 10px;
    border: none;
    border-bottom: 1px solid var(--line-strong);
    border-radius: 0;
    background: var(--card);
    color: var(--ink);
    text-align: left;
    font: inherit;
    font-size: 14px;
    line-height: 1.35;
    font-weight: 400;
    box-shadow: 0 2px 12px var(--overlay);
    animation: drop 0.2s ease-out both;
  }
  @keyframes drop { from { opacity: 0; } to { opacity: 1; } }
  .pinned .kicker { font-size: 12px; margin-bottom: 2px; }
  .hint { float: right; }
  .pinned .text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .pinned .para + .para::before { content: " "; }
  .pinned.open .text { display: block; max-height: 55vh; overflow-y: auto; white-space: pre-line; }
  .pinned.open .para { display: block; }
  .pinned.open .para + .para { margin-top: 8px; }
  .pinned.open .para + .para::before { content: none; }
</style>
