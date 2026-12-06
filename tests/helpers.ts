import { Hono } from "hono";
import { db } from "../src/db/index.ts";
import { startSession } from "../src/auth/session.ts";
import { type Resolver, setResolverForTests } from "../src/ingest/verify.ts";
import { app } from "../server.ts";

export const OWNER = "owner@example.com"; // matches tests/setup.ts

export function resetDb(): void {
  db.exec(
    "DELETE FROM tasks; DELETE FROM inbox_items; DELETE FROM lists; DELETE FROM allowed_senders;",
  );
  db.exec(
    "DELETE FROM sqlite_sequence WHERE name IN ('tasks','inbox_items','lists');",
  );
}

// Mints a session cookie through the same code the login callback uses, and
// returns it in `Cookie:` header form.
export async function sessionCookieFor(email: string): Promise<string> {
  const mint = new Hono();
  mint.get("/", async (c) => {
    await startSession(c, email);
    return c.text("ok");
  });
  const res = await mint.request("/");
  const setCookie = res.headers.get("Set-Cookie") ?? "";
  return setCookie.split(";")[0]!;
}

// Fake DNS for the ForwardEmail source check. Tests never hit real DNS.
export const FE_IP = "198.51.100.7"; // a genuine ForwardEmail MX
export const SPOOF_IP = "203.0.113.9"; // PTR claims mx1, forward record disagrees
export const STRANGER_IP = "192.0.2.1"; // no PTR at all
export const FLAKY_IP = "192.0.2.99"; // DNS times out

export const fakeResolver: Resolver = {
  async reverse(ip) {
    if (ip === FE_IP) return ["mx1.forwardemail.net"];
    if (ip === SPOOF_IP) return ["mx1.forwardemail.net."];
    if (ip === FLAKY_IP) throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
    throw Object.assign(new Error("no PTR"), { code: "ENOTFOUND" });
  },
  async addresses(host) {
    return host === "mx1.forwardemail.net" ? [FE_IP] : [];
  },
};
setResolverForTests(fakeResolver);

const ownerCookie = await sessionCookieFor(OWNER);

// app.request, logged in as the owner.
export function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Cookie")) headers.set("Cookie", ownerCookie);
  return Promise.resolve(app.request(path, { ...init, headers }));
}

export async function postForm(
  path: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return request(path, {
    method: "POST",
    body: new URLSearchParams(fields),
  });
}

export async function get(path: string): Promise<Response> {
  return request(path);
}

export async function getText(path: string): Promise<string> {
  const res = await get(path);
  return res.text();
}
