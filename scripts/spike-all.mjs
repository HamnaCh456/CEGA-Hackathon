import { spawnSync } from "node:child_process";
for (const s of ["spike-dnotifier", "spike-workflow", "spike-kb", "spike-vision", "spike-wait"]) {
  console.log(`\n--- ${s}`);
  spawnSync(process.execPath, [new URL(`./${s}.mjs`, import.meta.url).pathname], { stdio: "inherit" });
}
console.log("\n(spike-serpapi.mjs uses 3 SerpApi searches: run it on its own.)");
