import "dotenv/config";
import { DNotifier, Workflow, defineAgent } from "@dnotifier-realtime/dnotifier";

export const MODEL = "gpt-4o-mini";
export const report = (name, ok, detail = "", fallback = "") => {
  console.log(`${ok === null ? "SKIP" : ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok && fallback) console.log(`      fallback: ${fallback}`);
  return ok;
};
export function needCreds(name) {
  if (process.env.DNOTIFIER_APP_ID && process.env.DNOTIFIER_SECRET) return false;
  report(name, null, "DNOTIFIER_APP_ID / DNOTIFIER_SECRET not set in .env");
  return true;
}
export async function client(userId = "spike-server", transport = "http", onMessage) {
  const n = new DNotifier({ appId: process.env.DNOTIFIER_APP_ID, secret: process.env.DNOTIFIER_SECRET, transport, userId, onMessage });
  await n.connect();
  return n;
}
export { DNotifier, Workflow, defineAgent };
export const short = (x) => JSON.stringify(x)?.slice(0, 300);
