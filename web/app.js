// Plain JS, no build step. Each workflow phase is one streaming POST /api/run
// (research → approve/reject → write); the browser carries the run state between phases.
// Pages are hash routes (#/new, #/run, #/approve, #/competitors, #/ads, #/email) inside this one
// document, so the live run stream keeps going while you move between pages.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeImg = (u) => (/^(https?:|data:image\/)/.test(String(u || "")) ? u : "");
const label = (a) => String(a || "other").replace(/_/g, " ");
const CTA = { SHOP_NOW: "Shop now", LEARN_MORE: "Learn more", SIGN_UP: "Sign up", GET_OFFER: "Get offer", ORDER_NOW: "Order now", BOOK_NOW: "Book now", SUBSCRIBE: "Subscribe", DOWNLOAD: "Download", CONTACT_US: "Contact us", GET_QUOTE: "Get quote" };
const hostOf = (u) => {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u || ""; }
};

// The steps, in order. Lanes fill with one card per parallel agent.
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
  { lane: "images", name: "Image Artist", n: 10 },
];

let state = null; // the current campaign (live run or opened from history)
let srv = {}; // /api/status

// ---------- router ----------
const PAGES = { "/": "home", "/new": "new", "/run": "run", "/approve": "approve", "/competitors": "competitors", "/ads": "ads", "/email": "email" };
const go = (path) => (location.hash === `#${path}` ? route() : (location.hash = `#${path}`));

function route() {
  const signedIn = !sb.auth || Boolean(session);
  $("#auth-view").classList.toggle("hidden", signedIn);
  $("#app").classList.toggle("hidden", !signedIn);
  if (!signedIn) return;
  const path = location.hash.slice(1) || "/";
  const page = PAGES[path] || "home";
  $$("[data-page]").forEach((s) => s.classList.toggle("active", s.dataset.page === page));
  $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (PAGES[path] ? path : "/")));
  const render = { home: loadHistory, approve: renderApprovePage, competitors: renderWall, ads: renderResultsPage, email: renderEmailPage, run: renderRunPage }[page];
  render?.();
  $("#main").scrollTo?.(0, 0);
  window.scrollTo(0, 0);
  document.title = `${{ home: "Campaigns", new: "New campaign", run: "Agents", approve: "Approve angles", competitors: "Competitor ads", ads: "Your Meta ads", email: "Email customers" }[page]} · Ads Engine`;
}
window.addEventListener("hashchange", route);

