// End-to-end check over HTTP against the phase API (same API local and on Vercel):
// research → reject → edit + approve (write); the Reviewer must catch a seeded invented claim.
// Local:  FIXTURES=1 MOCK_LLM=1 node scripts/e2e.mjs
// Remote: E2E_BASE=https://x.vercel.app E2E_AUTH=user:pass node scripts/e2e.mjs
import { spawn } from "node:child_process";
import crypto from "node:crypto";

// E2E_SUPABASE=1 also starts scripts/fake-supabase.mjs and checks sign-in, saving and per-user history.
// E2E_SUPABASE=real runs the same checks against SUPABASE_URL from .env; test users are created
// confirmed via the admin API (E2E_SERVICE_KEY, never stored) and deleted at the end.
import "dotenv/config";
const REAL_SB = process.env.E2E_SUPABASE === "real";
const SB = process.env.E2E_SUPABASE === "1" || REAL_SB;
const SB_URL = REAL_SB ? process.env.SUPABASE_URL : "http://localhost:54329";
const SB_ANON = REAL_SB ? process.env.SUPABASE_ANON_KEY : "fake-anon-key";
const SERVICE = process.env.E2E_SERVICE_KEY;
const createdUsers = [];
let BASE = process.env.E2E_BASE;
let server;
let fake;
if (SB && !REAL_SB) {
  fake = spawn(process.execPath, ["scripts/fake-supabase.mjs", "54329"], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ok) => fake.stdout.on("data", (d) => String(d).includes("fake-supabase on") && ok()));
}
if (!BASE) {
  const PORT = 3999;
  BASE = `http://localhost:${PORT}`;
  const sbEnv = SB ? { SUPABASE_URL: SB_URL, SUPABASE_ANON_KEY: SB_ANON } : { SUPABASE_URL: "", SUPABASE_ANON_KEY: "" };
  server = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, ...sbEnv, PORT: String(PORT) }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ok) => server.stdout.on("data", (d) => (process.stdout.write(`[server] ${d}`), String(d).includes("ads-engine on") && ok())));
}
const auth = process.env.E2E_AUTH ? { authorization: `Basic ${Buffer.from(process.env.E2E_AUTH).toString("base64")}` } : {};
const brandUrl = process.env.E2E_URL || "https://ridgebackboots.example/";
const blogUrls = process.env.E2E_BLOGS !== undefined ? process.env.E2E_BLOGS.split(",").filter(Boolean) : ["https://ridgebackboots.example/blog/resoling"];

let userToken = null;
const sbHeaders = (t = userToken) => (t ? { "x-supabase-auth": `Bearer ${t}` } : {});
async function signUp(email) {
  if (REAL_SB) {
    const admin = { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, "content-type": "application/json" };
    const password = `T-${crypto.randomUUID()}`;
    const u = await (await fetch(`${SB_URL}/auth/v1/admin/users`, { method: "POST", headers: admin, body: JSON.stringify({ email, password, email_confirm: true }) })).json();
    if (!u.id) throw new Error(`admin create user failed: ${JSON.stringify(u).slice(0, 200)}`);
    createdUsers.push(u.id);
    const s = await (await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SB_ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password }) })).json();
    return s.access_token;
  }
  const r = await fetch(`${SB_URL}/auth/v1/signup`, { method: "POST", headers: { apikey: SB_ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password: "secret123" }) });
  return (await r.json()).access_token;
}
const campaigns = async (t, qs = "", method = "GET") => {
  const r = await fetch(`${BASE}/api/campaigns${qs}`, { method, headers: { ...auth, ...sbHeaders(t) } });
  return { status: r.status, body: await r.json() };
};

