import { MODELS, config } from "../config.js";
import { callJSON } from "../llm.js";
import { getRun, track } from "../runs.js";
import { searchHits } from "./util.js";
import { coverage, missingNumbers, similarity, sentences, brandTerms } from "../text.js";

const SUPERLATIVE = /(\bbest\b|#\s?1\b|\bnumber one\b|\bworld'?s\b|\bunbeatable\b|\bguaranteed results\b)/i;
const TOO_CLOSE = 0.4;

const fields = (set) => [
  ...set.primaryTexts.map((text, i) => ({ field: "primaryTexts", adIndex: i, text })),
  ...set.headlines.map((text, i) => ({ field: "headlines", adIndex: i, text })),
  { field: "description", adIndex: 0, text: set.description },
];

function locate(set, claimText) {
  const c = claimText.toLowerCase();
  const all = fields(set);
  const exact = all.find((f) => f.text.toLowerCase().includes(c.slice(0, 40)));
  if (exact) return exact;
  const scored = all.map((f) => ({ ...f, s: coverage(claimText, f.text) })).sort((a, b) => b.s - a.s);
  return scored[0]?.s >= 0.6 ? scored[0] : { field: "claims", adIndex: -1 };
}

function bestPassage(claim, pageText) {
  return sentences(pageText)
    .map((s) => ({ s, c: coverage(claim, s) }))
    .sort((a, b) => b.c - a.c)
    .slice(0, 3)
    .map((x) => x.s)
    .join(" ");
}

/**
 * 8. Reviewer. Four checks per ad set:
 *   unsupported_claim — every claim (and every number in the copy) must be on a brand_page
 *   rule              — brand rules (superlatives deterministic, the rest via gpt-4o-mini)
 *   too_close         — word-trigram similarity to any competitor_ad
 *   competitor_named  — no competitor name or domain
 */
export default async function reviewer(ctx) {
  const { runId, adSets, round = 0 } = ctx.input;
  const { brand, scout } = ctx.state;
  return track(runId, "reviewer", "Reviewer", async () => {
    const run = getRun(runId);
    const pages = run.store.brandPages;
    const pageByUrl = new Map(pages.map((p) => [p.url, p.text]));
    const allBrandText = pages.map((p) => p.text).join("\n");
    const compAds = run.store.competitorAds.map((a) => [a.headline, a.body, a.extractedText].filter(Boolean).join(" ")).filter(Boolean);
    const terms = brandTerms(scout.competitors);

    const reviews = await Promise.all(
      adSets.map(async (set) => {
        const issues = [];
        // --- claims vs KB ---
        const toJudge = [];
        for (const claim of set.claims) {
          const where = locate(set, claim.text);
          // KB lookup (shows in Traces); local page text is the deterministic backstop.
          const hits = searchHits(await ctx.search({ query: claim.text, limit: 3, filterbySource: "brand_page", label: "Reviewer: KB claim check" }));
          const page = pageByUrl.get(claim.sourceUrl);
          const source = page ?? hits.map((h) => h.content).join("\n");
          const nums = missingNumbers(claim.text, source || "");
          const cov = coverage(claim.text, source || "");
          if (!source) issues.push({ ...where, type: "unsupported_claim", detail: `Source ${claim.sourceUrl} is not one of the brand's pages: "${claim.text}"` });
          else if (nums.length) issues.push({ ...where, type: "unsupported_claim", detail: `"${nums.join(", ")}" does not appear on the source page: "${claim.text}"` });
          else if (cov < 0.5) issues.push({ ...where, type: "unsupported_claim", detail: `Not found on ${claim.sourceUrl}: "${claim.text}"` });
          else if (cov < 0.9) toJudge.push({ where, claim: claim.text, passage: bestPassage(claim.text, source) });
        }
        if (toJudge.length) {
          const { results } = await callJSON(ctx, {
            task: "claimJudge",
            schema: "claimJudgement",
            model: MODELS.fast,
            label: `Reviewer: judge ${toJudge.length} claims`,
            data: { claims: toJudge.map(({ claim, passage }) => ({ claim, passage })) },
          });
          results.filter((r) => !r.supported).forEach((r) => {
            const j = toJudge[r.index];
            if (j) issues.push({ ...j.where, type: "unsupported_claim", detail: `${r.reason || "Source does not support it"}: "${j.claim}"` });
          });
        }
        // --- numbers in copy that no brand page backs (catches claims left out of `claims`) ---
        for (const f of fields(set)) {
          const nums = missingNumbers(f.text, allBrandText);
          if (nums.length && !issues.some((i) => i.field === f.field && i.adIndex === f.adIndex))
            issues.push({ field: f.field, adIndex: f.adIndex, type: "unsupported_claim", detail: `"${nums.join(", ")}" is not on any brand page` });
        }
        // --- competitor named / too close / superlatives ---
        const superRule = brand.rules.some((r) => /superlative|best|#1/i.test(r));
        for (const f of fields(set)) {
          const lower = f.text.toLowerCase();
          const named = terms.find((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower));
          if (named) issues.push({ ...f, type: "competitor_named", detail: `Mentions "${named}"` });
          const close = compAds.map((c) => ({ c, s: similarity(f.text, c) })).sort((a, b) => b.s - a.s)[0];
          if (close && close.s >= TOO_CLOSE) issues.push({ ...f, type: "too_close", detail: `${Math.round(close.s * 100)}% overlap with a competitor ad: "${close.c.slice(0, 80)}"` });
          if (superRule && SUPERLATIVE.test(f.text)) issues.push({ ...f, type: "rule", detail: `Superlative not allowed: "${f.text.match(SUPERLATIVE)[0]}"` });
        }
        // --- other brand rules (LLM) ---
        const otherRules = brand.rules.filter((r) => !/superlative|competitor|not on the brand/i.test(r));
        if (otherRules.length && !config.mockLlm) {
          const { violations } = await callJSON(ctx, {
            task: "ruleCheck",
            schema: "ruleCheck",
            model: MODELS.fast,
            label: "Reviewer: brand rules",
            data: { rules: otherRules, primaryTexts: set.primaryTexts, headlines: set.headlines, description: set.description },
          });
          violations.forEach((v) => issues.push({ field: v.field, adIndex: v.adIndex, type: "rule", detail: `${v.rule}${v.detail ? `: ${v.detail}` : ""}` }));
        }
        const clean = issues.map(({ text, ...i }) => i);
        return { angleId: set.angleId, passed: clean.length === 0, issues: clean };
      })
    );
    const failed = reviews.filter((r) => !r.passed);
    return {
      reviews,
      allPassed: failed.length === 0,
      __summary: failed.length
        ? `round ${round + 1}: ${failed.reduce((n, r) => n + r.issues.length, 0)} issues in ${failed.length} set(s), sent back`
        : `round ${round + 1}: all ${reviews.length} sets pass`,
    };
  });
}
