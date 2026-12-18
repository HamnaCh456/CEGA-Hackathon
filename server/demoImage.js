// Demo ad creatives drawn in code (SVG → PNG with resvg), used when the image model is
// unavailable (e.g. Gemini quota 0) or in mock mode. Each one is built from the ad itself:
// the brand name, the headline, the CTA, a product illustration picked from the category,
// and a palette that varies per angle. Images are labelled "Demo image" in the app.
import crypto from "node:crypto";
import { Resvg } from "@resvg/resvg-js";

const S = 1080;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const CTA = { SHOP_NOW: "Shop now", LEARN_MORE: "Learn more", SIGN_UP: "Sign up", GET_OFFER: "Get offer", ORDER_NOW: "Order now", BOOK_NOW: "Book now", SUBSCRIBE: "Subscribe", DOWNLOAD: "Download", CONTACT_US: "Contact us", GET_QUOTE: "Get quote" };

// ---------- what to draw ----------

const KINDS = [
  ["boot", /\bboots?\b|hiking|trail|resol|welt|leather/i],
  ["sneaker", /sneaker|shoe|runner|footwear|slip[- ]?on|cruiser|loafer|trainer/i],
  ["bottle", /serum|skin|cream|beauty|retinol|vitamin c|moistur|cleanser|cosmetic/i],
  ["shaker", /shake|protein|meal|nutrition|powder|drink|supplement|coffee|tea/i],
  ["bedding", /sheet|bed|duvet|pillow|linen|towel|mattress/i],
];
export function kindOf(text) {
  for (const [k, re] of KINDS) if (re.test(text)) return k;
  return "box";
}

const PALETTES = {
  boot: [["#efe4d2", "#d6b48c", "#4a2e1c", "#8a5a36"], ["#e9e2d6", "#b9c3a8", "#2f3b26", "#7a5536"], ["#f1e6d6", "#e0a878", "#3d2417", "#a0623a"]],
  sneaker: [["#eef0e6", "#c7d6bf", "#24412f", "#d9d2c4"], ["#f3ece3", "#e2cdb8", "#3b3026", "#9aa98f"], ["#e8eef0", "#b9cdd3", "#1f3a44", "#e7dccb"]],
  bottle: [["#f7e9e4", "#e9c3bb", "#6e2b38", "#f2d8c7"], ["#f4efe6", "#e6d3b0", "#4b3520", "#f6c36b"], ["#eef0f6", "#c9cfe6", "#2c3466", "#f1e3d8"]],
  shaker: [["#f3ecdc", "#e3cd9b", "#1e3a2f", "#f5f1e8"], ["#eaf1e8", "#bfd6b8", "#183b26", "#f2eee4"], ["#f6e8dc", "#eeb98f", "#4a2414", "#fbf6ef"]],
  bedding: [["#eef1f4", "#c9d5e1", "#22344d", "#ffffff"], ["#f4efe9", "#ddd0c2", "#3a2f27", "#fbf8f4"], ["#edf2ee", "#c4d6c9", "#1e3b2c", "#ffffff"]],
  box: [["#eef0ea", "#cdddd0", "#1f4f3a", "#f2c46d"], ["#f2ede6", "#ddcbb7", "#3a2c20", "#7fb08f"], ["#eceff5", "#c8d1e6", "#26305a", "#f0a37a"]],
};

const leafy = (text) => /eco|sustain|natural|eucalyptus|tree|wool|plant|organic|green|earth|recycl|vegan/i.test(text);

// ---------- illustrations (drawn around 0,0; scaled by the caller) ----------

