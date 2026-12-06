import { Hono } from "hono";
import { db } from "../src/db/index.ts";
import { startSession } from "../src/auth/session.ts";
import { app } from "../server.ts";

export const OWNER = "owner@example.com"; // matches tests/setup.ts

export function resetDb(): void {
  db.exec("DELETE FROM tasks; DELETE FROM inbox_items; DELETE FROM lists;");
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
