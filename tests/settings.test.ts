import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { allowedSenders } from "../src/db/senders.ts";
import { get, getText, postForm, resetDb } from "./helpers.ts";

beforeEach(() => {
  resetDb();
});

describe("allowed senders on /settings", () => {
  test("is linked from the sidenav", async () => {
    const html = await getText("/inbox");
    expect(html).toContain('href="/settings"');
  });

  test("empty list shows a warning that email is being dropped", async () => {
    const html = await getText("/settings");
    expect(html).toContain("allowed email senders");
    expect(html).toContain("all incoming email is being dropped");
    expect(html).toContain("inbox@pipein.test");
  });

  test("adding a sender lowercases it and shows it", async () => {
    const res = await postForm("/settings/senders", {
      email: "  Someone@Example.com ",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    expect(allowedSenders().map((s) => s.email)).toEqual([
      "someone@example.com",
    ]);
    const html = await getText("/settings");
    expect(html).toContain("someone@example.com");
    expect(html).not.toContain("all incoming email is being dropped");
  });

  test("adding a duplicate is a no-op", async () => {
    await postForm("/settings/senders", { email: "a@example.com" });
    await postForm("/settings/senders", { email: "A@example.com" });
    expect(allowedSenders()).toHaveLength(1);
  });

  test("an invalid address is rejected with a message", async () => {
    const res = await postForm("/settings/senders", { email: "not an email" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("valid email address");
    expect(allowedSenders()).toHaveLength(0);
  });

  test("removing a sender", async () => {
    await postForm("/settings/senders", { email: "a@example.com" });
    await postForm("/settings/senders", { email: "b@example.com" });
    const res = await postForm("/settings/senders/remove", {
      email: "a@example.com",
    });
    expect(res.status).toBe(303);
    expect(allowedSenders().map((s) => s.email)).toEqual(["b@example.com"]);
  });

  test("needs login, like every other page", async () => {
    expect((await app.request("/settings")).status).toBe(302);
    const post = await app.request("/settings/senders", {
      method: "POST",
      body: new URLSearchParams({ email: "evil@example.com" }),
    });
    expect(post.status).toBe(401);
    expect(allowedSenders()).toHaveLength(0);
  });
});

test("settings page renders for a logged-in user", async () => {
  expect((await get("/settings")).status).toBe(200);
});
