// Per-request run registry. A run lives only for one phase request (serverless-safe):
// the browser carries state + store between phases. Bulky data (brand page text, the full
// ad list) sits in `store`, outside ctx.state, because DNotifier traces snapshot state on every step.
import crypto from "node:crypto";

const runs = new Map();

export const newRunId = () => crypto.randomUUID().slice(0, 8);

export function openRun({ id, store, onEvent }) {
  const run = {
    id,
    store: { brandPages: store?.brandPages || [], competitorAds: store?.competitorAds || [] },
    onEvent: onEvent || (() => {}),
    result: null,
  };
  runs.set(id, run);
  return run;
}

export const closeRun = (id) => runs.delete(id);
export const getRun = (id) => runs.get(id);

export function emit(runId, type, data = {}) {
  const run = runs.get(runId);
  if (!run) return;
  try {
    run.onEvent({ t: Date.now(), type, ...data });
  } catch {
    /* client went away; keep working */
  }
}

/** Wrap an agent body so the board sees running → done / failed with timing. */
export async function track(runId, key, agent, fn, extra = {}) {
  const started = Date.now();
  emit(runId, "agent", { key, agent, status: "running", startedAt: started, ...extra });
  try {
    const out = await fn();
    emit(runId, "agent", { key, agent, status: "done", ms: Date.now() - started, summary: out?.__summary, ...extra });
    if (out && typeof out === "object") delete out.__summary;
    return out;
  } catch (e) {
    emit(runId, "agent", { key, agent, status: "failed", ms: Date.now() - started, summary: e.message, ...extra });
    throw e;
  }
}