function sneaker(c) {
  const [, , ink, body] = c;
  return `
  <defs><pattern id="knit" width="14" height="14" patternUnits="userSpaceOnUse"><path d="M0 7 Q3.5 2 7 7 T14 7" fill="none" stroke="${ink}" stroke-opacity=".10" stroke-width="2"/></pattern></defs>
  <ellipse cx="300" cy="268" rx="300" ry="22" fill="${ink}" opacity=".16"/>
  <path d="M18 214 Q16 252 64 256 L548 256 Q604 252 598 212 L590 196 L28 196 Z" fill="#fbfaf6" stroke="${ink}" stroke-opacity=".25" stroke-width="3"/>
  <path d="M30 226 L592 226" stroke="${ink}" stroke-opacity=".18" stroke-width="3"/>
  <path d="M34 200 C30 146 62 104 118 94 L246 76 C300 68 330 52 362 30 Q384 18 404 32 L436 66 C478 108 548 128 580 156 Q604 178 592 200 Z" fill="${body}"/>
  <path d="M34 200 C30 146 62 104 118 94 L246 76 C300 68 330 52 362 30 Q384 18 404 32 L436 66 C478 108 548 128 580 156 Q604 178 592 200 Z" fill="url(#knit)"/>
  <path d="M470 116 C520 132 566 146 588 176 Q596 190 592 200 L470 200 Z" fill="${ink}" opacity=".08"/>
  <path d="M106 98 C128 62 222 52 252 76" fill="none" stroke="${ink}" stroke-width="10" stroke-linecap="round" opacity=".75"/>
  <path d="M40 150 C48 120 70 104 104 98 L96 196 L36 198 Z" fill="${ink}" opacity=".10"/>
  ${[0, 1, 2, 3, 4].map((i) => `<path d="M${300 + i * 30} ${62 + i * 13} l34 -10" stroke="#fbfaf6" stroke-width="7" stroke-linecap="round"/>`).join("")}
  <circle cx="160" cy="150" r="10" fill="${ink}" opacity=".18"/>`;
}

function boot(c) {
  const [, , ink, body] = c;
  return `
  <ellipse cx="300" cy="300" rx="290" ry="22" fill="${ink}" opacity=".18"/>
  <path d="M40 250 Q36 290 80 292 L540 292 Q590 290 586 250 L580 232 L50 232 Z" fill="${ink}"/>
  ${Array.from({ length: 14 }, (_, i) => `<rect x="${70 + i * 36}" y="282" width="20" height="14" rx="3" fill="${ink}"/>`).join("")}
  <path d="M52 236 L578 236" stroke="#e9d9c2" stroke-width="5" stroke-dasharray="10 8" opacity=".7"/>
  <path d="M60 232 L70 -40 Q72 -62 96 -64 L250 -64 Q272 -62 272 -40 L280 60 C330 80 420 100 500 132 Q584 166 578 232 Z" fill="${body}"/>
  <path d="M60 232 L70 -40 Q72 -62 96 -64 L250 -64 Q272 -62 272 -40 L280 60 C330 80 420 100 500 132 Q584 166 578 232 Z" fill="${ink}" opacity=".06"/>
  <path d="M66 -46 L270 -46" stroke="${ink}" stroke-width="14" opacity=".55"/>
  <path d="M430 110 C500 130 570 160 578 232 L420 232 Z" fill="${ink}" opacity=".16"/>
  ${Array.from({ length: 6 }, (_, i) => `<circle cx="${236 - i * 2}" cy="${-20 + i * 36}" r="7" fill="#d9b25a" stroke="${ink}" stroke-width="2"/><path d="M${236 - i * 2} ${-20 + i * 36} L${292 - i * 2} ${-2 + i * 36}" stroke="#e8d2a8" stroke-width="6" stroke-linecap="round"/>`).join("")}
  <path d="M74 120 C110 150 170 160 220 150" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-width="4" stroke-dasharray="9 7"/>`;
}

