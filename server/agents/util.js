// Call a tool through the DNotifier tool registry when it exists (so it shows in Traces),
// otherwise call the implementation directly (local runtime).
export async function useTool(ctx, name, input, impl) {
  const tool = ctx.notifier?.tools?.getByName?.(name);
  const started = Date.now();
  let output;
  let status = "ok";
  try {
    output = tool ? await tool.execute(input, { agentName: ctx.agentName }) : await impl(input);
    return output;
  } catch (e) {
    status = "error";
    throw e;
  } finally {
    await ctx
      .recordStep?.({
        label: `tool ${name}`,
        type: "tool",
        input,
        output: Array.isArray(output) ? { items: output.length } : output ? { ok: true } : null,
        status,
        latencyMs: Date.now() - started,
      })
      .catch(() => {});
  }
}

/** Normalize KB search responses from the SDK or the local runtime to [{content, metadata, similarity}]. */
export function searchHits(resp) {
  const list = resp?.results ?? resp?.data?.rows ?? resp?.data?.results ?? resp?.rows ?? resp?.data ?? resp?.documents ?? resp?.matches ?? (Array.isArray(resp) ? resp : []);
  return (Array.isArray(list) ? list : []).map((h) => ({
    content: h.content ?? h.text ?? h.chunk ?? h.document?.content ?? "",
    metadata: h.metadata ?? h.document?.metadata ?? {},
    similarity: Number(h.similarity ?? h.score ?? h.distance ?? 0),
  }));
}
