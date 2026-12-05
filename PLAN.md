# Quiz Night — Build Plan

An in-person pub-quiz web app. One shared TV screen, one phone per team, one quiz master (QM) laptop/tablet.

## 1. Screens

| Route | Device | Purpose |
|---|---|---|
| `/tv` | Venue TV (laptop on HDMI, browser full-screen) | Lobby with QR code + joined teams; "answers open" status; the reveal/marking display; scoreboard |
| `/join/:quizCode` | Team phone (via QR) | Enter team name → redirects to team page |
| `/team` | Team phone | Plain-text answer boxes for the current round; autosaves; locks when the QM closes the round; shows team's score after marking |
| `/admin` | QM device (PIN-protected) | Set up quiz, control flow, view all stored answers, mark during reveal, dock points, override scores |

## 2. The evening, step by step

1. **Setup (before the night)** — QM creates a quiz: rounds, number of questions per round, optional question text and expected answer (shown only on admin as a marking crib). Points per question default 1.
2. **Lobby** — TV shows a large QR code (`https://<host>/join/ABCD`) plus a 4-letter code for anyone whose camera won't scan. Joined team names appear live on the TV.
3. **Join** — Phone scans QR → enters team name (unique, max ~30 chars, trimmed) → server issues a team token stored in `localStorage`. If the phone locks or the browser closes, reopening the link restores the team automatically.
4. **Answering** — QM opens Round N. Each team phone shows one text box per question. Answers autosave to the server on every keystroke pause (debounced ~500 ms) with a visible "Saved" tick. Teams can change answers freely while the round is open.
5. **Lock** — QM closes the round. Phones go read-only. Every answer is already in the database; nothing relies on the phone. Late submissions are rejected server-side.
6. **Reveal & mark** — QM steps through the round question by question:
   - QM presses **Reveal Q3**. The TV shows every team's answer to Q3 at once, in a grid of cards (same moment for all; nothing visible to anyone beforehand).
   - On the admin screen the QM sees the same cards, each with ✓ / ✗ / ½ and a **Dock** button.
   - QM taps ✓ → that team's card on the TV immediately turns green with a tick (and optional sound). ✗ → red with a cross. Change of mind → tap again; the TV updates.
   - **Dock** → QM enters points to deduct (e.g. −1, −2) and an optional reason. The TV flashes a "−1" penalty badge on that card. Docks are recorded separately from the answer's mark, so a team can be both wrong and docked.
   - Optional "Show correct answer" button puts the expected answer on the TV.
   - Next question.
7. **Scoreboard** — After the round, QM shows the leaderboard on the TV (running totals, with docks included). Team phones show their own total.
8. Repeat for subsequent rounds; final scoreboard at the end.

## 3. Key design decisions

- **Real-time push is essential** (simultaneous reveal, instant tick/cross). Use WebSockets (Socket.IO) rather than polling. The server is the single source of truth; every screen just renders state it is sent.
- **Simultaneous reveal is enforced server-side**: the TV never receives a question's answers until the QM reveals it, and team phones never receive other teams' answers at all.
- **Answers are stored on the server as typed**, never "submitted" by a button — avoids the classic "we forgot to press submit" dispute. Optional explicit "Final answer" toggle can be added later if wanted.
- **Marks and docks are separate records.** Score = Σ(marks) − Σ(docks) + manual adjustments. Gives a clean audit trail if a team disputes their score.
- **Answer display on the TV**: team name, answer text in large type, auto-fitting grid (handles ~4–30 teams). Blank answers shown as "—".
- **Profanity / offensive answers**: QM has a "hide on TV" toggle per answer card (pre-reveal preview on admin) — needed in a venue setting. Docking handles the scoring side.
- **No accounts.** Teams identified by a random token; QM by a PIN set via environment variable.

## 4. Tech stack (recommended)

- **Server**: Node.js + Express + Socket.IO
- **Database**: SQLite (via `better-sqlite3`) — a single file, zero config, more than adequate for one venue. Easy to back up/export.
- **Front end**: plain HTML/CSS/JS or a light framework (Svelte/Vite). Three small pages; no need for React.
- **QR code**: `qrcode` npm package, generated server-side.
- **Hosting**: a small cloud host (Fly.io / Render / Railway, ~£0–5/month) so phones can connect over mobile data — venue Wi-Fi is the single biggest failure risk. Local-laptop mode (phones on the same Wi-Fi) supported as a fallback.

