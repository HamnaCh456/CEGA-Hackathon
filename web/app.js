// Plain JS, no build step. Each workflow phase is one streaming POST /api/run
// (research → approve/reject → write); the browser carries the run state between phases.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeImg = (u) => (/^(https?:|data:image\/)/.test(String(u || "")) ? u : "");
const label = (a) => String(a || "other").replace(/_/g, " ");
const CTA = { SHOP_NOW: "Shop now", LEARN_MORE: "Learn more", SIGN_UP: "Sign up", GET_OFFER: "Get offer", ORDER_NOW: "Order now", BOOK_NOW: "Book now", SUBSCRIBE: "Subscribe", DOWNLOAD: "Download", CONTACT_US: "Contact us", GET_QUOTE: "Get quote" };

// The nine steps, in order. Lanes fill with one card per parallel agent.
const STEPS = [
  { key: "brandAnalyst", name: "Brand Analyst", n: 1 },
  { key: "scout", name: "Competitor Scout", n: 2 },
  { lane: "research", name: "Ad Researchers", n: 3 },
  { key: "gapAnalyst", name: "Gap Analyst", n: 4 },
  { key: "strategist", name: "Ad Strategist", n: 5 },
  { key: "human", name: "Human approval", n: 6 },
  { lane: "copy", name: "Copywriters", n: 7 },
  { key: "reviewer", name: "Reviewer", n: 8 },
  { key: "packager", name: "Packager", n: 9 },
];

let state = null;

// ---------- auth (Supabase GoTrue over REST; session kept in localStorage) ----------
let sb = { auth: false };
let session = null;
const SESSION_KEY = "ads-engine-session";

async function loadConfig() {
  sb = await (await fetch("/api/config", { cache: "no-store" })).json();
  return sb;
}

