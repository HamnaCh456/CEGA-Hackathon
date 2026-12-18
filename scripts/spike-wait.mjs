// Phase 0: ctx.waitForMessage resumes when a second client sends a message to the server user.
import { client, needCreds, report, Workflow, short } from "./_spike.mjs";
if (!needCreds("waitForMessage")) {
  const server = await client("spike-server", "ws");
  const approver = await client("spike-approver", "ws");
  const wf = new Workflow({ name: "spike-wait", entry: async (ctx) => ctx.waitForMessage({ timeoutMs: 20_000 }) });
  const p = server.runWorkflow({ workflow: wf, input: {}, senderId: "spike-server" });
  setTimeout(() => approver.send({ senderId: "spike-approver", receiverId: "spike-server", data: { runId: "x", action: "approve" }, saveHistory: false }), 2000);
  try {
    const out = await p;
    report("waitForMessage resumed by second client", JSON.stringify(out).includes("approve"), short(out), "keep APPROVAL_VIA=local (in-process gate)");
  } catch (e) {
    report("waitForMessage resumed by second client", false, e.message, "keep APPROVAL_VIA=local (in-process gate)");
  }
  server.disconnect(); approver.disconnect();
}
