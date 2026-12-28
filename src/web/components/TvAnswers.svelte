<script lang="ts">
  import { formatMarks, imageUrl, type AnswersView, type RevealCard } from "../../shared/protocol";
  import { celebrate } from "../lib/fireworks";
  import { fit } from "../lib/fit";

  const { code, view, emojis = {} }: { code: string; view: AnswersView; emojis?: Record<string, string> } = $props();

  const cards = $derived(view.cards ?? []);
  const q = $derived(view.question);
  /** The answer picture (e.g. the wine) takes over from the question's picture once the answer is up. */
  const pic = $derived(q.answerImage ?? q.image);
  let width = $state(0);
  let height = $state(0);

  /** Column count that makes cards largest, assuming roughly 2:1 cards. */
  const cols = $derived.by(() => {
    const n = cards.length;
    if (!n || !width || !height) return Math.max(1, Math.ceil(Math.sqrt(n)));
    let best = 1;
    let bestSize = 0;
    for (let c = 1; c <= n; c++) {
      const rows = Math.ceil(n / c);
      const size = Math.min(width / c, (height / rows) * 2);
      if (size > bestSize) {
        bestSize = size;
        best = c;
      }
    }
    return best;
  });
  const rows = $derived(Math.max(1, Math.ceil(cards.length / cols)));

  function status(c: RevealCard): "none" | "right" | "part" | "wrong" {
    if (c.marks === null) return "none";
    if (c.marks === 0) return "wrong";
    return c.marks >= q.maxMarks ? "right" : "part";
  }

  // A card turning fully correct while on screen gets a small burst from its tick. Cards that
  // arrive already marked (a reload, a new question) don't.
  let gridEl = $state<HTMLElement>();
  let seenKey = "";
  let seen = new Map<string, string>();
  $effect(() => {
    const key = `${view.round.number}:${q.number}:${view.revealed}`;
    const now = new Map(cards.map((c) => [c.teamId, status(c)]));
    const fresh = key !== seenKey;
    const prev = seen;
    seenKey = key;
    seen = now;
    if (fresh || !gridEl) return;
    let fired = 0;
    for (const [teamId, s] of now) {
      if (s !== "right" || prev.get(teamId) === "right" || fired >= 8) continue;
      const mark = gridEl.querySelector(`[data-team="${CSS.escape(teamId)}"] .mark`);
      if (!mark) continue;
      const r = mark.getBoundingClientRect();
      celebrate({ kind: "answer", x: r.left + r.width / 2, y: r.top + r.height / 2 });
      fired++;
    }
  });

  function markLabel(c: RevealCard): string {
    const s = status(c);
    if (s === "right") return q.maxMarks === 1 ? "✓" : `✓ ${formatMarks(c.marks!)}`;
    if (s === "wrong") return "✗";
    if (s === "part") return q.maxMarks === 1 ? "½" : `${formatMarks(c.marks!)} / ${formatMarks(q.maxMarks)}`;
    return "";
  }
</script>

