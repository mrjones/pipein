import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { allowedSenders, senderUser } from "../src/db/senders.ts";
import { ensureUser, syncUsers } from "../src/db/users.ts";
import {
  get,
  getText,
  getTextAs,
  OWNER,
  PARTNER,
  postForm,
  postFormAs,
  resetDb,
} from "./helpers.ts";

beforeEach(() => {
  resetDb();
});

// Each person's own addresses; ensureUser gives them their login address.
function sendersOf(email: string): string[] {
  return allowedSenders(ensureUser(email).id).map((s) => s.email);
}

describe("addresses you send from, on /settings", () => {
  test("is linked from the sidenav", async () => {
    const html = await getText("/inbox");
    expect(html).toContain('href="/settings"');
  });

  test("names both addresses mail can be sent to", async () => {
    const html = await getText("/settings");
    expect(html).toContain("addresses you send from");
    expect(html).toContain("inbox@pipein.test");
    expect(html).toContain("family@pipein.test");
  });

  test("a new user starts with their login address", async () => {
    const html = await getText("/settings");
    expect(html).toContain(`<span class="email">${OWNER}</span>`);
    expect(sendersOf(OWNER)).toEqual([OWNER]);
    expect(sendersOf(PARTNER)).toEqual([PARTNER]);
  });

  test("with no addresses, warns that email is being dropped", async () => {
    await postForm("/settings/senders/remove", { email: OWNER });
    expect(sendersOf(OWNER)).toEqual([]);
    const html = await getText("/settings");
    expect(html).toContain("email you send to pipein is being dropped");
  });

  test("a removed login address doesn't come back on the next sync", async () => {
    await postForm("/settings/senders/remove", { email: OWNER });
    syncUsers([OWNER, PARTNER]);
    await getText("/settings"); // syncs the allowlist again
    expect(sendersOf(OWNER)).toEqual([]);
  });

  test("a login address that's already someone's isn't taken from them", async () => {
    await postForm("/settings/senders", { email: "kid@example.com" });
    syncUsers(["kid@example.com"]);
    expect(sendersOf(OWNER)).toEqual(["kid@example.com", OWNER]);
    expect(sendersOf("kid@example.com")).toEqual([]);
  });

  test("adding an address lowercases it and shows it", async () => {
    const res = await postForm("/settings/senders", {
      email: "  Someone@Example.com ",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    expect(sendersOf(OWNER)).toEqual([OWNER, "someone@example.com"]);
    const html = await getText("/settings");
    expect(html).toContain("someone@example.com");
    expect(html).not.toContain("is being dropped");
  });

  test("adding one you already have is a no-op", async () => {
    await postForm("/settings/senders", { email: "a@example.com" });
    const res = await postForm("/settings/senders", { email: "A@example.com" });
    expect(res.status).toBe(303);
    expect(sendersOf(OWNER)).toEqual(["a@example.com", OWNER]);
  });

  test("an invalid address is rejected with a message", async () => {
    const res = await postForm("/settings/senders", { email: "not an email" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("valid email address");
    expect(sendersOf(OWNER)).toEqual([OWNER]);
  });

  test("each person sees only their own addresses", async () => {
    await postForm("/settings/senders", { email: "mine@example.com" });
    await postFormAs(PARTNER, "/settings/senders", { email: "theirs@example.com" });
    const ownerPage = await getText("/settings");
    expect(ownerPage).toContain("mine@example.com");
    expect(ownerPage).not.toContain("theirs@example.com");
    expect(ownerPage).not.toContain(`<span class="email">${PARTNER}</span>`);
    const partnerPage = await getTextAs(PARTNER, "/settings");
    expect(partnerPage).toContain("theirs@example.com");
    expect(partnerPage).not.toContain("mine@example.com");
  });

  test("someone else's address can't be added, and says whose it is", async () => {
    await postFormAs(PARTNER, "/settings/name", { name: "Sam" });
    await postFormAs(PARTNER, "/settings/senders", { email: "sam@example.com" });
    const res = await postForm("/settings/senders", { email: "Sam@Example.com" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("already belongs to Sam");
    expect(sendersOf(OWNER)).toEqual([OWNER]);
    expect(sendersOf(PARTNER)).toEqual([PARTNER, "sam@example.com"]);
  });

  test("removing an address", async () => {
    await postForm("/settings/senders", { email: "a@example.com" });
    await postForm("/settings/senders", { email: "b@example.com" });
    const res = await postForm("/settings/senders/remove", {
      email: "a@example.com",
    });
    expect(res.status).toBe(303);
    expect(sendersOf(OWNER)).toEqual(["b@example.com", OWNER]);
  });

  test("removing someone else's address does nothing", async () => {
    await postFormAs(PARTNER, "/settings/senders", { email: "sam@example.com" });
    const res = await postForm("/settings/senders/remove", {
      email: "sam@example.com",
    });
    expect(res.status).toBe(303);
    expect(sendersOf(PARTNER)).toEqual([PARTNER, "sam@example.com"]);
    await postForm("/settings/senders/remove", { email: PARTNER });
    expect(sendersOf(PARTNER)).toEqual([PARTNER, "sam@example.com"]);
  });

  test("needs login, like every other page", async () => {
    expect((await app.request("/settings")).status).toBe(302);
    const post = await app.request("/settings/senders", {
      method: "POST",
      body: new URLSearchParams({ email: "evil@example.com" }),
    });
    expect(post.status).toBe(401);
    expect(senderUser("evil@example.com")).toBeNull();
  });
});

test("settings page renders for a logged-in user", async () => {
  expect((await get("/settings")).status).toBe(200);
});
