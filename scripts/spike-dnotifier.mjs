// Phase 0: key connects, plan limits, sendAI with an explicit model, and the reply shape.
import { client, needCreds, report, MODEL, short } from "./_spike.mjs";
import { extractText } from "../server/dnotifier.js";
if (!needCreds("dnotifier connect")) {
  const n = await client();
  report("dnotifier connect", n.isConnected !== false, `aiEnabled=${n.aiEnabled} messageSizeLimit=${n.messageSizeLimit}`);
  report("plan limits", true, short(n.getPlanLimits()));
  const r = await n.sendAI({ senderId: "spike-server", model: MODEL, provider: "open_ai", saveHistory: false, input: { messages: [{ role: "user", content: 'Reply with JSON {"ok":true}' }] } });
  const text = extractText(r);
  report("sendAI gpt-4o-mini", /ok/.test(text), `raw=${short(r)}`, "update extractText() in server/dnotifier.js to the raw shape above");
}
