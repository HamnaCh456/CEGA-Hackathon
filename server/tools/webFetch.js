// Fetch a page and strip it to readable text, capped at ~2,000 words (DNotifier input cap is 3,000).
import fs from "node:fs/promises";
import path from "node:path";
import { ROOT, config, PAGE_WORD_CAP } from "../config.js";

const decode = (s) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

export function htmlToText(html) {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");
  const metaDesc = decode((html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1] || "");
  // Drop page chrome (menus, footers) so the 2,000-word cap is spent on the page's own content.
  let t = html
    .replace(/<(head|title|script|style|noscript|svg|iframe|nav|footer|template)(\s[^>]*)?>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { title: title.trim(), description: metaDesc.trim(), text: decode(t) };
}

export function capWords(text, cap = PAGE_WORD_CAP) {
  const words = text.split(/\s+/);
  return words.length <= cap ? text : words.slice(0, cap).join(" ") + " …";
}

async function fixturePage(url) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const p = new URL(url).pathname.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "index";
  for (const name of [`${host}__${p}.html`, `${host}.html`, "default.html"]) {
    try {
      return await fs.readFile(path.join(ROOT, "fixtures", "web", name), "utf8");
    } catch {
      /* next */
    }
  }
  throw new Error(`no fixture page for ${url}`);
}

export async function webFetch({ url }) {
  const html = config.fixtures
    ? await fixturePage(url)
    : await fetch(url, {
        headers: { "user-agent": "Mozilla/5.0 (compatible; AdsEngine/0.1)" },
        redirect: "follow",
        signal: AbortSignal.timeout(20_000),
      }).then((r) => {
        if (!r.ok) throw new Error(`fetch ${url}: HTTP ${r.status}`);
        return r.text();
      });
  const { title, description, text } = htmlToText(html);
  const capped = capWords(text);
  return { url, title, description, text: capped, words: capped.split(/\s+/).length };
}

export function registerWebTool(notifier) {
  if (!notifier?.tools) return null;
  return notifier.tools.register({
    name: "web.fetch",
    description: "Fetch a web page and return its readable text (max ~2,000 words).",
    inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    execute: (i) => webFetch(i),
  });
}
