// Vercel Routing Middleware: one shared password in front of the whole app (UI + API).
// Set BASIC_AUTH_USER and BASIC_AUTH_PASS in the Vercel project env. Unset = open.
import { next } from "@vercel/functions";

export const config = { matcher: "/:path*" };

function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default function middleware(request) {
  const user = process.env.BASIC_AUTH_USER;
  const pass = process.env.BASIC_AUTH_PASS;
  if (!user || !pass) return next();
  // Email recipients open unsubscribe links without the shared password.
  if (new URL(request.url).pathname === "/api/unsubscribe") return next();
  const [scheme, token] = (request.headers.get("authorization") || "").split(" ");
  if (scheme === "Basic" && token) {
    const decoded = atob(token);
    const i = decoded.indexOf(":");
    if (i > 0 && equal(decoded.slice(0, i), user) && equal(decoded.slice(i + 1), pass)) return next();
  }
  return new Response("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="ads-engine"' } });
}
