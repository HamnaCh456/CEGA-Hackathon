// Three SerpApi engines, each wrapped as a DNotifier tool, plus a normalizer to CompetitorAd.
// Field names follow the saved fixtures in fixtures/serpapi (run scripts/spike-serpapi.mjs to refresh
// them from real responses). The normalizer reads several candidate keys so a renamed field degrades
// to an empty value rather than a crash.
import fs from "node:fs/promises";
import path from "node:path";
import { ROOT, config, MAX_DETAILS_PER_COMPETITOR } from "../config.js";
import { cached } from "./cache.js";

export const ENGINES = {
  searchAds: "google",
  transparency: "google_ads_transparency_center",
  adDetails: "google_ads_transparency_center_ad_details",
};

// Google geo target ids for the Transparency Center `region` param.
export const REGIONS = { US: "2840", GB: "2826", CA: "2124", AU: "2036", DE: "2276", FR: "2250" };

async function fixture(engine, params) {
  const dir = path.join(ROOT, "fixtures", "serpapi");
  const slug = String(params.q || params.text || params.creative_id || "default")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  for (const name of [`${engine}__${slug}.json`, `${engine}__default.json`]) {
    try {
      return JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
    } catch {
      /* next */
    }
  }
  return {};
}

async function serp(engine, params) {
  if (config.fixtures) return fixture(engine, params);
  return cached(engine, params, async () => {
    if (!config.serpApiKey) throw new Error("SERPAPI_KEY is not set");
    const url = new URL("https://serpapi.com/search.json");
    Object.entries({ engine, ...params, api_key: config.serpApiKey }).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error(`SerpApi ${engine}: ${body.error || res.status}`);
    return body;
  });
}

const pick = (o, ...keys) => {
  for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k];
  return undefined;
};

export function domainOf(url) {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return String(url || "").replace(/^www\./, "");
  }
}

const toDate = (v) => {
  if (v == null || v === "") return undefined;
  if (typeof v === "string" && /^\d{9,13}$/.test(v)) v = Number(v);
  if (typeof v === "number") return new Date(v * (v < 1e12 ? 1000 : 1)).toISOString().slice(0, 10);
  return String(v);
};

// Marketplaces, social and media sites rank organically for everything: never treat them as competitors.
const NOT_COMPETITORS = /(^|\.)(amazon|ebay|walmart|target|etsy|aliexpress|temu|bestbuy|costco|reddit|quora|youtube|facebook|instagram|pinterest|tiktok|twitter|x|linkedin|wikipedia|google|yelp|tripadvisor|nytimes|forbes|cnn|bbc|businessinsider|buzzfeed|medium|substack|healthline|webmd|verywellfit|runnersworld|gearlab|outdoorgearlab|rtings|consumerreports|wirecutter|usnews|nerdwallet|apple|microsoft)\.[a-z.]+$/;
export const isCompetitorDomain = (d) => Boolean(d) && !NOT_COMPETITORS.test(d);

// Organic results mix stores with articles ("best X of 2026"). Keep pages that look like a shop.
const SHOP_PATH = /\/(collections?|products?|shop|store|browse|category|categories|c|catalog|mens?|womens?|kids)(\/|$|\?)/i;
const ARTICLE = /\/(blog|blogs|news|features?|guides?|reviews?|story|stories|articles?|magazine|journal|gear|lists?)(\/|$)|\bbest[- ]|\bvs\b|\btop[- ]\d+|\d{4}\/\d{2}\//i;
export function storeScore(link = "", title = "") {
  let url;
  try {
    url = new URL(link);
  } catch {
    return -1;
  }
  const path = url.pathname + url.search;
  if (ARTICLE.test(path) || /^(the )?\d+ best|\bbest\b.*\b(20\d\d|for)\b|\breview/i.test(title)) return -1;
  if (SHOP_PATH.test(path) || url.pathname === "/" || url.pathname === "") return 2;
  return 0;
}

/** One Google search: paid ads plus organic commercial domains (fallback when Google shows few ads). */
export async function searchResults({ q, gl = "us", location }) {
  const params = { q, gl, hl: "en", ...(location ? { location } : {}) };
  const body = await serp(ENGINES.searchAds, params);
  const organic = (body.organic_results || [])
    .map((o) => ({ domain: domainOf(o.link || ""), name: o.source || undefined, title: o.title, position: o.position, score: storeScore(o.link, o.title) }))
    .filter((o) => isCompetitorDomain(o.domain) && o.score >= 0);
  return { ads: normalizeSearchAds(body, q), organic };
}

