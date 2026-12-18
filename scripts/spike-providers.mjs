// Lists which provider/model pairs this DNotifier subscription accepts.
// Run: node --env-file=.env scripts/spike-providers.mjs
import { DNotifier } from "@dnotifier-realtime/dnotifier";

const USER_ID = "spike-test";
const n = new DNotifier({
  appId: process.env.DNOTIFIER_APP_ID,
  secret: process.env.DNOTIFIER_SECRET,
  transport: "http",
  userId: USER_ID,
});
await n.connect();

const pairs = [
  ["open_ai", "gpt-4o-mini"],
  ["open_ai", "gpt-4o"],
  ["open_ai", "gpt-4.1-mini"],
  ["open_ai", "gpt-4o-search-preview"],
  ["anthropic", "claude-sonnet-4-5"],
  ["gemini", "gemini-2.5-flash"],
  ["perplexity", "sonar"],
];

for (const [provider, model] of pairs) {
  try {
    const r = await n.sendAI({
      senderId: USER_ID,
      provider,
      model,
      input: { text: "Reply with exactly: OK" },
      saveHistory: false,
    });
    const d = r?.data ?? r;
    console.log(`${provider}/${model}:`, d?.type === "error" ? `ERROR ${d.message}` : `OK (${d?.content})`);
  } catch (e) {
    console.log(`${provider}/${model}: THROW ${e.message}`);
  }
}
process.exit(0);
