// One-off admin script: give every saved campaign's ad sets that have no image a demo creative.
// Uses SUPABASE_SECRET_KEY (admin, this machine only; the app never uses it).
// Images go to ad-images/<owner user id>/; the campaign row's result is updated in place.
//   node scripts/backfill-demo-images.mjs            → dry run: lists what it would change
//   node scripts/backfill-demo-images.mjs --apply    → uploads and updates
import "dotenv/config";
import { demoImage } from "../server/demoImage.js";
import { toCsv } from "../server/agents/packager.js";

const URL_ = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_SECRET_KEY;
const APPLY = process.argv.includes("--apply");
if (!URL_ || !KEY) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY in .env");
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

const res = await fetch(`${URL_}/rest/v1/campaigns?select=id,user_id,brand_name,result&order=created_at`, { headers: H });
if (!res.ok) throw new Error(`list campaigns: HTTP ${res.status} ${await res.text()}`);
const campaigns = await res.json();

for (const c of campaigns) {
  const r = c.result;
  const missing = r.adSets.map((s, i) => [s, i]).filter(([s]) => !s.imageUrl);
  console.log(`${c.brand_name} (${c.id.slice(0, 8)}): ${missing.length} of ${r.adSets.length} ad sets need an image`);
  if (!missing.length || !APPLY) continue;
  for (const [set, i] of missing) {
    const { buffer, mime } = demoImage({ set, brand: r.brand, index: i });
    const path = `${c.user_id}/backfill-${c.id.slice(0, 8)}-${set.angleId}-demo.png`;
    const up = await fetch(`${URL_}/storage/v1/object/ad-images/${path}`, { method: "POST", headers: { ...H, "Content-Type": mime, "x-upsert": "true" }, body: buffer });
    if (!up.ok) throw new Error(`upload ${path}: HTTP ${up.status} ${await up.text()}`);
    set.imageUrl = `${URL_}/storage/v1/object/public/ad-images/${path}`;
    set.imageDemo = true;
    delete set.imageError;
    console.log(`  ${set.angleId}: ${set.imageUrl}`);
  }
  r.csv = toCsv(r);
  const patch = await fetch(`${URL_}/rest/v1/campaigns?id=eq.${c.id}`, { method: "PATCH", headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ result: r }) });
  if (!patch.ok) throw new Error(`update campaign ${c.id}: HTTP ${patch.status} ${await patch.text()}`);
  console.log("  campaign updated");
}
if (!APPLY) console.log("\nDry run. Re-run with --apply to upload and update.");
