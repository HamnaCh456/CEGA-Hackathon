// Local server: same handlers as the Vercel functions in api/, plus the static UI.
import express from "express";
import path from "node:path";
import { ROOT, config } from "./config.js";
import { handleRun, handleStatus, handleConfig, handleCampaigns, handleImages, handleEmail, handleUnsubscribe, checkAuth } from "./http.js";
import { runtimeName } from "./workflow.js";

const app = express();
// Unsubscribe links are opened by email recipients: no basic auth in front of them.
app.all("/api/unsubscribe", handleUnsubscribe);
app.use((req, res, next) => checkAuth(req, res) && next());
app.use(express.json({ limit: "8mb" }));
app.post("/api/images", handleImages);
app.post("/api/email", handleEmail);
app.post("/api/run", handleRun);
app.get("/api/status", handleStatus);
app.get("/api/config", handleConfig);
app.all("/api/campaigns", handleCampaigns);
app.use(express.static(path.join(ROOT, "web")));

app.listen(config.port, () => console.log(`ads-engine on http://localhost:${config.port}  runtime=${runtimeName()}  supabase=${config.supabaseUrl ? "on" : "off"}  DEMO_MODE=${config.demoMode ? 1 : 0}`));
