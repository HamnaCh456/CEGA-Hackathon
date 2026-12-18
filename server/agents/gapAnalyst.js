import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { emit, track } from "../runs.js";
import { searchHits } from "./util.js";
import { coverage } from "../text.js";

/** 4. Gap Analyst: which angles are saturated, which are unused, which brand strengths nobody claims. */
export default async function gapAnalyst(ctx) {
  const { runId } = ctx.input;
  const { brand, research } = ctx.state;
  return track(runId, "gapAnalyst", "Gap Analyst", async () => {
    const angleCounts = {};
    research.forEach((r) => new Set(r.angles).forEach((a) => (angleCounts[a] = (angleCounts[a] || 0) + 1)));
    // For each brand strength, find the closest competitor ad in the KB.
    const strengthCoverage = await Promise.all(
      brand.usps.map(async (u) => {
        const hits = searchHits(
          await ctx.search({ query: u.text, limit: 3, filterbySource: "competitor_ad", label: "Gap: KB search competitor_ad" })
        ).filter((h) => !h.metadata?.runId || h.metadata.runId === runId);
        const best = hits[0];
        // Normalize: SDK returns embedding similarity; keep a lexical score too so both runtimes agree.
        const lexical = best ? coverage(u.text, best.content) : 0;
        return { ...u, closestAd: best?.content?.slice(0, 160) || null, similarity: Number(Math.max(lexical, Math.min(best?.similarity || 0, 1) * 0.6).toFixed(2)) };
      })
    );
    const gaps = await callJSON(ctx, {
      task: "gapAnalyst",
      schema: "gapReport",
      model: MODELS.smart,
      label: "Gap Analyst",
      data: {
        brand: { name: brand.name, usps: brand.usps, offers: brand.offers, category: brand.category },
        competitors: research.map((r) => ({ name: r.competitor, domain: r.domain, angles: r.angles, hooks: r.hooks, offers: r.offers })),
        angleCounts,
        strengthCoverage,
      },
    });
    const usps = new Map(brand.usps.map((u) => [u.text, u.sourceUrl]));
    gaps.uniqueStrengths = gaps.uniqueStrengths.filter((s) => usps.has(s.text) || brand.usps.some((u) => u.sourceUrl === s.sourceUrl));
    gaps.angleCounts = angleCounts;
    emit(runId, "gaps", { gaps });
    return {
      ...gaps,
      __summary: `Saturated: ${gaps.saturated.map((s) => s.angle).join(", ") || "none"}. Open: ${gaps.unused.map((u) => u.angle).join(", ") || "none"}`,
    };
  });
}
