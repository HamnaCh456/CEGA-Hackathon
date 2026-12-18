// One request handler for both the local Express server and Vercel functions.
// POST /api/run streams NDJSON events for one phase; the last line is phase_done or failed.
import crypto from "node:crypto";
import { config } from "./config.js";
import { newRunId, openRun, closeRun } from "./runs.js";
import { startWorkflow, runtimeName } from "./workflow.js";
import { stats as cacheStats } from "./tools/cache.js";
import { usage } from "./llm.js";
import { supabaseEnabled, bearer, getUser, saveCampaign, listCampaigns, getCampaign, deleteCampaign } from "./supabase.js";

const isUrl = (s) => {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
};
const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Basic auth when BASIC_AUTH_USER/PASS are set. Returns true if the request may continue. */
export function checkAuth(req, res) {
  if (!config.authUser || !config.authPass) return true;
  const [scheme, token] = String(req.headers.authorization || "").split(" ");
  if (scheme === "Basic" && token) {
    const [u, ...rest] = Buffer.from(token, "base64").toString().split(":");
    if (safeEq(u, config.authUser) && safeEq(rest.join(":"), config.authPass)) return true;
  }
  res.statusCode = 401;
  res.setHeader("WWW-Authenticate", 'Basic realm="ads-engine"');
  res.end("Authentication required");
  return false;
}

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
};

/** When Supabase is on, every run and history call needs a signed-in user. */
async function requireUser(req, res) {
  if (!supabaseEnabled()) return { user: null, token: null };
  const token = bearer(req);
  const user = await getUser(token);
  if (!user) {
    json(res, 401, { error: "Sign in to run the engine" });
    return null;
  }
  return { user, token };
}

const list = (v, n) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, n) : []);

/** Validate the request body for its phase. Returns [input, error]. */
export function buildInput(body = {}) {
  const phase = body.phase;
  if (phase === "research") {
    if (!isUrl(body.url)) return [null, "Enter the brand's website URL (https://…)"];
    const blogUrls = list(body.blogUrls, 3);
    if (blogUrls.some((b) => !isUrl(b))) return [null, "Blog URLs must start with https://"];
    return [{
      phase,
      runId: newRunId(),
      url: body.url,
      blogUrls,
      country: ["US", "GB", "CA", "AU", "DE", "FR"].includes(body.country) ? body.country : "US",
      seedKeywords: list(body.seedKeywords, 8),
      extraCompetitors: list(body.extraCompetitors, 5),
      aboutText: body.aboutText ? String(body.aboutText).slice(0, 12000) : undefined,
      seedBadClaim: Boolean(body.seedBadClaim),
    }];
  }
  if (phase === "angles" || phase === "write") {
    const st = body.state;
    if (!st?.brand || !st?.gaps || !body.runId) return [null, "Missing run state: start a new run"];
    if (phase === "write" && (!Array.isArray(body.angles) || !body.angles.length)) return [null, "Approve at least one angle"];
    return [{ phase, runId: String(body.runId).slice(0, 16), state: st, feedback: body.feedback, angles: phase === "write" ? body.angles.slice(0, 4) : undefined }];
  }
  return [null, "phase must be research, angles or write"];
}

export async function handleRun(req, res) {
  if (!checkAuth(req, res)) return;
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.end("POST only");
  }
  const auth = await requireUser(req, res);
  if (!auth) return;
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const [input, error] = buildInput(body);
  if (error) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error }));
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  const write = (evt) => res.write(JSON.stringify(evt) + "\n");
  const run = openRun({ id: input.runId, store: input.phase === "research" ? null : body.store, onEvent: write });
  write({ type: "started", phase: input.phase, runId: input.runId, runtime: runtimeName() });
  try {
    const { result: state } = await startWorkflow(input);
    if (input.phase === "write" && run.result && auth.token) {
      try {
        const saved = await saveCampaign(auth.token, run.result);
        run.result.campaignId = saved?.id;
        write({ type: "saved", campaignId: saved?.id, createdAt: saved?.created_at });
      } catch (e) {
        write({ type: "log", agent: "history", msg: `Could not save this campaign: ${e.message}` });
      }
    }
    write({ type: "phase_done", phase: input.phase, runId: input.runId, state, store: input.phase === "write" ? undefined : run.store, result: run.result });
  } catch (e) {
    console.error(`[run ${input.runId} ${input.phase}]`, e);
    write({ type: "failed", error: e.message });
  } finally {
    closeRun(input.runId);
    res.end();
  }
}

/** Public client config: the anon key is public by design (RLS protects the rows). */
export function handleConfig(req, res) {
  if (!checkAuth(req, res)) return;
  json(res, 200, supabaseEnabled() ? { auth: true, supabaseUrl: config.supabaseUrl, supabaseAnonKey: config.supabaseAnonKey } : { auth: false });
}

/** GET /api/campaigns (list), GET /api/campaigns?id= (one), DELETE /api/campaigns?id= */
export async function handleCampaigns(req, res) {
  if (!checkAuth(req, res)) return;
  if (!supabaseEnabled()) return json(res, 404, { error: "History needs Supabase (SUPABASE_URL / SUPABASE_ANON_KEY)" });
  const auth = await requireUser(req, res);
  if (!auth) return;
  const id = new URL(req.url, "http://x").searchParams.get("id");
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) return json(res, 400, { error: "bad id" });
  try {
    if (req.method === "GET" && !id) return json(res, 200, { campaigns: await listCampaigns(auth.token) });
    if (req.method === "GET") {
      const c = await getCampaign(auth.token, id);
      return c ? json(res, 200, { campaign: c }) : json(res, 404, { error: "not found" });
    }
    if (req.method === "DELETE" && id) {
      const n = await deleteCampaign(auth.token, id);
      return n ? json(res, 200, { deleted: n }) : json(res, 404, { error: "not found" });
    }
    return json(res, 405, { error: "method not allowed" });
  } catch (e) {
    return json(res, e.status && e.status < 500 ? e.status : 502, { error: e.message });
  }
}

export function handleStatus(req, res) {
  if (!checkAuth(req, res)) return;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ runtime: runtimeName(), demoMode: config.demoMode, mockLlm: config.mockLlm, fixtures: config.fixtures, supabase: supabaseEnabled(), serpapi: cacheStats, llm: usage }));
}
