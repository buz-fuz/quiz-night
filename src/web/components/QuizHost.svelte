<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { CELEBRATE_EVENT, type Celebration } from "../lib/fireworks";
  import { ACTION_PRIORITY, characterController } from "../lib/character/characterController";
  import type { CharacterAction, CharacterLevel, CharacterView } from "../lib/character/characterTypes";

  /**
   * The quiz host in the bottom-right corner: cut-out pictures from the character sheet (default) or
   * the rigged 3D model (kind="3d"). It acts out whatever characterController.play()
   * asks for. The host code loads only when this mounts; for 3D without WebGL the corner stays
   * empty. place: "tv" is bigger and ignores taps; "phone" is small, can be tucked away, and
   * leaves room at the bottom of the page so it never sits on top of an answer box.
   */
  const {
    level,
    place = "tv",
    tucked = false,
    modelUrl,
    kind = "pictures",
  }: { level: CharacterLevel; place?: "tv" | "phone" | "demo"; tucked?: boolean; modelUrl?: string; kind?: "pictures" | "3d" } = $props();

  const MINIMISED_KEY = "quizHost.minimised";
  let box = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let stage = $state<HTMLDivElement>();
  let view = $state<(CharacterView & { current: CharacterAction | null }) | null>(null);
  let failed = $state(false);
  let loaded = $state(false);
  let minimised = $state(untrack(() => place) === "phone" && typeof localStorage !== "undefined" && localStorage.getItem(MINIMISED_KEY) === "1");
  let typing = $state(false);

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduceMotion = $state(reduced?.matches ?? false);

  function webglOk() {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch {
      return false;
    }
  }

  onMount(() => {
    let v: (CharacterView & { current: CharacterAction | null }) | null = null;
    let gone = false;
    if (kind === "pictures") {
      import("../lib/character/pictureHost")
        .then(({ PictureHost }) => {
          if (gone || !stage) return;
          v = new PictureHost(stage, {
            onReady: () => {
              loaded = true;
              if (place !== "tv") v?.play("welcome");
            },
            onError: () => (failed = true),
          });
          view = v;
        })
        .catch(() => (failed = true));
    } else if (!webglOk()) {
      failed = true;
      return;
    } else import("../lib/character/characterScene")
      .then(({ HostScene }) => {
        if (gone || !canvas) return;
        const phone = place === "phone";
        v = new HostScene(canvas, {
          modelUrl,
          maxFps: phone ? 24 : 30,
          maxPixelRatio: phone ? 1.75 : 2,
          onReady: () => {
            loaded = true;
            if (place !== "tv") v?.play("welcome");
          },
          onError: () => (failed = true),
        });
        view = v;
      })
      .catch(() => (failed = true));

    const unsubscribe = characterController.subscribe((action) => {
      if (!v) return;
      const now = v.current;
      if (now && action !== "idle" && ACTION_PRIORITY[action] < ACTION_PRIORITY[now]) return;
      v.play(action);
    });
    const onResize = () => v?.resize();
    const onCelebrate = (e: Event) => {
      const c = (e as CustomEvent<Celebration>).detail;
      if (c.kind === "winner") characterController.play("toast");
    };
    // Eyes follow the pointer: measured from the face, about a third of the way down the box.
    const onPointer = (e: PointerEvent) => {
      if (!box || !v) return;
      const r = box.getBoundingClientRect();
      const x = (e.clientX - (r.left + r.width / 2)) / r.width;
      const y = -(e.clientY - (r.top + r.height * 0.32)) / r.height;
      v.look({ x, y });
    };
    const onReduced = () => (reduceMotion = reduced!.matches);
    // Keep out of the way while a phone keyboard is up.
    const onFocus = (e: FocusEvent) => (typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement);
    const onBlur = () => (typing = false);
    // Stop drawing when it can't be seen.
    const io = new IntersectionObserver((entries) => (visible = entries[0]?.isIntersecting ?? true));
    if (box) io.observe(box);
    const onVisibility = () => (pageShown = !document.hidden);

    window.addEventListener("resize", onResize);
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    reduced?.addEventListener("change", onReduced);
    return () => {
      gone = true;
      unsubscribe();
      io.disconnect();
      v?.destroy();
      window.removeEventListener("resize", onResize);
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      reduced?.removeEventListener("change", onReduced);
    };
  });

  let visible = $state(true);
  let pageShown = $state(typeof document === "undefined" ? true : !document.hidden);
  const hidden = $derived(minimised || (place === "phone" && typing));

  $effect(() => {
    view?.setLevel(reduceMotion ? "off" : level);
  });
  $effect(() => {
    view?.setActive(visible && pageShown && !hidden);
  });
  // On phones, leave room at the bottom of the page so the last answer can scroll clear of the host.
  $effect(() => {
    if (place !== "phone") return;
    document.body.classList.toggle("has-host", !failed && !hidden);
    return () => document.body.classList.remove("has-host");
  });

  function setMinimised(on: boolean) {
    minimised = on;
    try {
      localStorage.setItem(MINIMISED_KEY, on ? "1" : "0");
    } catch {
      /* private mode: just for this visit */
    }
    if (!on) setTimeout(() => characterController.play("welcome"), 250);
  }