/** Sidebar: which steps of the current campaign exist, and where it is. */
function renderNav() {
  const s = state || {};
  $("#nav-brand").textContent = s.brandName || (s.status ? "Working…" : "None yet");
  const dots = {
    run: s.status === "running" ? "live" : s.status === "failed" ? "fail" : s.status ? "done" : "",
    approve: s.status === "awaiting_approval" ? "live" : s.result || s.approved ? "done" : "",
    competitors: s.ads?.length ? "done" : "",
    ads: s.result ? "done" : "",
    email: s.emailSent ? "done" : "",
  };
  Object.entries(dots).forEach(([k, v]) => ($(`[data-dot="${k}"]`).className = `step-dot ${v}`));
  $("#nav-ads").textContent = s.ads?.length ? s.ads.length : "";
}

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
const postJSON = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function showAuthState() {
  $("#whoami").classList.toggle("hidden", !(sb.auth && session));
  $("#user-email").textContent = session?.email || "";
  route();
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

// ---------- campaigns (home) ----------
async function loadHistory() {
  const box = $("#history");
  if (!sb.auth) {
    box.innerHTML = emptyState("Campaigns aren't saved", "Sign-in (Supabase) is off on this server, so finished runs are not kept.", "#/new", "Start a campaign");
    return;
  }
  const res = await api("/api/campaigns");
  if (!res.ok) return (box.innerHTML = emptyState("Couldn't load your campaigns", `The server answered HTTP ${res.status}. Reload to try again.`));
  const { campaigns } = await res.json();
  box.innerHTML = campaigns.length
    ? campaigns
        .map(
          (c) => `<article class="campaign" data-id="${esc(c.id)}">
        <div class="campaign-top"><div class="avatar">${esc((c.brand_name || "?")[0])}</div>
          <div><b>${esc(c.brand_name)}</b><small>${esc(hostOf(c.brand_url))}</small></div></div>
        <div class="campaign-stats"><span><b>${c.angle_count}</b> ad sets</span><span><b>${c.verified_count}</b> verified</span><span><b>${c.review_rounds}</b> review rounds</span></div>
        <div class="campaign-foot"><small>${esc(new Date(c.created_at).toLocaleString())}</small>
          <span><button class="link danger delete-campaign">Delete</button> <button class="small open-campaign">Open</button></span></div>
      </article>`
        )
        .join("")
    : emptyState("No campaigns yet", "Finished runs are saved here with their ads and images.", "#/new", "Start your first campaign");
}

function emptyState(title, text, href, cta) {
  return `<div class="empty-inner"><h3>${esc(title)}</h3><p>${esc(text)}</p>${href ? `<a class="button" href="${href}">${esc(cta)}</a>` : ""}</div>`;
}

$("#history").addEventListener("click", async (e) => {
  const el = e.target.closest("[data-id]");
  if (!el) return;
  const id = el.dataset.id;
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
  const result = { ...campaign.result, campaignId: campaign.id };
  state = { agents: {}, ads: result.adWall || [], runId: id.slice(0, 8), result, brandName: result.brand?.name, status: "done", fromHistory: true };
  renderNav();
  go("/ads");
});

// ---------- boot ----------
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
  .then((s) => {
    srv = s;
    $("#runtime").textContent = [s.runtime, s.demoMode && "demo cache", s.fixtures && "fixtures", s.images && `images: ${s.images}`, s.email && `email: ${s.email}`].filter(Boolean).join(" · ");
  })
  .catch(() => {});
renderNav();

// ---------- new campaign ----------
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
  if (!/^https?:\/\/\S+\.\S+/.test(body.url)) return ($("#form-error").textContent = "Enter the brand's website, starting with https://");
  if (state?.status === "running" && !confirm("A campaign is still running. Start a new one anyway?")) return;
  $("#run-btn").disabled = true;
  reset(body.url);
  go("/run");
  const ok = await runPhase({ phase: "research", ...body });
  $("#run-btn").disabled = false;
  if (!ok && state.startFailed) go("/new");
});

function reset(url) {
  if (state?.tick) clearInterval(state.tick);
  state = { agents: {}, ads: [], startedAt: Date.now(), brandName: hostOf(url) };
  $("#log").innerHTML = "";
  $("#wall").innerHTML = "";
  renderBoard();
  renderNav();
}

/**
 * POST one phase to /api/run and stream its NDJSON events. The server keeps nothing between
 * phases: the last event carries the run state + store, which the next phase sends back.
 */
