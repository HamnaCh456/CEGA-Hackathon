// JSON schemas for every agent's LLM output. Validated before the next step runs.
import Ajv from "ajv";

const ajv = new Ajv({ allErrors: true, coerceTypes: false, useDefaults: true });
const str = { type: "string" };
const sourced = { type: "object", required: ["text", "sourceUrl"], properties: { text: str, sourceUrl: str } };

export const schemas = {
  brandProfile: {
    type: "object",
    required: ["name", "products", "usps", "tone", "audience", "offers", "rules"],
    properties: {
      name: str,
      url: str,
      category: str,
      products: {
        type: "array",
        items: { type: "object", required: ["name"], properties: { name: str, price: str, url: str } },
      },
      usps: { type: "array", minItems: 1, items: sourced },
      tone: str,
      audience: str,
      offers: { type: "array", items: sourced },
      rules: { type: "array", items: str },
    },
  },
  keywords: {
    type: "object",
    required: ["keywords"],
    properties: { keywords: { type: "array", minItems: 1, maxItems: 8, items: str } },
  },
  imageText: {
    type: "object",
    required: ["text"],
    properties: { text: str, headline: str, offer: str },
  },
  researchSummary: {
    type: "object",
    required: ["hooks", "offers", "angles", "formats", "adAngles"],
    properties: {
      hooks: { type: "array", items: str },
      offers: { type: "array", items: str },
      angles: { type: "array", items: str },
      formats: { type: "array", items: str },
      adAngles: {
        type: "array",
        items: { type: "object", required: ["index", "angle"], properties: { index: { type: "integer" }, angle: str } },
      },
    },
  },
  gapReport: {
    type: "object",
    required: ["saturated", "unused", "uniqueStrengths"],
    properties: {
      saturated: {
        type: "array",
        items: { type: "object", required: ["angle"], properties: { angle: str, competitors: { type: "array", items: str }, note: str } },
      },
      unused: { type: "array", items: { type: "object", required: ["angle", "why"], properties: { angle: str, why: str } } },
      uniqueStrengths: { type: "array", items: sourced },
    },
  },
  angles: {
    type: "object",
    required: ["angles"],
    properties: {
      angles: {
        type: "array",
        minItems: 1,
        maxItems: 4,
        items: {
          type: "object",
          required: ["id", "name", "hypothesis", "heroProduct", "audience", "whyGap", "testMetric"],
          properties: {
            id: str,
            name: str,
            hypothesis: str,
            heroProduct: str,
            audience: str,
            whyGap: str,
            testMetric: str,
          },
        },
      },
    },
  },
  adSet: {
    type: "object",
    required: ["primaryTexts", "headlines", "description", "cta", "visualPrompt", "claims"],
    properties: {
      angleId: str,
      primaryTexts: { type: "array", minItems: 5, maxItems: 5, items: str },
      headlines: { type: "array", minItems: 3, maxItems: 3, items: str },
      description: str,
      cta: {
        type: "string",
        enum: ["SHOP_NOW", "LEARN_MORE", "SIGN_UP", "GET_OFFER", "ORDER_NOW", "BOOK_NOW", "SUBSCRIBE", "DOWNLOAD", "CONTACT_US", "GET_QUOTE"],
      },
      visualPrompt: str,
      claims: { type: "array", items: sourced },
    },
  },
  claimJudgement: {
    type: "object",
    required: ["results"],
    properties: {
      results: {
        type: "array",
        items: { type: "object", required: ["index", "supported"], properties: { index: { type: "integer" }, supported: { type: "boolean" }, reason: str } },
      },
    },
  },
  ruleCheck: {
    type: "object",
    required: ["violations"],
    properties: {
      violations: {
        type: "array",
        items: {
          type: "object",
          required: ["field", "adIndex", "rule"],
          properties: { field: str, adIndex: { type: "integer" }, rule: str, detail: str },
        },
      },
    },
  },
  testingPlan: {
    type: "object",
    required: ["objective", "structure", "budget", "successMetric", "decisionRule", "steps"],
    properties: {
      objective: str,
      structure: str,
      budget: str,
      successMetric: str,
      decisionRule: str,
      steps: { type: "array", items: str },
    },
  },
};

const compiled = Object.fromEntries(Object.entries(schemas).map(([k, s]) => [k, ajv.compile(s)]));

/** Returns null when valid, otherwise a short error string. */
export function validate(name, data) {
  const fn = compiled[name];
  if (!fn) throw new Error(`unknown schema ${name}`);
  if (fn(data)) return null;
  return ajv.errorsText(fn.errors, { separator: "; " });
}
