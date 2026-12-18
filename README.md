# CEGA Hackathon: Meta Ads Engine on DNotifier

A multi-agent app built on [DNotifier](https://dnotifier.com). The user enters a brand's website. Agents pull the real Google ads its competitors are running, find the angles those competitors miss, and write ready-to-run Meta ads. A human approves the angles, and every claim is checked against the brand's own pages.

**Full build plan:** open [`docs/plan.html`](docs/plan.html) in a browser. It covers the pipeline, agents, DNotifier feature map, SerpApi data, architecture, demo script, schedule and risks.

## Status

- [x] Plan written
- [x] DNotifier key checked: Pro features on, AI enabled, 128 KB messages
- [x] Working models: `open_ai` with `gpt-4o`, `gpt-4o-mini` and `gpt-4.1-mini`, with no OpenAI key of our own
- [ ] Phase 0 spikes: SerpApi fixtures, vision on image ads, `waitForMessage`, knowledge-base search
- [ ] Phase 1 onward: see the plan

## What we know about our DNotifier plan

| Provider / model | Result |
|---|---|
| `open_ai` / `gpt-4o`, `gpt-4o-mini`, `gpt-4.1-mini` | Works |
| No model passed | Fails: the default `gpt-3.5-turbo` is deprecated. **Always pass `model`.** |
| `open_ai` / `*-search-preview` | Not allowed |
| `anthropic`, `gemini`, `perplexity` | "not available for this subscription" |

DNotifier has no built-in web search, so competitor ads come from SerpApi (Google Ads Transparency Center + Google search ads), called as DNotifier tools.

## Setup

Requires Node 20.6 or newer.

```bash
npm install
cp .env.example .env   # fill in DNOTIFIER_APP_ID, DNOTIFIER_SECRET, SERPAPI_KEY
npm run spike:connect    # connects, checks the plan, sends one prompt
npm run spike:providers  # lists which provider/model pairs our plan accepts
```

Keep the App Secret on the server only. Never commit `.env` or put the secret in browser code.
