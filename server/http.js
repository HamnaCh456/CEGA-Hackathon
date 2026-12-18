// One request handler for both the local Express server and Vercel functions.
// POST /api/run streams NDJSON events for one phase; the last line is phase_done or failed.
import crypto from "node:crypto";
import { config } from "./config.js";
import { newRunId, openRun, closeRun } from "./runs.js";
import { startWorkflow, runtimeName } from "./workflow.js";
import { stats as cacheStats } from "./tools/cache.js";
import { usage } from "./llm.js";
import { supabaseEnabled, bearer, getUser, saveCampaign, listCampaigns, getCampaign, deleteCampaign, updateCampaignResult, unsubscribedAmong, logSends, recordUnsubscribe } from "./supabase.js";
import { imageMode } from "./config.js";
import { addImages, makeImage } from "./images.js";
import { toCsv } from "./agents/packager.js";
import { EMAIL_RE, BATCH_MAX, normalizeAd, renderEmail, sendOne, unsubscribeUrl, verifyUnsubscribe, emailMode } from "./email.js";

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
    if (input.phase === "write" && run.result) await addImages(run, auth);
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
  res.end(JSON.stringify({ runtime: runtimeName(), demoMode: config.demoMode, mockLlm: config.mockLlm, fixtures: config.fixtures, supabase: supabaseEnabled(), images: imageMode(), email: emailMode(), emailFrom: config.gmailUser || null, appUrl: baseUrl(req), serpapi: cacheStats, llm: usage }));
}

const readBody = (req) => (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {});

/** Public address of the app for links inside emails. APP_URL wins; else the request's own host. */
function baseUrl(req) {
  if (config.appUrl) return config.appUrl;
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0];
  return `${proto}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}

/**
 * POST /api/images { brand, set, runId, campaignId?, result? }: make a new image for one ad set.
 * When campaignId + result are sent, the saved campaign is updated with the new image too.
 */
export async function handleImages(req, res) {
  if (!checkAuth(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const auth = await requireUser(req, res);
  if (!auth) return;
  if (imageMode() === "off") return json(res, 400, { error: "Image generation is off: set GEMINI_API_KEY" });
  const body = readBody(req);
  const set = body.set;
  if (!set?.angleId || typeof set.visualPrompt !== "string") return json(res, 400, { error: "Missing ad set" });
  const runId = String(body.runId || "img").replace(/[^a-z0-9-]/gi, "").slice(0, 16) || "img";
  let out;
  try {
    // A new variant each time, so "New image" changes the demo creative too.
    out = await makeImage({ angleId: String(set.angleId).slice(0, 12), visualPrompt: set.visualPrompt.slice(0, 1200), headlines: set.headlines, cta: set.cta }, { name: String(body.brand?.name || "").slice(0, 80), category: String(body.brand?.category || "").slice(0, 80) }, auth, runId, Number(body.variant) || 0);
  } catch (e) {
    return json(res, 502, { error: e.message });
  }
  const imageUrl = out.url;
  let saved = false;
  const r = body.result;
  if (body.campaignId && /^[0-9a-f-]{36}$/i.test(body.campaignId) && r?.adSets && auth.token) {
    const target = r.adSets.find((s) => s.angleId === set.angleId);
    if (target) {
      target.imageUrl = imageUrl;
      target.imageDemo = out.demo;
      delete target.imageError;
      r.csv = toCsv(r);
      try {
        saved = (await updateCampaignResult(auth.token, body.campaignId, r)) > 0;
      } catch {
        saved = false;
      }
    }
  }
  json(res, 200, { imageUrl, demo: out.demo, note: out.error ? `${out.error}. Showing a demo image.` : undefined, saved });
}

/**
 * POST /api/email?action=preview { ad, recipient }  → { subject, html }
 * POST /api/email?action=send    { ad, recipients[≤25], campaignId? } → { results: [{ email, status, error? }] }
 */
export async function handleEmail(req, res) {
  if (!checkAuth(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const action = new URL(req.url, "http://x").searchParams.get("action");
  const body = readBody(req);
  const ad = normalizeAd(body.ad);
  if (action === "preview") {
    const r = { name: String(body.recipient?.name || "Alex"), email: String(body.recipient?.email || "alex@example.com") };
    return json(res, 200, renderEmail(ad, r, `${baseUrl(req)}/api/unsubscribe?preview=1`));
  }
  if (action !== "send") return json(res, 400, { error: "action must be preview or send" });
  if (!supabaseEnabled()) return json(res, 400, { error: "Sending email needs sign-in (Supabase) so unsubscribes can be honoured" });
  if (!config.emailSecret) return json(res, 500, { error: "EMAIL_SIGNING_SECRET is not set on the server" });
  const auth = await requireUser(req, res);
  if (!auth) return;
  if (!ad.subject || !ad.message) return json(res, 400, { error: "Subject and message are required" });
  const raw = Array.isArray(body.recipients) ? body.recipients.slice(0, BATCH_MAX) : [];
  const recipients = raw
    .map((r) => ({ name: String(r?.name || "").trim().slice(0, 100), email: String(r?.email || "").trim().toLowerCase().slice(0, 254) }))
    .filter((r) => EMAIL_RE.test(r.email));
  if (!recipients.length) return json(res, 400, { error: "No valid recipients in this batch" });

  let blocked;
  try {
    blocked = await unsubscribedAmong(auth.token, recipients.map((r) => r.email));
  } catch (e) {
    return json(res, 502, { error: `Could not check the unsubscribe list: ${e.message}` });
  }
  const base = baseUrl(req);
  const results = [];
  for (const r of recipients) {
    if (blocked.has(r.email)) {
      results.push({ email: r.email, name: r.name, status: "skipped_unsubscribed" });
      continue;
    }
    const out = await sendOne(ad, r, unsubscribeUrl(base, auth.user.id, r.email));
    results.push({ email: r.email, name: r.name, ...out });
  }
  const campaignId = /^[0-9a-f-]{36}$/i.test(body.campaignId || "") ? body.campaignId : null;
  const logRows = results
    .filter((r) => r.status !== "dry_run")
    .map((r) => ({ campaign_id: campaignId, email: r.email, name: r.name || null, subject: ad.subject.slice(0, 300), status: r.status, error: r.error || null }));
  try {
    await logSends(auth.token, logRows);
  } catch (e) {
    console.error("[email] could not log sends:", e.message);
  }
  json(res, 200, { results, mode: emailMode() });
}

const page = (title, inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;font-family:Helvetica,Arial,sans-serif;background:#f4f3ef;color:#1b1b1b;display:grid;place-items:center;min-height:100vh}
main{background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:32px 36px;max-width:420px;text-align:center}
h1{font-size:20px;margin:0 0 10px}p{color:#55554f;line-height:1.5}button{font:inherit;font-weight:700;padding:11px 26px;border-radius:8px;border:0;background:#1f6f4a;color:#fff;cursor:pointer}</style>
</head><body><main>${inner}</main></body></html>`;