function bottle(c) {
  const [, , ink, body] = c;
  return `
  <ellipse cx="300" cy="300" rx="190" ry="20" fill="${ink}" opacity=".16"/>
  <rect x="200" y="40" width="200" height="260" rx="34" fill="${body}" stroke="${ink}" stroke-opacity=".2" stroke-width="3"/>
  <rect x="200" y="40" width="200" height="260" rx="34" fill="#fff" opacity=".18"/>
  <rect x="236" y="-10" width="128" height="56" rx="10" fill="${ink}"/>
  <path d="M262 -10 L262 -70 Q262 -112 300 -112 Q338 -112 338 -70 L338 -10 Z" fill="${ink}" opacity=".85"/>
  <rect x="224" y="120" width="152" height="112" rx="8" fill="#fffdf9"/>
  <rect x="246" y="146" width="108" height="10" rx="5" fill="${ink}" opacity=".7"/>
  <rect x="262" y="170" width="76" height="8" rx="4" fill="${ink}" opacity=".35"/>
  <rect x="270" y="196" width="60" height="8" rx="4" fill="${ink}" opacity=".25"/>
  <rect x="214" y="60" width="18" height="220" rx="9" fill="#fff" opacity=".35"/>`;
}

function shaker(c) {
  const [, , ink, body] = c;
  return `
  <ellipse cx="300" cy="302" rx="200" ry="20" fill="${ink}" opacity=".16"/>
  <path d="M210 0 L390 0 L372 290 Q370 300 358 300 L242 300 Q230 300 228 290 Z" fill="${body}" stroke="${ink}" stroke-opacity=".2" stroke-width="3"/>
  <rect x="198" y="-48" width="204" height="56" rx="14" fill="${ink}"/>
  <rect x="276" y="-84" width="48" height="40" rx="10" fill="${ink}" opacity=".85"/>
  <rect x="224" y="100" width="152" height="120" rx="10" fill="${ink}"/>
  <rect x="246" y="128" width="108" height="14" rx="7" fill="#fffdf9"/>
  <rect x="262" y="156" width="76" height="8" rx="4" fill="#fffdf9" opacity=".6"/>
  <rect x="268" y="178" width="64" height="20" rx="10" fill="#fffdf9" opacity=".9"/>
  <path d="M228 20 L236 280" stroke="#fff" stroke-opacity=".45" stroke-width="14" stroke-linecap="round"/>`;
}

function bedding(c) {
  const [, , ink, body] = c;
  const layer = (y, w, fill, op = 1) => `<rect x="${300 - w / 2}" y="${y}" width="${w}" height="58" rx="18" fill="${fill}" opacity="${op}" stroke="${ink}" stroke-opacity=".15" stroke-width="3"/>`;
  return `
  <ellipse cx="300" cy="306" rx="270" ry="20" fill="${ink}" opacity=".16"/>
  ${layer(240, 500, body)}${layer(186, 480, ink, 0.85)}${layer(132, 460, body)}${layer(78, 440, "#fff")}
  <path d="M120 70 Q300 -10 480 70 Q500 92 470 100 L130 100 Q100 92 120 70 Z" fill="#fffdf9" stroke="${ink}" stroke-opacity=".18" stroke-width="3"/>
  <path d="M120 260 L480 260" stroke="${ink}" stroke-opacity=".15" stroke-width="3" stroke-dasharray="12 10"/>`;
}

function box(c) {
  const [, , ink, body] = c;
  return `
  <ellipse cx="300" cy="300" rx="230" ry="22" fill="${ink}" opacity=".16"/>
  <rect x="120" y="70" width="360" height="230" rx="14" fill="${body}"/>
  <rect x="100" y="30" width="400" height="70" rx="12" fill="${body}" stroke="${ink}" stroke-opacity=".15" stroke-width="3"/>
  <rect x="270" y="30" width="60" height="270" fill="${ink}" opacity=".85"/>
  <path d="M300 30 C250 -40 190 -20 220 20 Q240 34 300 30 C360 34 380 20 380 20 C410 -20 350 -40 300 30 Z" fill="${ink}"/>`;
}

const DRAW = { sneaker, boot, bottle, shaker, bedding, box };

