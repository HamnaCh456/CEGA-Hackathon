import { MODELS } from "../config.js";
import { callJSON } from "../llm.js";
import { track } from "../runs.js";

/** 7. Copywriter (one per approved angle, in parallel). With `issues`, rewrites a failed set. */
export default async function copywriter(ctx) {
  const { runId, angle, issues, previous, round = 0 } = ctx.input;
  const { brand } = ctx.state;
  return track(
    runId,
    `copywriter:${angle.id}`,
    `Copywriter ${angle.id.replace("a", "")}`,
    async () => {
      const set = await callJSON(ctx, {
        task: "copywriter",
        schema: "adSet",
        model: MODELS.smart,
        label: round ? `Copywriter ${angle.name} (rewrite ${round})` : `Copywriter ${angle.name}`,
        data: {
          angle,
          brand: { name: brand.name, url: brand.url, tone: brand.tone, audience: brand.audience, products: brand.products, usps: brand.usps, offers: brand.offers, rules: brand.rules },
          ...(issues ? { issues, previous } : {}),
        },
      });
      set.angleId = angle.id;
      return { ...set, __summary: round ? `rewrite ${round}: ${issues.length} fixes` : `5 texts, 3 headlines, ${set.claims.length} sourced claims` };
    },
    { lane: "copy", angleId: angle.id }
  );
}