/**
 * GET  /api/unsubscribe?u&e&s → confirmation page (a GET never unsubscribes: mail scanners open links).
 * POST /api/unsubscribe?u&e&s → unsubscribe (button on that page, or the one-click List-Unsubscribe-Post).
 */
export async function handleUnsubscribe(req, res) {
  const q = Object.fromEntries(new URL(req.url, "http://x").searchParams);
  const html = (status, body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(body);
  };
  if (q.preview) return html(200, page("Unsubscribe", "<h1>Unsubscribe link</h1><p>This is a preview. Real emails carry a personal link here.</p>"));
  if (!verifyUnsubscribe(q)) return html(400, page("Link not valid", "<h1>This link is not valid</h1><p>It may have been copied incompletely. Reply to the email and ask to be removed.</p>"));
  const email = q.e.replace(/[<>&"]/g, "");
  if (req.method === "GET")
    return html(200, page("Unsubscribe", `<h1>Unsubscribe?</h1><p>Stop marketing emails to <b>${email}</b>.</p><form method="post"><button type="submit">Unsubscribe</button></form>`));
  if (req.method !== "POST") return html(405, page("Unsubscribe", "<h1>Not allowed</h1>"));
  try {
    await recordUnsubscribe(q.u, q.e);
  } catch (e) {
    console.error("[unsubscribe]", e.message);
    return html(502, page("Try again", "<h1>Something went wrong</h1><p>We could not save this. Please try again in a minute.</p>"));
  }
  html(200, page("Unsubscribed", `<h1>You're unsubscribed</h1><p><b>${email}</b> won't receive these emails again.</p>`));
}
