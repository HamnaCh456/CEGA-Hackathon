// One connected DNotifier client for the whole server, plus a local stand-in that
// exposes the same ctx surface for MOCK_LLM / offline runs.
import { DNotifier, Workflow, defineAgent } from "@dnotifier-realtime/dnotifier";
import { config, useDnotifier } from "./config.js";

export const SERVER_USER = "ads-engine-server";

let clientPromise = null;
const inboundListeners = new Set();

/** Main client. http transport: every phase is a plain request/response (serverless-safe). */
export function getClient() {
  if (!useDnotifier()) return null;
  if (!clientPromise) {
    const transport = "http";
    const n = new DNotifier({
      appId: config.appId,
      secret: config.secret,
      transport,
      userId: SERVER_USER,
      onMessage: (m) => inboundListeners.forEach((fn) => fn(m)),
      onDisconnected: (info) => console.warn("[dnotifier] disconnected", info),
    });
    clientPromise = n.connect().then(() => {
      const limits = n.getPlanLimits?.();
      console.log(`[dnotifier] connected (${transport}) aiEnabled=${n.aiEnabled} msgLimit=${n.messageSizeLimit}`, limits || "");
      return n;
    });
  }
  return clientPromise;
}

export { DNotifier, Workflow, defineAgent };

/** Pull the model's text out of whatever shape sendAI returned. */
export function extractText(resp) {
  if (resp == null) return "";
  if (typeof resp === "string") return resp;
  const candidates = [
    resp.output,
    resp.text,
    resp.response,
    resp.message,
    resp.content,
    resp.data?.response,
    resp.data?.message,
    resp.data?.text,
    resp.data?.content,
    resp.data?.output,
    resp.choices?.[0]?.message?.content,
    resp.data?.choices?.[0]?.message?.content,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c;
    if (c && typeof c === "object" && typeof c.content === "string") return c.content;
  }
  return JSON.stringify(resp);
}

// ---------------------------------------------------------------------------
// Local runtime: same ctx surface as the SDK's WorkflowContext (runAgent,
// runAgents, state, input, sendAI, addDocument, search, waitForMessage, recordStep).
// Used for MOCK_LLM and when no credentials are set.
// ---------------------------------------------------------------------------

const localKb = []; // { recordId, content, type, metadata }

function tokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9%$ ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

export function localSearch({ query, limit = 5, filterbySource }) {
  const q = new Set(tokens(query));
  return localKb
    .filter((d) => !filterbySource || d.type === filterbySource || d.metadata?.source === filterbySource)
    .map((d) => {
      const t = new Set(tokens(d.content));
      let hit = 0;
      q.forEach((w) => t.has(w) && hit++);
      return { ...d, similarity: q.size ? hit / q.size : 0 };
    })
    .filter((d) => d.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

class LocalContext {
  constructor({ workflow, input, state, agentName = null, waitForMessage }) {
    this.workflow = workflow;
    this.input = input;
    this.state = state;
    this.agentName = agentName;
    this._wait = waitForMessage;
    this.senderId = SERVER_USER;
    this.notifier = null;
  }
  async runAgent(name, opts = {}) {
    const agent = this.workflow.agents[name];
    if (!agent) throw new Error(`Agent not found: ${name}`);
    const child = new LocalContext({
      workflow: this.workflow,
      input: opts.input !== undefined ? opts.input : this.input,
      state: this.state,
      agentName: name,
      waitForMessage: this._wait,
    });
    return agent.run(child);
  }
  async runAgents(spec) {
    const results = await Promise.all(spec.map((s) => this.runAgent(s.name, { input: s.input })));
    return { results };
  }
  async waitForMessage(opts) {
    return this._wait(opts);
  }
  async sendAI() {
    throw new Error("sendAI is not available in the local runtime; set MOCK_LLM=1 or add DNotifier credentials");
  }
  async addDocument({ recordId, content, text, type, metadata }) {
    const id = recordId || `doc_${localKb.length + 1}`;
    const i = localKb.findIndex((d) => d.recordId === id);
    const doc = { recordId: id, content: content ?? text, type, metadata };
    if (i >= 0) localKb[i] = doc;
    else localKb.push(doc);
    return { recordId: id };
  }
  async search(opts) {
    return { results: localSearch(opts) };
  }
  async recordStep() {}
}

/** Minimal workflow holder used by the local runtime. */
export class LocalWorkflow {
  constructor({ name, entry }) {
    this.name = name;
    this.entry = entry;
    this.agents = {};
  }
  registerAgents(map) {
    Object.assign(this.agents, map);
    return this;
  }
  async run({ input, state = {}, waitForMessage }) {
    const ctx = new LocalContext({ workflow: this, input, state, waitForMessage });
    const result = await this.entry(ctx);
    return { result, state };
  }
}
