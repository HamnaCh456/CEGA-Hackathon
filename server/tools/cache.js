// File cache for SerpApi responses: cache/serpapi/<sha1(engine+params)>.json, 7-day TTL.
// DEMO_MODE=1 reads only from the cache and never calls the network.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT, config } from "../config.js";

// Committed demo cache is read-only on Vercel; new responses go to /tmp there.
const REPO_DIR = path.join(ROOT, "cache", "serpapi");
const DIR = process.env.VERCEL ? "/tmp/serpapi-cache" : REPO_DIR;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const stats = { hits: 0, misses: 0, networkCalls: 0 };

export function cacheKey(engine, params) {
  const sorted = Object.keys(params).sort().reduce((o, k) => ((o[k] = params[k]), o), {});
  return crypto.createHash("sha1").update(engine + JSON.stringify(sorted)).digest("hex");
}

export class CacheMissError extends Error {}

/** Return cached JSON or call fetcher() and store it. */
export async function cached(engine, params, fetcher) {
  const name = `${cacheKey(engine, params)}.json`;
  const file = path.join(DIR, name);
  for (const f of new Set([file, path.join(REPO_DIR, name)])) {
    try {
      const raw = JSON.parse(await fs.readFile(f, "utf8"));
      if (config.demoMode || Date.now() - raw.savedAt < TTL_MS) {
        stats.hits++;
        return raw.body;
      }
    } catch {
      /* miss */
    }
  }
  stats.misses++;
  if (config.demoMode) throw new CacheMissError(`DEMO_MODE cache miss: ${engine} ${JSON.stringify(params)}`);
  const body = await fetcher();
  stats.networkCalls++;
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(file, JSON.stringify({ savedAt: Date.now(), engine, params, body }, null, 1));
  return body;
}
