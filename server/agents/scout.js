import { MODELS, MAX_COMPETITORS } from "../config.js";
import { callJSON } from "../llm.js";
import { searchResults, domainOf } from "../tools/serpapi.js";
import { emit, getRun, track } from "../runs.js";
import { useTool } from "./util.js";

/** 2. Competitor Scout: 8 buyer-intent keywords → live Google search ads → top 5 advertiser domains. */
export default async function scout(ctx) {
  const { runId, country = "US", seedKeywords = [], extraCompetitors = [] } = ctx.input;
  const brand = ctx.state.brand;
  return track(runId, "scout", "Competitor Scout", async () => {
    const { keywords: generated } = await callJSON(ctx, {
      task: "scoutKeywords",
      schema: "keywords",
      model: MODELS.smart,
      label: "Scout: keywords",
      data: { brand: { name: brand.name, category: brand.category, products: brand.products, audience: brand.audience } },
    });
    const keywords = [...new Set([...seedKeywords, ...generated].map((k) => k.toLowerCase().trim()))].slice(0, 8);
    emit(runId, "keywords", { keywords });
    const own = domainOf(brand.url);
    const gl = country.toLowerCase();
    const searches = await Promise.all(
      keywords.map((q) =>
        useTool(ctx, "google.searchAds", { q, gl }, searchResults).catch((e) => (emit(runId, "log", { agent: "scout", msg: `${q}: ${e.message}` }), { ads: [], organic: [] }))
      )
    );
    const results = searches.map((s) => s.ads || []);
    const isOwn = (d) => !d || d === own || d.endsWith(`.${own}`) || own.endsWith(`.${d}`);
    const byDomain = new Map();
    results.flat().forEach((ad) => {
      if (isOwn(ad.domain)) return;
      const e = byDomain.get(ad.domain) || { domain: ad.domain, name: ad.competitor, appearances: 0, keywords: new Set(), searchAds: [] };
      e.appearances++;
      e.keywords.add(ad.keyword);
      if (e.searchAds.length < 6) e.searchAds.push(ad);
      byDomain.set(ad.domain, e);
    });
    let ranked = [...byDomain.values()].sort((a, b) => b.appearances - a.appearances);
    // Google often shows few or no text ads to SerpApi. Fill the gap with commercial domains that rank
    // organically for the same buyer keywords; the Researchers then pull their real Transparency Center ads.
    if (ranked.length < MAX_COMPETITORS) {
      const organic = new Map();
      searches.forEach((s, i) =>
        (s.organic || []).forEach((o) => {
          if (isOwn(o.domain) || byDomain.has(o.domain)) return;
          const e = organic.get(o.domain) || { domain: o.domain, name: o.name || o.domain, appearances: 0, keywords: new Set(), searchAds: [], via: "organic" };
          e.appearances++;
          e.score = (e.score || 0) + o.score;
          e.keywords.add(keywords[i]);
          organic.set(o.domain, e);
        })
      );
      const fill = [...organic.values()].sort((a, b) => b.appearances + b.score - (a.appearances + a.score)).slice(0, MAX_COMPETITORS - ranked.length);
      if (fill.length) emit(runId, "log", { agent: "scout", msg: `Only ${ranked.length} advertisers in paid search; adding ${fill.length} top organic competitors (their ads come from the Transparency Center)` });
      ranked = [...ranked, ...fill];
    }
    const manual = extraCompetitors.map((d) => ({ domain: domainOf(d), name: domainOf(d), appearances: 0, keywords: new Set(), searchAds: [], manual: true }));
    const competitors = [...manual, ...ranked.filter((r) => !manual.some((m) => m.domain === r.domain))]
      .slice(0, MAX_COMPETITORS)
      .map((c) => ({ ...c, keywords: [...c.keywords] }));
    getRun(runId).store.competitorAds.push(...competitors.flatMap((c) => c.searchAds));
    emit(runId, "competitors", { competitors: competitors.map(({ searchAds, ...c }) => c) });
    if (!competitors.length) throw new Error("No competitor ads found for these keywords. Add competitor domains or seed keywords.");
    return {
      keywords,
      competitors: competitors.map(({ searchAds, ...c }) => ({ ...c, searchAdCount: searchAds.length })),
      __summary: `${keywords.length} keywords, top ${competitors.length}: ${competitors.map((c) => c.domain).join(", ")}`,
    };
  });
}