async function gotrue(path, body, retried = false) {
  let r;
  try {
    r = await fetch(`${sb.supabaseUrl}/auth/v1/${path}`, {
      method: "POST",
      headers: { apikey: sb.supabaseAnonKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // The page may hold an old Supabase address (server restarted with new settings): reload config once.
    if (!retried) {
      await loadConfig().catch(() => {});
      if (sb.auth) return gotrue(path, body, true);
    }
    throw new Error("Can't reach the sign-in service. Check your connection and that the app server is running, then reload the page.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.msg || j.error_description || j.message || `Sign-in failed (HTTP ${r.status})`);
  return j;
}

function setSession(s) {
  session = s?.access_token ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), email: s.user?.email || session?.email, supabaseUrl: sb.supabaseUrl } : null;
  session ? localStorage.setItem(SESSION_KEY, JSON.stringify(session)) : localStorage.removeItem(SESSION_KEY);
  showAuthState();
}

async function token() {
  if (!session) return null;
  if (session.expires_at - 60 < Date.now() / 1000) {
    try {
      setSession(await gotrue("token?grant_type=refresh_token", { refresh_token: session.refresh_token }));
    } catch {
      setSession(null);
      return null;
    }
  }
  return session.access_token;
}

/** fetch with the Supabase access token (server verifies it; RLS scopes the data). */
async function api(path, init = {}) {
  const t = await token();
  const res = await fetch(path, { ...init, headers: { ...(init.headers || {}), ...(t ? { "x-supabase-auth": `Bearer ${t}` } : {}) } });
  if (res.status === 401 && sb.auth) setSession(null);
  return res;
}

function showAuthState() {
  const signedIn = !sb.auth || Boolean(session);
  $("#auth-panel").classList.toggle("hidden", signedIn);
  $("#form-panel").classList.toggle("hidden", !signedIn);
  $("#whoami").classList.toggle("hidden", !(sb.auth && session));
  $("#user-email").textContent = session?.email || "";
  $("#history-panel").classList.toggle("hidden", !(sb.auth && session));
  if (sb.auth && session) loadHistory();
  if (!signedIn) ["board-panel", "approval-panel", "wall-panel", "results-panel"].forEach((p) => $(`#${p}`).classList.add("hidden"));
}

async function authSubmit(kind) {
  const f = new FormData($("#auth-form"));
  const email = String(f.get("email")).trim();
  const password = String(f.get("password"));
  const msg = $("#auth-msg");
  msg.textContent = "";
  msg.className = "error";
  if (!email || password.length < 6) return (msg.textContent = "Enter your email and a password of at least 6 characters.");
  $("#sign-in").disabled = $("#sign-up").disabled = true;
  try {
    if (kind === "up") {
      const j = await gotrue("signup", { email, password });
      if (j.access_token) setSession(j);
      else {
        msg.className = "ok";
        msg.textContent = "Account created. Check your email to confirm it, then sign in.";
      }
    } else setSession(await gotrue("token?grant_type=password", { email, password }));
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    $("#sign-in").disabled = $("#sign-up").disabled = false;
  }
}
$("#auth-form").addEventListener("submit", (e) => (e.preventDefault(), authSubmit("in")));
$("#sign-up").addEventListener("click", () => authSubmit("up"));
$("#sign-out").addEventListener("click", () => {
  if (session) fetch(`${sb.supabaseUrl}/auth/v1/logout`, { method: "POST", headers: { apikey: sb.supabaseAnonKey, Authorization: `Bearer ${session.access_token}` } }).catch(() => {});
  setSession(null);
});

// ---------- campaign history ----------
async function loadHistory() {
  const res = await api("/api/campaigns");
  if (!res.ok) return;
  const { campaigns } = await res.json();
  $("#history-count").textContent = campaigns.length ? `${campaigns.length} saved` : "";
  $("#history").innerHTML = campaigns.length
    ? campaigns
        .map(
          (c) => `<li data-id="${esc(c.id)}">
        <button class="link open-campaign"><b>${esc(c.brand_name)}</b> <span>${esc(c.brand_url)}</span></button>
        <span class="meta">${esc(new Date(c.created_at).toLocaleString())} · ${c.angle_count} angles · ${c.verified_count} verified</span>
        <button class="link danger delete-campaign" aria-label="Delete campaign">Delete</button>
      </li>`
        )
        .join("")
    : `<li class="empty">No campaigns yet. Finished runs are saved here.</li>`;
}

$("#history").addEventListener("click", async (e) => {
  const li = e.target.closest("li[data-id]");
  if (!li) return;
  const id = li.dataset.id;
  if (e.target.closest(".delete-campaign")) {
    if (!confirm("Delete this campaign? This cannot be undone.")) return;
    const r = await api(`/api/campaigns?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) loadHistory();
    return;
  }
  if (!e.target.closest(".open-campaign")) return;
  const r = await api(`/api/campaigns?id=${encodeURIComponent(id)}`);
  if (!r.ok) return;
  const { campaign } = await r.json();
  if (state?.tick) clearInterval(state.tick);
  state = { agents: {}, ads: campaign.result.adWall || [], runId: id.slice(0, 8) };
  ["board-panel", "approval-panel"].forEach((p) => $(`#${p}`).classList.add("hidden"));
  renderWall();
  renderResults(campaign.result);
});

loadConfig()
  .then(() => {
    try {
      session = sb.auth ? JSON.parse(localStorage.getItem(SESSION_KEY) || "null") : null;
    } catch {
      session = null;
    }
    // A session saved against a different Supabase project is useless here: drop it.
    if (session && session.supabaseUrl !== sb.supabaseUrl) {
      session = null;
      localStorage.removeItem(SESSION_KEY);
    }
    showAuthState();
  })
  .catch(() => showAuthState());

fetch("/api/status")
  .then((r) => r.json())
  .then((s) => ($("#runtime").textContent = `${s.runtime}${s.demoMode ? " · demo cache" : ""}${s.fixtures ? " · fixtures" : ""}`))
  .catch(() => {});

// ---------- run form ----------
$("#run-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const list = (v, sep) => String(v || "").split(sep).map((x) => x.trim()).filter(Boolean);
  const body = {
    url: String(f.get("url")).trim(),
    blogUrls: list(f.get("blogUrls"), /\n/),
    country: f.get("country"),
    seedKeywords: list(f.get("seedKeywords"), ","),
    extraCompetitors: list(f.get("extraCompetitors"), ","),
    aboutText: f.get("aboutText") || undefined,
    seedBadClaim: f.get("seedBadClaim") === "on",
  };
  $("#form-error").textContent = "";
  $("#run-btn").disabled = true;
  reset();
  const ok = await runPhase({ phase: "research", ...body });
  if (!ok) $("#run-btn").disabled = false;
});

function reset() {
  if (state?.tick) clearInterval(state.tick);
  state = { agents: {}, ads: [], startedAt: Date.now() };
  $("#board-panel").classList.remove("hidden");
  ["approval-panel", "wall-panel", "results-panel"].forEach((p) => $(`#${p}`).classList.add("hidden"));
  $("#wall").innerHTML = "";
  $("#log").innerHTML = "";
  renderBoard();
}

/**
 * POST one phase to /api/run and stream its NDJSON events. The server keeps nothing between
 * phases: the last event carries the run state + store, which the next phase sends back.
 */
async function runPhase(body) {
  setStatus("running");
  if (!state.tick) state.tick = setInterval(renderBoard, 1000);
  const stop = () => (clearInterval(state.tick), (state.tick = null));
  let res;
  try {
    res = await api("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    handle({ type: "failed", error: `Network error: ${e.message}` });
    return false;
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (body.phase === "research") {
      stop();
      $("#form-error").textContent = j.error || `Could not start the run (HTTP ${res.status})`;
      $("#board-panel").classList.add("hidden");
    } else handle({ type: "failed", error: j.error || `HTTP ${res.status}` });
    return false;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const evt = JSON.parse(line);
      if (evt.type === "phase_done" || evt.type === "failed") finished = true;
      handle(evt);
    }
  }
  if (!finished) handle({ type: "failed", error: "The server stopped before this step finished (timeout?). Try again." });
  return finished && state.status !== "failed";
}

function setStatus(s) {
  if (state) state.status = s;
  const pill = $("#run-status");
  pill.textContent = { running: "Running", awaiting_approval: "Waiting for you", done: "Done", failed: "Failed" }[s] || s;
  pill.className = `status-pill ${s}`;
}

// ---------- events ----------
function handle(evt) {
  switch (evt.type) {
    case "agent":
      state.agents[evt.key] = { ...(state.agents[evt.key] || {}), ...evt };
      renderBoard();
      break;
    case "log":
      log(`${evt.agent}: ${evt.msg}`);
      break;
    case "keywords":
      log(`Keywords: ${evt.keywords.join(", ")}`);
      break;
    case "competitors":
      log(`Competitors paying for these keywords: ${evt.competitors.map((c) => `${c.domain} (${c.appearances})`).join(", ")}`);
      break;
    case "ads":
      state.ads = state.ads.filter((a) => a.domain !== evt.domain).concat(evt.ads);
      renderWall();
      break;
    case "gaps":
      state.gaps = evt.gaps;
      break;
    case "awaiting_approval":
      renderApproval(evt.angles, evt.round);
      break;
    case "approved":
      setStatus("running");
      $("#approval-panel").classList.add("hidden");
      log(`Approved: ${evt.angles.map((a) => a.name).join(", ")}`);
      break;
    case "review":
      evt.reviews.forEach((r) =>
        r.issues.forEach((i) => log(`Reviewer round ${evt.round + 1}, angle ${r.angleId}: ${i.type.replace(/_/g, " ")}: ${i.detail}`, "warn"))
      );
      break;
    case "saved":
      log("Saved to your campaigns");
      loadHistory();
      break;
    case "started":
      state.runId = evt.runId;
      break;
    case "phase_done":
      state.runState = evt.state;
      if (evt.store) state.store = evt.store;
      if (evt.phase === "write") {
        setStatus("done");
        clearInterval(state.tick);
        state.tick = null;
        renderBoard();
        renderResults(evt.result);
        $("#run-btn").disabled = false;
      } else setStatus("awaiting_approval");
      break;
    case "failed":
      setStatus("failed");
      clearInterval(state.tick);
      state.tick = null;
      log(`Run failed: ${evt.error}`, "error");
      $("#run-btn").disabled = false;
      break;
  }
}

function log(text, kind = "") {
  const li = document.createElement("li");
  li.className = kind;
  li.textContent = text;
  $("#log").prepend(li);
}

// ---------- agent board ----------
function card(a, title) {
  const status = a?.status || "waiting";
  const secs = a?.ms != null ? a.ms / 1000 : a?.startedAt && status === "running" ? (Date.now() - a.startedAt) / 1000 : null;
  return `<div class="agent ${status}">
    <div class="agent-top"><span class="dot"></span><b>${esc(title)}</b><span class="time">${secs != null ? secs.toFixed(1) + "s" : ""}</span></div>
    <div class="agent-sum">${esc(a?.summary || (status === "waiting" ? "waiting" : status === "running" ? "working…" : ""))}</div>
  </div>`;
}

function renderBoard() {
  if (!state) return;
  $("#board").innerHTML = STEPS.map((s) => {
    if (s.lane) {
      const members = Object.values(state.agents).filter((a) => a.lane === s.lane);
      const inner = members.length ? members.map((a) => card(a, a.agent + (a.key.includes(":") && s.lane === "research" ? ` · ${a.key.split(":")[1]}` : ""))).join("") : card(null, s.name);
      return `<div class="step lane"><div class="step-n">${s.n}</div><div class="lane-cards">${inner}</div></div>`;
    }
    return `<div class="step"><div class="step-n">${s.n}</div>${card(state.agents[s.key], s.name)}</div>`;
  }).join("");
}

// ---------- ad wall ----------
function renderWall() {
  $("#wall-panel").classList.remove("hidden");
  const by = {};
  state.ads.forEach((a) => (by[a.competitor || a.domain] ||= []).push(a));
  $("#wall-count").textContent = `${state.ads.length} live ads from ${Object.keys(by).length} competitors`;
  $("#wall").innerHTML = Object.entries(by)
    .map(
      ([name, ads]) => `<div class="wall-group">
      <h3>${esc(name)} <small>${esc(ads[0].domain)}</small></h3>
      <div class="wall-ads">${ads
        .map(
          (a) => `<article class="comp-ad ${esc(a.format)}">
          ${safeImg(a.imageUrl) ? `<img src="${esc(safeImg(a.imageUrl))}" alt="${esc(a.headline || "image ad")}" loading="lazy" />` : ""}
          ${a.headline ? `<b>${esc(a.headline)}</b>` : ""}
          ${a.body ? `<p>${esc(a.body)}</p>` : ""}
          ${a.extractedText ? `<p class="ocr">${esc(a.extractedText)}</p>` : ""}
          <footer><span class="tag ${esc(a.angle || "other")}">${esc(label(a.angle))}</span><span class="src">${a.source === "search" ? "Google search" : "Transparency Center"}${a.lastShown ? ` · ${esc(a.lastShown)}` : ""}</span></footer>
        </article>`
        )
        .join("")}</div></div>`
    )
    .join("");
}

// ---------- approval ----------
function renderApproval(angles, round) {
  const panel = $("#approval-panel");
  panel.classList.remove("hidden");
  const g = state.gaps;
  $("#gaps").innerHTML = g
    ? `<div class="gap-col"><h4>Everyone runs</h4>${g.saturated.map((s) => `<span class="tag ${esc(s.angle)}">${esc(label(s.angle))}</span>`).join("") || "<i>nothing dominant</i>"}</div>
       <div class="gap-col"><h4>Nobody runs</h4>${g.unused.map((u) => `<span class="tag open" title="${esc(u.why)}">${esc(label(u.angle))}</span>`).join("")}</div>
       <div class="gap-col wide"><h4>Strengths only you claim</h4><ul>${g.uniqueStrengths.slice(0, 4).map((s) => `<li>${esc(s.text)}</li>`).join("")}</ul></div>`
    : "";
  $("#angles").innerHTML = angles
    .map(
      (a, i) => `<div class="angle" data-i="${i}">
      <label class="check"><input type="checkbox" checked /> Use this angle</label>
      <input class="a-name" value="${esc(a.name)}" aria-label="Angle name" />
      <textarea class="a-hyp" rows="3" aria-label="Hypothesis">${esc(a.hypothesis)}</textarea>
      <dl>
        <dt>Hero product</dt><dd><input class="a-hero" value="${esc(a.heroProduct)}" /></dd>
        <dt>Audience</dt><dd><input class="a-aud" value="${esc(a.audience)}" /></dd>
        <dt>Why it's open</dt><dd>${esc(a.whyGap)}</dd>
        <dt>Test metric</dt><dd>${esc(a.testMetric)}</dd>
      </dl>
    </div>`
    )
    .join("");
  if (round) log(`Strategist round ${round + 1}: new angles ready`);
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  state.angles = angles;
}

async function sendApproval(body) {
  $("#approve").disabled = $("#reject-all").disabled = true;
  $("#approval-panel").classList.add("hidden");
  await runPhase({ ...body, runId: state.runId, state: state.runState, store: state.store });
  $("#approve").disabled = $("#reject-all").disabled = false;
}

$("#approve").addEventListener("click", () => {
  const angles = [...document.querySelectorAll(".angle")]
    .filter((el) => $("input[type=checkbox]", el).checked)
    .map((el) => {
      const a = state.angles[Number(el.dataset.i)];
      return { ...a, name: $(".a-name", el).value, hypothesis: $(".a-hyp", el).value, heroProduct: $(".a-hero", el).value, audience: $(".a-aud", el).value };
    });
  if (!angles.length) return log("Select at least one angle, or reject all.", "error");
  sendApproval({ phase: "write", angles });
});
$("#reject-all").addEventListener("click", () => sendApproval({ phase: "angles", feedback: $("#feedback").value || "Try different angles." }));

// ---------- results ----------
function renderResults(r) {
  if (!r) return;
  const panel = $("#results-panel");
  panel.classList.remove("hidden");
  $("#csv").href = URL.createObjectURL(new Blob([r.csv], { type: "text/csv" }));
  $("#csv").download = `meta-ads-${state.runId}.csv`;
  state.result = r;
  const host = (() => {
    try { return new URL(r.brand.url).hostname.replace(/^www\./, ""); } catch { return r.brand.url; }
  })();
  $("#results").innerHTML = r.adSets
    .map((s) => {
      const angle = r.angles.find((a) => a.id === s.angleId) || {};
      const ok = s.review?.passed;
      return `<div class="angle-result" data-angle="${esc(s.angleId)}">
        <div class="angle-head"><h3>${esc(angle.name)}</h3>
          <span class="badge ${ok ? "verified" : "flagged"}">${ok ? "✓ Verified against your site" : `${s.review?.issues?.length || 0} issues left`}</span></div>
        <p class="hyp">${esc(angle.hypothesis)}</p>
        <div class="result-grid">
          <div class="fb-post">
            <div class="fb-head"><div class="avatar">${esc(r.brand.name[0])}</div><div><b>${esc(r.brand.name)}</b><small>Sponsored</small></div></div>
            <p class="fb-text">${esc(s.primaryTexts[0])}</p>
            <div class="fb-visual"><span>Image concept</span>${esc(s.visualPrompt)}</div>
            <div class="fb-foot"><div><small>${esc(host.toUpperCase())}</small><b>${esc(s.headlines[0])}</b><span>${esc(s.description)}</span></div><button class="secondary">${esc(CTA[s.cta] || s.cta)}</button></div>
          </div>
          <div class="variants">
            <h4>Primary texts</h4><ol>${s.primaryTexts.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
            <h4>Headlines</h4><ol>${s.headlines.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
            <h4>Claims and sources</h4><ul class="claims">${s.claims
              .map((c) => `<li><span class="tick">✓</span> ${esc(c.text)} <a href="${esc(/^https?:/.test(c.sourceUrl) ? c.sourceUrl : "#")}" target="_blank" rel="noopener">source</a></li>`)
              .join("")}</ul>
            ${!ok && s.review?.issues?.length ? `<ul class="issues">${s.review.issues.map((i) => `<li>${esc(i.type.replace(/_/g, " "))}: ${esc(i.detail)}</li>`).join("")}</ul>` : ""}
            <button class="secondary copy-one">Copy this ad set</button>
          </div>
        </div>
      </div>`;
    })
    .join("");
  const p = r.testingPlan;
  $("#plan").innerHTML = `<h3>Testing plan</h3>
    <dl><dt>Objective</dt><dd>${esc(p.objective)}</dd><dt>Structure</dt><dd>${esc(p.structure)}</dd><dt>Budget</dt><dd>${esc(p.budget)}</dd>
    <dt>Success metric</dt><dd>${esc(p.successMetric)}</dd><dt>Decision rule</dt><dd>${esc(p.decisionRule)}</dd></dl>
    <ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <p class="hint">${r.reviewRounds} review round${r.reviewRounds === 1 ? "" : "s"} · ${r.adWall.length} competitor ads analysed · keywords: ${esc(r.keywords.join(", "))}</p>`;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

const asText = (s, angle) =>
  [`ANGLE: ${angle?.name || s.angleId}`, "PRIMARY TEXTS:", ...s.primaryTexts.map((t, i) => `${i + 1}. ${t}`), "HEADLINES:", ...s.headlines.map((t, i) => `${i + 1}. ${t}`), `DESCRIPTION: ${s.description}`, `CTA: ${CTA[s.cta] || s.cta}`, `IMAGE: ${s.visualPrompt}`].join("\n");

$("#results").addEventListener("click", (e) => {
  if (!e.target.classList.contains("copy-one")) return;
  const id = e.target.closest(".angle-result").dataset.angle;
  const s = state.result.adSets.find((x) => x.angleId === id);
  navigator.clipboard.writeText(asText(s, state.result.angles.find((a) => a.id === id)));
  e.target.textContent = "Copied";
  setTimeout(() => (e.target.textContent = "Copy this ad set"), 1500);
});
$("#copy-all").addEventListener("click", (e) => {
  const r = state.result;
  navigator.clipboard.writeText(r.adSets.map((s) => asText(s, r.angles.find((a) => a.id === s.angleId))).join("\n\n"));
  e.target.textContent = "Copied";
  setTimeout(() => (e.target.textContent = "Copy all"), 1500);
});
