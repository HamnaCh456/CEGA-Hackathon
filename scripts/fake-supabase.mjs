// Test double for Supabase: the GoTrue + PostgREST endpoints server/supabase.js and web/app.js use,
// with RLS emulated (each user only sees rows where user_id = their id). For tests only.
// Usage: node scripts/fake-supabase.mjs [port]   (anon key: "fake-anon-key")
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.argv[2] || process.env.FAKE_SB_PORT || 54329);
const ANON = "fake-anon-key";
const users = new Map(); // email -> { id, email, password }
const tokens = new Map(); // access_token -> user id
const refresh = new Map(); // refresh_token -> user id
const rows = [];

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(body === undefined ? "" : JSON.stringify(body));
};
const issue = (u) => {
  const access_token = `at_${crypto.randomUUID()}`;
  const refresh_token = `rt_${crypto.randomUUID()}`;
  tokens.set(access_token, u.id);
  refresh.set(refresh_token, u.id);
  return { access_token, refresh_token, token_type: "bearer", expires_in: 3600, user: { id: u.id, email: u.email } };
};
const uidFrom = (req) => tokens.get(String(req.headers.authorization || "").replace(/^Bearer /, ""));
const byId = (id) => [...users.values()].find((u) => u.id === id);

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "apikey, authorization, content-type, prefer", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" });
      return res.end();
    }
    if (req.headers.apikey !== ANON) return send(res, 401, { message: "Invalid API key" });
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, "http://x");
    const p = url.pathname;

    if (p === "/auth/v1/signup" && req.method === "POST") {
      if (users.has(body.email)) return send(res, 422, { msg: "User already registered" });
      const u = { id: crypto.randomUUID(), email: body.email, password: body.password };
      users.set(u.email, u);
      return send(res, 200, issue(u));
    }
    if (p === "/auth/v1/token" && req.method === "POST") {
      if (url.searchParams.get("grant_type") === "password") {
        const u = users.get(body.email);
        return u && u.password === body.password ? send(res, 200, issue(u)) : send(res, 400, { error_description: "Invalid login credentials" });
      }
      const id = refresh.get(body.refresh_token);
      return id ? send(res, 200, issue(byId(id))) : send(res, 400, { error_description: "Invalid Refresh Token" });
    }
    if (p === "/auth/v1/user") {
      const id = uidFrom(req);
      return id ? send(res, 200, { id, email: byId(id).email }) : send(res, 401, { msg: "invalid JWT" });
    }
    if (p === "/auth/v1/logout") {
      tokens.delete(String(req.headers.authorization || "").replace(/^Bearer /, ""));
      return send(res, 204);
    }
    if (p === "/rest/v1/campaigns") {
      const uid = uidFrom(req);
      if (!uid) return send(res, 401, { message: "JWT expired or missing" });
      const idEq = (url.searchParams.get("id") || "").replace(/^eq\./, "");
      const mine = rows.filter((r) => r.user_id === uid); // RLS
      const pick = (r) => {
        const sel = url.searchParams.get("select");
        return !sel || sel === "*" ? r : Object.fromEntries(sel.split(",").map((k) => [k, r[k]]));
      };
      if (req.method === "POST") {
        const r = { id: crypto.randomUUID(), user_id: uid, created_at: new Date().toISOString(), ...body };
        rows.push(r);
        return send(res, 201, [pick(r)]);
      }
      if (req.method === "GET") {
        const list = (idEq ? mine.filter((r) => r.id === idEq) : mine).sort((a, b) => b.created_at.localeCompare(a.created_at));
        return send(res, 200, list.map(pick));
      }
      if (req.method === "DELETE") {
        const gone = mine.filter((r) => r.id === idEq);
        gone.forEach((g) => rows.splice(rows.indexOf(g), 1));
        return send(res, 200, gone);
      }
    }
    send(res, 404, { message: `fake-supabase: no route ${req.method} ${p}` });
  })
  .listen(PORT, () => console.log(`fake-supabase on http://localhost:${PORT}`));
