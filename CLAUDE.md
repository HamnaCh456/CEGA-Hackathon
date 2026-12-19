# Meta Ads Engine on DNotifier (CEGA Hackathon)

Context for any Claude session working on this project. Last updated 2026-12-18.

## What this is

A hackathon multi-agent app built on **DNotifier** (Pro plan), which is required by the hackathon.
The user enters a brand's website. Nine agents pull the real Google ads that the brand's competitors are paying for,
find the angles those competitors miss, and write ready-to-run **Meta ad sets** grounded in the brand's own pages.
A human approves the angles before any copy is written. A Reviewer checks every claim against the brand's pages
and sends failed ads back for a rewrite.

This project is **unrelated to GCL** (Gut-health / gcl-app-main). Do not read, change or use GCL code, memory,
Supabase projects or deploy rules here.

## Where things live

| What | Where |
|---|---|
| **The app (main code)** | `/Users/chan/code/ads-engine`. Git remote `origin` = team repo, working branch `app` (pushed 2026-12-18). |
| Team GitHub repo | https://github.com/HamnaCh456/CEGA-Hackathon (push access as `AbubakrChan`) |
| Other branches | `plan-and-dnotifier-spikes` (plan + 2 spike scripts, PR #1 open into `main`). The old local clone `/Users/chan/code/CEGA-Hackathon` no longer exists. |
| Build plan | `docs/plan.html` in the GitHub repo; copy at `/Users/chan/Downloads/dnotifier-ads-engine-plan.html` |

Ask the user before every push; never commit `.env`.

## Credentials (all in `.env`, gitignored, never here)

`/Users/chan/code/ads-engine/.env` holds every key the user gave. Read them from there; never copy values into
code, commits, docs or chat.

| Key | What | Status |
|---|---|---|
| `DNOTIFIER_APP_ID`, `DNOTIFIER_SECRET` | DNotifier Pro project | Verified working 2026-12-18 |
| `SERPAPI_KEY` | SerpApi (Google ads data) | Set; real responses saved in `fixtures/serpapi/real__*` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Project `cega-hackathon`; the app uses these | Verified working 2026-12-18 |
| `SUPABASE_SECRET_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` | Admin only: migrations and checks from this machine. The app does not use them. | Verified working 2026-12-18 |

| `GEMINI_API_KEY` | Ad image generation (`gemini-2.5-flash-image`) | Key valid, but **free tier: image quota 0 → HTTP 429**. Billing must be enabled in Google AI Studio. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Email campaigns via Gmail SMTP (app "kryptonions") | Set; not yet used for a real send |
| `EMAIL_SIGNING_SECRET`, `APP_URL` | Signs unsubscribe links; public app address for email links | Secret set; `APP_URL` empty until deployed |

There's no Serper.dev key; the app uses SerpApi (`SERPAPI_KEY`), a different service.
The Gmail app password and Gemini key were also pasted in chat on 2026-12-18: remind the user once to rotate them.

## Pipeline (9 steps)

1. **Brand Analyst** (gpt-4o-mini): `web.fetch` on the homepage + blogs, outputs a brand profile; pages saved to the knowledge base (KB).
2. **Competitor Scout** (gpt-4o): writes keywords, runs SerpApi Google search ads, outputs the top 5 competitor domains.
3. **Ad Researcher ×5, in parallel** (`ctx.runAgents`): fetches each competitor's ads via SerpApi `google_ads_transparency_center` + `_ad_details`; gpt-4o reads image ads; ads saved to the KB.
4. **Gap Analyst** (gpt-4o): finds which angles competitors overuse and which nobody uses.
5. **Ad Strategist** (gpt-4o): picks 3–4 angles, each with a hero product and a test metric.
6. **Human approval**: approve, edit or reject. Implemented as separate workflow phases (`research` / `angles` / `write`, each a `notifier.runWorkflow` call with carried-over state), not `ctx.waitForMessage`, so each phase fits one serverless request. A rejection goes back to step 5 (max 3 rounds).
7. **Copywriter ×angle, in parallel** (gpt-4o): 5 primary texts, 3 headlines, a description, a CTA, a visual prompt, and claims with sources.
8. **Reviewer**: unsupported claims, brand rules, too close to a competitor ad (trigram ≥ 0.4), names a competitor. Failed ads only are rewritten, max 2 rounds.
9. **Packager**: ad cards, the competitor ad wall, CSV export, testing plan.

The code layout, flags and commands are in `README.md`.

## Facts verified against live APIs (2026-12-18)

**DNotifier**
- The key connects, `aiEnabled = true`, `messageSizeLimit = 131072` (128 KB, i.e. Pro).
- Working models: `provider: "open_ai"` with `gpt-4o`, `gpt-4o-mini` and `gpt-4.1-mini`. They use plan credits, with no OpenAI key of our own.
- **The default model is the deprecated `gpt-3.5-turbo`, so every call MUST pass `provider` + `model`.**
- Not on this plan: `anthropic`, `gemini`, `perplexity` ("not available for this subscription"), and the `gpt-4o*-search-preview` models.
- No built-in web search, so competitor data comes from SerpApi, called as DNotifier tools.
- Pricing page limits for Pro: 5,000 AI queries/month, 3,000 words of input and 1,500 words of output per query, 100k-word KB.
- SDK: `@dnotifier-realtime/dnotifier` (v1.1.42). It has `Workflow`, `defineAgent`, `ctx.runAgent(s)`, `ctx.sendAI`, `ctx.addDocument` / `ctx.search`, `ctx.waitForMessage`, `notifier.tools.register`, `notifier.mcp.connect`, and checkpoints/resume.
- Docs: https://dnotifier.gitbook.io/product-docs

**Google ads data**
- Google has no official Ads Transparency Center API. Its BigQuery dataset covers only the EU and Turkey and has no ad text.
- We use SerpApi: the `google` engine (its `ads` field), `google_ads_transparency_center` and `google_ads_transparency_center_ad_details`. The free tier is 250 searches/month and one run uses about 25, so **always cache** (`cache/serpapi/`, `DEMO_MODE=1` on demo day).

**Supabase (sign-in + saved campaigns)**
- The working project is **`cega-hackathon`**, ref `orsvkkiczmyvjpkveltg`, region `eu-west-1`, Postgres 17. It was empty (0 public tables) on 2026-12-18.
- The user's access token and the `sb_secret_...` key both work on that project (read-only checks passed).
- The ref the user first gave, `ldnxpfiovbctpwingwhb` (ap-southeast-1), is **not** reachable with these credentials (403/401). Ask which project to use if this comes up.
- Applied: `0001_campaigns.sql` (campaigns, RLS) and `0002_email_and_images.sql` (`email_unsubscribes`, `email_unsubscribe()` RPC for anon, `email_sends`, public `ad-images` bucket with per-user folders). Applied via the Management API `database/query` endpoint.
- **Not applied:** `0003_campaigns_update.sql` (lets users update their own campaign, so a regenerated image is saved). Auto mode blocked applying it without explicit OK; ask the user.
- The app uses `SUPABASE_URL` + `SUPABASE_ANON_KEY` (publishable key), never the secret key.

## Status

- Done 2026-12-18: hash-routed pages (`#/`, `#/new`, `#/run`, `#/approve`, `#/competitors`, `#/ads`, `#/email`) with sidebar UI; step 10 Image Artist (`server/images.js`, Gemini, mock SVG in MOCK_LLM); email campaigns (`server/email.js`: CSV upload, preview, batches of 20 via nodemailer/Gmail, signed one-click unsubscribe, dry run in mock mode or `EMAIL_DRY_RUN=1`).
- Done earlier: the full 9-agent workflow, mock LLM + fixtures mode, the web UI, SSE progress, CSV export, Supabase sign-in + campaigns code, Vercel config, `npm test`, `npm run e2e:mock` (18 checks).
- `.env` now has DNotifier + SerpApi keys set (values not recorded here). Real SerpApi responses are saved in `fixtures/serpapi/real__*.json`.
- To do next:
  1. Run `npm run spike:all`. Check the `sendAI` reply shape against `extractText()` and the SerpApi fields against the normalizer.
  2. Run one real end-to-end run with `MOCK_LLM=0 FIXTURES=0`.
  3. Apply the Supabase migration (with the user's OK) and set `SUPABASE_URL` / `SUPABASE_ANON_KEY`.
  4. Pick 3 demo brands, fill the cache, rehearse the 3-minute demo (script in the plan).
  5. Move the code into the CEGA-Hackathon repo and push (with the user's OK).

## Rules for this project

- **Secrets:** the DNotifier secret, the SerpApi key, and the Supabase secret key + access token go only in `.env`, never in commits, browser code, logs or docs. Several keys were pasted in chat on 2026-12-18 and should be rotated; remind the user once.
- Always pass `model` on every DNotifier AI call. Keep `gpt-4o-mini` as the default to save quota.
- Protect the SerpApi quota: use the cache and fixtures; call the live API only when needed.
- Before claiming something works, run it and show the output (`npm test`, `npm run e2e:mock`, the spikes).
- Ask before pushing to GitHub, applying database migrations or deploying.
