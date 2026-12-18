// The 9-step workflow. Same entry runs on the DNotifier SDK (real) or the local runtime (MOCK_LLM / no creds).
import { MAX_REWRITE_ROUNDS, MAX_STRATEGY_ROUNDS, config, useDnotifier } from "./config.js";
import { Workflow, defineAgent, LocalWorkflow, getClient, SERVER_USER } from "./dnotifier.js";
import { emit } from "./runs.js";
import { registerSerpTools } from "./tools/serpapi.js";
import { registerWebTool } from "./tools/webFetch.js";

import brandAnalyst from "./agents/brandAnalyst.js";
import scout from "./agents/scout.js";
import adResearcher from "./agents/adResearcher.js";
import gapAnalyst from "./agents/gapAnalyst.js";
import strategist from "./agents/strategist.js";
import copywriter from "./agents/copywriter.js";
import reviewer from "./agents/reviewer.js";
import packager from "./agents/packager.js";

const AGENTS = { brandAnalyst, scout, adResearcher, gapAnalyst, strategist, copywriter, reviewer, packager };

const BAD_CLAIM = { text: "Rated #1 by 50,000 hikers in 2026.", sourceUrl: null };

/** Apply a rewrite to only the failed entries; keep everything the reviewer passed. */
export function mergeRewrite(prev, next, issues) {
  const out = structuredClone(prev);
  const bad = { primaryTexts: new Set(), headlines: new Set(), description: false, claims: false };
  issues.forEach((i) => {
    if (i.field === "primaryTexts" || i.field === "headlines") bad[i.field].add(i.adIndex);
    else if (i.field === "description") bad.description = true;
    else bad.claims = true;
  });
  bad.primaryTexts.forEach((i) => (out.primaryTexts[i] = next.primaryTexts[i]));
  bad.headlines.forEach((i) => (out.headlines[i] = next.headlines[i]));
  if (bad.description) out.description = next.description;
  // Claims follow the final copy: keep the new set's claims plus old ones still present in kept copy.
  const text = [...out.primaryTexts, ...out.headlines, out.description].join(" ").toLowerCase();
  const failedClaims = new Set(issues.filter((i) => i.type === "unsupported_claim").map((i) => (i.detail.match(/"([^"]+)"$/) || [])[1]));
  const keep = (c) => !failedClaims.has(c.text) && (text.includes(c.text.toLowerCase().slice(0, 30)) || next.claims.some((n) => n.text === c.text));
  out.claims = [...new Map([...prev.claims, ...next.claims].filter(keep).map((c) => [c.text, c])).values()];
  return out;
}

// The workflow runs in three phases so each one fits a single serverless request
// (the plan's fallback for the human gate: one run before approval, one after).
//   research: steps 1–5 (brand, scout, researchers, gaps, first strategist round)
//   angles:   step 5 again with the human's rejection feedback
//   write:    steps 7–9 with the approved angles (copywriters, reviewer loop, packager)
async function entry(ctx) {
  const input = ctx.input;
  const { runId, phase } = input;
  Object.assign(ctx.state, input.state || {});

  if (phase === "research") {
    ctx.state.seedBadClaim = Boolean(input.seedBadClaim);
    ctx.state.brand = await ctx.runAgent("brandAnalyst", { input });
    ctx.state.scout = await ctx.runAgent("scout", { input });
    const { results } = await ctx.runAgents(
      ctx.state.scout.competitors.map((c, index) => ({
        name: "adResearcher",
        input: { runId, domain: c.domain, name: c.name, country: input.country, index },
      }))
    );
    ctx.state.research = results;
    ctx.state.gaps = await ctx.runAgent("gapAnalyst", { input });
  }

  if (phase === "research" || phase === "angles") {
    const round = phase === "angles" ? (ctx.state.round || 0) + 1 : 0;
    if (round >= MAX_STRATEGY_ROUNDS) throw new Error(`No angles approved after ${MAX_STRATEGY_ROUNDS} rounds`);
    if (phase === "angles") ctx.state.feedback = String(input.feedback || "Try different angles.").slice(0, 500);
    const { angles } = await ctx.runAgent("strategist", { input: { runId, round } });
    ctx.state.angles = angles;
    ctx.state.round = round;
    emit(runId, "agent", { key: "human", agent: "Human approval", status: "running", startedAt: Date.now(), summary: "waiting for you" });
    emit(runId, "awaiting_approval", { angles, round });
    return ctx.state;
  }

  if (phase !== "write") throw new Error(`unknown phase ${phase}`);
  const approved = input.angles.slice(0, 4).map((a, i) => ({ ...a, id: a.id || `a${i + 1}` }));
  ctx.state.approvedAngles = approved;
  emit(runId, "agent", { key: "human", agent: "Human approval", status: "done", summary: `approved ${approved.length} angles` });
  emit(runId, "approved", { angles: approved });

  // 7: one copywriter per angle, in parallel.
  let adSets = (await ctx.runAgents(approved.map((angle) => ({ name: "copywriter", input: { runId, angle } })))).results;

  if (ctx.state.seedBadClaim || config.seedBadClaim) {
    // Demo/test: plant one invented claim so the reviewer loop is visible.
    adSets[0].primaryTexts[0] = `${BAD_CLAIM.text} ${adSets[0].primaryTexts[0]}`.slice(0, 160);
    adSets[0].claims.push({ ...BAD_CLAIM, sourceUrl: ctx.state.brand.url });
    emit(runId, "log", { agent: "copywriter", msg: "Seeded one invented claim for the reviewer test" });
  }

  // 8: review; failed sets go back to their copywriter (failed entries only), max 2 rounds.
  let review;
  const history = [];
  for (let round = 0; ; round++) {
    review = await ctx.runAgent("reviewer", { input: { runId, adSets, round } });
    history.push(review.reviews);
    emit(runId, "review", { round, reviews: review.reviews });
    if (review.allPassed || round >= MAX_REWRITE_ROUNDS) break;
    const failed = review.reviews.filter((r) => !r.passed);
    const { results: rewrites } = await ctx.runAgents(
      failed.map((r) => ({
        name: "copywriter",
        input: { runId, angle: approved.find((a) => a.id === r.angleId), issues: r.issues, previous: adSets.find((s) => s.angleId === r.angleId), round: round + 1 },
      }))
    );
    adSets = adSets.map((s) => {
      const i = failed.findIndex((r) => r.angleId === s.angleId);
      return i < 0 ? s : mergeRewrite(s, rewrites[i], failed[i].issues);
    });
  }

  // 9: package.
  await ctx.runAgent("packager", { input: { runId, adSets, reviews: review.reviews, rounds: history.length } });
  return ctx.state;
}

let sdkWorkflow = null;
async function getSdkWorkflow() {
  if (sdkWorkflow) return sdkWorkflow;
  const notifier = await getClient();
  registerWebTool(notifier);
  registerSerpTools(notifier);
  const wf = new Workflow({ name: "meta-ads-engine", description: "Competitor Google ads in, grounded Meta ads out", entry, observability: true });
  wf.registerAgents(Object.fromEntries(Object.entries(AGENTS).map(([name, run]) => [name, defineAgent({ name, run, observability: true })])));
  sdkWorkflow = { wf, notifier };
  return sdkWorkflow;
}

const localWorkflow = new LocalWorkflow({ name: "meta-ads-engine", entry }).registerAgents(
  Object.fromEntries(Object.entries(AGENTS).map(([name, run]) => [name, { name, run }]))
);

/** Run one phase. Resolves with { result: state } when the phase finishes. */
export async function startWorkflow(input) {
  if (useDnotifier()) {
    const { wf, notifier } = await getSdkWorkflow();
    return notifier.runWorkflow({ workflow: wf, input, senderId: SERVER_USER });
  }
  if (!config.mockLlm) throw new Error("No DNotifier credentials: set DNOTIFIER_APP_ID/DNOTIFIER_SECRET or MOCK_LLM=1");
  return localWorkflow.run({ input, state: {} });
}

export const runtimeName = () => (useDnotifier() ? "dnotifier" : "local mock");