async function phase(body) {
  const r = await fetch(`${BASE}/api/run`, { method: "POST", headers: { "content-type": "application/json", ...auth, ...sbHeaders() }, body: JSON.stringify(body) });
  if (!r.ok) return { status: r.status, error: (await r.json().catch(() => ({}))).error, events: [] };
  const events = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  const last = events.at(-1);
  return { status: r.status, events, last, ...last };
}
const checks = [];
const check = (name, ok, detail = "") => (checks.push({ name, ok }), console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`));

try {
  if (process.env.E2E_AUTH) {
    const noAuth = await fetch(`${BASE}/api/status`);
    check("API rejects requests without password", noAuth.status === 401);
    const page = await fetch(`${BASE}/`);
    check("UI page rejects requests without password", page.status === 401);
  }
  let userB = null;
  if (SB) {
    const cfg = await (await fetch(`${BASE}/api/config`, { headers: auth })).json();
    check("config exposes Supabase URL + anon key to the browser", cfg.auth === true && cfg.supabaseUrl === SB_URL);
    const anon = await phase({ phase: "research", url: "https://ridgebackboots.example/" });
    check("run without sign-in is rejected (401)", anon.status === 401, anon.error);
    const forged = await fetch(`${BASE}/api/campaigns`, { headers: { ...auth, ...sbHeaders("forged-token") } });
    check("forged token is rejected (401)", forged.status === 401);
    const tag = Date.now();
    userToken = await signUp(`e2e-a-${tag}@example.com`);
    userB = await signUp(`e2e-b-${tag}@example.com`);
    check("two users signed up", Boolean(userToken && userB));
  }
  const bad = await phase({ phase: "research", url: "not a url" });
  check("rejects bad URL with 400", bad.status === 400, bad.error);
  const noState = await phase({ phase: "write", runId: "x", angles: [{}] });
  check("write without state is rejected", noState.status === 400, noState.error);

  const t0 = Date.now();
  const research = await phase({ phase: "research", url: brandUrl, blogUrls, country: "US", seedBadClaim: true });
  check("research phase completes", research.type === "phase_done", research.error || `${Date.now() - t0} ms`);
  const first = research.state?.angles || [];
  check("strategist returns 3–4 angles", first.length >= 3 && first.length <= 4, first.map((a) => a.name).join(" | "));
  const researchers = new Set(research.events.filter((e) => e.type === "agent" && e.lane === "research").map((e) => e.key));
  check("5 researchers ran", researchers.size === 5, [...researchers].join(", "));
  check("pauses for human approval", research.events.some((e) => e.type === "awaiting_approval"));
  check("store carries brand pages + ads to the next phase", research.store?.brandPages?.length >= 2 && research.store?.competitorAds?.length >= 10);

  const ctx = { runId: research.runId, state: research.state, store: research.store };
  const again = await phase({ phase: "angles", ...ctx, feedback: "Less about guarantees, more about craftsmanship." });
  const second = again.state?.angles || [];
  check("rejection reruns the strategist with new angles", again.type === "phase_done" && again.state.round === 1 && JSON.stringify(second) !== JSON.stringify(first));

  const edited = second.map((a, i) => (i === 0 ? { ...a, name: `${a.name} (edited)` } : a));
  const write = await phase({ phase: "write", runId: research.runId, state: again.state, store: again.store, angles: edited });
  check("write phase completes", write.type === "phase_done", write.error || "");
  const r = write.result;
  check("edited angle name kept", r?.angles?.[0]?.name.endsWith("(edited)"));
  check("one ad set per approved angle", r?.adSets?.length === edited.length);
  check("ad set shape: 5 texts, 3 headlines, description, CTA, visual", r?.adSets?.every((s) => s.primaryTexts.length === 5 && s.headlines.length === 3 && s.description && s.cta && s.visualPrompt));
  const reviews = write.events.filter((e) => e.type === "review");
  const caught = reviews[0]?.reviews.flatMap((x) => x.issues).find((i) => i.type === "unsupported_claim" && /50,?000|#1/.test(i.detail));
  check("reviewer catches seeded invented claim in round 1", Boolean(caught), caught?.detail);
  check("rewrite passes on a later round", reviews.length >= 2 && reviews.at(-1).reviews.every((x) => x.passed), `${reviews.length} review rounds`);
  check("final copy has no invented claim", !JSON.stringify(r.adSets).includes("50,000"));
  check("every final claim cites a brand page", r.adSets.every((s) => s.claims.every((c) => r.brand.usps.concat(r.brand.offers).some((u) => u.sourceUrl === c.sourceUrl))));
  const compNames = r.competitors.map((c) => c.domain.split(".")[0]);
  check("no competitor named in copy", !compNames.some((n) => JSON.stringify(r.adSets).toLowerCase().includes(n)));
  check("ad wall has competitor ads incl. image ads", r.adWall.length >= 10 && r.adWall.some((a) => a.format === "image"), `${r.adWall.length} ads`);
  check("gap report has saturated + unused angles", r.gaps.saturated.length > 0 && r.gaps.unused.length > 0);
  const rows = r.csv.trim().split("\n");
  check("CSV has header + 5 rows per angle", rows.length === 1 + 5 * edited.length, `${rows.length} lines`);
  if (SB) {
    const saved = write.events.find((e) => e.type === "saved");
    check("finished run saved to Supabase", Boolean(saved?.campaignId), saved?.campaignId);
    const listA = await campaigns(userToken);
    check("user A sees 1 campaign in history", listA.body.campaigns?.length === 1 && listA.body.campaigns[0].verified_count === edited.length, JSON.stringify(listA.body.campaigns?.[0] || listA.body).slice(0, 160));
    const one = await campaigns(userToken, `?id=${saved.campaignId}`);
    check("user A reopens it with full results", one.body.campaign?.result?.adSets?.length === edited.length && one.body.campaign.result.adWall.length > 0);
    const listB = await campaigns(userB);
    check("user B sees none of A's campaigns", listB.status === 200 && listB.body.campaigns.length === 0);
    const peek = await campaigns(userB, `?id=${saved.campaignId}`);
    check("user B cannot open A's campaign (404)", peek.status === 404);
    const steal = await campaigns(userB, `?id=${saved.campaignId}`, "DELETE");
    check("user B cannot delete A's campaign (404)", steal.status === 404);
    const del = await campaigns(userToken, `?id=${saved.campaignId}`, "DELETE");
    const after = await campaigns(userToken);
    check("user A deletes it", del.status === 200 && after.body.campaigns.length === 0);
    const badId = await campaigns(userToken, "?id=1;drop");
    check("malformed id rejected (400)", badId.status === 400);
  }
} catch (e) {
  check("no exception", false, e.stack);
} finally {
  server?.kill();
  fake?.kill();
  for (const id of createdUsers) {
    const r = await fetch(`${SB_URL}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}` } });
    console.log(`cleanup: deleted test user ${id.slice(0, 8)}… HTTP ${r.status}`);
  }
}
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
