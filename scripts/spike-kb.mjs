// Phase 0: addDocument, then search finds it, with filterbySource.
import { client, needCreds, report, short } from "./_spike.mjs";
if (!needCreds("knowledge base")) {
  const n = await client();
  const id = `spike-${Date.now()}`;
  const add = await n.addDocument({ senderId: "spike-server", recordId: id, content: "Ridgeback boots carry a 10-year warranty on stitching and welt.", type: "brand_page", metadata: { source: "brand_page" } });
  report("addDocument", Boolean(add), short(add));
  await new Promise((r) => setTimeout(r, 3000)); // indexing delay
  const s1 = await n.search({ senderId: "spike-server", query: "how long is the warranty", limit: 3, filterbySource: "brand_page" });
  report("search filterbySource=brand_page", JSON.stringify(s1).includes("10-year"), short(s1), "Reviewer already falls back to page text kept in the run store");
  const s2 = await n.search({ senderId: "spike-server", query: "how long is the warranty", limit: 3, filterbySource: "competitor_ad" });
  report("filter excludes other sources", !JSON.stringify(s2).includes("10-year"), short(s2), "filter by metadata.runId/source client-side (searchHits)");
  await n.deleteDocument({ senderId: "spike-server", recordId: id }).catch(() => {});
}
