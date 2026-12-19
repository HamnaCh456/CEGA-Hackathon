# Meta Ads Engine on DNotifier

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo-thumbnail.png" alt="Watch the demo: 9 AI agents turn one URL into verified Meta ads (2:34, with voiceover)" width="100%"></a>
</p>

<p align="center"><b><a href="docs/demo.mp4">▶ Watch the demo (2:34, with voiceover)</a></b> · a live run on allbirds.com · 9 agents on the DNotifier SDK</p>

Enter a brand's website. Agents running on **[DNotifier](https://dnotifier.gitbook.io/product-docs)** pull the
real Google ads the brand's competitors pay for, find the angles they miss, and write Meta ad sets grounded in
the brand's own pages. A human approves the angles before any copy is written. A Reviewer checks every claim
against the brand's pages. **Gemini** draws an image for every ad set, and the finished ads can be emailed
to the brand's customer list.

Built for the CEGA Hackathon. Code: **https://github.com/HamnaCh456/CEGA-Hackathon**

## What the demo shows

The video is a real run on **allbirds.com**: real DNotifier agents, real Google ad data, narrated (voiceover
generated with the open-source Kokoro TTS model). Only the waiting time is sped up. Ad images are the app's
labelled demo creatives because the Gemini key is on the free tier. From one URL, the agents:

- pulled **48 live Google ads from 4 competitors** bidding on the same searches,
- found the gap: competitors pile onto *quality and durability*, nobody leads with *sustainability* or *free shipping*,
- paused for a human to approve 3 angles built on those gaps,
- wrote **3 ready-to-run Meta ad sets** (5 primary texts, 3 headlines, CTA, image each), every claim linked to the
  Allbirds page it came from,
- and the Reviewer caught unsupported claims (including one we planted on purpose) and had them rewritten
  before anything reached the user. All 3 ad sets ended verified.

Why it matters: competitors have already spent money learning which ads work. Ads Engine turns that public
evidence into differentiated, fact-checked ads in minutes instead of days of research and copywriting.

## Multi-agent: 9 agents on the DNotifier SDK