</script>

{#if !failed}
  <div
    class="host {place} {kind}"
    class:tucked
    class:hidden
    class:loaded
    bind:this={box}
    data-testid="quiz-host"
    aria-hidden={place === "tv" ? "true" : undefined}
  >
    {#if kind === "pictures"}
      <div class="stage" bind:this={stage}></div>
    {:else}
      <canvas bind:this={canvas}></canvas>
    {/if}
    {#if place !== "tv"}
      <!-- The face is the hit area: a tap waves back; the rest of the box lets taps through. -->
      <button class="face" type="button" aria-label="Say hello to the quiz host" onclick={() => characterController.play("welcome")}></button>
      <button class="hide" type="button" aria-label="Hide the quiz host" title="Hide" onclick={() => setMinimised(true)}>–</button>
    {/if}
  </div>
  {#if place !== "tv" && minimised}
    <button class="pill" type="button" aria-label="Show the quiz host" title="Show the quiz host" onclick={() => setMinimised(false)} data-testid="quiz-host-show">🥂</button>
  {/if}
{/if}

<style>
  .host {
    position: fixed;
    right: max(12px, env(safe-area-inset-right));
    bottom: max(10px, env(safe-area-inset-bottom));
    aspect-ratio: 5 / 6;
    pointer-events: none;
    z-index: 30;
    transform-origin: bottom right;
    opacity: 0;
    transition: transform 0.5s ease, opacity 0.5s ease;
    /* Fade the bottom of the jacket away rather than ending in a hard line. */
    mask-image: linear-gradient(to bottom, black 80%, transparent 100%);
  }
  .host.loaded { opacity: 1; }
  .host.tv { height: clamp(180px, 27vh, 320px); right: 1.4vw; bottom: 7vh; z-index: 5; }
  .host.phone { height: 112px; }
  .host.demo { height: 190px; }
  @media (min-width: 700px) { .host.phone { height: 170px; } }
  .host.tucked { transform: scale(0.62); opacity: 0.85; }
  .host.hidden { transform: translateY(120%); opacity: 0; }
  canvas { width: 100%; height: 100%; display: block; }
  .stage { position: absolute; inset: 0; }
  /* The pictures are cut from a sheet, so soften the sides as well as the bottom. */
  .host.pictures {
    aspect-ratio: 3 / 4;
    -webkit-mask-image: linear-gradient(to bottom, black 76%, transparent 99%), linear-gradient(to right, transparent 0, black 9%, black 91%, transparent 100%);
    -webkit-mask-composite: source-in;
    mask-image: linear-gradient(to bottom, black 76%, transparent 99%), linear-gradient(to right, transparent 0, black 9%, black 91%, transparent 100%);
    mask-composite: intersect;
  }
  .face {
    position: absolute;
    left: 20%;
    top: 0;
    width: 60%;
    height: 55%;
    pointer-events: auto;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    border-radius: 50%;
  }
  .face:hover + .hide, .hide:hover, .hide:focus-visible, .host:focus-within .hide { opacity: 1; }
  .hide {
    position: absolute;
    top: 4px;
    right: 0;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    pointer-events: auto;
    opacity: 0;
    transition: opacity 0.2s ease;
    font-size: 16px;
    line-height: 1;
    padding: 0;
    background: var(--card);
    color: var(--ink);
    border: 1px solid var(--line);
  }
  @media (hover: none) { .hide { opacity: 0.75; } }
  .pill {
    position: fixed;
    right: max(12px, env(safe-area-inset-right));
    bottom: max(12px, env(safe-area-inset-bottom));
    z-index: 30;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    font-size: 22px;
    padding: 0;
    background: var(--card);
    border: 1px solid var(--line);
  }
  :global(body.has-host) { padding-bottom: 130px; }
  @media (prefers-reduced-motion: reduce) { .host { transition: none; } }
</style>
