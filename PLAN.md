# Quiz Night — Build Plan

An in-person pub-quiz web app. One shared TV screen, one phone per team, one quiz master (QM) laptop/tablet.

Live at: **https://quiz.joshcunnington.com**

## 1. Screens

| Route | Device | Purpose |
|---|---|---|
| `/tv` | Venue TV (laptop on HDMI, browser full-screen) | Lobby with QR code + joined teams; round status; the reveal/marking display; scoreboard |
| `/join/:quizCode` | Team phone (via QR) | Enter team name → redirects to team page |
| `/team` | Team phone | Plain-text answer boxes for the current round; editable until the QM locks the round; shows team's score after marking |
| `/admin` | QM device (PIN-protected) | Set up quiz, control flow, view all stored answers, mark during reveal, dock points, override scores |

## 2. The evening, step by step

1. **Setup (before the night)** — QM creates a quiz: rounds, number of questions per round, optional question text and expected answer (shown only on admin as a marking crib). Points per question default 1.
2. **Lobby** — TV shows a large QR code (`https://quiz.joshcunnington.com/join/ABCD`) plus the 4-letter code for anyone whose camera won't scan. Joined team names appear live on the TV.
3. **Join** — Phone scans QR → enters team name (unique, max ~30 chars, trimmed) → server issues a team token stored in `localStorage`. If the phone locks or the browser closes, reopening the link restores the team automatically.
4. **Answering (whole round)** — QM opens Round N and reads out all its questions. Each team phone shows one text box per question for the whole round. Answers autosave to the server (debounced ~500 ms) with a visible "Saved" tick. **Teams can change any answer, as often as they like, until the round is locked.** The QM's admin table updates live as answers come in.
5. **Lock** — When all questions in the round have been asked and teams have had their time, the QM locks the round. Phones go read-only; late edits are rejected server-side. Every answer is already stored; nothing relies on the phone. QM can **reopen** a round if locked by mistake.
6. **Reveal & mark (end of round, question by question)**:
   - QM presses **Reveal Q1**. The TV shows every team's answer to Q1 at once in a grid of cards. Nothing is visible to anyone beforehand.
   - On the admin screen the QM sees the same cards, each with ✓ / ✗ / ½, **Dock** and **Hide** buttons.
   - ✓ → that team's card on the TV immediately turns green with a tick (optional sound). ✗ → red with a cross. Tap again to change.
   - **Dock** → QM enters points to deduct and an optional reason. The TV flashes a penalty badge on that card. Docks are separate from the mark, so a team can be wrong *and* docked.
   - Optional **Show correct answer** puts the crib answer on the TV.
   - Next question, until the round is done.
7. **Scoreboard** — QM shows the leaderboard on the TV (running totals including docks). Team phones show their own total.
8. Repeat for each round; final scoreboard at the end.

## 3. Key design decisions

- **Real-time push is essential** (simultaneous reveal, instant tick/cross): WebSockets. The server is the single source of truth; every screen renders state it is sent.
- **Simultaneous reveal is enforced server-side**: the TV never receives a question's answers until the QM reveals it; team phones never receive other teams' answers.
- **Answers are saved as typed**, not "submitted" — no "we forgot to press submit" disputes. The locked state is the final answer.
- **Marks and docks are separate records.** Score = Σ(marks) − Σ(docks) + manual adjustments. Clean audit trail for disputes.
- **TV layout**: team name + answer in large type, auto-fitting grid for ~4–30 teams. Blank answers shown as "—".
- **Offensive answers**: QM previews answers on admin before revealing and can hide individual ones from the TV. Docking handles the scoring side.
- **No accounts.** Teams identified by a random token; QM by a PIN stored as a Cloudflare secret.

## 4. Hosting: Cloudflare (free) + GitHub

A normal Node/Socket.IO server can't run on Cloudflare, and GitHub Pages is static-only, so the app is built natively for Cloudflare:

| Piece | Service | Free-tier position |
|---|---|---|
| Source code, issues | GitHub repo | Free |
| CI/CD | GitHub Actions → `wrangler deploy` on push to `main` | Free (2,000 min/month on private repos; ample) |
| Static pages (TV, team, admin HTML/JS/CSS) | Cloudflare Workers static assets | Free; asset requests don't count towards limits |
| API + WebSockets | Cloudflare Worker | Free: 100k requests/day |
| Live quiz state + storage | **Durable Object** (one per quiz) with built-in SQLite storage and the WebSocket Hibernation API | Free plan includes SQLite-backed Durable Objects: 100k requests/day, 5 GB storage. Incoming WebSocket messages are billed at 20:1, so a 30-team night uses a tiny fraction |
| Domain | `quiz.joshcunnington.com` as a Worker Custom Domain | Free; Cloudflare issues the TLS certificate automatically |

Why a Durable Object: it is a single stateful instance per quiz that every phone, the TV and admin connect to, which is exactly the shape of this app — one authoritative copy of the quiz state, broadcasting changes to all connected sockets. Hibernation means it costs nothing while idle between events.

**Domain prerequisite**: Worker Custom Domains require `joshcunnington.com`'s DNS to be managed by Cloudflare (free plan; change nameservers at your registrar). If the domain must stay with another DNS provider, the fallback is Cloudflare Pages for the front end (supports a CNAME from external DNS) calling the Worker on its `*.workers.dev` URL — workable but messier. Recommend moving DNS to Cloudflare.