/** Live paid search ads for one keyword. */
export async function searchAds(args) {
  return (await searchResults(args)).ads;
}

function normalizeSearchAds(body, q) {
  const ads = [...(body.ads || []), ...(body.top_ads || []), ...(body.bottom_ads || [])];
  return ads.map((a) => {
    const landingUrl = pick(a, "link", "tracking_link");
    const domain = domainOf(pick(a, "displayed_link", "link") || "");
    return {
      competitor: pick(a, "source", "advertiser") || domain,
      domain,
      source: "search",
      format: "text",
      headline: pick(a, "title"),
      body: pick(a, "description", "snippet"),
      landingUrl,
      keyword: q,
    };
  });
}

/** Ad creatives an advertiser domain runs, per the Ads Transparency Center. */
export async function adsTransparency({ domain, region = REGIONS.US, num = 20 }) {
  const body = await serp(ENGINES.transparency, { text: domain, region, num: String(num) });
  const creatives = body.ad_creatives || body.ads || [];
  return creatives.map((c) => ({
    competitor: pick(c, "advertiser", "advertiser_name") || domain,
    domain: domainOf(pick(c, "target_domain") || domain),
    source: "transparency",
    format: String(pick(c, "format") || "text").toLowerCase(),
    imageUrl: pick(c, "image", "image_url", "thumbnail"),
    firstShown: toDate(pick(c, "first_shown", "first_shown_datetime")),
    lastShown: toDate(pick(c, "last_shown", "last_shown_datetime")),
    advertiserId: pick(c, "advertiser_id"),
    creativeId: pick(c, "ad_creative_id", "creative_id"),
  }));
}

/** Full creative: text variations or image URL. */
export async function adDetails({ advertiserId, creativeId, region = REGIONS.US }) {
  const body = await serp(ENGINES.adDetails, { advertiser_id: advertiserId, creative_id: creativeId, region });
  const variations = body.ad_creatives || body.variations || [];
  return variations.map((v) => ({
    headline: pick(v, "headline", "title"),
    body: [pick(v, "long_headline"), pick(v, "description", "snippet")].filter(Boolean).join(" ") || undefined,
    imageUrl: pick(v, "image", "image_url"),
    videoUrl: pick(v, "video_link"),
    landingUrl: pick(v, "visible_link", "link"),
    cta: pick(v, "call_to_action"),
  }));
}

/** Transparency list + detail lookups (capped, newest first), merged into CompetitorAd[]. */
export async function competitorCreatives({ domain, region }) {
  const list = await adsTransparency({ domain, region });
  const newest = [...list].sort((a, b) => String(b.lastShown || "").localeCompare(String(a.lastShown || "")));
  const detailed = await Promise.all(
    newest.slice(0, MAX_DETAILS_PER_COMPETITOR).map(async (ad) => {
      if (!ad.advertiserId || !ad.creativeId) return ad;
      try {
        const [d] = await adDetails({ advertiserId: ad.advertiserId, creativeId: ad.creativeId, region });
        return d ? { ...ad, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)) } : ad;
      } catch (e) {
        return { ...ad, detailError: e.message };
      }
    })
  );
  return [...detailed, ...newest.slice(MAX_DETAILS_PER_COMPETITOR)];
}

/** Register the three engines as DNotifier tools. */
export function registerSerpTools(notifier) {
  if (!notifier?.tools) return [];
  return [
    notifier.tools.register({
      name: "google.searchAds",
      description: "One Google search for a keyword: paid ads (advertiser, headline, description, link) plus organic commercial domains.",
      inputSchema: { type: "object", properties: { q: { type: "string" }, gl: { type: "string" } }, required: ["q"] },
      execute: (i) => searchResults(i),
    }),
    notifier.tools.register({
      name: "google.adsTransparency",
      description: "Ad creatives a domain runs per Google Ads Transparency Center.",
      inputSchema: { type: "object", properties: { domain: { type: "string" }, region: { type: "string" } }, required: ["domain"] },
      execute: (i) => adsTransparency(i),
    }),
    notifier.tools.register({
      name: "google.adDetails",
      description: "Full creative (text variations or image URL) for one Transparency Center ad.",
      inputSchema: {
        type: "object",
        properties: { advertiserId: { type: "string" }, creativeId: { type: "string" } },
        required: ["advertiserId", "creativeId"],
      },
      execute: (i) => adDetails(i),
    }),
  ];
}
