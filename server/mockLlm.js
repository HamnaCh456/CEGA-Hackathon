// Deterministic stand-ins for each LLM task (MOCK_LLM=1). They read the same structured
// input the real prompt gets and return schema-valid JSON, so the UI and workflow can be
// built and tested without spending DNotifier AI quota.
import { ANGLES, tagAngle, sentences, coverage } from "./text.js";

const STRENGTH = /(\d|warrant|guarantee|lifetime|handmade|hand[- ]stitched|made in|resol|full[- ]grain|recycled|certified|waterproof|free)/i;
const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");

export const mocks = {
  brandAnalyst({ pages }) {
    const home = pages[0];
    const name = (home.title || new URL(home.url).hostname).split(/[|\-–—:]/)[0].trim();
    const usps = [];
    const offers = [];
    const products = [];
    for (const p of pages) {
      for (const s of sentences(p.text)) {
        const prod = s.match(/^([A-Z][\w' ]{2,40}?)\s*[—–-]\s*\$(\d+(?:\.\d\d)?)/);
        if (prod) products.push({ name: prod[1].trim(), price: `$${prod[2]}`, url: p.url });
        else if (/free shipping|% off|free returns|trial/i.test(s)) offers.push({ text: s, sourceUrl: p.url });
        else if (STRENGTH.test(s) && usps.length < 8) usps.push({ text: s, sourceUrl: p.url });
      }
    }
    return {
      name,
      url: home.url,
      category: (home.description.match(/\b(\w+ \w+)$/) || [, "products"])[1],
      products: products.length ? products : [{ name: `${name} flagship`, url: home.url }],
      usps: usps.length ? usps : [{ text: home.description || name, sourceUrl: home.url }],
      tone: "confident, plain-spoken, outdoorsy",
      audience: "Active adults who buy fewer, better things and keep them for years.",
      offers,
      rules: ["Do not name competitors", "No claims that are not on the brand's own pages", "No superlatives such as best or #1"],
    };
  },

  scoutKeywords({ brand }) {
    const cat = (brand.category || "products").toLowerCase();
    const base = [cat, `best ${cat}`, `${cat} for men`, `${cat} for women`, `waterproof ${cat}`, `durable ${cat}`, `${cat} sale`, `buy ${cat} online`];
    return { keywords: base.slice(0, 8) };
  },

  imageText(_data, images) {
    return { text: images.length ? "" : "" };
  },

  adResearcher({ ads }) {
    const adAngles = ads.map((a, index) => ({ index, angle: tagAngle(`${a.headline || ""} ${a.body || ""} ${a.extractedText || ""}`) }));
    const angles = [...new Set(adAngles.map((a) => a.angle).filter((a) => a !== "other"))];
    const hooks = [...new Set(ads.map((a) => a.headline).filter(Boolean))].slice(0, 5);
    const offers = [...new Set(ads.map((a) => `${a.headline || ""} ${a.body || ""}`.match(/\d+% off[^.]*|free shipping[^.]*/i)?.[0]).filter(Boolean))].slice(0, 5);
    const formats = [...new Set(ads.map((a) => a.format || "text"))];
    return { hooks, offers, angles, formats, adAngles };
  },

  gapAnalyst({ angleCounts, competitors, strengthCoverage }) {
    const saturated = Object.entries(angleCounts)
      .filter(([, n]) => n >= 3)
      .sort((a, b) => b[1] - a[1])
      .map(([angle]) => ({
        angle,
        competitors: competitors.filter((c) => c.angles.includes(angle)).map((c) => c.name),
        note: `${angleCounts[angle]} of ${competitors.length} competitors lead with ${angle.replace(/_/g, " ")}.`,
      }));
    const used = new Set(Object.entries(angleCounts).filter(([, n]) => n >= 2).map(([a]) => a));
    const uniqueStrengths = strengthCoverage.filter((s) => s.similarity < 0.35).map(({ text, sourceUrl }) => ({ text, sourceUrl }));
    const strengthAngles = new Set(uniqueStrengths.map((s) => tagAngle(s.text)));
    const unused = ANGLES.filter((a) => !used.has(a) && (strengthAngles.has(a) || ["quality_durability", "guarantee", "expertise", "sustainability"].includes(a)))
      .slice(0, 5)
      .map((angle) => ({ angle, why: `No more than one competitor runs ${angle.replace(/_/g, " ")} ads${strengthAngles.has(angle) ? ", and the brand proves it on its own site" : ""}.` }));
    return { saturated, unused, uniqueStrengths: uniqueStrengths.length ? uniqueStrengths : strengthCoverage.slice(0, 3).map(({ text, sourceUrl }) => ({ text, sourceUrl })) };
  },

  strategist({ brand, gaps, feedback }) {
    const pool = gaps.unused.length ? gaps.unused : [{ angle: "quality_durability", why: "fallback" }];
    const hero = brand.products[0]?.name || brand.name;
    const sat = gaps.saturated.map((s) => s.angle.replace(/_/g, " ")).join(", ") || "price";
    const start = feedback ? 1 : 0; // a rejection shifts the pick so the human sees new angles
    const picks = [...pool.slice(start), ...pool.slice(0, start)].slice(0, 3);
    return {
      angles: picks.map((g, i) => ({
        id: `a${i + 1}`,
        name: titleCase(g.angle.replace(/_/g, " ")) + " first",
        hypothesis: `If we lead with ${g.angle.replace(/_/g, " ")}, buyers comparing options will click more, because competitors only talk about ${sat}.`,
        heroProduct: brand.products[i % brand.products.length]?.name || hero,
        audience: brand.audience,
        whyGap: g.why,
        testMetric: i === 0 ? "CTR (link)" : i === 1 ? "CPA" : "Thumb-stop rate",
      })),
    };
  },

  copywriter({ angle, brand, issues }) {
    const angleWord = angle.name.split(" ")[0].toLowerCase();
    const ranked = [...brand.usps, ...brand.offers]
      .map((u) => ({ ...u, score: coverage(angle.name + " " + angle.whyGap, u.text) }))
      .sort((a, b) => b.score - a.score);
    const facts = ranked.slice(0, 5);
    while (facts.length < 5) facts.push(ranked[facts.length % ranked.length]);
    const hooks = ["Most ads sell you a discount.", "Buy it once.", "Here is what you actually get.", "No gimmicks, just facts.", `Why ${angleWord} matters.`];
    const primaryTexts = facts.map((f, i) => clip(`${hooks[i]} ${f.text}`, 125));
    return {
      angleId: angle.id,
      primaryTexts,
      headlines: [clip(angle.heroProduct, 40), clip(`${titleCase(angleWord)} you can check`, 40), clip(`Meet ${brand.name}`, 40)],
      description: clip(brand.offers[0]?.text || brand.name, 30),
      cta: "SHOP_NOW",
      visualPrompt: `Close-up of the ${angle.heroProduct} on a worn trail, morning light, text overlay: "${clip(facts[0].text, 50)}"`,
      claims: [...new Map(facts.map((f) => [f.text, { text: f.text, sourceUrl: f.sourceUrl }])).values()],
      ...(issues ? {} : {}),
    };
  },

  claimJudge({ claims }) {
    return { results: claims.map((c, index) => ({ index, supported: coverage(c.claim, c.passage) >= 0.6, reason: "mock coverage check" })) };
  },

  ruleCheck() {
    return { violations: [] };
  },

  packager({ angles }) {
    return {
      objective: "Find the angle with the lowest cost per purchase before scaling spend.",
      structure: `1 campaign (Sales objective), ${angles.length} ad sets (one per angle), same audience and budget each, 5 ads per ad set.`,
      budget: `$20/day per ad set for 7 days ($${20 * 7 * angles.length} total).`,
      successMetric: "Cost per purchase, with link CTR as the early signal.",
      decisionRule: "After 7 days or 50 link clicks per ad set: pause any angle whose CPA is 30% above the best; move its budget to the winner.",
      steps: [
        "Upload the CSV to Ads Manager and attach one image per ad set from the visual prompts.",
        "Launch all ad sets at the same time with identical audiences.",
        "Day 3: turn off individual ads with CTR under half the ad set average.",
        "Day 7: apply the decision rule and keep the winning angle.",
        "Write 5 new primary texts for the winning angle and test them next week.",
      ],
    };
  },
};