**Secrets**: `ADMIN_PIN` set via `wrangler secret put` (and a `CLOUDFLARE_API_TOKEN` in GitHub Actions secrets for deploys). Nothing sensitive in the repo.

**Free-tier caveats**: Worker CPU is capped at 10 ms per request on the free plan — fine for this workload (no heavy processing). Limits reset daily; a quiz night is nowhere near them.

## 5. Tech stack

- **Language**: TypeScript throughout.
- **Back end**: Cloudflare Worker (routing, auth, static assets) + `QuizRoom` Durable Object (state, SQLite, WebSockets).
- **Real-time**: raw WebSockets via the Hibernation API (Socket.IO doesn't run on Workers). Small client wrapper handles auto-reconnect and resync.
- **Front end**: Svelte + Vite (three small pages), or plain TS if preferred. Built to static assets served by the Worker.
- **QR code**: generated in the browser on the TV page (`qrcode` package).
- **Local dev**: `wrangler dev` runs Worker + Durable Object + SQLite locally; phones on the same Wi-Fi can hit the dev server for testing.

## 6. Data model (SQLite inside each quiz's Durable Object)

The Durable Object is addressed by quiz code (`idFromName(code)`), so each quiz has its own isolated database.

```
quiz        (code, title, state, current_round_id, current_question_id, created_at)
round       (id, number, title, status: pending|open|locked|revealing|done)
question    (id, round_id, number, text?, expected_answer?, points DEFAULT 1)
team        (id, name UNIQUE, token, created_at)
answer      (id, team_id, question_id, text, updated_at,
             mark: null|correct|wrong|half, points_awarded, hidden_on_tv BOOLEAN)
deduction   (id, team_id, question_id?, points, reason, created_at)
adjustment  (id, team_id, points, reason, created_at)    -- manual QM overrides
```

A small registry (Workers KV or a single registry Durable Object) lists quiz codes so the admin can find past quizzes.

## 7. Real-time messages (WebSocket, JSON)

Each socket is tagged on connect with its role (`tv`, `admin`, `team:<id>`); the Durable Object filters broadcasts by tag.

| Message | From → To | Payload |
|---|---|---|
| `team.joined` | server → tv, admin | team list |
| `round.opened` / `round.locked` / `round.reopened` | server → all | round, questions |
| `answer.save` | team → server | questionId, text (rejected if round not open) |
| `answer.saved` | server → that team, admin | ack / live feed for QM |
| `reveal.question` | admin → server → tv, admin | all teams' answers for that question |
| `mark.set` | admin → server → tv, admin, that team | answerId, mark |
| `deduction.add` | admin → server → tv, admin, that team | teamId, points, reason |
| `answer.hide` | admin → server → tv | answerId |
| `scoreboard.show` | admin → server → tv, teams | standings |
| `state.sync` | server → any client on (re)connect | full current state for that role |

`state.sync` on reconnect makes the app robust to dropped connections and phone screen locks.

## 8. Admin page features

- Quiz setup: rounds, questions, crib answers, points per question.
- Control bar: Open round · Lock round · Reopen round · Reveal next question · Show correct answer · Show scoreboard.
- **All answers view**: teams × questions table, live-updating while the round is open; filter by round.
- Marking panel: answer cards with ✓ / ✗ / ½ / Dock / Hide.
- Fuzzy-match hint against the crib answer (case/spacing/typo-tolerant) — suggestion only; QM decides.
- Team management: rename, remove, merge duplicates.
- Score adjustments with reason.
- CSV export of all answers and scores.

## 9. Build milestones

1. **Skeleton** — Wrangler project, Worker routing, `QuizRoom` Durable Object with SQLite schema, three empty pages, PIN auth on admin. GitHub Actions deploy to `*.workers.dev`.
2. **Domain** — DNS on Cloudflare, Custom Domain `quiz.joshcunnington.com` bound to the Worker.
3. **Join flow** — quiz code, QR on TV, team name entry, token persistence and reconnect.
4. **Answering** — round open/lock/reopen, autosaving editable answer boxes, admin live answers table.
5. **Reveal & marking** — per-question reveal to TV, ✓/✗/½ with instant TV feedback, docks with penalty badge, hide-on-TV.
6. **Scoring** — scoreboard on TV and phones, adjustments, CSV export.
7. **Polish** — TV animations/sounds, large-type layout tested on a real TV, mobile layout tested on iOS Safari and Android Chrome, fuzzy-match hints.
8. **Dry run** — full rehearsal with 5+ phones including deliberate disconnects and a mid-round lock/reopen.

## 10. Testing

- Unit tests for scoring (marks, half marks, docks, adjustments).
- Durable Object integration tests with `@cloudflare/vitest-pool-workers` (join, save, lock rejects late edits, reveal only after QM action).
- Playwright end-to-end against `wrangler dev`: one TV, one admin and several team browser contexts running a full round.

## 11. Decisions

Settled:
- Answers are entered for the whole round and revealed/marked at the end of the round, question by question.
- Teams can change answers freely until the QM locks the round.
- Hosting on Cloudflare free tier, code and CI on GitHub, served at `quiz.joshcunnington.com`.

Still open:
1. Is `joshcunnington.com`'s DNS already on Cloudflare? (Determines Custom Domain vs Pages fallback.)
2. Half marks — keep or drop?
3. One phone per team, or several sharing a team?
4. Picture/audio rounds needed?
5. Docks shown on the TV, or admin-only?
