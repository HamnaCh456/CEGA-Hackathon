import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { getRun, track } from "../runs.js";

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Meta Ads Manager bulk-import style CSV: one row per primary text. */
export function toCsv({ brand, angles, adSets }) {
  const head = ["Campaign Name", "Ad Set Name", "Ad Name", "Body", "Title", "Link Description", "Call to Action", "Link", "Image Prompt", "Image URL"];
  const rows = [head];
  for (const set of adSets) {
    const angle = angles.find((a) => a.id === set.angleId);
    set.primaryTexts.forEach((body, i) =>
      rows.push([
        `${brand.name} angle test`,
        `${set.angleId} ${angle?.name || ""}`.trim(),
        `${set.angleId}-ad${i + 1}`,
        body,
        set.headlines[i % set.headlines.length],
        set.description,
        set.cta,
        brand.url,
        set.visualPrompt,
        /^https?:/.test(set.imageUrl || "") ? set.imageUrl : "",
      ])
    );
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}

/** 9. Packager: final JSON for the UI, a CSV export and the testing plan. */
export default async function packager(ctx) {
  const { runId, adSets, reviews, rounds } = ctx.input;
  const { brand, scout, research, gaps, approvedAngles } = ctx.state;
  return track(runId, "packager", "Packager", async () => {
    const run = getRun(runId);
    const testingPlan = await callJSON(ctx, {
      task: "packager",
      schema: "testingPlan",
      model: MODELS.fast,
      label: "Packager: testing plan",
      data: { brand: { name: brand.name, url: brand.url }, angles: approvedAngles },
    });
    const reviewBy = new Map(reviews.map((r) => [r.angleId, r]));
    const sets = adSets.map((s) => ({ ...s, review: reviewBy.get(s.angleId) || { passed: false, issues: [] } }));
    const pkg = {
      brand,
      keywords: scout.keywords,
      competitors: research.map(({ competitor, domain, adCount, hooks, offers, angles, formats }) => ({ competitor, domain, adCount, hooks, offers, angles, formats })),
      adWall: run.store.competitorAds,
      gaps,
      angles: approvedAngles,
      adSets: sets,
      reviewRounds: rounds,
      testingPlan,
      csv: toCsv({ brand, angles: approvedAngles, adSets }),
    };
    run.result = pkg;
    return { ok: true, sets: sets.length, __summary: `${sets.length} ad sets, ${sets.filter((s) => s.review.passed).length} verified, CSV ready` };
  });
}
