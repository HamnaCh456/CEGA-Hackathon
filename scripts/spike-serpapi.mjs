// Phase 0: one real call per SerpApi engine, saved to fixtures/serpapi/real__*.json (3 searches of quota).
// Usage: node scripts/spike-serpapi.mjs "hiking boots" nike.com
import "dotenv/config";
import fs from "node:fs/promises";
import { report, short } from "./_spike.mjs";
const [q = "hiking boots", domain = "rei.com"] = process.argv.slice(2);
const key = process.env.SERPAPI_KEY;
if (!key) report("serpapi", null, "SERPAPI_KEY not set");
else {
  const call = async (engine, params) => {
    const u = new URL("https://serpapi.com/search.json");
    Object.entries({ engine, ...params, api_key: key }).forEach(([k, v]) => u.searchParams.set(k, v));
    const body = await (await fetch(u)).json();
    await fs.writeFile(new URL(`../fixtures/serpapi/real__${engine}.json`, import.meta.url), JSON.stringify(body, null, 1));
    return body;
  };
  const g = await call("google", { q, gl: "us", hl: "en" });
  report("google search ads", Array.isArray(g.ads), `ads=${g.ads?.length ?? 0} keys=${Object.keys(g.ads?.[0] || {}).join(",")}`, "no ads for this keyword: try a more commercial one");
  const t = await call("google_ads_transparency_center", { text: domain, region: "2840", num: "10" });
  const c = t.ad_creatives?.[0];
  report("transparency creatives", Array.isArray(t.ad_creatives), `n=${t.ad_creatives?.length ?? 0} keys=${Object.keys(c || {}).join(",")}`);
  if (c?.advertiser_id && c?.ad_creative_id) {
    const d = await call("google_ads_transparency_center_ad_details", { advertiser_id: c.advertiser_id, creative_id: c.ad_creative_id, region: "2840" });
    report("ad details", Boolean(d.ad_creatives || d.variations), short(Object.keys(d)));
  }
  console.log("Saved fixtures/serpapi/real__*.json. Compare keys with server/tools/serpapi.js normalizer.");
}
