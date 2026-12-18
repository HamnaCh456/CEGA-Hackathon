// Email campaigns: send one approved ad to a list of customers through Gmail (app password).
// Same email for everyone, personalised with the first name. Every email carries a signed
// unsubscribe link plus List-Unsubscribe headers (one-click), and unsubscribed people are skipped.
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { config, emailDryRun } from "./config.js";

export const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;
export const BATCH_MAX = 25;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clip = (s, n) => String(s ?? "").slice(0, n);
const CTA = { SHOP_NOW: "Shop now", LEARN_MORE: "Learn more", SIGN_UP: "Sign up", GET_OFFER: "Get offer", ORDER_NOW: "Order now", BOOK_NOW: "Book now", SUBSCRIBE: "Subscribe", DOWNLOAD: "Download", CONTACT_US: "Contact us", GET_QUOTE: "Get quote" };

export const firstName = (name) => {
  let s = String(name || "").trim();
  // "Doe, Jane" → "Jane"
  if (s.includes(",")) s = s.split(",").slice(1).join(" ").trim() || s.replace(/,/g, "");
  return s.split(/\s+/)[0].replace(/[^\p{L}\p{M}'-]/gu, "") || "there";
};
const fill = (text, name) => String(text || "").replace(/\{\s*(first\s*name|name)\s*\}/gi, firstName(name));

// ---------- unsubscribe links ----------

const sig = (userId, email) => crypto.createHmac("sha256", config.emailSecret).update(`${userId}:${email.toLowerCase()}`).digest("base64url").slice(0, 32);

export function unsubscribeUrl(baseUrl, userId, email) {
  const q = new URLSearchParams({ u: userId, e: email.toLowerCase(), s: sig(userId, email) });
  return `${baseUrl}/api/unsubscribe?${q}`;
}

export function verifyUnsubscribe({ u, e, s }) {
  if (!config.emailSecret || !u || !e || !s || !/^[0-9a-f-]{36}$/i.test(u)) return false;
  const want = Buffer.from(sig(u, e));
  const got = Buffer.from(String(s));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// ---------- the email itself ----------

/** Clean the ad payload sent by the browser into what the template needs. */
export function normalizeAd(ad = {}) {
  const link = /^https?:\/\//.test(ad.link || "") ? String(ad.link) : "";
  return {
    brandName: clip(ad.brandName, 80) || "Our team",
    link,
    headline: clip(ad.headline, 200),
    description: clip(ad.description, 300),
    cta: CTA[ad.cta] || clip(ad.cta, 30) || "Learn more",
    imageUrl: /^https:\/\//.test(ad.imageUrl || "") ? String(ad.imageUrl) : "",
    subject: clip(ad.subject, 160),
    message: clip(ad.message, 3000),
    fromName: clip(ad.fromName, 80).replace(/["<>\r\n]/g, ""),
  };
}

/** Render subject + HTML + plain text for one recipient. Table layout + inline styles for email clients. */
export function renderEmail(ad, recipient, unsubUrl) {
  const name = recipient?.name;
  const subject = fill(ad.subject || ad.headline, name).replace(/[\r\n]+/g, " ");
  const message = fill(ad.message, name);
  const paras = message.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#1b1b1b">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const host = (() => { try { return new URL(ad.link).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e2dc">
<tr><td style="padding:22px 28px 6px;font-size:13px;font-weight:700;letter-spacing:.04em;color:#1f6f4a;text-transform:uppercase">${esc(ad.brandName)}</td></tr>
<tr><td style="padding:12px 28px 4px">
<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#1b1b1b">Hi ${esc(firstName(name))},</p>
${paras}
</td></tr>
${ad.imageUrl ? `<tr><td style="padding:4px 28px 0"><a href="${esc(ad.link || "#")}"><img src="${esc(ad.imageUrl)}" width="504" alt="${esc(ad.headline)}" style="display:block;width:100%;max-width:504px;height:auto;border-radius:8px;border:0"></a></td></tr>` : ""}
<tr><td style="padding:18px 28px 4px">
${ad.headline ? `<p style="margin:0 0 6px;font-size:19px;font-weight:700;line-height:1.3;color:#1b1b1b">${esc(ad.headline)}</p>` : ""}
${ad.description ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#55554f">${esc(ad.description)}</p>` : ""}
${ad.link ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:8px;background:#1f6f4a"><a href="${esc(ad.link)}" style="display:inline-block;padding:12px 26px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(ad.cta)}</a></td></tr></table>` : ""}
</td></tr>
<tr><td style="padding:26px 28px 24px;font-size:12px;line-height:1.5;color:#8a8a84">
You are receiving this because you are a customer of ${esc(ad.brandName)}${host ? ` (${esc(host)})` : ""}.<br>
<a href="${esc(unsubUrl)}" style="color:#8a8a84">Unsubscribe</a> and we won't email you again.
</td></tr>
</table></td></tr></table></body></html>`;
  const text = [`Hi ${firstName(name)},`, "", message, "", ad.headline, ad.description, ad.link ? `${ad.cta}: ${ad.link}` : "", "", `Unsubscribe: ${unsubUrl}`].filter((l) => l !== undefined).join("\n");
  return { subject, html, text };
}

// ---------- sending ----------

let transport = null;
function getTransport() {
  if (transport) return transport;
  transport = emailDryRun()
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({ service: "gmail", pool: true, maxConnections: 2, maxMessages: 100, auth: { user: config.gmailUser, pass: config.gmailPass } });
  return transport;
}

/** Send one email. Returns { status, error? }. */
export async function sendOne(ad, recipient, unsubUrl) {
  const { subject, html, text } = renderEmail(ad, recipient, unsubUrl);
  const from = { name: ad.fromName || ad.brandName, address: config.gmailUser || "dry-run@example.com" };
  try {
    await getTransport().sendMail({
      from,
      to: recipient.name ? { name: String(recipient.name).replace(/["<>\r\n]/g, ""), address: recipient.email } : recipient.email,
      subject,
      html,
      text,
      list: { unsubscribe: { url: unsubUrl, comment: "Unsubscribe" } },
      headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    return { status: emailDryRun() ? "dry_run" : "sent" };
  } catch (e) {
    return { status: "failed", error: String(e.message || e).slice(0, 300) };
  }
}

export const emailMode = () => (emailDryRun() ? "dry run" : "gmail");
