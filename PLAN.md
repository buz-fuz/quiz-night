# Quiz Night — Build Plan

An in-person pub-quiz web app. One shared TV screen, one phone per team, one quiz master (QM) laptop/tablet.

Live at: **https://quiz.joshcunnington.com**

Wireframes (front end and backend): https://claude.ai/artifact/CqgwRCdc994AH8GdkgU7dK — sign-off required before milestone 1.

## 1. Screens

| Route | Device | Purpose |
|---|---|---|
| `/tv` | Venue TV (laptop on HDMI, browser full-screen) | Lobby with QR code + joined teams; current round; picture display; the reveal/marking display; scoreboard |
| `/join/:quizCode` | Team phone (via QR) | Enter team name → redirects to team page |
| `/team` | Team phone | Plain-text answer boxes for every open round; picture round images; editable until the QM locks; scores after marking |
| `/admin` | QM device (PIN-protected) | Set up quiz, control flow, view all stored answers, mark during reveal, dock points, adjust scores |

## 2. The evening, step by step

The night has two phases: **all rounds are asked first**, then **all answers are revealed and marked** at the end.

### Phase A — Asking (all rounds)

1. **Setup (before the night)** — QM creates the quiz: rounds (standard or picture), questions, optional question text, crib answer (admin-only), and **marks available per question** (default 1; e.g. 3 for "Name the three…"). Picture rounds have an image per question, uploaded in advance.
2. **Lobby** — TV shows a large QR code (`https://quiz.joshcunnington.com/join/ABCD`) plus the 4-letter code. Joined team names appear live on the TV.
3. **Join** — One phone per team. Phone scans QR → enters team name (unique, max ~30 chars) → server issues a team token stored in `localStorage`, binding the team to that phone. Reopening the link on the same phone restores the team. A second device cannot join as an existing team; if a phone dies, the QM issues a one-time **rejoin code** for that team from admin, which moves the team to a new phone.
4. **Each round** — QM opens Round N and reads out its questions. The team phone shows one text box per question (with marks available shown, e.g. "(3 marks)"). Answers autosave (debounced ~500 ms) with a "Saved" tick.
5. **Changing answers** — Teams can change any answer in any open round as often as they like. The phone shows a tab per open round so teams can go back to earlier rounds.
6. **Locking** — The QM decides when answers become final: lock a round individually (e.g. when moving on) or leave rounds open and **Lock all** at the end of the asking phase. Late edits are rejected server-side. A locked round can be reopened if locked by mistake.
7. **Picture rounds** — See section 4.
8. No answers or scores are shown to anyone during Phase A.

### Phase B — Answers and marking (end of the night)

9. QM starts the answers phase (requires all rounds locked). The TV shows "Answers" and works through Round 1 Q1, Q2 … then Round 2, and so on.
10. **Reveal** — QM presses **Reveal**. The TV shows every team's answer to that question at once in a grid of cards (picture shown alongside for picture rounds). Nothing is visible to anyone beforehand.
11. **Mark** — On admin the QM sees the same cards and awards marks per team:
    - 1-mark question: **✓ / ½ / ✗** buttons.
    - Multi-mark question: a stepper of **0, ½, 1, 1½ … max** (e.g. 0–3), with ✓ as a shortcut for full marks.
    - TV feedback is immediate: **green** with a tick for full marks, **amber** with the score (e.g. "2 / 3" or "½") for part marks, **red** with a cross for zero. Changing a mark updates the TV instantly.
12. **Dock** — QM taps Dock on a card, enters points to deduct and an optional reason. The TV shows a red **"−1" penalty badge** on that team's card (and the reason, if given). Docks are separate from marks, so a team can be wrong *and* docked.
13. **Show correct answer** — optional; puts the crib answer on the TV.
14. **Between rounds** — optional scoreboard after each round's answers, building to the final scoreboard. Team phones show their own running total as marks come in.

## 3. Scoring

