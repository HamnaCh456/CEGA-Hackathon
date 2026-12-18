// One JSON-returning LLM call: DNotifier ctx.sendAI with an explicit model, schema validation,
// and one retry on bad JSON. MOCK_LLM=1 routes to deterministic mocks (no quota).
import fs from "node:fs";
import path from "node:path";
import { ROOT, PROVIDER, config } from "./config.js";
import { extractText } from "./dnotifier.js";
import { validate } from "./schemas/index.js";
import { mocks } from "./mockLlm.js";

const promptCache = new Map();
export function prompt(name) {
  if (!promptCache.has(name)) promptCache.set(name, fs.readFileSync(path.join(ROOT, "server", "prompts", `${name}.md`), "utf8"));
  return promptCache.get(name);
}

export function parseJson(text) {
  const s = String(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(s);
  } catch {
    const start = s.search(/[[{]/);
    const end = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(s.slice(start, end + 1));
    throw new Error("no JSON in model reply");
  }
}

export const usage = { calls: 0, retries: 0, networkRetries: 0 };

const transient = (e) => /fetch failed|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|5\d\d/i.test(`${e?.message} ${e?.cause?.code || ""} ${e?.cause?.message || ""}`);

/** ctx.sendAI with up to 2 retries on network errors (1s, 3s backoff). */
async function sendWithRetry(ctx, opts) {
  for (let i = 0; ; i++) {
    try {
      return await ctx.sendAI(opts);
    } catch (e) {
      if (i >= 2 || !transient(e)) throw e;
      usage.networkRetries++;
      await new Promise((r) => setTimeout(r, i ? 3000 : 1000));
    }
  }
}

/**
 * @param ctx      workflow ctx (SDK or local)
 * @param opts.task       mock key + prompt file name
 * @param opts.schema     schema name in schemas/index.js
 * @param opts.model      model id (required: account default is deprecated)
 * @param opts.data       structured input; JSON-encoded into the user message
 * @param opts.images     optional image URLs (vision)
 * @param opts.label      Traces label
 */
export async function callJSON(ctx, { task, schema, model, data, images = [], label }) {
  if (config.mockLlm) {
    const out = mocks[task](data, images);
    const err = validate(schema, out);
    if (err) throw new Error(`mock ${task} failed schema ${schema}: ${err}`);
    return out;
  }
  const system = prompt(task);
  const userText = `INPUT JSON:\n${JSON.stringify(data)}\n\nReply with one JSON object only. No prose, no code fences.`;
  const content = images.length
    ? [{ type: "text", text: userText }, ...images.map((url) => ({ type: "image", url }))]
    : userText;
  const messages = [
    { role: "system", content: system },
    { role: "user", content },
  ];
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    usage.calls++;
    if (attempt) usage.retries++;
    const resp = await sendWithRetry(ctx, {
      provider: PROVIDER,
      model,
      input: { messages },
      saveHistory: false,
      label: attempt ? `${label} (retry)` : label,
    });
    const text = extractText(resp);
    try {
      const out = parseJson(text);
      const err = validate(schema, out);
      if (!err) return out;
      lastErr = new Error(`schema ${schema}: ${err}`);
    } catch (e) {
      lastErr = e;
    }
    messages.push({ role: "assistant", content: String(text).slice(0, 4000) });
    messages.push({
      role: "user",
      content: `That reply was not valid: ${lastErr.message}. Return the corrected JSON object only.`,
    });
  }
  throw new Error(`${task}: ${lastErr.message}`);
}