The whole pipeline is a **multi-agent workflow built with the [DNotifier](https://dnotifier.gitbook.io/product-docs)
SDK** (`@dnotifier-realtime/dnotifier`). It consists of **9 agents**, two of which fan out into parallel agents:

| # | Agent | What it does | DNotifier feature |
|---|---|---|---|
| 1 | Brand Analyst | Reads the brand's site: products, tone, provable claims | `defineAgent`, web tool, `ctx.addDocument` |
| 2 | Competitor Scout | Writes keywords, finds who buys Google ads on them | `ctx.sendAI`, SerpApi as a DNotifier tool |
| 3 | Ad Researcher ×5 | Pulls each competitor's live ads, in parallel | `ctx.runAgents` (parallel fan-out) |
| 4 | Gap Analyst | Angles everyone overuses vs. angles nobody runs | `ctx.sendAI` (gpt-4o), knowledge base `ctx.search` |
| 5 | Ad Strategist | 3–4 angles, each with a hero product and test metric | `ctx.sendAI` (gpt-4o) |
| 6 | Human approval | Workflow stops until a person approves, edits or rejects | phased `notifier.runWorkflow` runs with carried-over state |
| 7 | Copywriter ×angle | Writes the ad set for each approved angle, in parallel | `ctx.runAgents` |
| 8 | Reviewer | Checks claims against the site; failed ads go back for rewrite | knowledge base `ctx.search`, loop |
| 9 | Packager | Ad cards, CSV for Ads Manager, testing plan | final `Workflow` step |

After the workflow, an Image Artist step draws one feed image per ad set with Gemini.

## Built with

| | What it does here |
|---|---|
| **[DNotifier](https://dnotifier.gitbook.io/product-docs)** (Pro) | Runs the multi-agent workflow: `Workflow`, `defineAgent`, parallel `ctx.runAgents`, the human approval gate, the knowledge base, and every LLM call (`ctx.sendAI` with OpenAI `gpt-4o` / `gpt-4o-mini` on plan credits). SerpApi and the web fetcher are registered as DNotifier tools. |
| **[Gemini](https://ai.google.dev/)** (`gemini-2.5-flash-image`) | Generates one square Meta feed image per ad set from the Copywriter's visual prompt. If Gemini is unavailable (no key, quota, error) the app draws a labelled demo creative instead, so a run never fails on images. |
| **[GitHub](https://github.com/HamnaCh456/CEGA-Hackathon)** | Source code, branches and pull requests for the team. |
| SerpApi | Google search ads and the Google Ads Transparency Center (competitor ad data). |
| Supabase | Sign-in, saved campaigns, the unsubscribe list and the send log (Row Level Security), and Storage for ad images. |
| Gmail (SMTP, app password) | Sends the email campaigns. |

## The pipeline in detail

1. **Brand Analyst** reads the homepage and blog/about pages and builds a brand profile.
2. **Competitor Scout** writes search keywords and finds who is buying Google ads on them.
3. **Ad Researchers ×5, in parallel** pull each competitor's live ads (image ads are read by gpt-4o).
4. **Gap Analyst** finds angles everyone overuses and angles nobody uses.
5. **Ad Strategist** proposes 3–4 angles, each with a hero product and a test metric.
6. **Human approval**: approve, edit or reject (a rejection goes back to step 5, max 3 rounds).
7. **Copywriters ×angle, in parallel** write 5 primary texts, 3 headlines, a description, a CTA, a visual prompt and sourced claims.
8. **Reviewer** checks claims against the brand's pages, brand rules, similarity to competitor ads and competitor names; failed ads only are rewritten (max 2 rounds).
9. **Packager** builds the ad cards, the competitor ad wall, a CSV for Ads Manager and a testing plan.
10. **Image Artist** makes one image per ad set with Gemini (demo creative as fallback).

Then **Email customers**: upload a CSV of `name,email`, pick an ad, edit the subject and message
(`{name}` becomes each person's first name), preview it, and send through Gmail in batches of 20.
Every email has a signed one-click unsubscribe link; unsubscribed people are skipped and every send is logged.

## The app

One page per step, in a sidebar: **Campaigns**, **New campaign**, **Agents** (live board + log),
**Approve angles**, **Competitor ads**, **Your Meta ads**, **Email customers**. The app moves to the next page
by itself as the run advances (form → agents → approval → ads).

## Run

```bash
npm install
cp .env.example .env              # add keys, see below
npm start                         # http://localhost:3000
```

Offline, no keys, no quota (synthetic `.example` brand and competitors in `fixtures/`, demo images, email dry run):

```bash
npm run dev                       # FIXTURES=1 MOCK_LLM=1, open http://localhost:3000, brand URL https://ridgebackboots.example/
npm run e2e:mock                  # 20 HTTP-level checks: pause, reject loop, edit+approve, reviewer catch, CSV
npm test                          # unit tests (workflow, email, images, CSV)
```

## Settings (.env)

| Key | Effect |
|---|---|
| `DNOTIFIER_APP_ID`, `DNOTIFIER_SECRET` | DNotifier project (required for real runs). |
| `SERPAPI_KEY` | Competitor ad data. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Sign-in, campaigns, images, email lists. Unset = open app, no history, no email sending. |
| `GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL` | Ad images. Needs billing enabled on the key (the free tier's image quota is 0). |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Gmail account + app password for email campaigns. |
| `EMAIL_SIGNING_SECRET` | Signs unsubscribe links (any long random string). |
| `APP_URL` | Public address of the app, used in email links. Must be the deployed URL for real sends. |
| `EMAIL_DRY_RUN=1` | Render emails but never send (always on with `MOCK_LLM=1` or without Gmail credentials). |
| `MOCK_LLM=1` | Deterministic mock agents (no DNotifier quota). |
| `FIXTURES=1` | Brand pages + SerpApi read from `fixtures/`. |
| `DEMO_MODE=1` | SerpApi read only from `cache/serpapi/`; a miss is an error, never a network call. |
| `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` | Optional shared password in front of the app (unsubscribe links stay open). |
| `SEED_BAD_CLAIM=1` | Plants an invented claim so the Reviewer loop is visible (also a checkbox in the UI). |

## Supabase

Run the migrations in `supabase/migrations/` in order:

- `0001_campaigns.sql`: saved campaigns, each user sees only their own.
- `0002_email_and_images.sql`: `email_unsubscribes` + `email_unsubscribe()` (called by the server after it verifies a signed link), `email_sends` log, and the public `ad-images` Storage bucket (each user writes only to their own folder).
- `0003_campaigns_update.sql`: lets a user update their own campaign, so a regenerated image is saved.

The server calls Supabase with the signed-in user's own token, so Row Level Security applies. The app never
uses the service-role key. `scripts/backfill-demo-images.mjs` is a one-off admin script (service key, this
machine only) that gives saved campaigns without images a demo creative.

## Layout

```
server/index.js          Express: /api/run (NDJSON stream per phase), /api/campaigns, /api/images, /api/email, /api/unsubscribe, static UI
api/                     the same handlers as Vercel functions
server/workflow.js       steps 1–9 on DNotifier: fan-outs, human gate, reviewer loop (failed entries only)
server/dnotifier.js      DNotifier client + local runtime with the same ctx surface (mock mode)
server/agents/           brandAnalyst, scout, adResearcher, gapAnalyst, strategist, copywriter, reviewer, packager
server/images.js         step 10: Gemini image generation, upload to Supabase Storage
server/demoImage.js      demo creatives drawn in code (SVG → PNG) when Gemini is unavailable
server/email.js          email template, Gmail sending (nodemailer), signed unsubscribe links
server/tools/            webFetch (2,000-word cap), serpapi (3 engines as DNotifier tools + normalizer), cache
server/prompts/          one .md per LLM task
server/schemas/          JSON schemas for every agent output
web/                     plain JS UI, hash-routed pages, no build step
```

## Models

On DNotifier: gpt-4o-mini for the Brand Analyst, Ad Researcher summary, Reviewer judge/rules and Packager;
gpt-4o for Scout keywords, image-ad reading, Gap Analyst, Strategist and Copywriter. Every call passes
`provider: "open_ai"` and `model` (the account default is the deprecated gpt-3.5-turbo).
On Gemini: `gemini-2.5-flash-image` for ad images.

## Reviewer checks

1. unsupported_claim: a claim's source must be a page we read and every number must appear on it; borderline cases go to a gpt-4o-mini judge.
2. rule: superlatives (deterministic) + other brand rules (gpt-4o-mini).
3. too_close: word-trigram similarity ≥ 0.4 to any competitor ad.
4. competitor_named: competitor names / domain roots.
