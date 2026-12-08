import { Hono } from "hono";
import { db } from "../src/db/index.ts";
import { startSession } from "../src/auth/session.ts";
import { addAllowedSender } from "../src/db/senders.ts";
import { ensureUser } from "../src/db/users.ts";
import { type Resolver, setResolverForTests } from "../src/ingest/verify.ts";
import { app } from "../server.ts";

// Both on the login allowlist in tests/setup.ts.
export const OWNER = "owner@example.com";
export const PARTNER = "partner@example.com";

// Order matters with foreign keys on: lists and inbox items point at users,
// so users go last.
export function resetDb(): void {
  db.exec(
    "DELETE FROM tasks; DELETE FROM inbox_items; DELETE FROM lists; DELETE FROM allowed_senders; DELETE FROM users;",
  );
  db.exec(
    "DELETE FROM sqlite_sequence WHERE name IN ('tasks','inbox_items','lists','users');",
  );
}

// Moves a done task's done_at `days` days into the past, to test the
// "done this week" window (done_at is UTC datetime('now') text).
export function backdateDone(taskId: number, days: number): void {
  db.query("UPDATE tasks SET done_at = datetime('now', ?) WHERE id = ?").run(
    `-${days} days`,
    taskId,
  );
}

// Makes `address` one of `userEmail`'s email senders, creating the user if
// needed (which also adds their login address, as in production).
export function addSenderFor(userEmail: string, address: string): void {
  const added = addAllowedSender(ensureUser(userEmail).id, address);
  if (!added.ok) throw new Error(`can't add sender ${address}: ${added.reason}`);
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

// Minted up front, so a test that moves the clock can't skew them.
const cookies = new Map<string, string>([
  [OWNER, await sessionCookieFor(OWNER)],
  [PARTNER, await sessionCookieFor(PARTNER)],
]);

// app.request, logged in as `email`.
export async function requestAs(
  email: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  let cookie = cookies.get(email);
  if (!cookie) {
    cookie = await sessionCookieFor(email);
    cookies.set(email, cookie);
  }
  const headers = new Headers(init.headers);
  if (!headers.has("Cookie")) headers.set("Cookie", cookie);
  return app.request(path, { ...init, headers });
}

// app.request, logged in as the owner.
export function request(path: string, init: RequestInit = {}): Promise<Response> {
  return requestAs(OWNER, path, init);
}

export async function postFormAs(
  email: string,
  path: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return requestAs(email, path, {
    method: "POST",
    body: new URLSearchParams(fields),
  });
}

export async function postForm(
  path: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return postFormAs(OWNER, path, fields);
}

export async function getTextAs(email: string, path: string): Promise<string> {
  const res = await requestAs(email, path);
  return res.text();
}

export async function get(path: string): Promise<Response> {
  return request(path);
}

export async function getText(path: string): Promise<string> {
  const res = await get(path);
  return res.text();
}
