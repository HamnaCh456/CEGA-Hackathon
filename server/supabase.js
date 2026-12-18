// Supabase auth + saved campaigns over plain REST (GoTrue + PostgREST). Every table call
// is made with the signed-in user's JWT, so Row Level Security decides what they can see.
// No service-role key on the server. Disabled when SUPABASE_URL / SUPABASE_ANON_KEY are unset.
import { config } from "./config.js";

export const supabaseEnabled = () => Boolean(config.supabaseUrl && config.supabaseAnonKey);

const headers = (token, extra = {}) => ({
  apikey: config.supabaseAnonKey,
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
  ...extra,
});

async function call(path, token, init = {}) {
  const res = await fetch(`${config.supabaseUrl}${path}`, { ...init, headers: headers(token, init.headers), signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(body?.message || body?.msg || body?.error_description || `Supabase HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export function bearer(req) {
  const [scheme, token] = String(req.headers["x-supabase-auth"] || "").split(" ");
  return scheme === "Bearer" && token ? token : null;
}

/** Verify the access token with Supabase Auth. Returns the user or null. */
export async function getUser(token) {
  if (!token) return null;
  try {
    const u = await call("/auth/v1/user", token);
    return u?.id ? { id: u.id, email: u.email } : null;
  } catch {
    return null;
  }
}

const LIST_COLS = "id,created_at,brand_name,brand_url,angle_count,verified_count,review_rounds";

export const listCampaigns = (token) =>
  call(`/rest/v1/campaigns?select=${LIST_COLS}&order=created_at.desc&limit=50`, token);

export async function getCampaign(token, id) {
  const rows = await call(`/rest/v1/campaigns?select=*&id=eq.${encodeURIComponent(id)}&limit=1`, token);
  return rows?.[0] || null;
}

export async function deleteCampaign(token, id) {
  const rows = await call(`/rest/v1/campaigns?id=eq.${encodeURIComponent(id)}`, token, { method: "DELETE", headers: { Prefer: "return=representation" } });
  return rows?.length || 0;
}

/** Save a finished run. user_id defaults to auth.uid() in the table, so RLS ties it to the caller. */
export async function saveCampaign(token, result) {
  const row = {
    brand_name: result.brand.name,
    brand_url: result.brand.url,
    angle_count: result.adSets.length,
    verified_count: result.adSets.filter((s) => s.review?.passed).length,
    review_rounds: result.reviewRounds,
    angles: result.angles,
    result,
  };
  const rows = await call("/rest/v1/campaigns?select=id,created_at", token, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
  return rows?.[0];
}

/** Update a saved campaign's result (needs the "campaigns: update own" policy, migration 0003). */
export async function updateCampaignResult(token, id, result) {
  const rows = await call(`/rest/v1/campaigns?id=eq.${encodeURIComponent(id)}`, token, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ result }),
  });
  return rows?.length || 0;
}

// ---------- ad images (Storage bucket "ad-images", public read, write only under <uid>/) ----------

export const publicImageUrl = (objectPath) => `${config.supabaseUrl}/storage/v1/object/public/ad-images/${objectPath}`;

/** Upload one image under the user's own folder. Returns its public URL. */
export async function uploadImage(token, userId, name, buffer, mime) {
  const objectPath = `${userId}/${name}`;
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/ad-images/${objectPath}`, {
    method: "POST",
    headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${token}`, "Content-Type": mime, "x-upsert": "true", "Cache-Control": "max-age=31536000" },
    body: buffer,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(`Image upload failed: ${j.message || j.error || `HTTP ${res.status}`}`);
  }
  return publicImageUrl(objectPath);
}

// ---------- email ----------

/** Which of these addresses this user's recipients have unsubscribed from. */
export async function unsubscribedAmong(token, emails) {
  if (!emails.length) return new Set();
  const list = emails.map((e) => `"${e.replace(/"/g, "")}"`).join(",");
  const rows = await call(`/rest/v1/email_unsubscribes?select=email&email=in.(${encodeURIComponent(list)})`, token);
  return new Set((rows || []).map((r) => r.email));
}

export async function logSends(token, rows) {
  if (!rows.length) return;
  await call("/rest/v1/email_sends", token, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
}

/** Record an unsubscribe. Called by the server after it verifies the link's signature (no user session). */
export async function recordUnsubscribe(userId, email) {
  await call("/rest/v1/rpc/email_unsubscribe", config.supabaseAnonKey, { method: "POST", body: JSON.stringify({ p_user_id: userId, p_email: email }) });
}
