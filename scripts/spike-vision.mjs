// Phase 0: gpt-4o reads text from an image URL via multimodal content parts.
import { client, needCreds, report, short } from "./_spike.mjs";
import { extractText } from "../server/dnotifier.js";
const IMG = process.argv[2] || "https://dummyimage.com/600x300/1f6f4a/ffffff.png&text=40%25+OFF+HIKING+BOOTS";
if (!needCreds("vision")) {
  const n = await client();
  try {
    const r = await n.sendAI({
      senderId: "spike-server", provider: "open_ai", model: "gpt-4o", saveHistory: false,
      input: { messages: [{ role: "user", content: [{ type: "text", text: "Transcribe the text in this image exactly." }, { type: "image", url: IMG }] }] },
    });
    const t = extractText(r);
    report("vision gpt-4o", /40|off|boots/i.test(t), `reply=${short(t)}`, "show image ads on the wall, analyse text ads only (skip imageText calls)");
  } catch (e) {
    report("vision gpt-4o", false, e.message, "show image ads on the wall, analyse text ads only (skip imageText calls)");
  }
}
