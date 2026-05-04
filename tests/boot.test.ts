import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Server } from "bun";
import { app } from "../server.ts";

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
  const body = (await res.json()) as {
    lists: number;
    inbox: number;
    tasks: number;
  };
  expect(body).toHaveProperty("lists");
  expect(body).toHaveProperty("inbox");
  expect(body).toHaveProperty("tasks");
});

test("home page is reachable over real HTTP", async () => {
  const res = await fetch(`http://localhost:${server.port}/`);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("pipein");
});