- Each question has `max_marks` (default 1, any multiple of ½).
- QM awards `0 ≤ marks ≤ max_marks` in steps of ½.
- Docks are negative, recorded with optional reason, shown on the TV.
- Manual adjustments (bonus or correction, + or −) with reason, admin-only unless the QM chooses to show the scoreboard afterwards.
- **Score = Σ marks − Σ docks + Σ adjustments.**
- Ties on the final scoreboard are shown as joint positions; QM can run a tie-breaker outside the app and add an adjustment.

## 4. Picture rounds

- **Setup**: QM uploads one image per question in admin. The browser produces two versions before upload: a **TV version** (max 1920 px, WebP/JPEG, target < 800 KB) and a **phone thumbnail** (~240 px, < 30 KB).
- **TV — big pictures**: while a picture round is open, the TV shows the pictures large. Two layouts, QM's choice per round:
  - **Grid** — all pictures at once, numbered, sized to fill the screen (good for up to ~10).
  - **One at a time** — a single full-screen picture with its number; QM steps through with ← / →, or sets it to auto-cycle (e.g. every 15 s).
- **Phone — small thumbnails**: each answer box has the matching small thumbnail beside it with its number, so teams know which picture they are answering. The phone is for reference only; the TV is where teams look at the detail.
- **Security**: each picture is fetched by a random 128-bit key. Admin sees keys at once; the TV and phones are only sent them once that round is opened, so nobody can peek in advance by guessing URLs. Replacing a picture issues a new key. The server checks file type by its bytes (JPEG/PNG/WebP only) and caps sizes (TV ≤ 1.5 MB, thumbnail ≤ 100 KB).
- **During answers**: the TV shows the picture (large) next to the teams' answers for that question.
- **Storage**: images are stored inside the quiz's Durable Object (SQLite blob, ≤ 2 MB per value, hence the compression). No extra service needed. If larger or many images are needed later, move to Cloudflare R2 (free tier 10 GB, but may require a payment card on the Cloudflare account).

## 4a. Leaving the quiz page ("away" tracking)

Deters teams from looking answers up on the answering phone. It is evidence, not proof, and never deducts points by itself.

- **What counts**: while any round is open, the team's answer page is not on screen — tab or app switch, home screen, closing the browser, or the screen locking (the browser cannot tell these apart). Absences under **2 seconds** are ignored.
- **How it is measured**: server-side, using server time, so a phone cannot under-report:
  - the page reports `away.start` when it is hidden and `away.end` when it is visible again (Page Visibility API);
  - if the phone's connection drops instead (common when a phone locks), the disconnect and reconnect times are used.
  - An absence still running when the round locks is closed at the lock time.
- **Teams are told up front**: the join screen and answer sheet say "Leaving this page during a round is logged and shown on the TV."
- **TV**: during the asking phase, a strip along the bottom lists teams that have left the page in the current round, e.g. "Away from the quiz page: [Team 3] 2× · [Team 5] 1×", updating live. During the answers phase, each team's answer card shows a phone-off badge with that round's count.
- **Admin**: a marker beside the team in the live answers table with count and total time per round; tap it for each absence's start time and length. The QM decides whether to dock points.
- **Limit**: only the answering phone is watched. Other phones at the table are not.

## 5. Key design decisions

- **Real-time push is essential** (simultaneous reveal, instant feedback): WebSockets. The server is the single source of truth; every screen renders state it is sent.
- **Simultaneous reveal is enforced server-side**: the TV never receives a question's answers until the QM reveals it; team phones never receive other teams' answers.
- **Answers are saved as typed**, not "submitted". Lock = final answer.
- **Marks, docks and adjustments are separate records** — clean audit trail for disputes.
- **TV layout**: team name + answer in large type, auto-fitting grid for ~4–30 teams. Blank answers shown as "—".
- **Offensive answers**: QM previews each question's answers on admin before revealing and can hide individual answers from the TV.
- **Marking pace**: the answers phase is long (e.g. 6 rounds × 10 questions). Admin has keyboard shortcuts (→ next, 1–9 to pick a team card, ✓/✗/½ keys) and a fuzzy-match hint highlighting answers close to the crib answer. The hint is a suggestion only; nothing is pre-marked.
- **No accounts.** Teams identified by a random token; QM by a PIN stored as a Cloudflare secret.

## 6. Hosting: Cloudflare (free) + GitHub

