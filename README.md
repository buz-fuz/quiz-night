# Quiz Night

In-person pub quiz web app: TV display, team phones, quiz master admin. Runs on Cloudflare Workers + Durable Objects (free plan).

See [PLAN.md](PLAN.md) for the full plan and [the wireframes](https://claude.ai/artifact/CqgwRCdc994AH8GdkgU7dK).

## Pages

| Path | Who |
|---|---|
| `/tv/CODE#key=…` | Venue TV. Needs the quiz's TV key (in the admin page's **Open TV screen** link) or a browser signed in as quiz master |
| `/join/CODE#k=…` | Team phone: the TV's QR code points here and its key lets the team straight in. `/join/CODE` without the key only asks to join; the quiz master lets them in from the Teams tab |
| `/team/CODE` | Team phone: answer sheet |
| `/admin` | Quiz master: PIN login, create and manage quizzes |

## Local development

Needs Node 22.

```sh
npm install
cp .dev.vars.example .dev.vars   # set ADMIN_PIN for local use
npm run dev                      # builds the front end and runs wrangler dev on http://localhost:8787
npm test                         # Worker and Durable Object tests (run `npm run build` first)
npm run typecheck
```

For hot reload of the front end, run `npx wrangler dev` in one terminal and `npm run dev:web` in another, then use the Vite URL.

## Deployment (one-off setup)

Pushes to `main` run the tests and deploy to `quiz.joshcunnington.com` via GitHub Actions.

1. **Cloudflare API token** — Cloudflare dashboard → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers**. Scope it to your account and the `joshcunnington.com` zone.
2. **GitHub secrets** — repo Settings → Secrets and variables → Actions → New repository secret:
   - `CLOUDFLARE_API_TOKEN` — the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID` — shown on the Cloudflare dashboard (Workers & Pages overview, right-hand side)
3. **Admin PIN** — after the first deploy, set the quiz master PIN (use 6+ characters):
   ```sh
   npx wrangler secret put ADMIN_PIN
   ```
   or in the dashboard: Workers & Pages → quiz-night → Settings → Variables and Secrets → add a Secret named `ADMIN_PIN`.

Until the two GitHub secrets exist, the deploy job is skipped with a warning; tests still run.
