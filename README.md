# Meta Ads Engine on DNotifier

Enter a brand's website. Nine agents on DNotifier pull the real Google ads the brand's competitors pay for,
find the angles they miss, and write Meta ad sets grounded in the brand's own pages. A human approves
the angles before any copy is written. Built from `dnotifier-ads-engine-plan.html` (18 Dec 2026).

## Run

```bash
npm install
cp .env.example .env              # add DNOTIFIER_APP_ID, DNOTIFIER_SECRET, SERPAPI_KEY
npm start                         # http://localhost:3000
```

Offline, no keys, no quota (synthetic `.example` brand and competitors in `fixtures/`):

```bash
npm run dev                       # FIXTURES=1 MOCK_LLM=1, open http://localhost:3000, brand URL https://ridgebackboots.example/
npm run e2e:mock                  # 18 HTTP-level checks: pause, reject loop, edit+approve, reviewer catch, CSV
npm test                          # unit tests
```

## Supabase: sign-in + saved campaigns

1. In your Supabase project, run `supabase/migrations/0001_campaigns.sql` (SQL editor or `supabase db push`).
2. Put the project URL and anon/publishable key in `.env` as `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
3. Restart. The UI now asks users to sign in; every finished run is saved to `campaigns` and listed under
   "Previous campaigns" (open, delete). The server calls Supabase with the user's own token, so Row Level
   Security keeps each user to their own rows. No service-role key is used.

Leave both unset and the app runs open with no history (as before). For tests without a real project:
`node scripts/fake-supabase.mjs` (anon key `fake-anon-key`) and `E2E_SUPABASE=1 npm run e2e:mock`.

## Flags (.env)

| Flag | Effect |
|---|---|
| `MOCK_LLM=1` | Agents return deterministic mock JSON (no DNotifier AI quota). Uses the local runtime. |
| `FIXTURES=1` | Brand pages + SerpApi read from `fixtures/`. |
| `DEMO_MODE=1` | SerpApi read only from `cache/serpapi/`; a miss is an error, never a network call. |
| `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` | Optional shared password in front of everything (for deploys). |
| `SEED_BAD_CLAIM=1` | Plants "Rated #1 by 50,000 hikers" in ad set 1 so the Reviewer loop is visible (also a checkbox in the UI). |

## Phase 0 spikes (need keys)

```bash
npm run spike:all                              # connect + limits, runAgents shape + resume, KB, vision, waitForMessage
node scripts/spike-serpapi.mjs "hiking boots" rei.com   # 3 SerpApi searches, saves fixtures/serpapi/real__*.json
```

Each prints PASS / FAIL with the fallback from the plan. After `spike-dnotifier`, check the raw `sendAI`
reply shape against `extractText()` in `server/dnotifier.js`. After `spike-serpapi`, check the field
names against the normalizer in `server/tools/serpapi.js`.

## Layout

```
server/index.js          Express: POST /runs, GET /runs/:id, GET /runs/:id/events (SSE), POST /runs/:id/approve, GET /runs/:id/export.csv
server/workflow.js       9-step entry: fan-outs, human gate (max 3 strategy rounds), reviewer loop (max 2 rewrites, failed entries only)
server/dnotifier.js      DNotifier client (http, or ws for approvals) + local runtime with the same ctx surface
server/llm.js            ctx.sendAI with explicit model, JSON schema validation, one retry
server/agents/           brandAnalyst, scout, adResearcher, gapAnalyst, strategist, copywriter, reviewer, packager
server/tools/            webFetch (2,000-word cap), serpapi (3 engines as DNotifier tools + normalizer), cache (7-day, DEMO_MODE)
server/prompts/          one .md per LLM task
server/schemas/          Ajv schemas for every agent output
web/                     plain JS UI: run form, agent board, ad wall, angle approval, Meta-style ad cards, CSV
```

## Models

gpt-4o-mini: Brand Analyst, Ad Researcher summary, Reviewer judge/rules, Packager. gpt-4o: Scout keywords,
image-ad reading, Gap Analyst, Strategist, Copywriter. Every call passes `provider: "open_ai"` and `model`
(the account default is deprecated gpt-3.5-turbo).

## Reviewer checks

1. unsupported_claim: claim's sourceUrl must be a page we read; every number must appear on that page;
   low word coverage fails; borderline goes to a gpt-4o-mini judge with the best passage. Also flags any
   number in the copy not found on any brand page.
2. rule: superlatives (deterministic) + other brand rules (gpt-4o-mini).
3. too_close: word-trigram similarity ≥ 0.4 to any competitor ad.
4. competitor_named: competitor names / domain roots.

## Not done yet (needs keys or event decisions)

- Phase 0 spikes not run: no DNotifier or SerpApi keys on this machine. The real (non-mock) path is untested.
- Real SerpApi fixtures and the demo-brand cache (Phase 5) need a SerpApi key and the 3 chosen demo brands.
- Live progress uses SSE; DNotifier realtime for UI events waits on the spike.
- Image generation not included (open decision); visual prompts only.
