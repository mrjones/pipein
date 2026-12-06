import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Server } from "bun";
import server_default, { app } from "../server.ts";
import { sessionCookieFor, OWNER } from "./helpers.ts";

let server: Server;

beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: app.fetch });
});

afterAll(() => {
  server.stop(true);
});

test("server boots on a real port and responds over HTTP", async () => {
  const res = await fetch(`http://localhost:${server.port}/health`);
  expect(res.status).toBe(200);
  // Public endpoint: says it's up and nothing about the data.
  expect(await res.json()).toEqual({ ok: true });
});

test("logged out, the home page redirects to login over real HTTP", async () => {
  const res = await fetch(`http://localhost:${server.port}/`, {
    redirect: "manual",
  });
  expect(res.status).toBe(302);
  expect(res.headers.get("Location")).toBe("/login?next=%2F");
});

test("logged in, the home page is reachable over real HTTP", async () => {
  const res = await fetch(`http://localhost:${server.port}/`, {
    headers: { Cookie: await sessionCookieFor(OWNER) },
  });
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("pipein");
  expect(html).toContain("log out");
});

test("production server binds to loopback by default", () => {
  expect(process.env.PIPEIN_HOST).toBeUndefined();
  expect(server_default.hostname).toBe("127.0.0.1");
});
