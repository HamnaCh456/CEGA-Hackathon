// Checks the DNotifier key: connects, prints plan signals, sends one AI prompt.
// Run: node --env-file=.env scripts/spike-connect.mjs
import { DNotifier } from "@dnotifier-realtime/dnotifier";

const USER_ID = "spike-test";
const n = new DNotifier({
  appId: process.env.DNOTIFIER_APP_ID,
  secret: process.env.DNOTIFIER_SECRET,
  transport: "http",
  userId: USER_ID,
});

await n.connect();
console.log("connected:", n.isConnected);
console.log("aiEnabled:", n.aiEnabled);
console.log("messageSizeLimit:", n.messageSizeLimit, "bytes");

// Always pass a model: the plan's default (gpt-3.5-turbo) is deprecated.
const r = await n.sendAI({
  senderId: USER_ID,
  provider: "open_ai",
  model: "gpt-4o-mini",
  input: { text: "Reply with exactly: OK" },
  saveHistory: false,
});
console.log("AI reply:", r?.data?.content ?? JSON.stringify(r?.data ?? r));
process.exit(0);