function leaves(x, y, s, rot, color) {
  const leaf = (i) => `<ellipse cx="${i * 34}" cy="${i % 2 ? -18 : 18}" rx="26" ry="15" transform="rotate(${i % 2 ? -32 : 32} ${i * 34} ${i % 2 ? -18 : 18})" fill="${color}" opacity="${0.55 + (i % 3) * 0.12}"/>`;
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><path d="M-10 0 Q120 -6 250 4" stroke="${color}" stroke-width="5" fill="none" opacity=".6"/>${Array.from({ length: 7 }, (_, i) => leaf(i + 0.3)).join("")}</g>`;
}

// ---------- text ----------

function wrap(text, maxChars, maxLines) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s+\S*$/, "") + "…";
  }
  return lines;
}

// ---------- the creative ----------

/** Build the SVG for one ad set. `index` varies palette and layout between angles. */
export function demoSvg({ set, brand, index = 0 }) {
  const ctx = [brand?.category, ...(brand?.products || []).map((p) => p.name), set.visualPrompt, set.headlines?.[0], brand?.name].join(" ");
  const kind = kindOf(ctx);
  const hash = parseInt(crypto.createHash("md5").update(`${brand?.name}|${set.angleId}`).digest("hex").slice(0, 6), 16);
  const pal = PALETTES[kind][(index + hash) % PALETTES[kind].length];
  const [bg1, bg2, ink] = pal;
  const flip = index % 2 === 1;
  const headline = set.headlines?.[0] || "";
  const fs = headline.length > 34 ? 70 : 82;
  const lines = wrap(headline, fs === 70 ? 20 : 17, 3);
  const cta = CTA[set.cta] || set.cta || "Shop now";
  const sunX = flip ? 250 : 830;
  const green = leafy(ctx);
  const productScale = kind === "boot" ? 1.12 : kind === "sneaker" ? 1.28 : 1.15;
  const py = 520 + (kind === "boot" ? 40 : kind === "bottle" || kind === "shaker" ? 70 : 20);
  const px = flip ? 120 : 160;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${S}" height="${S}" fill="url(#bg)"/>
  <circle cx="${sunX}" cy="640" r="330" fill="url(#glow)"/>
  <circle cx="${sunX}" cy="640" r="250" fill="#fff" opacity=".22"/>
  <path d="M0 ${S - 190} Q ${S * 0.3} ${S - 260} ${S * 0.6} ${S - 200} T ${S} ${S - 220} L ${S} ${S} L 0 ${S} Z" fill="${ink}" opacity=".07"/>
  ${green ? leaves(flip ? 760 : -40, 880, 1.2, flip ? -20 : -12, "#5d7f52") + leaves(flip ? 70 : 1010, 420, 0.85, flip ? 20 : 160, "#6f9161") : ""}
  <g transform="translate(${px} ${py}) scale(${productScale})">${DRAW[kind](pal)}</g>
  <text x="72" y="108" font-family="Helvetica, Arial, sans-serif" font-size="28" font-weight="700" letter-spacing="6" fill="${ink}" opacity=".8">${esc(String(brand?.name || "").toUpperCase().slice(0, 34))}</text>
  ${lines.map((l, i) => `<text x="72" y="${200 + i * (fs + 8)}" font-family="Helvetica, Arial, sans-serif" font-size="${fs}" font-weight="700" fill="${ink}" letter-spacing="-1.5">${esc(l)}</text>`).join("\n  ")}
  <g transform="translate(72 ${S - 128})">
    <rect width="${cta.length * 19 + 92}" height="72" rx="36" fill="${ink}"/>
    <text x="40" y="47" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="700" fill="#fff">${esc(cta)} →</text>
  </g>
</svg>`;
}

/** PNG bytes for one ad set's demo creative. */
export function demoImage(args) {
  const png = new Resvg(demoSvg(args), { fitTo: { mode: "width", value: S }, font: { loadSystemFonts: true, defaultFontFamily: "Helvetica" } }).render().asPng();
  return { buffer: Buffer.from(png), mime: "image/png" };
}
