import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { webFetch } from "../tools/webFetch.js";
import { emit, getRun, track } from "../runs.js";
import { useTool } from "./util.js";

/** 1. Brand Analyst: fetch brand pages, build BrandProfile, save each page to the KB as brand_page. */
export default async function brandAnalyst(ctx) {
  const { runId, url, blogUrls = [] } = ctx.input;
  return track(runId, "brandAnalyst", "Brand Analyst", async () => {
    const urls = [url, ...blogUrls.slice(0, 3)];
    const pages = [];
    for (const u of urls) {
      try {
        pages.push(await useTool(ctx, "web.fetch", { url: u }, webFetch));
      } catch (e) {
        emit(runId, "log", { agent: "brandAnalyst", msg: `skipped ${u}: ${e.message}` });
      }
    }
    if (!pages.length || pages.every((p) => p.words < 30)) {
      throw new Error("Brand site returned no readable text (JavaScript-only site?). Add blog URLs or paste About text.");
    }
    if (ctx.input.aboutText) pages.push({ url, title: "About (pasted)", description: "", text: ctx.input.aboutText, words: 0 });
    getRun(runId).store.brandPages = pages;
    await Promise.all(
      pages.map((p, i) =>
        ctx.addDocument({
          recordId: `${runId}:brand:${i}`,
          content: `${p.title}\n${p.text}`,
          type: "brand_page",
          metadata: { source: "brand_page", runId, url: p.url },
          label: `KB add brand_page ${p.url}`,
        })
      )
    );
    const profile = await callJSON(ctx, {
      task: "brandAnalyst",
      schema: "brandProfile",
      model: MODELS.fast,
      label: "Brand Analyst: profile",
      data: { pages: pages.map(({ url, title, description, text }) => ({ url, title, description, text })) },
    });
    profile.url ||= url;
    // Drop any usp/offer whose sourceUrl is not one of the pages we actually read.
    const known = new Set(pages.map((p) => p.url));
    profile.usps = profile.usps.filter((u) => known.has(u.sourceUrl));
    profile.offers = profile.offers.filter((u) => known.has(u.sourceUrl));
    emit(runId, "brand", { brand: profile });
    return { ...profile, __summary: `${profile.name}: ${profile.usps.length} proven strengths, ${profile.products.length} products` };
  });
}
