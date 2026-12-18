import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

process.env.FIXTURES = "1";
const { coverage, missingNumbers, similarity, tagAngle, brandTerms } = await import("../server/text.js");
const { mergeRewrite } = await import("../server/workflow.js");
const { toCsv } = await import("../server/agents/packager.js");
const serp = await import("../server/tools/serpapi.js");
const { htmlToText, capWords } = await import("../server/tools/webFetch.js");
const { validate } = await import("../server/schemas/index.js");
const { parseJson } = await import("../server/llm.js");

test("missingNumbers flags invented figures, accepts real ones", () => {
  const page = "Each boot comes with a 10-year warranty. Resoled four times since 2014.";
  assert.deepEqual(missingNumbers("Rated #1 by 50,000 hikers", page), ["1", "50000"]);
  assert.deepEqual(missingNumbers("10-year warranty", page), []);
  assert.deepEqual(missingNumbers("since 2014", page), []);
  assert.deepEqual(missingNumbers("100-year warranty", page), ["100"]);
});

test("coverage: supported vs unsupported claim", () => {
  const page = "Every pair is hand-stitched in Portland, Oregon with a Goodyear welt.";
  assert.ok(coverage("Hand-stitched in Portland, Oregon", page) >= 0.9);
  assert.ok(coverage("Made from vegan mushroom leather", page) < 0.5);
});

test("similarity catches copied phrasing", () => {
  const comp = "Huge winter sale. 40% off all hiking boots. Free shipping on every order.";
  assert.ok(similarity("Huge winter sale: 40% off all hiking boots today", comp) >= 0.4);
  assert.ok(similarity("Boots you resole, not replace", comp) < 0.1);
});

test("tagAngle", () => {
  assert.equal(tagAngle("40% off all boots, sale ends today"), "discount");
  assert.equal(tagAngle("Rated 4.8 stars by 20,000 customers"), "social_proof");
  assert.equal(tagAngle("10-year warranty, built to last"), "quality_durability");
});

test("brandTerms skips short roots", () => {
  assert.deepEqual(brandTerms([{ domain: "rei.com", name: "REI" }, { domain: "trailstride.example", name: "TrailStride" }]), ["trailstride"]);
});

test("mergeRewrite replaces only failed entries and drops failed claims", () => {
  const prev = {
    angleId: "a1",
    primaryTexts: ["BAD Rated #1 by 50,000 hikers.", "ok 2", "ok 3", "ok 4", "ok 5"],
    headlines: ["h1", "h2", "h3"],
    description: "d",
    cta: "SHOP_NOW",
    visualPrompt: "v",
    claims: [{ text: "Rated #1 by 50,000 hikers.", sourceUrl: "u" }, { text: "ok 2", sourceUrl: "u" }],
  };
  const next = { ...prev, primaryTexts: ["fixed 1", "new 2", "new 3", "new 4", "new 5"], claims: [{ text: "fixed 1", sourceUrl: "u" }] };
  const out = mergeRewrite(prev, next, [{ field: "primaryTexts", adIndex: 0, type: "unsupported_claim", detail: 'x: "Rated #1 by 50,000 hikers."' }]);
  assert.deepEqual(out.primaryTexts, ["fixed 1", "ok 2", "ok 3", "ok 4", "ok 5"]);
  assert.ok(!out.claims.some((c) => c.text.includes("50,000")));
  assert.ok(out.claims.some((c) => c.text === "fixed 1"));
  assert.ok(out.claims.some((c) => c.text === "ok 2"));
});

test("CSV quotes cells and has 5 rows per set", () => {
  const csv = toCsv({
    brand: { name: 'Acme "Co"', url: "https://a.example" },
    angles: [{ id: "a1", name: "X" }],
    adSets: [{ angleId: "a1", primaryTexts: ["1", "2", "3", "4", "5"], headlines: ["a", "b", "c"], description: "d", cta: "SHOP_NOW", visualPrompt: "v, with comma" }],
  });
  const lines = csv.split("\n");
  assert.equal(lines.length, 6);
  assert.match(lines[1], /"Acme ""Co"" angle test"/);
  assert.match(lines[1], /"v, with comma"/);
});

test("serpapi normalizer on fixtures", async () => {
  const ads = await serp.searchAds({ q: "hiking boots sale" });
  assert.ok(ads.length >= 3);
  assert.ok(ads.every((a) => a.domain && a.headline && a.source === "search"));
  const cr = await serp.competitorCreatives({ domain: "trailstride.example", region: "2840" });
  assert.ok(cr.some((c) => c.format === "image" && c.imageUrl));
  assert.ok(cr.some((c) => c.headline && c.body), "detail lookup merged text into creatives");
  assert.match(cr[0].lastShown, /^\d{4}-\d\d-\d\d$/);
});

test("cache: DEMO_MODE never calls the network", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ae-"));
  const { cached, CacheMissError, stats } = await import(`../server/tools/cache.js?demo=${Date.now()}`);
  const { config } = await import("../server/config.js");
  config.demoMode = true;
  let called = 0;
  await assert.rejects(() => cached("google", { q: `never-${dir}` }, async () => (called++, {})), CacheMissError);
  assert.equal(called, 0);
  config.demoMode = false;
  const body = await cached("google", { q: `once-${dir}` }, async () => (called++, { ads: [1] }));
  const again = await cached("google", { q: `once-${dir}` }, async () => (called++, { ads: [2] }));
  assert.deepEqual(again, body);
  assert.equal(called, 1, "second call served from cache");
  config.demoMode = true;
  assert.deepEqual(await cached("google", { q: `once-${dir}` }, async () => (called++, {})), body);
  config.demoMode = false;
  assert.ok(stats.hits >= 2);
  // clean up the two cache files this test wrote
  const { cacheKey } = await import("../server/tools/cache.js");
  const { ROOT } = await import("../server/config.js");
  await fs.rm(path.join(ROOT, "cache", "serpapi", `${cacheKey("google", { q: `once-${dir}` })}.json`), { force: true });
});

test("htmlToText strips scripts and caps words", () => {
  const { title, text } = htmlToText("<title>T | x</title><script>evil()</script><p>Hello <b>world</b></p>");
  assert.equal(title, "T | x");
  assert.equal(text, "Hello world");
  assert.equal(capWords(Array(3000).fill("w").join(" ")).split(/\s+/).length, 2001);
});

test("schema validation + JSON parsing from fenced replies", () => {
  assert.deepEqual(parseJson('```json\n{"keywords":["a"]}\n```'), { keywords: ["a"] });
  assert.deepEqual(parseJson('Sure! {"keywords":["a"]} hope it helps'), { keywords: ["a"] });
  assert.equal(validate("keywords", { keywords: ["a"] }), null);
  assert.match(validate("adSet", { primaryTexts: ["1"] }), /must/);
});

test("storeScore keeps shops, drops listicles", () => {
  assert.equal(serp.storeScore("https://www.vans.com/en-us/o/canvas-slip-ons", "Canvas Slip Ons"), 0);
  assert.equal(serp.storeScore("https://www.lugz.com/collections/canvas", "Canvas"), 2);
  assert.equal(serp.storeScore("https://www.allbirds.com/", "Allbirds"), 2);
  assert.equal(serp.storeScore("https://www.thegoodtrade.com/features/sustainable-shoes/", "35 Sustainable Shoe Brands"), -1);
  assert.equal(serp.storeScore("https://realeverything.com/top-sustainable-sneakers", "The 12 Best Sustainable Sneakers for 2026"), -1);
  assert.equal(serp.storeScore("https://runrepeat.com/guides/best-all-day", "Best all day shoes"), -1);
});