A normal Node/Socket.IO server can't run on Cloudflare, and GitHub Pages is static-only, so the app is built natively for Cloudflare:

| Piece | Service | Free-tier position |
|---|---|---|
| Source code, issues | GitHub repo | Free |
| CI/CD | GitHub Actions → `wrangler deploy` on push to `main` | Free (2,000 min/month on private repos) |
| Static pages (TV, team, admin) | Cloudflare Workers static assets | Free; asset requests don't count towards limits |
| API + WebSockets | Cloudflare Worker | Free: 100k requests/day |
| Quiz registry | `Registry` Durable Object (single instance) | Same free allowance |
| Live quiz state, answers, images | **Durable Object** (one per quiz) with built-in SQLite storage and the WebSocket Hibernation API | Free plan: 100k requests/day, 5 GB storage. Incoming WebSocket messages billed at 20:1 |
| Domain | `quiz.joshcunnington.com` as a Worker Custom Domain | Free; TLS automatic |

A Durable Object is a single stateful instance per quiz that every phone, the TV and admin connect to — one authoritative copy of the quiz, broadcasting changes. Hibernation means it costs nothing while idle.

**Domain**: `joshcunnington.com` is already on Cloudflare, so `quiz.joshcunnington.com` is attached directly to the Worker as a Custom Domain (declared in `wrangler.toml`; Cloudflare creates the DNS record and TLS certificate). No changes to the rest of the domain.

**Secrets**: `ADMIN_PIN` via `wrangler secret put`; `CLOUDFLARE_API_TOKEN` in GitHub Actions secrets. Nothing sensitive in the repo. Quiz content (questions, images) lives only in Cloudflare storage, never in the repo, so it can't leak via GitHub.

**Caveats**: Worker CPU capped at 10 ms per request on the free plan — fine for this workload since image resizing happens in the browser. Free-tier figures should be rechecked against Cloudflare's pricing pages before go-live.

## 7. Tech stack

- **Language**: TypeScript throughout.
- **Back end**: Cloudflare Worker (routing, auth, static assets, image serving) + `QuizRoom` Durable Object (state, SQLite, WebSockets).
- **Real-time**: raw WebSockets via the Hibernation API. Small client wrapper for auto-reconnect and resync.
- **Front end**: Svelte + Vite, built to static assets served by the Worker.
- **QR code**: generated in the browser on the TV page (`qrcode` package).
- **Local dev**: `wrangler dev` runs Worker + Durable Object + SQLite locally.

## 8. Data model (SQLite inside each quiz's Durable Object)

The Durable Object is addressed by quiz code (`idFromName(code)`), so each quiz has its own isolated database.

```
quiz        (code, title, phase: setup|lobby|asking|answers|finished,
             current_round_id, current_question_id, created_at)
round       (id, number, title, type: standard|picture,
             status: pending|open|locked|revealing|done)
question    (id, round_id, number, text?, expected_answer?, max_marks REAL DEFAULT 1,
             image_id?)
image       (id, question_id, variant: tv|thumb, mime, bytes BLOB, width, height)
team        (id, name UNIQUE, token, rejoin_code?, created_at)
answer      (id, team_id, question_id, text, updated_at,
             marks_awarded REAL NULL, hidden_on_tv BOOLEAN)
deduction   (id, team_id, question_id?, points REAL, reason?, created_at)
adjustment  (id, team_id, points REAL, reason?, created_at)
absence     (id, team_id, round_id, started_at, ended_at?, source: hidden|disconnected)
            -- only absences ≥ 2 s are counted or shown
```

A small `Registry` Durable Object (single instance) lists quiz codes so the admin can find past quizzes, and throttles admin PIN guessing (5 wrong PINs → 10-minute lockout). No KV namespace needed.

## 9. Real-time messages (WebSocket, JSON)

Each socket is tagged on connect with its role (`tv`, `admin`, `team:<id>`); the Durable Object filters broadcasts by tag.