<section class="answers" data-testid="tv-answers">
  <div class="head">
    <span class="where"><b>Round {view.round.number}</b>{view.round.title ? ` · ${view.round.title}` : ""} · Question {q.number}</span>
    <span class="progress">{view.index + 1} / {view.total}</span>
  </div>

  <div class="body" class:with-pic={!!pic}>
    {#if pic}
      {#key pic}
        <div class="pic" class:answer-pic={!!q.answerImage} data-testid={q.answerImage ? "tv-answer-picture" : undefined}>
          <img src={imageUrl(code, pic, "tv")} alt={q.answerImage ? `Answer: ${q.correct ?? ""}` : `Picture ${q.number}`} />
        </div>
      {/key}
    {/if}

    <div class="right">
      {#if q.text}<div class="qtext" class:big={!view.revealed}>{q.text}</div>{/if}
      {#if view.showCorrect && q.correct}
        <div class="correct" data-testid="tv-correct">Answer: <b>{q.correct}</b></div>
      {/if}

      {#if !view.revealed}
        <div class="waiting">
          <div class="qno">Question {q.number}</div>
          <div class="sub">Answers coming up…</div>
        </div>
      {:else}
        <div class="grid-wrap" bind:clientWidth={width} bind:clientHeight={height}>
          <div class="grid" bind:this={gridEl} style:grid-template-columns={`repeat(${cols}, 1fr)`} style:grid-template-rows={`repeat(${rows}, 1fr)`}>
            {#each cards as c, i (c.teamId)}
              <div class="card {status(c)}" data-team={c.teamId} style:animation-delay={`${Math.min(i, 20) * 40}ms`} data-testid="tv-card-{c.teamName}">
                {#if c.marks !== null}<span class="mark" data-testid="tv-mark">{markLabel(c)}</span>{/if}
                <div class="team">
                  <span class="name">{#if emojis[c.teamId]}<span class="emoji" aria-hidden="true">{emojis[c.teamId]}</span>{/if}{c.teamName}</span>
                  {#if c.away}<span class="away" title="Left the quiz page during this round">Left quiz {c.away}×</span>{/if}
                </div>
                <div class="text" class:blank={c.text !== null && !c.text.trim()} class:hidden={c.text === null} use:fit={{ key: `${c.text}|${cols}|${rows}` }}>
                  {c.text === null ? "Hidden by the quiz master" : c.text.trim() || "—"}
                </div>
                <div class="foot">
                  {#each c.deductions as d (d.id)}
                    <span class="dock" data-testid="tv-dock">−{formatMarks(d.points)}{d.reason ? ` ${d.reason}` : ""}</span>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

    </div>
  </div>
</section>

<style>
  .answers { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 1.5vh; }
  .head { display: flex; justify-content: space-between; align-items: baseline; font-size: 1.6rem; color: var(--tv-ink-2); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); }
  .head b { font-weight: var(--tv-label-strong-weight, bold); }
  .progress { color: var(--tv-muted); font-size: 1.2rem; }
  .body { flex: 1; min-height: 0; display: flex; gap: 2vw; }
  .pic { flex: 0 0 38%; display: flex; align-items: center; justify-content: center; min-height: 0; }
  .pic img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 10px; }
  .answer-pic { animation: unveil 0.6s ease-out both; }
  @keyframes unveil { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: none; } }
  .right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1.5vh; }
  .qtext { font-family: var(--tv-qtext-font, var(--font-body)); font-size: 2.8rem; font-weight: var(--tv-qtext-weight, 700); line-height: 1.15; color: var(--tv-ink); }
  .qtext.big { font-size: 3.6rem; text-align: center; margin-top: 4vh; }
  .waiting { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2vh; }
  .qno { font-family: var(--font-display); font-size: 6rem; font-weight: var(--display-weight, 800); letter-spacing: var(--display-tracking, normal); font-variant-numeric: var(--display-numerals, normal); color: var(--tv-heading); }
  .sub { font-size: 2rem; color: var(--tv-muted); }
  .grid-wrap { flex: 1; min-height: 0; position: relative; }
  .grid { position: absolute; inset: 0; display: grid; gap: 1.2vh 1vw; }
  .card {
    container-type: size;
    position: relative;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 1.6vh 1.2vw;
    border-radius: 10px;
    background: var(--tv-card-bg);
    border: 1px solid var(--tv-card-edge);
    transition: background 0.3s, border-color 0.3s, box-shadow 0.3s;
    animation: pop 0.35s ease-out both;
  }
  @keyframes pop { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: none; } }
  /* Right answers are spotlit; part marks get a dashed edge; wrong answers fade back but stay readable. */
  .card.right { background: var(--tv-card-right-bg); border-color: var(--tv-card-right-edge); box-shadow: var(--tv-card-right-glow); }
  .card.part { border-color: var(--tv-card-part-edge); border-style: dashed; }
  .card.wrong { background: var(--tv-card-wrong-bg); border-color: var(--tv-card-wrong-edge); }
  .team { display: flex; gap: 0.6em; align-items: center; padding-right: 3em; font-size: clamp(0.8rem, 10cqh, 1.35rem); font-weight: 500; color: var(--tv-muted); text-transform: var(--tv-label-case, none); letter-spacing: var(--tv-label-tracking, normal); white-space: nowrap; overflow: hidden; }
  .card.right .team { color: var(--tv-card-right-ink); }
  .card.wrong .team { color: var(--tv-card-wrong-ink); }
  .name { overflow: hidden; text-overflow: ellipsis; }
  .emoji { margin-right: 0.35em; }
  .away { flex: none; font-size: 0.85em; letter-spacing: normal; text-transform: none; color: var(--tv-away-ink); }
  .text { flex: 1; min-height: 0; display: flex; align-items: center; margin-top: 0.6vh; font-family: var(--tv-answer-font, var(--font-body)); font-size: clamp(1rem, 28cqh, 4.4rem); font-weight: var(--tv-answer-weight, 700); line-height: 1.1; overflow: hidden; overflow-wrap: anywhere; color: var(--tv-ink); }
  .card.wrong .text { color: var(--tv-card-wrong-ink); }
  .text.blank, .card.wrong .text.blank { color: var(--tv-faint); }
  .text.hidden { font-family: var(--font-body); font-size: clamp(0.9rem, 12cqh, 1.6rem); font-style: italic; font-weight: 400; color: var(--tv-muted); }
  .foot { display: flex; gap: 0.8em; align-items: center; min-height: 0; font-size: clamp(0.8rem, 10cqh, 1.3rem); }
  .foot:empty { display: none; }
  .mark { position: absolute; top: 1.2vh; right: 1vw; font-family: var(--font-display); font-size: clamp(1.2rem, 16cqh, 2.4rem); line-height: 1; font-weight: var(--display-weight, 800); color: var(--tv-card-right-ink); white-space: nowrap; }
  .card.part .mark { font-size: clamp(1rem, 13cqh, 2rem); }
  .card.wrong .mark { color: var(--tv-card-wrong-ink); font-size: clamp(1rem, 13cqh, 2rem); }
  .dock { color: var(--tv-bad-text); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  /* Sits straight under the question, in the question's font. That font needs a true italic. */
  .correct { margin-top: -0.5vh; font-family: var(--tv-qtext-font, var(--font-body)); font-size: 2.4rem; font-style: italic; line-height: 1.15; color: var(--tv-good-text); animation: unveil 0.4s ease-out both; }
  .correct b { font-weight: var(--tv-qtext-weight, 700); color: var(--tv-ink); }
</style>
