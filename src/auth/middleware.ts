import type { MiddlewareHandler } from "hono";
import { allowedEmails, loginConfigured } from "./config.ts";
import { readSession, renewIfStale } from "./session.ts";

// Routes reachable without a session. /ingest/email has its own secret.
const PUBLIC_PREFIXES = ["/static/", "/auth/"];
const PUBLIC_PATHS = new Set(["/login", "/health", "/ingest/email"]);

export function isPublicPath(path: string): boolean {
  return (
    PUBLIC_PATHS.has(path) || PUBLIC_PREFIXES.some((p) => path.startsWith(p))
  );
}

export const requireLogin: MiddlewareHandler = async (c, next) => {
  if (isPublicPath(c.req.path)) return next();

  // Fail closed: with no way to log in, nothing private is served.
  if (!loginConfigured()) return c.text("login not configured", 503);

  const session = await readSession(c);
  // Re-check the allowlist so removing an address revokes its sessions.
  if (session && allowedEmails().has(session.email)) {
    await renewIfStale(c, session);
    return next();
  }

  if (c.req.header("HX-Request")) {
    c.header("HX-Redirect", "/login");
    return c.text("login required", 401);
  }
  if (c.req.method === "GET") {
    const url = new URL(c.req.url);
    const next = encodeURIComponent(url.pathname + url.search);
    return c.redirect(`/login?next=${next}`, 302);
  }
  return c.text("login required", 401);
};
