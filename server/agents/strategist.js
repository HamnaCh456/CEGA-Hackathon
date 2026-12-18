import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { track } from "../runs.js";

/** 5. Ad Strategist: 3–4 angles to test. Re-runs with human feedback after a rejection. */
export default async function strategist(ctx) {
  const { runId, round = 0 } = ctx.input;
  const { brand, gaps, feedback } = ctx.state;
  return track(runId, "strategist", "Ad Strategist", async () => {
    const { angles } = await callJSON(ctx, {
      task: "strategist",
      schema: "angles",
      model: MODELS.smart,
      label: round ? `Strategist (round ${round + 1})` : "Strategist",
      data: {
        brand: { name: brand.name, products: brand.products, audience: brand.audience, usps: brand.usps, offers: brand.offers },
        gaps,
        ...(feedback ? { feedback } : {}),
      },
    });
    angles.forEach((a, i) => (a.id = `a${i + 1}`));
    return { angles, __summary: angles.map((a) => a.name).join(" · ") };
  });
}
