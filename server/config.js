import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const flag = (v) => v === "1" || v === "true";

export const config = {
  appId: process.env.DNOTIFIER_APP_ID || "",
  secret: process.env.DNOTIFIER_SECRET || "",
  serpApiKey: process.env.SERPAPI_KEY || "",
  demoMode: flag(process.env.DEMO_MODE),
  mockLlm: flag(process.env.MOCK_LLM),
  fixtures: flag(process.env.FIXTURES),
  seedBadClaim: flag(process.env.SEED_BAD_CLAIM),
  supabaseUrl: (process.env.SUPABASE_URL || "").replace(/\/$/, ""),
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
  authUser: process.env.BASIC_AUTH_USER || "",
  authPass: process.env.BASIC_AUTH_PASS || "",
  port: Number(process.env.PORT || 3000),
  geminiKey: process.env.GEMINI_API_KEY || "",
  geminiImageModel: process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image",
  gmailUser: process.env.GMAIL_USER || "",
  gmailPass: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, ""),
  emailSecret: process.env.EMAIL_SIGNING_SECRET || "",
  appUrl: (process.env.APP_URL || "").replace(/\/$/, ""),
};

/** Real Gmail sending only with credentials, outside mock mode, and unless EMAIL_DRY_RUN=1. */
export const emailDryRun = () => flag(process.env.EMAIL_DRY_RUN) || config.mockLlm || !(config.gmailUser && config.gmailPass);
/** Images come from Gemini, or from a local placeholder in mock mode. */
export const imageMode = () => (config.mockLlm ? "mock" : config.geminiKey ? "gemini" : "off");

// Every sendAI call must pass a model: the account default is deprecated gpt-3.5-turbo.
export const PROVIDER = "open_ai";
export const MODELS = {
  fast: "gpt-4o-mini", // high-volume extraction
  smart: "gpt-4o", // strategy, copy, vision
};

// DNotifier input cap is 3,000 words per query; keep pages well under it.
export const PAGE_WORD_CAP = 2000;
export const MAX_COMPETITORS = 5;
export const MAX_DETAILS_PER_COMPETITOR = 3;
export const MAX_REWRITE_ROUNDS = 2;
export const MAX_STRATEGY_ROUNDS = 3;

/** True when the run talks to the real DNotifier backend. */
export const useDnotifier = () => !config.mockLlm && Boolean(config.appId && config.secret);
