// Phase 0: shape of ctx.runAgents results, and whether runWorkflow({ resume: true }) works.
import { client, needCreds, report, Workflow, defineAgent, short } from "./_spike.mjs";
if (!needCreds("runAgents shape")) {
  const n = await client();
  const echo = defineAgent({ name: "echo", run: async (ctx) => ({ got: ctx.input }) });
  const wf = new Workflow({ name: "spike-fanout", entry: async (ctx) => ctx.runAgents([{ name: "echo", input: 1 }, { name: "echo", input: 2 }]) });
  wf.registerAgents({ echo });
  const r = await n.runWorkflow({ workflow: wf, input: {}, senderId: "spike-server", checkpointer: "memory" });
  report("runAgents returns { results: [..] } in order", r.result?.results?.[1]?.got === 2, short(r.result));
  try {
    const again = await n.runWorkflow({ workflow: wf, input: {}, senderId: "spike-server", checkpointer: "memory", resume: true, sessionId: r.sessionId });
    report("runWorkflow resume", true, `mode=${again.mode}`);
  } catch (e) {
    report("runWorkflow resume", false, e.message, "on crash, re-run; SerpApi cache makes a re-run cheap");
  }
}