| Message | From → To | Payload |
|---|---|---|
| `team.joined` | server → tv, admin | team list |
| `round.opened` / `round.locked` / `round.reopened` | server → all | round, questions, image URLs |
| `answer.save` | team → server | questionId, text (rejected if round not open) |
| `answer.saved` | server → that team, admin | ack / live feed for QM |
| `tv.pictures` | admin → server → tv | layout (grid / single / auto-cycle), current picture |
| `phase.answers` | admin → server → all | start of answers phase |
| `reveal.question` | admin → server → tv, admin | all teams' answers for that question |
| `mark.set` | admin → server → tv, admin, that team | answerId, marks |
| `deduction.add` / `deduction.remove` | admin → server → tv, admin, that team | teamId, points, reason |
| `answer.hide` | admin → server → tv | answerId |
| `scoreboard.show` | admin → server → tv, teams | standings |
| `away.start` / `away.end` | team → server | page hidden / visible again (server timestamps them) |
| `away.updated` | server → tv, admin | per-team absence count and total time for the current round |
| `state.sync` | server → any client on (re)connect | full current state for that role |

`state.sync` on reconnect makes the app robust to dropped connections and phone screen locks.

## 10. Admin page features

- Quiz setup: rounds (standard/picture), questions, crib answers, marks per question, image upload.
- Control bar: Open round · Lock round · Lock all · Reopen round · Pictures on TV (grid / one at a time / auto-cycle) · Start answers · Reveal next · Show correct answer · Show scoreboard.
- **All answers view**: teams × questions table, live-updating; filter by round.
- Marking panel: cards with ✓ / ½ / ✗ (or 0–max stepper) / Dock / Hide; keyboard shortcuts.
- Team management: rename, remove, issue rejoin code.
- Score adjustments with reason.
- CSV export of all answers, marks, docks and scores.

## 11. Build milestones

1. **Skeleton** — Wrangler project, Worker routing, `QuizRoom` Durable Object with SQLite schema, three empty pages, PIN auth on admin. GitHub Actions deploy to `*.workers.dev`.
2. **Domain** — Custom Domain `quiz.joshcunnington.com` bound to the Worker.
3. **Setup & join** — quiz/round/question editor, QR on TV, team name entry, one-phone binding, rejoin codes.
4. **Asking phase** — open/lock/lock all/reopen, round tabs on phone, autosaving editable answers, admin live answers table, away tracking (TV strip + admin marker).
5. **Picture rounds** — browser-side TV + thumbnail versions, upload, protected serving, phone thumbnails, TV grid / single / auto-cycle display.
6. **Answers phase** — sequential reveal across all rounds, ½ and multi-mark marking with instant green/amber/red TV feedback, docks with TV penalty badge, hide-on-TV, show correct answer.
7. **Scoring** — scoreboards (per round and final), adjustments, CSV export.
8. **Polish** — TV animations/sounds, keyboard shortcuts, fuzzy-match hints, testing on a real TV, iOS Safari and Android Chrome.
9. **Dry run** — full rehearsal with 5+ phones, including disconnects, a dead-phone rejoin and a lock/reopen.

## 12. Testing

- Unit tests for scoring (½ marks, multi-marks, docks, adjustments, ties).
- Away tracking: under-5-second absences ignored, disconnect gaps counted, open absences closed at lock, only counted while a round is open.
- Durable Object integration tests with `@cloudflare/vitest-pool-workers` (join, one-phone binding, save, lock rejects late edits, reveal only after QM action, image access control).
- Playwright end-to-end against `wrangler dev`: one TV, one admin and several team browser contexts running a full quiz.

## 13. Decisions

Settled:
- All rounds are asked first; all answers are revealed and marked at the end, question by question.
- Teams can change answers freely until the QM locks (per round or all at once).
- Half marks and multi-mark questions supported.
- One phone per team (QM can move a team to a new phone with a rejoin code).
- Docked points shown on the TV.
- Picture rounds: big pictures on the TV, small thumbnails on the phone.
- Away tracking: teams leaving the quiz page during an open round are shown on the TV and admin; absences under 2 seconds ignored; no automatic penalty.
- Cloudflare free tier hosting (domain already on Cloudflare), GitHub for code and CI, served at `quiz.joshcunnington.com`.

Nothing open. Next step: create the GitHub repo and start milestone 1.
