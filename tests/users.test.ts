import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { createInboxItem } from "../src/db/inbox.ts";
import { createList } from "../src/db/lists.ts";
import { createTask } from "../src/db/tasks.ts";
import { allUsers, syncUsers, userByEmail } from "../src/db/users.ts";
import {
  getText,
  getTextAs,
  OWNER,
  PARTNER,
  postForm,
  postFormAs,
  request,
  requestAs,
  resetDb,
} from "./helpers.ts";

beforeEach(() => {
  resetDb();
});

// Runs `fn` with a different login allowlist, then puts the original back.
async function withAllowlist(emails: string, fn: () => Promise<void>) {
  const saved = process.env.PIPEIN_ALLOWED_EMAILS;
  process.env.PIPEIN_ALLOWED_EMAILS = emails;
  try {
    await fn();
  } finally {
    process.env.PIPEIN_ALLOWED_EMAILS = saved;
  }
}

describe("users come from the login allowlist", () => {
  test("a user row is created on the first logged-in request", async () => {
    expect(userByEmail(OWNER)).toBeNull();
    expect((await request("/inbox")).status).toBe(200);
    const owner = userByEmail(OWNER);
    expect(owner).not.toBeNull();
    expect(owner!.email).toBe(OWNER);
  });

  test("the default name is the part of the email before the @", async () => {
    await request("/inbox");
    expect(userByEmail(OWNER)!.name).toBe("owner");
  });

  test("everyone on the allowlist gets a row, even if they never logged in", async () => {
    await request("/inbox");
    expect(userByEmail(PARTNER)!.name).toBe("partner");
    expect(allUsers().map((u) => u.email).sort()).toEqual(
      [OWNER, PARTNER].sort(),
    );
  });

  test("someone added to the allowlist gets a row without a restart", async () => {
    await withAllowlist(`${OWNER},Newcomer@Example.com`, async () => {
      await request("/inbox");
      expect(userByEmail("newcomer@example.com")!.name).toBe("newcomer");
    });
  });

  test("syncing stores emails lowercased and doesn't duplicate", () => {
    syncUsers(["Kid@Example.com"]);
    syncUsers(["kid@example.com", "KID@example.com"]);
    expect(allUsers().map((u) => u.email)).toEqual(["kid@example.com"]);
  });

  test("syncing never overwrites a name someone chose", async () => {
    await postForm("/settings/name", { name: "Matt" });
    syncUsers([OWNER, PARTNER]);
    await request("/inbox");
    expect(userByEmail(OWNER)!.name).toBe("Matt");
  });

  test("someone taken off the allowlist keeps their row but can't log in", async () => {
    await requestAs(PARTNER, "/inbox");
    await postFormAs(PARTNER, "/settings/name", { name: "Sam" });

    await withAllowlist(OWNER, async () => {
      const res = await requestAs(PARTNER, "/inbox");
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toContain("/login");

      // The owner's requests sync the allowlist; that must not delete anyone.
      expect((await request("/inbox")).status).toBe(200);
      const partner = userByEmail(PARTNER);
      expect(partner).not.toBeNull();
      expect(partner!.name).toBe("Sam");
    });
  });
});

describe("renaming yourself on /settings", () => {
  test("the settings page shows your name and login address", async () => {
    const html = await getText("/settings");
    expect(html).toContain("your name");
    expect(html).toContain('value="owner"');
    expect(html).toContain(OWNER);
  });

  test("a new name is trimmed, saved, and shown", async () => {
    const res = await postForm("/settings/name", { name: "  Matt  " });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    expect(userByEmail(OWNER)!.name).toBe("Matt");
    expect(await getText("/settings")).toContain('value="Matt"');
  });

  test("an empty name is rejected with a message", async () => {
    await request("/inbox");
    const res = await postForm("/settings/name", { name: "   " });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("be empty");
    expect(userByEmail(OWNER)!.name).toBe("owner");
  });

  test("a name over 40 characters is rejected; 40 is fine", async () => {
    await request("/inbox");
    const tooLong = await postForm("/settings/name", { name: "x".repeat(41) });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.text()).toContain("at most 40 characters");
    expect(userByEmail(OWNER)!.name).toBe("owner");

    const ok = await postForm("/settings/name", { name: "y".repeat(40) });
    expect(ok.status).toBe(303);
    expect(userByEmail(OWNER)!.name).toBe("y".repeat(40));
  });

  test("you can only rename yourself", async () => {
    await request("/inbox");
    const owner = userByEmail(OWNER)!;
    // Fields naming someone else are ignored: the form has no target.
    const res = await postFormAs(PARTNER, "/settings/name", {
      name: "Sam",
      id: String(owner.id),
      email: OWNER,
    });
    expect(res.status).toBe(303);
    expect(userByEmail(PARTNER)!.name).toBe("Sam");
    expect(userByEmail(OWNER)!.name).toBe("owner");
  });

  test("needs login", async () => {
    const res = await app.request("/settings/name", {
      method: "POST",
      body: new URLSearchParams({ name: "Mallory" }),
    });
    expect(res.status).toBe(401);
    expect(allUsers().map((u) => u.name)).not.toContain("Mallory");
  });
});

describe("signed in as, in the sidenav", () => {
  test("shows the logged-in user's name next to log out", async () => {
    const html = await getText("/inbox");
    expect(html).toMatch(
      /signed in as <span class="user-name">owner<\/span>[\s\S]*log out/,
    );
  });

  test("shows the partner's name when the partner is logged in", async () => {
    await postFormAs(PARTNER, "/settings/name", { name: "Sam" });
    const html = await getTextAs(PARTNER, "/inbox");
    expect(html).toContain('signed in as <span class="user-name">Sam</span>');
    expect(html).not.toContain('<span class="user-name">owner</span>');
  });

  test("follows a rename", async () => {
    await postForm("/settings/name", { name: "Matt" });
    expect(await getText("/due")).toContain(
      'signed in as <span class="user-name">Matt</span>',
    );
  });

  test("the name is escaped", async () => {
    await postForm("/settings/name", { name: "<b>bold</b>" });
    const html = await getText("/inbox");
    expect(html).not.toContain("<b>bold</b>");
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;");
  });

  test("is on every page that has the sidenav", async () => {
    const list = createList("Groceries");
    const task = createTask(list.id, "milk");
    const item = createInboxItem("text", "call the plumber");
    for (const path of [
      "/inbox",
      `/inbox/${item.id}`,
      "/due",
      "/lists",
      `/lists/${list.id}`,
      `/tasks/${task.id}/edit`,
      "/settings",
    ]) {
      const res = await request(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("signed in as");
    }
  });

  test("the login page has no user", async () => {
    const html = await (await app.request("/login")).text();
    expect(html).not.toContain("signed in as");
  });
});