async function runPhase(body) {
  setStatus("running");
  if (!state.tick) state.tick = setInterval(() => (renderBoard(), renderElapsed()), 1000);
  const stop = () => (clearInterval(state.tick), (state.tick = null));
  let res;
  try {
    res = await api("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    handle({ type: "failed", error: `Network error: ${e.message}. Is the app server running?` });
    return false;
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (body.phase === "research") {
      stop();
      state.startFailed = true;
      state.status = null;
      $("#form-error").textContent = j.error || `Could not start the run (HTTP ${res.status})`;
      renderNav();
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
  pill.textContent = { running: "Running", awaiting_approval: "Waiting for you", done: "Done", failed: "Failed" }[s] || "";
  pill.className = `status-pill ${s || ""}`;
  $("#approve-banner").classList.toggle("hidden", s !== "awaiting_approval");
  $("#done-banner").classList.toggle("hidden", !(s === "done" && state?.result));
  renderNav();
}

function renderElapsed() {
  if (!state?.startedAt) return ($("#run-elapsed").textContent = "");
  const end = state.status === "running" ? Date.now() : state.endedAt || Date.now();
  const s = Math.round((end - state.startedAt) / 1000);
  $("#run-elapsed").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---------- events ----------
function handle(evt) {
  switch (evt.type) {
    case "agent":
      state.agents[evt.key] = { ...(state.agents[evt.key] || {}), ...evt };
      if (evt.key === "brandAnalyst" && evt.status === "done" && evt.summary) state.brandName = String(evt.summary).split(":")[0].slice(0, 40) || state.brandName;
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
      renderNav();
      if (currentPage() === "competitors") renderWall();
      break;
    case "gaps":
      state.gaps = evt.gaps;
      break;
    case "awaiting_approval":
      state.angles = evt.angles;
      state.round = evt.round;
      if (evt.round) log(`Strategist round ${evt.round + 1}: new angles ready`);
      setStatus("awaiting_approval");
      go("/approve");
      break;
    case "approved":
      state.approved = true;
      state.angles = null;
      setStatus("running");
      log(`Approved: ${evt.angles.map((a) => a.name).join(", ")}`);
      break;
    case "review":
      evt.reviews.forEach((r) =>
        r.issues.forEach((i) => log(`Reviewer round ${evt.round + 1}, angle ${r.angleId}: ${i.type.replace(/_/g, " ")}: ${i.detail}`, "warn"))
      );
      break;
    case "saved":
      log("Saved to your campaigns");
      break;
    case "started":
      state.runId = evt.runId;
      break;
    case "phase_done":
      state.runState = evt.state;
      if (evt.state?.brand?.name) state.brandName = evt.state.brand.name;
      if (evt.store) state.store = evt.store;
      if (evt.phase === "write") {
        state.result = evt.result;
        state.endedAt = Date.now();
        clearInterval(state.tick);
        state.tick = null;
        setStatus("done");
        renderBoard();
        renderElapsed();
        go("/ads");
      } else setStatus("awaiting_approval");
      break;
    case "failed":
      state.endedAt = Date.now();
      setStatus("failed");
      clearInterval(state.tick);
      state.tick = null;
      log(`Run failed: ${evt.error}`, "error");
      $("#run-sub").textContent = `Run failed: ${evt.error}`;
      if (currentPage() !== "run") go("/run");
      break;
  }
}

const currentPage = () => PAGES[location.hash.slice(1) || "/"] || "home";

function log(text, kind = "") {
  const li = document.createElement("li");
  li.className = kind;
  li.innerHTML = `<time>${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time> ${esc(text)}`;
  $("#log").prepend(li);
}

// ---------- agents page ----------
function renderRunPage() {
  if (!state?.status) {
    $("#board").innerHTML = emptyState("No campaign running", "Start a campaign and the agents show up here as they work.", "#/new", "New campaign");
    $("#run-status").textContent = "";
    $("#run-elapsed").textContent = "";
    return;
  }
  if (state.status !== "failed") $("#run-sub").textContent = `${state.brandName || "Campaign"} · each card is one agent; parallel agents share a row.`;
  setStatus(state.status);
  renderBoard();
  renderElapsed();
}

function card(a, title) {
  const st = a?.status || "waiting";
  const secs = a?.ms != null ? a.ms / 1000 : a?.startedAt && st === "running" ? (Date.now() - a.startedAt) / 1000 : null;
  return `<div class="agent ${st}">
    <div class="agent-top"><span class="dot"></span><b>${esc(title)}</b><span class="time">${secs != null ? secs.toFixed(1) + "s" : ""}</span></div>
    <div class="agent-sum" title="${esc(a?.summary || "")}">${esc(a?.summary || (st === "waiting" ? "waiting" : st === "running" ? "working…" : ""))}</div>
  </div>`;
}

function renderBoard() {
  if (!state?.status) return;
  $("#board").innerHTML = STEPS.map((s) => {
    if (s.lane) {
      const members = Object.values(state.agents).filter((a) => a.lane === s.lane);
      const inner = members.length ? members.map((a) => card(a, a.agent + (a.key.includes(":") ? ` · ${a.key.split(":")[1]}` : ""))).join("") : card(null, s.name);
      return `<div class="step lane"><div class="step-n">${s.n}</div><div class="lane-cards">${inner}</div></div>`;
    }
    return `<div class="step"><div class="step-n">${s.n}</div>${card(state.agents[s.key], s.name)}</div>`;
  }).join("");
}

// ---------- competitor ad wall ----------
function renderWall() {
  const ads = state?.ads || [];
  $("#wall-empty").classList.toggle("hidden", ads.length > 0);
  if (!ads.length) {
    $("#wall-empty").innerHTML = state?.status === "running"
      ? emptyState("Researchers are pulling ads…", "Competitor ads appear here as each Ad Researcher finishes.")
      : emptyState("No competitor ads yet", "Start a campaign to see the Google ads your competitors are paying for.", "#/new", "New campaign");
    $("#wall").innerHTML = "";
    return;
  }
  const by = {};
  ads.forEach((a) => (by[a.competitor || a.domain] ||= []).push(a));
  $("#wall-count").textContent = `${ads.length} live ads from ${Object.keys(by).length} competitors bidding on the same searches.`;
  $("#wall").innerHTML = Object.entries(by)
    .map(
      ([name, list]) => `<div class="wall-group panel">
      <h3>${esc(name)} <small>${esc(list[0].domain)} · ${list.length} ads</small></h3>
      <div class="wall-ads">${list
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
function renderApprovePage() {
  const pending = state?.status === "awaiting_approval" && state.angles?.length;
  $("#approve-empty").classList.toggle("hidden", Boolean(pending));
  $("#approve-body").classList.toggle("hidden", !pending);
  if (!pending) {
    $("#approve-empty").innerHTML = state?.approved
      ? emptyState("Angles approved", "The copywriters are writing. Follow them on the Agents page.", "#/run", "Go to Agents")
      : state?.status === "running"
        ? emptyState("Angles aren't ready yet", "The Strategist proposes angles after the competitor research. This page opens by itself when they're ready.", "#/run", "Watch the agents")
        : emptyState("Nothing waiting for approval", "Start a campaign: you approve its angles here before any copy is written.", "#/new", "New campaign");
    return;
  }
  const g = state.gaps;
  $("#gaps").innerHTML = g
    ? `<div class="gap-col"><h4>Everyone runs</h4>${g.saturated.map((s) => `<span class="tag ${esc(s.angle)}">${esc(label(s.angle))}</span>`).join("") || "<i>nothing dominant</i>"}</div>
       <div class="gap-col"><h4>Nobody runs</h4>${g.unused.map((u) => `<span class="tag open" title="${esc(u.why)}">${esc(label(u.angle))}</span>`).join("")}</div>
       <div class="gap-col wide"><h4>Strengths only you claim</h4><ul>${g.uniqueStrengths.slice(0, 4).map((s) => `<li>${esc(s.text)}</li>`).join("")}</ul></div>`
    : "";
  $("#gaps").classList.toggle("hidden", !g);
  $("#angles").innerHTML = state.angles
    .map(
      (a, i) => `<div class="angle panel" data-i="${i}">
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
  $("#approve").disabled = $("#reject-all").disabled = false;
}

async function sendApproval(body) {
  $("#approve").disabled = $("#reject-all").disabled = true;
  go("/run");
  await runPhase({ ...body, runId: state.runId, state: state.runState, store: state.store });
}

$("#approve").addEventListener("click", () => {
  const angles = $$(".angle")
    .filter((el) => $("input[type=checkbox]", el).checked)
    .map((el) => {
      const a = state.angles[Number(el.dataset.i)];
      return { ...a, name: $(".a-name", el).value, hypothesis: $(".a-hyp", el).value, heroProduct: $(".a-hero", el).value, audience: $(".a-aud", el).value };
    });
  if (!angles.length) return alert("Select at least one angle, or reject all.");
  sendApproval({ phase: "write", angles });
});
$("#reject-all").addEventListener("click", () => {
  state.angles = null;
  sendApproval({ phase: "angles", feedback: $("#feedback").value || "Try different angles." });
});

// ---------- results ----------
function renderResultsPage() {
  const r = state?.result;
  $("#ads-empty").classList.toggle("hidden", Boolean(r));
  $("#ads-actions").classList.toggle("hidden", !r);
  $("#plan").classList.toggle("hidden", !r);
  if (!r) {
    $("#results").innerHTML = "";
    $("#ads-empty").innerHTML = state?.status === "running" || state?.status === "awaiting_approval"
      ? emptyState("Your ads aren't written yet", "They appear here when the Reviewer and Image Artist finish.", "#/run", "Watch the agents")
      : emptyState("No ads yet", "Start a campaign, or open one from Campaigns.", "#/new", "New campaign");
    return;
  }
  renderResults(r);
}

function visual(s) {
  if (s.imageUrl) return `<div class="fb-img"><img src="${esc(safeImg(s.imageUrl))}" alt="${esc(s.headlines[0])}" />${s.imageDemo ? `<span class="demo-tag" title="The image model was unavailable, so this creative was drawn by the app from the ad's headline and product category.">Demo image</span>` : ""}</div>`;
  return `<div class="fb-visual"><span>Image concept</span>${esc(s.visualPrompt)}${s.imageError ? `<em class="img-err">${esc(s.imageError)}</em>` : ""}</div>`;
}

function renderResults(r) {
  $("#csv").href = URL.createObjectURL(new Blob([r.csv], { type: "text/csv" }));
  $("#csv").download = `meta-ads-${state.runId}.csv`;
  const host = hostOf(r.brand.url);
  const verified = r.adSets.filter((s) => s.review?.passed).length;
  $("#ads-sub").textContent = `${r.brand.name} · ${r.adSets.length} ad sets · ${verified} verified against the brand's pages`;
  $("#results").innerHTML = r.adSets
    .map((s) => {
      const angle = r.angles.find((a) => a.id === s.angleId) || {};
      const ok = s.review?.passed;
      return `<div class="angle-result panel" data-angle="${esc(s.angleId)}">
        <div class="angle-head"><h2>${esc(angle.name)}</h2>
          <span class="badge ${ok ? "verified" : "flagged"}">${ok ? "✓ Verified against your site" : `${s.review?.issues?.length || 0} issues left`}</span></div>
        <p class="hyp">${esc(angle.hypothesis)}</p>
        <div class="result-grid">
          <div>
            <div class="fb-post">
              <div class="fb-head"><div class="avatar">${esc(r.brand.name[0])}</div><div><b>${esc(r.brand.name)}</b><small>Sponsored</small></div></div>
              <p class="fb-text">${esc(s.primaryTexts[0])}</p>
              ${visual(s)}
              <div class="fb-foot"><div><small>${esc(host.toUpperCase())}</small><b>${esc(s.headlines[0])}</b><span>${esc(s.description)}</span></div><button class="secondary">${esc(CTA[s.cta] || s.cta)}</button></div>
            </div>
            <div class="img-actions">
              ${srv.images && srv.images !== "off" ? `<button class="secondary small regen">${s.imageUrl ? "New image" : "Generate image"}</button>` : `<span class="hint">Image generation is off (no GEMINI_API_KEY)</span>`}
              ${/^https?:/.test(s.imageUrl || "") ? `<a class="link-btn" href="${esc(s.imageUrl)}" target="_blank" rel="noopener" download>Download image</a>` : ""}
            </div>
          </div>
          <div class="variants">
            <h4>Primary texts</h4><ol>${s.primaryTexts.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
            <h4>Headlines</h4><ol>${s.headlines.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
            <h4>Claims and sources</h4><ul class="claims">${s.claims
              .map((c) => `<li><span class="tick">✓</span> ${esc(c.text)} <a href="${esc(/^https?:/.test(c.sourceUrl) ? c.sourceUrl : "#")}" target="_blank" rel="noopener">source</a></li>`)
              .join("")}</ul>
            ${!ok && s.review?.issues?.length ? `<ul class="issues">${s.review.issues.map((i) => `<li>${esc(i.type.replace(/_/g, " "))}: ${esc(i.detail)}</li>`).join("")}</ul>` : ""}
            <div class="variant-actions"><button class="secondary small copy-one">Copy this ad set</button><button class="small email-one">Email this ad</button></div>
          </div>
        </div>
      </div>`;
    })
    .join("");
  const p = r.testingPlan;
  $("#plan").innerHTML = `<h2>Testing plan</h2>
    <dl><dt>Objective</dt><dd>${esc(p.objective)}</dd><dt>Structure</dt><dd>${esc(p.structure)}</dd><dt>Budget</dt><dd>${esc(p.budget)}</dd>
    <dt>Success metric</dt><dd>${esc(p.successMetric)}</dd><dt>Decision rule</dt><dd>${esc(p.decisionRule)}</dd></dl>
    <ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <p class="hint">${r.reviewRounds} review round${r.reviewRounds === 1 ? "" : "s"} · ${r.adWall.length} competitor ads analysed · keywords: ${esc(r.keywords.join(", "))}</p>`;
}

const asText = (s, angle) =>
  [`ANGLE: ${angle?.name || s.angleId}`, "PRIMARY TEXTS:", ...s.primaryTexts.map((t, i) => `${i + 1}. ${t}`), "HEADLINES:", ...s.headlines.map((t, i) => `${i + 1}. ${t}`), `DESCRIPTION: ${s.description}`, `CTA: ${CTA[s.cta] || s.cta}`, `IMAGE: ${/^https?:/.test(s.imageUrl || "") ? s.imageUrl : s.visualPrompt}`].join("\n");

$("#results").addEventListener("click", async (e) => {
  const box = e.target.closest(".angle-result");
  if (!box) return;
  const id = box.dataset.angle;
  const r = state.result;
  const s = r.adSets.find((x) => x.angleId === id);
  if (e.target.classList.contains("copy-one")) {
    navigator.clipboard.writeText(asText(s, r.angles.find((a) => a.id === id)));
    e.target.textContent = "Copied";
    setTimeout(() => (e.target.textContent = "Copy this ad set"), 1500);
  }
  if (e.target.classList.contains("email-one")) {
    state.emailAngle = id;
    go("/email");
  }
  if (e.target.classList.contains("regen")) {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = "Generating… (about 10s)";
    try {
      s.imageVariant = (s.imageVariant ?? r.adSets.indexOf(s)) + 1;
      const res = await postJSON("/api/images", { brand: { name: r.brand.name, category: r.brand.category }, set: { angleId: s.angleId, visualPrompt: s.visualPrompt, headlines: s.headlines, cta: s.cta }, variant: s.imageVariant, runId: state.runId, campaignId: r.campaignId, result: r.campaignId ? r : undefined });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      s.imageUrl = j.imageUrl;
      s.imageDemo = Boolean(j.demo);
      delete s.imageError;
      renderResults(r);
    } catch (err) {
      s.imageError = err.message;
      renderResults(r);
    }
  }
});
$("#copy-all").addEventListener("click", (e) => {
  const r = state.result;
  navigator.clipboard.writeText(r.adSets.map((s) => asText(s, r.angles.find((a) => a.id === s.angleId))).join("\n\n"));
  e.target.textContent = "Copied";
  setTimeout(() => (e.target.textContent = "Copy all"), 1500);
});

// ---------- email customers ----------
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;
const BATCH = 20;
let mail = { recipients: [], invalid: [], dupes: 0, fileName: "" };

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

function readList(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (!rows.length) return { recipients: [], invalid: [], dupes: 0 };
  const head = rows[0].map((h) => h.toLowerCase());
  const hasHeader = head.some((h) => /e-?mail/.test(h));
  let ei = hasHeader ? head.findIndex((h) => /e-?mail/.test(h)) : rows[0].findIndex((c) => c.includes("@"));
  let ni = hasHeader ? head.findIndex((h) => /name/.test(h) && !/e-?mail/.test(h)) : ei === 0 ? 1 : 0;
  if (ei < 0) ei = 1;
  const seen = new Set();
  const out = { recipients: [], invalid: [], dupes: 0 };
  for (const r of hasHeader ? rows.slice(1) : rows) {
    const email = String(r[ei] || "").toLowerCase();
    const name = ni >= 0 ? String(r[ni] || "") : "";
    if (!EMAIL_RE.test(email)) out.invalid.push(r.join(", "));
    else if (seen.has(email)) out.dupes++;
    else seen.add(email), out.recipients.push({ name, email });
  }
  return out;
}

async function loadFile(file) {
  if (!file) return;
  if (file.size > 5_000_000) return alert("That file is over 5 MB. Split it into smaller lists.");
  const text = await file.text();
  mail = { ...readList(text), fileName: file.name };
  $("#drop-text").innerHTML = `<b>${esc(file.name)}</b> · choose another file`;
  renderListSummary();
  updateEmailForm();
}

function renderListSummary() {
  const { recipients, invalid, dupes } = mail;
  if (!mail.fileName) return ($("#list-summary").innerHTML = "");
  $("#list-summary").innerHTML = `<div class="list-counts"><span class="ok-count"><b>${recipients.length}</b> ready to email</span>${invalid.length ? `<span class="bad-count"><b>${invalid.length}</b> invalid</span>` : ""}${dupes ? `<span><b>${dupes}</b> duplicates removed</span>` : ""}</div>
    ${recipients.length ? `<table class="recips"><thead><tr><th>Name</th><th>Email</th><th>Greeting</th></tr></thead><tbody>${recipients
      .slice(0, 6)
      .map((r) => `<tr><td>${esc(r.name) || "<i>none</i>"}</td><td>${esc(r.email)}</td><td>Hi ${esc(firstName(r.name))},</td></tr>`)
      .join("")}</tbody></table>${recipients.length > 6 ? `<p class="hint">…and ${recipients.length - 6} more</p>` : ""}` : ""}
    ${invalid.length ? `<details class="invalid"><summary>Show invalid rows</summary><ul>${invalid.slice(0, 20).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}`;
}

$("#csv-file").addEventListener("change", (e) => loadFile(e.target.files[0]));
$("#drop").addEventListener("dragover", (e) => (e.preventDefault(), $("#drop").classList.add("over")));
$("#drop").addEventListener("dragleave", () => $("#drop").classList.remove("over"));
$("#drop").addEventListener("drop", (e) => (e.preventDefault(), $("#drop").classList.remove("over"), loadFile(e.dataTransfer.files[0])));
$("#sample-csv").addEventListener("click", (e) => {
  e.preventDefault();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["name,email\nJane Doe,jane@example.com\nSam Lee,sam@example.com\n"], { type: "text/csv" }));
  a.download = "customers-sample.csv";
  a.click();
});

const firstName = (name) => {
  let s = String(name || "").trim();
  // "Doe, Jane" → "Jane"
  if (s.includes(",")) s = s.split(",").slice(1).join(" ").trim() || s.replace(/,/g, "");
  return s.split(/\s+/)[0].replace(/[^\p{L}\p{M}'-]/gu, "") || "there";
};

const emailSet = () => state?.result?.adSets.find((s) => s.angleId === state.emailAngle) || state?.result?.adSets[0];

function renderEmailPage() {
  const r = state?.result;
  $("#email-empty").classList.toggle("hidden", Boolean(r));
  $("#email-body").classList.toggle("hidden", !r);
  const mode = $("#email-mode");
  mode.textContent = srv.email === "gmail" ? `Sends from ${srv.emailFrom}` : srv.email ? "Dry run: nothing is sent" : "";
  mode.className = `status-pill ${srv.email === "gmail" ? "done" : "awaiting_approval"}`;
  if (!r) {
    $("#email-empty").innerHTML = emptyState("No ads to send yet", "Finish a campaign (or open one from Campaigns), then email its ads to your customers.", "#/", "Go to Campaigns");
    return;
  }
  if (!r.adSets.some((s) => s.angleId === state.emailAngle)) state.emailAngle = r.adSets[0].angleId;
  $("#email-ads").innerHTML = r.adSets
    .map((s) => {
      const angle = r.angles.find((a) => a.id === s.angleId) || {};
      return `<label class="email-ad ${s.angleId === state.emailAngle ? "on" : ""}">
        <input type="radio" name="email-ad" value="${esc(s.angleId)}" ${s.angleId === state.emailAngle ? "checked" : ""} />
        ${s.imageUrl ? `<img src="${esc(safeImg(s.imageUrl))}" alt="" />` : `<div class="noimg">No image</div>`}
        <div><b>${esc(s.headlines[0])}</b><small>${esc(angle.name || "")}</small></div>
      </label>`;
    })
    .join("");
  // Defaults follow the chosen ad until the user types their own.
  const s = emailSet();
  if (!state.emailDraft || state.emailDraft.angleId !== s.angleId) {
    state.emailDraft = { angleId: s.angleId, from: r.brand.name, subject: s.headlines[0], message: s.primaryTexts[0] };
  }
  $("#em-from").value = state.emailDraft.from;
  $("#em-subject").value = state.emailDraft.subject;
  $("#em-message").value = state.emailDraft.message;
  renderListSummary();
  updateEmailForm();
}

$("#email-ads").addEventListener("change", (e) => {
  if (e.target.name !== "email-ad") return;
  state.emailAngle = e.target.value;
  renderEmailPage();
});
["#em-from", "#em-subject", "#em-message"].forEach((sel) =>
  $(sel).addEventListener("input", () => {
    if (!state?.emailDraft) return;
    state.emailDraft.from = $("#em-from").value;
    state.emailDraft.subject = $("#em-subject").value;
    state.emailDraft.message = $("#em-message").value;
    updateEmailForm();
  })
);

function adPayload() {
  const r = state.result;
  const s = emailSet();
  const d = state.emailDraft;
  return { brandName: r.brand.name, link: r.brand.url, headline: s.headlines[0], description: s.description, cta: s.cta, imageUrl: s.imageUrl, subject: d.subject, message: d.message, fromName: d.from };
}

let previewTimer;
function updateEmailForm() {
  if (!state?.result || currentPage() !== "email") return;
  const s = emailSet();
  const d = state.emailDraft;
  const n = mail.recipients.length;
  const warn = [];
  if (!/^https:/.test(s.imageUrl || "")) warn.push(s.imageUrl ? "This ad's image is only stored in your browser, so it won't show in the email. Sign in and generate the image to include it." : "This ad has no image yet. Generate one on the Your Meta ads page to include it.");
  if (/localhost|127\.0\.0\.1/.test(srv.appUrl || "")) warn.push(`Unsubscribe links will point to ${srv.appUrl}, which your customers can't open. Set APP_URL to the deployed address before a real send.`);
  if (n > 450) warn.push(`Gmail allows about 500 emails a day. ${n} recipients may hit that limit; the rest will fail and can be retried tomorrow.`);
  $("#email-warnings").innerHTML = warn.map((w) => `<p class="warn">${esc(w)}</p>`).join("");
  const ready = n > 0 && d.subject.trim() && d.message.trim() && !mail.sending;
  $("#send-btn").disabled = !ready;
  $("#send-btn").textContent = mail.sending ? "Sending…" : n ? `Send to ${n} ${n === 1 ? "person" : "people"}` : "Upload a list to send";
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 250);
}

async function renderPreview() {
  if (!state?.result) return;
  const to = mail.recipients[0] || { name: "Alex Morgan", email: "alex@example.com" };
  $("#preview-to").textContent = `as ${to.name || to.email} would see it`;
  try {
    const res = await postJSON("/api/email?action=preview", { ad: adPayload(), recipient: to });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    $("#preview-subject").innerHTML = `<small>Subject</small> ${esc(j.subject)}`;
    $("#preview").srcdoc = j.html;
  } catch (e) {
    $("#preview-subject").textContent = `Preview failed: ${e.message}`;
  }
}

$("#send-btn").addEventListener("click", async () => {
  const list = mail.recipients;
  const d = state.emailDraft;
  const from = srv.email === "gmail" ? srv.emailFrom : "nobody (dry run)";
  if (!confirm(`Send "${d.subject}" to ${list.length} ${list.length === 1 ? "person" : "people"} from ${from}?\n\nThis can't be undone.`)) return;
  mail.sending = true;
  updateEmailForm();
  const totals = { sent: 0, dry_run: 0, failed: 0, skipped_unsubscribed: 0 };
  const failures = [];
  const prog = $("#send-progress");
  prog.classList.remove("hidden");
  $("#send-result").innerHTML = "";
  const ad = adPayload();
  let stopped = null;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    $(".progress-text", prog).textContent = `Sending ${Math.min(i + batch.length, list.length)} of ${list.length}…`;
    $(".bar span", prog).style.width = `${(i / list.length) * 100}%`;
    try {
      const res = await postJSON("/api/email?action=send", { ad, recipients: batch, campaignId: state.result.campaignId });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      j.results.forEach((x) => {
        totals[x.status] = (totals[x.status] || 0) + 1;
        if (x.status === "failed") failures.push(x);
      });
      // Gmail's daily limit: stop instead of failing the whole remaining list.
      if (j.results.some((x) => /limit|quota|rate/i.test(x.error || ""))) {
        stopped = "Gmail's sending limit was reached. Try the rest later.";
        break;
      }
    } catch (e) {
      stopped = e.message;
      break;
    }
  }
  $(".bar span", prog).style.width = "100%";
  $(".progress-text", prog).textContent = stopped ? "Stopped" : "Done";
  mail.sending = false;
  state.emailSent = totals.sent + totals.dry_run > 0;
  renderNav();
  $("#send-result").innerHTML = `<div class="send-summary">
    ${totals.sent ? `<span class="ok-count"><b>${totals.sent}</b> sent</span>` : ""}
    ${totals.dry_run ? `<span class="ok-count"><b>${totals.dry_run}</b> rendered (dry run, not sent)</span>` : ""}
    ${totals.skipped_unsubscribed ? `<span><b>${totals.skipped_unsubscribed}</b> skipped (unsubscribed)</span>` : ""}
    ${totals.failed ? `<span class="bad-count"><b>${totals.failed}</b> failed</span>` : ""}
  </div>
  ${stopped ? `<p class="error">${esc(stopped)}</p>` : ""}
  ${failures.length ? `<details class="invalid"><summary>Show failures</summary><ul>${failures.slice(0, 50).map((f) => `<li>${esc(f.email)}: ${esc(f.error)}</li>`).join("")}</ul></details>` : ""}`;
  updateEmailForm();
});
