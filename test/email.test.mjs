import { test } from "node:test";
import assert from "node:assert/strict";

process.env.EMAIL_SIGNING_SECRET = "test-secret-0123456789";
process.env.EMAIL_DRY_RUN = "1";
const { firstName, renderEmail, normalizeAd, unsubscribeUrl, verifyUnsubscribe, sendOne } = await import("../server/email.js");
const { imagePrompt } = await import("../server/images.js");
const { toCsv } = await import("../server/agents/packager.js");

const UID = "0b7c6a52-6f0e-4d7b-9a51-2f6c3e1d9a10";

test("firstName handles 'Last, First', blanks and stray punctuation", () => {
  assert.equal(firstName("Doe, Jane"), "Jane");
  assert.equal(firstName("Sam Lee"), "Sam");
  assert.equal(firstName(""), "there");
  assert.equal(firstName("  maría-josé x"), "maría-josé");
  assert.equal(firstName("<b>Eve</b>"), "bEveb");
});

test("unsubscribe links verify, and tampering fails", () => {
  const url = new URL(unsubscribeUrl("https://app.example", UID, "Jane@Example.com"));
  const q = Object.fromEntries(url.searchParams);
  assert.equal(q.e, "jane@example.com");
  assert.ok(verifyUnsubscribe(q));
  assert.ok(!verifyUnsubscribe({ ...q, e: "someone@else.com" }));
  assert.ok(!verifyUnsubscribe({ ...q, u: "0b7c6a52-6f0e-4d7b-9a51-2f6c3e1d9a11" }));
  assert.ok(!verifyUnsubscribe({ ...q, s: "x" }));
  assert.ok(!verifyUnsubscribe({ ...q, u: "not-a-uuid" }));
});

test("email is personalised, escaped and carries the unsubscribe link", () => {
  const ad = normalizeAd({ brandName: "Ridge <Co>", link: "https://ridge.example", headline: "Boots", description: "Desc", cta: "SHOP_NOW", imageUrl: "https://img.example/a.png", subject: "For you, {name}", message: "Hello {name}\n\nSecond <script>" });
  const out = renderEmail(ad, { name: "Doe, Jane", email: "jane@example.com" }, "https://app.example/api/unsubscribe?x=1");
  assert.equal(out.subject, "For you, Jane");
  assert.match(out.html, /Hi Jane,/);
  assert.match(out.html, /Hello Jane/);
  assert.match(out.html, /&lt;script&gt;/);
  assert.doesNotMatch(out.html, /<script>/);
  assert.match(out.html, /Ridge &lt;Co&gt;/);
  assert.match(out.html, /https:\/\/app\.example\/api\/unsubscribe\?x=1/);
  assert.match(out.html, /img\.example\/a\.png/);
  assert.match(out.html, />Shop now</);
  assert.match(out.text, /Unsubscribe: https:\/\/app\.example/);
});

test("normalizeAd drops unsafe links and non-https images", () => {
  const ad = normalizeAd({ link: "javascript:alert(1)", imageUrl: "data:image/png;base64,AAAA", fromName: 'Evil"\r\nBcc: x' });
  assert.equal(ad.link, "");
  assert.equal(ad.imageUrl, "");
  assert.doesNotMatch(ad.fromName, /["\r\n]/);
});

test("subject cannot inject headers", () => {
  const ad = normalizeAd({ subject: "Hi\r\nBcc: a@b.com", message: "m" });
  assert.doesNotMatch(renderEmail(ad, { name: "A" }, "u").subject, /[\r\n]/);
});

test("dry-run send renders without contacting Gmail", async () => {
  const ad = normalizeAd({ brandName: "B", subject: "S", message: "M" });
  const r = await sendOne(ad, { name: "A", email: "a@example.com" }, "https://x/u");
  assert.equal(r.status, "dry_run");
});

test("image prompt forbids text and carries the visual concept", () => {
  const p = imagePrompt({ visualPrompt: "boots on a rock" }, { name: "Ridge" });
  assert.match(p, /boots on a rock/);
  assert.match(p, /Do not render any text/);
});

test("CSV export includes only http(s) image URLs", () => {
  const base = { brand: { name: "B", url: "https://b.example" }, angles: [{ id: "a1", name: "A" }] };
  const set = { angleId: "a1", primaryTexts: ["t"], headlines: ["h"], description: "d", cta: "SHOP_NOW", visualPrompt: "v" };
  assert.match(toCsv({ ...base, adSets: [{ ...set, imageUrl: "https://img/x.png" }] }), /"https:\/\/img\/x\.png"$/m);
  assert.match(toCsv({ ...base, adSets: [{ ...set, imageUrl: "data:image/svg+xml;base64,AA" }] }), /"v",""$/m);
});
