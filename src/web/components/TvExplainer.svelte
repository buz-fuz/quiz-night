<script lang="ts">
  // "How this quiz works": a diagram the quiz master can put over the TV if someone asks.
  // Drawn as one SVG on a 1600×900 grid so it scales to any screen, with messages animated
  // along the real routes: phone → front door (Worker) → quiz engine (Durable Object) and back.
  import { onDestroy, onMount } from "svelte";

  const { teams = [] }: { teams?: { connected: boolean }[] } = $props();

  type Tone = "answer" | "update" | "next";
  /** Device rows down the left: 0 phones, 1 TV, 2 quiz master. */
  type Device = 0 | 1 | 2;
  /** Notebook rows in the quiz engine: 0 questions, 1 teams, 2 answers, 3 scores. */
  type Row = 0 | 1 | 2 | 3;
  interface Trip {
    device: Device;
    /** true: from the quiz engine out to the device. */
    out: boolean;
    at: number;
    dur: number;
    label: string;
    tone: Tone;
    /** The notebook row a message into the engine is written to. */
    row?: Row;
  }

  /** One loop of the story, in seconds. */
  const PERIOD = 15;
  const SCENES = [
    { from: 0, text: "A team types an answer. It's saved the moment it arrives." },
    { from: 3.4, text: "The quiz engine passes it straight to the quizmaster to mark." },
    { from: 5.8, text: "The quizmaster presses Next. Every screen changes together." },
    { from: 10, text: "Phone dropped off the Wi-Fi? It reconnects and catches up." },
  ];
  const TRIPS: Trip[] = [
    { device: 0, out: false, at: 0.3, dur: 1.9, label: "Answer", tone: "answer", row: 2 },
    { device: 2, out: true, at: 3.6, dur: 1.6, label: "New answer", tone: "update" },
    { device: 2, out: false, at: 6.0, dur: 1.6, label: "Next", tone: "next", row: 0 },
    { device: 1, out: true, at: 7.9, dur: 1.6, label: "Question 4", tone: "update" },
    { device: 0, out: true, at: 8.05, dur: 1.6, label: "Question 4", tone: "update" },
    { device: 2, out: true, at: 8.2, dur: 1.6, label: "Question 4", tone: "update" },
    { device: 0, out: true, at: 11.9, dur: 1.7, label: "Catch up", tone: "update" },
  ];
  /** The phone is off the Wi-Fi for this stretch of the last scene. */
  const OFFLINE = { from: 10.2, to: 11.8 };

  const DEVICE_Y = [240, 420, 600];
  const ROW_Y = [292, 362, 432, 502];
  const ROWS = ["Questions & pictures", "Teams", "Answers", "Scores"];
  const DOOR_Y = 420;
  const route = (y: number) =>
    y === DOOR_Y ? `M490,${y} L1060,${DOOR_Y}` : `M490,${y} C560,${y} 540,${DOOR_Y} 600,${DOOR_Y} L1060,${DOOR_Y}`;

  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let paths = $state<SVGPathElement[]>([]);
  let lengths = $state<number[]>([]);
  let t = $state(0);
  let frame = 0;

  onMount(() => {
    lengths = paths.map((p) => p.getTotalLength());
    const start = performance.now();
    const tick = (now: number) => {
      t = ((now - start) / 1000) % PERIOD;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
  onDestroy(() => cancelAnimationFrame(frame));

  const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  /** 0 → 1 → 0 over a short window starting at `from`. */
  const flash = (from: number, dur = 0.9) => {
    const p = (t - from) / dur;
    return p < 0 || p > 1 ? 0 : Math.sin(Math.PI * p);
  };

  const dots = $derived(
    reduced || !lengths.length
      ? []
      : TRIPS.flatMap((trip, i) => {
          const p = (t - trip.at) / trip.dur;
          if (p <= 0 || p >= 1) return [];
          const path = paths[trip.device];
          const len = lengths[trip.device];
          if (!path || !len) return [];
          const e = ease(p);
          const pt = path.getPointAtLength((trip.out ? 1 - e : e) * len);
          // A short fading tail behind the dot.
          const tail = [0.035, 0.07, 0.105].map((d) => {
            const q = clamp(e - d);
            return path.getPointAtLength((trip.out ? 1 - q : q) * len);
          });
          return [{ i, x: pt.x, y: pt.y, tail, label: trip.label, tone: trip.tone, fade: Math.min(1, p * 10, (1 - p) * 10) }];
        }),
  );
  /** Arrival glow on each device card and notebook row. */
  const deviceGlow = $derived(
    [0, 1, 2].map((d) => Math.max(0, ...TRIPS.filter((x) => x.out && x.device === d).map((x) => flash(x.at + x.dur - 0.1)))),
  );
  const rowGlow = $derived(
    [0, 1, 2, 3].map((r) => Math.max(0, ...TRIPS.filter((x) => !x.out && x.row === r).map((x) => flash(x.at + x.dur - 0.05, 1.4)))),
  );
  const engineGlow = $derived(Math.max(...rowGlow));
  const sent = $derived(
    [0, 1, 2].map((d) => Math.max(0, ...TRIPS.filter((x) => !x.out && x.device === d).map((x) => flash(x.at - 0.2, 0.7)))),
  );
  const scene = $derived(SCENES.filter((s) => t >= s.from).length - 1);
  const phoneOffline = $derived(!reduced && t >= OFFLINE.from && t < OFFLINE.to);
  const phoneBack = $derived(!reduced ? flash(TRIPS[6]!.at + TRIPS[6]!.dur, 1.3) : 0);
  const connected = $derived(teams.filter((x) => x.connected).length);

  const pillWidth = (s: string) => s.length * 12.5 + 34;
</script>

<div class="explainer" data-testid="tv-explainer" role="img" aria-label="Diagram: how this quiz works">
  <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet">
    <text class="title" x="800" y="72" text-anchor="middle">How this quiz works</text>
    <text class="subtitle" x="800" y="116" text-anchor="middle">
      Every screen keeps a live link to one quiz engine, through Cloudflare's network
    </text>

    <!-- Routes: drawn first so the cards sit on top and messages pass "through" the front door. -->
    {#each DEVICE_Y as y, d (d)}
      <path bind:this={paths[d]} d={route(y)} class="route" />
      <path d={route(y)} class="flow" class:still={reduced} />
    {/each}
    {#each dots as dot (dot.i)}
      <g class="dot {dot.tone}" style="opacity: {dot.fade}">
        {#each dot.tail as p, k (k)}
          <circle cx={p.x} cy={p.y} r={9 - k * 2.2} class="tail" style="opacity: {0.45 - k * 0.12}" />
        {/each}
        <circle cx={dot.x} cy={dot.y} r="22" class="halo" />
        <circle cx={dot.x} cy={dot.y} r="10" class="core" />
      </g>
    {/each}

    <!-- What each part is built with, in code type so it reads as "the tech" -->
    <text x="40" y="156" class="tech">Web app: Svelte 5 · TypeScript · Vite</text>
    <text x="990" y="400" text-anchor="middle" class="tech small">WebSockets</text>

    <!-- Devices -->
    {#each DEVICE_Y as y, d (d)}
      {@const top = y - 65}
      <g class="device" class:offline={d === 0 && phoneOffline}>
        <rect x="40" y={top} width="450" height="130" rx="20" class="card" />
        <rect x="40" y={top} width="450" height="130" rx="20" class="glow update" style="opacity: {deviceGlow[d]}" />
        <rect x="40" y={top} width="450" height="130" rx="20" class="glow {d === 2 ? 'next' : 'answer'}" style="opacity: {sent[d]}" />
        {#if d === 0}
          <!-- two phones -->
          <rect x="66" y={y - 38} width="40" height="70" rx="8" class="icon" />
          <rect x="92" y={y - 30} width="40" height="70" rx="8" class="icon front" />
          <line x1="106" y1={y + 32} x2="118" y2={y + 32} class="icon-line" />
        {:else if d === 1}
          <rect x="62" y={y - 34} width="76" height="50" rx="6" class="icon front" />
          <line x1="100" y1={y + 16} x2="100" y2={y + 30} class="icon-line" />
          <line x1="84" y1={y + 32} x2="116" y2={y + 32} class="icon-line" />
        {:else}
          <rect x="68" y={y - 32} width="64" height="44" rx="5" class="icon front" />
          <path d="M58,{y + 18} L142,{y + 18} L134,{y + 30} L66,{y + 30} Z" class="icon front" />
        {/if}
        <text x="160" y={y - 6} class="device-name">{["Your phones", "This TV", "Quizmaster"][d]}</text>
        <text x="160" y={y + 28} class="device-sub">
          {#if d === 0}{phoneOffline ? "Reconnecting…" : phoneBack > 0.05 ? "Back, and up to date ✓" : connected ? `${connected} connected right now` : "Answers save as you type"}
          {:else if d === 1}Shows what's happening
          {:else}Presses Next, marks answers{/if}
        </text>
      </g>
    {/each}

    <!-- Front door: the Worker -->
    <g>
      <rect x="600" y="290" width="320" height="300" rx="22" class="card door" />
      <text x="760" y="342" text-anchor="middle" class="box-title">Front door</text>
      <text x="760" y="376" text-anchor="middle" class="box-sub">Cloudflare Worker</text>
      <text x="760" y="434" text-anchor="middle" class="box-line">Serves the pages</text>
      <text x="760" y="472" text-anchor="middle" class="box-line">Checks who you are</text>
      <text x="760" y="510" text-anchor="middle" class="box-line">Puts you through to your quiz</text>
      <text x="760" y="562" text-anchor="middle" class="tech">Written in TypeScript</text>
    </g>

    <!-- Quiz engine: the Durable Object -->
    <g>
      <rect x="1060" y="160" width="500" height="520" rx="26" class="card engine" />
      <rect x="1060" y="160" width="500" height="520" rx="26" class="glow answer" style="opacity: {engineGlow * 0.7}" />
      <text x="1310" y="214" text-anchor="middle" class="box-title">Quiz engine</text>
      <text x="1310" y="250" text-anchor="middle" class="box-sub">Durable Object · one per quiz</text>
      {#each ROWS as label, r (r)}
        <rect x="1095" y={ROW_Y[r]! - 6} width="430" height="56" rx="12" class="row" />
        <rect x="1095" y={ROW_Y[r]! - 6} width="430" height="56" rx="12" class="row-glow" style="opacity: {rowGlow[r]}" />
        <text x="1120" y={ROW_Y[r]! + 31} class="row-text">{label}</text>
        <text x="1500" y={ROW_Y[r]! + 31} text-anchor="end" class="row-saved" style="opacity: {rowGlow[r]}">Saved ✓</text>
      {/each}
      <text x="1310" y="600" text-anchor="middle" class="box-line">One change at a time · remembers everything</text>
      <text x="1310" y="646" text-anchor="middle" class="tech">TypeScript · SQLite database, in SQL</text>
    </g>

    <!-- Message labels ride above everything so they never slip behind a card. -->
    {#each dots as dot (dot.i)}
      <g class="dot {dot.tone}" style="opacity: {dot.fade}">
        <rect x={dot.x - pillWidth(dot.label) / 2} y={dot.y - 66} width={pillWidth(dot.label)} height="38" rx="19" class="pill" />
        <text x={dot.x} y={dot.y - 40} text-anchor="middle" class="pill-text">{dot.label}</text>
      </g>
    {/each}

    <!-- What's happening now -->
    {#each SCENES as s, i (i)}
      <text x="800" y="742" text-anchor="middle" class="caption" class:on={reduced ? i === 0 : scene === i}>{s.text}</text>
    {/each}

    {#each [["Runs free", "Cloudflare Workers free plan"], ["Locked down", "PIN for admin, private TV link"], ["Tested every time", "Vitest on GitHub Actions"], ["Live in a minute", "Wrangler deploys each change"]] as [head, line], i (i)}
      <g>
        <rect x={40 + i * 385} y="785" width="365" height="86" rx="16" class="chip" />
        <text x={40 + i * 385 + 182} y="822" text-anchor="middle" class="chip-head">{head}</text>
        <text x={40 + i * 385 + 182} y="854" text-anchor="middle" class="chip-line">{line}</text>
      </g>
    {/each}
  </svg>
</div>

<style>
  .explainer {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: grid;
    place-items: center;
    padding: 2vh 2vw;
    background: var(--tv-bg);
    background-image: var(--tv-pattern);
    background-size: var(--tv-pattern-size);
    color: var(--tv-ink);
    animation: in 0.6s ease-out;
  }
  @keyframes in { from { opacity: 0; } to { opacity: 1; } }
  svg { width: 100%; height: 100%; max-height: 96vh; overflow: visible; }
  text { fill: var(--tv-ink); font-family: var(--font-body); }
  .title { font-family: var(--font-display); font-size: 58px; fill: var(--tv-heading); font-weight: var(--display-weight, bold); letter-spacing: var(--display-tracking, normal); }
  .subtitle { font-size: 26px; fill: var(--tv-ink-3); }

  .card { fill: var(--tv-panel); stroke: var(--tv-line); stroke-width: 2; }
  .engine { stroke-width: 3; }
  .glow { fill: none; stroke-width: 5; }
  .glow.update, .dot.update { --tone: var(--tv-good-edge); }
  .glow.answer, .dot.answer { --tone: var(--tv-part-edge); }
  .glow.next, .dot.next { --tone: var(--tv-heading); }
  .glow { stroke: var(--tone); }

  .route { fill: none; stroke: var(--tv-line); stroke-width: 6; stroke-linecap: round; }
  .flow { fill: none; stroke: var(--tv-faint); stroke-width: 2; stroke-dasharray: 2 18; stroke-linecap: round; animation: flow 1.6s linear infinite; }
  .flow.still { animation: none; }
  @keyframes flow { to { stroke-dashoffset: -40; } }

  .dot .core { fill: var(--tone); }
  .dot .halo { fill: var(--tone); opacity: 0.22; }
  .dot .tail { fill: var(--tone); }
  .pill { fill: var(--tv-bg); stroke: var(--tone); stroke-width: 2; }
  .pill-text { font-size: 22px; font-weight: 600; }

  .device { transition: opacity 0.5s; }
  .device.offline { opacity: 0.4; }
  .icon { fill: var(--tv-line); stroke: var(--tv-muted); stroke-width: 2; }
  .icon.front { fill: var(--tv-bg); stroke: var(--tv-ink-2); }
  .icon-line { stroke: var(--tv-ink-2); stroke-width: 3; stroke-linecap: round; }
  .device-name { font-family: var(--font-display); font-size: 34px; fill: var(--tv-heading); }
  .device-sub { font-size: 22px; fill: var(--tv-ink-3); }

  .box-title { font-family: var(--font-display); font-size: 40px; fill: var(--tv-heading); }
  .box-sub { font-size: 22px; fill: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .box-line { font-size: 21px; fill: var(--tv-ink-2); }

  .row { fill: var(--tv-bg); stroke: var(--tv-line); stroke-width: 1.5; }
  .row-glow { fill: none; stroke: var(--tv-part-edge); stroke-width: 3; }
  .row-text { font-size: 25px; }
  .row-saved { font-size: 22px; font-weight: 600; fill: var(--tv-good-text); }

  .caption { font-size: 32px; fill: var(--tv-ink); opacity: 0; transition: opacity 0.6s ease; }
  .caption.on { opacity: 1; }

  .tech { font-family: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; font-size: 20px; font-weight: 600; fill: var(--tv-good-text); }
  .tech.small { font-size: 18px; }

  .chip { fill: var(--tv-panel); stroke: var(--tv-line); stroke-width: 1.5; }
  .chip-head { font-family: var(--font-display); font-size: 27px; fill: var(--tv-heading); }
  .chip-line { font-size: 19px; fill: var(--tv-ink-3); }
</style>
