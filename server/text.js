// Small deterministic text helpers shared by agents and mocks.

export const ANGLES = [
  "discount", "free_shipping", "price_value", "social_proof", "speed", "quality_durability",
  "comfort", "style", "sustainability", "guarantee", "expertise", "convenience", "newness",
];

const ANGLE_WORDS = {
  discount: [/\d+\s?% off/, /\bsale\b/, /\bdiscount/, /\bsave\b/, /\bcoupon/, /\bdeal/],
  free_shipping: [/free shipping/, /free delivery/, /ships free/],
  price_value: [/\$\d/, /\bcheap/, /\baffordable/, /\bvalue\b/, /\blow price/, /\bunder \$/],
  social_proof: [/\breviews?\b/, /\brated\b/, /\bcustomers\b/, /\bstars?\b/, /\b#1\b/, /\bbest[- ]?sell/],
  speed: [/\bfast\b/, /same[- ]day/, /\bquick/, /next[- ]day/],
  quality_durability: [/\bdurab/, /\blast(s|ing)?\b/, /\bwarranty/, /\bresole/, /\bfull[- ]grain/, /\bbuilt to/, /\byears?\b/],
  comfort: [/\bcomfort/, /\bcushion/, /\bbreak[- ]in/, /\bwide\b/, /\bfit\b/],
  style: [/\bstyl/, /\blook\b/, /\bdesign/, /\bcolou?rs?\b/],
  sustainability: [/\brecycl/, /\bsustainab/, /\beco\b/, /\bcarbon/, /\bethical/],
  guarantee: [/\bguarantee/, /\breturns?\b/, /\brisk[- ]free/, /money[- ]back/],
  expertise: [/\bexpert/, /\bdesigned by/, /\bengineered/, /\bpro\b/],
  convenience: [/\beasy\b/, /\bonline\b/, /\bdelivered\b/],
  newness: [/\bnew\b/, /\blaunch/, /\bjust (dropped|arrived)/],
};

export function tagAngle(text) {
  const t = String(text || "").toLowerCase();
  let best = "other";
  let bestHits = 0;
  for (const [angle, res] of Object.entries(ANGLE_WORDS)) {
    const hits = res.filter((r) => r.test(t)).length;
    if (hits > bestHits) [best, bestHits] = [angle, hits];
  }
  return best;
}

export function words(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9%$.,' ]+/g, " ")
    .replace(/[.,']/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

const STOP = new Set("the and for with you your our are this that from have has was were will can all any its into out not but get more than they them their what when how who also just one".split(" "));
export const contentWords = (s) => words(s).filter((w) => !STOP.has(w));

/** Share of the claim's content words that appear in the source text. */
export function coverage(claim, source) {
  const c = [...new Set(contentWords(claim))];
  if (!c.length) return 1;
  const src = new Set(contentWords(source));
  return c.filter((w) => src.has(w) || src.has(w.replace(/s$/, ""))).length / c.length;
}

/** Numbers (incl. %, $, year counts) in the claim that are missing from the source. */
export function missingNumbers(claim, source) {
  const norm = (s) => String(s).replace(/,/g, "");
  const nums = norm(claim).match(/\d+(\.\d+)?/g) || [];
  const src = norm(source);
  return nums.filter((n) => !new RegExp(`(^|[^0-9.])${n.replace(".", "\\.")}([^0-9]|$)`).test(src));
}

function trigrams(s) {
  const w = words(s);
  const out = new Set();
  for (let i = 0; i + 2 < w.length; i++) out.add(w.slice(i, i + 3).join(" "));
  return out;
}

/** Word-trigram Jaccard similarity: catches copied phrasing. */
export function similarity(a, b) {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((g) => B.has(g) && inter++);
  return inter / (A.size + B.size - inter);
}

/** Sentences of a page, trimmed. */
export function sentences(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15 && s.length < 260);
}

export function brandTerms(competitors) {
  const terms = new Set();
  for (const c of competitors || []) {
    const root = String(c.domain || "").split(".")[0];
    if (root.length >= 4) terms.add(root.toLowerCase());
    const name = String(c.name || c.competitor || "").trim();
    if (name.length >= 4 && name.toLowerCase() !== root) terms.add(name.toLowerCase());
  }
  return [...terms];
}