## 5. Data model

```
quiz        (id, code, title, state, current_round_id, current_question_id, created_at)
round       (id, quiz_id, number, title, status: pending|open|locked|marking|done)
question    (id, round_id, number, text?, expected_answer?, points DEFAULT 1)
team        (id, quiz_id, name UNIQUE per quiz, token, created_at)
answer      (id, team_id, question_id, text, updated_at, mark: null|correct|wrong|half,
             points_awarded, hidden_on_tv BOOLEAN)
deduction   (id, team_id, question_id?, points, reason, created_at)
adjustment  (id, team_id, points, reason, created_at)   -- manual QM overrides
```

## 6. Real-time events (Socket.IO)

Rooms: `tv:<quiz>`, `admin:<quiz>`, `team:<teamId>`.

| Event | From → To | Payload |
|---|---|---|
| `team:joined` | server → tv, admin | team list |
| `round:opened` / `round:locked` | server → all | round, questions |
| `answer:save` | team → server | questionId, text |
| `answer:saved` | server → team, admin | ack / live answer feed for QM |
| `reveal:question` | admin → server → tv, admin | all teams' answers for that question |
| `mark:set` | admin → server → tv, admin, that team | answerId, mark |
| `deduction:add` | admin → server → tv, admin, that team | teamId, points, reason |
| `scoreboard:show` | admin → server → tv, teams | standings |
| `state:sync` | server → any client on (re)connect | full current state for that role |

`state:sync` on reconnect is what makes the app robust to dropped connections and phone screen locks.

## 7. Admin page features

- Quiz setup: rounds, questions, crib answers, points per question.
- Control bar: Open round · Lock round · Reveal next question · Show correct answer · Show scoreboard.
- **All answers view**: table of teams × questions, live-updating while the round is open; filter by round. This is the "store and see all answers" requirement.
- Marking panel (during reveal): answer cards with ✓ / ✗ / ½ / Dock / Hide.
- Fuzzy-match hint: highlight answers that closely match the crib answer (case/spacing/typo-tolerant) — a suggestion only; the QM always decides.
- Team management: rename, remove, merge duplicates (a team that joined twice).
- Score adjustments with reason.
- Export all answers and scores to CSV at the end.

## 8. Build milestones

1. **Skeleton** — Express + Socket.IO server, SQLite schema, three empty pages, PIN auth on admin.
2. **Join flow** — quiz code, QR on TV, team name entry, token persistence and reconnect.
3. **Answering** — round open/lock, autosaving answer boxes, admin live answers table.
4. **Reveal & marking** — reveal per question to TV, ✓/✗/½ with instant TV feedback, docks with TV penalty badge, hide-on-TV.
5. **Scoring** — scoreboard on TV and phones, adjustments, CSV export.
6. **Polish** — TV animations/sounds, large-type layout tested on a real TV, mobile layout tested on iOS Safari and Android Chrome, fuzzy-match hints.
7. **Deploy & dry run** — deploy to cloud host; full rehearsal with 5+ phones including deliberate disconnects.

## 9. Testing

- Unit tests for scoring (marks, half marks, docks, adjustments).
- Integration tests for socket flows (join, save, lock rejects late edits, reveal only after QM action).
- Playwright end-to-end: one TV, one admin and several team browser contexts running a full round.

## 10. Open questions for the QM

1. **Answer per round or per question?** Plan assumes per round (classic answer sheet: all questions open together, locked together). Per-question timing is possible but adds QM workload.
2. **Half marks** — wanted? (Plan includes them; easy to drop.)
3. **One phone per team, or several?** Plan assumes one; multiple devices per team (shared via a team code) is a modest addition, but simultaneous edits need conflict handling.
4. **Picture/audio rounds** — needed? Would require the TV to display media per question.
5. **Hosting** — cloud (recommended) or run from the QM's laptop on venue Wi-Fi?
6. **Docks visible to the room?** Plan shows a penalty badge on the TV (it's part of the fun); could be admin-only instead.
