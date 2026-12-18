import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { competitorCreatives, REGIONS } from "../tools/serpapi.js";
import { emit, getRun, track } from "../runs.js";
import { useTool } from "./util.js";

const MAX_ADS = 12;
const MAX_VISION = 3;
const short = (s, n = 220) => (s && s.length > n ? s.slice(0, n) + "…" : s);

/** 3. Ad Researcher (one per competitor, run in parallel): Transparency creatives + vision on image ads. */
export default async function adResearcher(ctx) {
  const { runId, domain, name, country = "US", index } = ctx.input;
  const key = `adResearcher:${domain}`;
  return track(runId, key, `Researcher ${String.fromCharCode(65 + (index ?? 0))}`, async () => {
    const run = getRun(runId);
    const region = REGIONS[country] || REGIONS.US;
    const search = run.store.competitorAds.filter((a) => a.domain === domain && a.source === "search");
    let transparency = [];
    try {
      transparency = await useTool(ctx, "google.adsTransparency", { domain, region }, competitorCreatives);
    } catch (e) {
      emit(runId, "log", { agent: key, msg: `transparency: ${e.message}` });
    }
    // Read image ads with gpt-4o vision (capped). On failure the image still shows on the wall.
    // Text ads also come back as a rendered snapshot image, so read any creative that has an image but no text.
    const images = transparency.filter((a) => a.imageUrl && !a.body && a.format !== "video").slice(0, MAX_VISION);
    await Promise.all(
      images.map(async (ad) => {
        try {
          const r = await callJSON(ctx, {
            task: "imageText",
            schema: "imageText",
            model: MODELS.smart,
            label: `Researcher ${domain}: read image ad`,
            data: { competitor: name, domain },
            images: [ad.imageUrl],
          });
          ad.extractedText = r.text || undefined;
          ad.headline ||= r.headline;
        } catch (e) {
          ad.visionError = e.message;
        }
      })
    );
    const seen = new Set();
    const ads = [...search, ...transparency]
      .filter((a) => a.headline || a.body || a.extractedText || a.imageUrl)
      .filter((a) => {
        const k = `${a.headline || ""}|${a.body || ""}|${a.imageUrl || ""}`.toLowerCase();
        return !seen.has(k) && seen.add(k);
      })
      .slice(0, MAX_ADS)
      .map((a) => ({ ...a, competitor: name || a.competitor, domain, headline: short(a.headline, 120), body: short(a.body), extractedText: short(a.extractedText) }));

    const summary = await callJSON(ctx, {
      task: "adResearcher",
      schema: "researchSummary",
      model: MODELS.fast,
      label: `Researcher ${domain}: summary`,
      data: { competitor: name, domain, ads: ads.map(({ headline, body, extractedText, format }, i) => ({ i, format, headline, body, extractedText })) },
    });
    summary.adAngles.forEach(({ index: i, angle }) => ads[i] && (ads[i].angle = angle));

    // Each ad goes into the KB as competitor_ad (Reviewer checks copy is not too close; Gap Analyst searches it).
    await Promise.all(
      ads
        .filter((a) => a.headline || a.body || a.extractedText)
        .map((a, i) =>
          ctx.addDocument({
            recordId: `${runId}:ad:${domain}:${i}`,
            content: [a.headline, a.body, a.extractedText].filter(Boolean).join("\n"),
            type: "competitor_ad",
            metadata: { source: "competitor_ad", runId, competitor: name, domain, angle: a.angle },
            label: `KB add competitor_ad ${domain}`,
          })
        )
    );
    run.store.competitorAds = run.store.competitorAds.filter((a) => a.domain !== domain).concat(ads);
    emit(runId, "ads", { domain, competitor: name, ads });
    return {
      competitor: name,
      domain,
      adCount: ads.length,
      ...summary,
      __summary: `${ads.length} ads; leans on ${summary.angles.slice(0, 3).join(", ") || "n/a"}`,
    };
  }, { lane: "research" });
}
