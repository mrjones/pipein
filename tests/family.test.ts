import { beforeEach, describe, expect, test } from "bun:test";
import {
  createInboxItem,
  getInboxItem,
  listInboxItems,
} from "../src/db/inbox.ts";
import { createList, getList } from "../src/db/lists.ts";
import { createTask, tasksFromInboxItem } from "../src/db/tasks.ts";
import { ensureUser } from "../src/db/users.ts";
import {
  getTextAs,
  OWNER,
  PARTNER,
  postFormAs,
  requestAs,
  resetDb,
} from "./helpers.ts";

// Family mode, slice 2: lists and inbox items are someone's or the
// family's. Each person sees their own and the family's, never another
// person's private ones (noise, not privacy: by-id URLs still open).

let ownerId: number;
let partnerId: number;

beforeEach(() => {
  resetDb();
  ownerId = ensureUser(OWNER).id;
  partnerId = ensureUser(PARTNER).id;
});

function sidenav(html: string): string {
  return html.match(/<aside class="sidenav"[\s\S]*?<\/aside>/)?.[0] ?? "";
}

// The sidenav link for `href`, e.g. "/inbox".
function navLink(html: string, href: string): string {
  return (
    sidenav(html).match(
      new RegExp(`<a href="${href}"[^>]*>[\\s\\S]*?</a>`),
    )?.[0] ?? ""
  );
}

function badgeOf(link: string): string | null {
  return link.match(/<span class="badge[^"]*">([^<]*)<\/span>/)?.[1] ?? null;
}

// Which "mine | family" radio the capture bar starts on.
function captureDefault(html: string): string | null {
  return (
    html.match(/<input type="radio" name="to" value="(\w+)" checked=""/)?.[1] ??
    null
  );
}

function listsArea(html: string): string {
  return html.slice(html.indexOf('id="lists-area"'));
}

function referer(path: string): RequestInit {
  return { headers: { Referer: `http://localhost${path}` } };
}

async function postWithReferer(
  email: string,
  path: string,
  from: string,
  fields: Record<string, string>,
): Promise<Response> {
  return requestAs(email, path, {
    method: "POST",
    ...referer(from),
    body: new URLSearchParams(fields),
  });
}

describe("lists: mine vs family in the sidenav", () => {
  beforeEach(() => {
    createList("Owner Secret", ownerId);
    createList("Partner Secret", partnerId);
    createList("Groceries", null);
  });

  test("the owner sees their lists and the family's, not the partner's", async () => {
    const nav = sidenav(await getTextAs(OWNER, "/inbox"));
    expect(nav).toContain("Owner Secret");
    expect(nav).toContain("Groceries");
    expect(nav).not.toContain("Partner Secret");
  });

  test("the partner sees their lists and the family's, not the owner's", async () => {
    const nav = sidenav(await getTextAs(PARTNER, "/inbox"));
    expect(nav).toContain("Partner Secret");
    expect(nav).toContain("Groceries");
    expect(nav).not.toContain("Owner Secret");
  });

  test("my lists come first, then family lists under a 'family' label", async () => {
    createList("Owner Later", ownerId);
    const nav = sidenav(await getTextAs(OWNER, "/due"));
    const secret = nav.indexOf("Owner Secret");
    const later = nav.indexOf("Owner Later");
    const label = nav.indexOf('<p class="nav-label">family</p>');
    const groceries = nav.indexOf("Groceries");
    expect(secret).toBeGreaterThan(-1);
    expect(later).toBeGreaterThan(secret);
    expect(label).toBeGreaterThan(later);
    expect(groceries).toBeGreaterThan(label);
  });

  test("no family label when there are no family lists", async () => {
    resetDb();
    ownerId = ensureUser(OWNER).id;
    createList("Only Mine", ownerId);
    const nav = sidenav(await getTextAs(OWNER, "/inbox"));
    expect(nav).toContain("Only Mine");
    expect(nav).not.toContain("nav-label");
  });

  test("other people's private lists stay out of every page's sidenav", async () => {
    const list = createList("Mine Too", ownerId);
    const task = createTask(list.id, "t");
    for (const path of ["/inbox", "/family", "/due", "/lists", "/settings", `/lists/${list.id}`, `/tasks/${task.id}/edit`]) {
      expect(sidenav(await getTextAs(OWNER, path))).not.toContain(
        "Partner Secret",
      );
    }
  });
});

describe("opening by URL is not restricted (noise, not privacy)", () => {
  test("the partner can open the owner's private list, though it isn't in their nav", async () => {
    const list = createList("Owner Secret", ownerId);
    createTask(list.id, "surprise party");
    const res = await requestAs(PARTNER, `/lists/${list.id}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("surprise party");
    expect(sidenav(html)).not.toContain("Owner Secret");
  });

  test("the partner can open the owner's private inbox item", async () => {
    const item = createInboxItem("text", "owner's thought", ownerId);
    const res = await requestAs(PARTNER, `/inbox/${item.id}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("owner&#39;s thought");
  });
});

describe("/lists: two groups", () => {
  test("shows my lists and family lists as separate groups, not the partner's", async () => {
    createList("Owner Secret", ownerId);
    createList("Partner Secret", partnerId);
    createList("Groceries", null);
    const area = listsArea(await getTextAs(OWNER, "/lists"));
    const mine = area.match(/<ul class="lists" data-group="mine"[\s\S]*?<\/ul>/)?.[0] ?? "";
    const family = area.match(/<ul class="lists" data-group="family"[\s\S]*?<\/ul>/)?.[0] ?? "";
    expect(mine).toContain("Owner Secret");
    expect(mine).not.toContain("Groceries");
    expect(family).toContain("Groceries");
    expect(family).not.toContain("Owner Secret");
    expect(area).not.toContain("Partner Secret");
    // Each group is its own sortable container.
    expect(mine).toContain('data-sortable="lists"');
    expect(family).toContain('data-sortable="lists"');
  });

  test("an empty group says so", async () => {
    createList("Groceries", null);
    const area = listsArea(await getTextAs(OWNER, "/lists"));
    expect(area).toContain("No lists of your own.");
    expect(area).toContain("Groceries");
  });

  test("the create form has a family option", async () => {
    const html = await getTextAs(OWNER, "/lists");
    expect(html).toMatch(/<input type="checkbox" name="family" value="1"/);
  });

  test("creating a list makes it the creator's by default", async () => {
    const res = await postFormAs(PARTNER, "/lists", { name: "Partner List" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/data-group="mine"[\s\S]*Partner List/);
    const list = getList(1)!;
    expect(list.user_id).toBe(partnerId);
    // Not in the owner's nav.
    expect(sidenav(await getTextAs(OWNER, "/inbox"))).not.toContain(
      "Partner List",
    );
  });

  test("family=1 creates a family list everyone sees", async () => {
    await postFormAs(PARTNER, "/lists", { name: "Chores", family: "1" });
    expect(getList(1)!.user_id).toBeNull();
    expect(sidenav(await getTextAs(OWNER, "/inbox"))).toContain("Chores");
    expect(sidenav(await getTextAs(PARTNER, "/inbox"))).toContain("Chores");
  });

  test("each list has a control to switch it between mine and family", async () => {
    const mine = createList("Owner List", ownerId);
    const fam = createList("Groceries", null);
    const area = listsArea(await getTextAs(OWNER, "/lists"));
    expect(area).toContain(`hx-post="/lists/${mine.id}/move"`);
    expect(area).toContain(`hx-post="/lists/${fam.id}/move"`);
    expect(area).toContain("make family");
    expect(area).toContain("make mine");
  });

  test("switching a list to family moves it to the family group for everyone", async () => {
    const list = createList("Owner List", ownerId);
    const res = await postFormAs(OWNER, `/lists/${list.id}/move`, {
      to: "family",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/data-group="family"[\s\S]*Owner List/);
    expect(getList(list.id)!.user_id).toBeNull();
    expect(sidenav(await getTextAs(PARTNER, "/inbox"))).toContain("Owner List");
  });

  test("switching a family list to mine makes it the current user's", async () => {
    const list = createList("Groceries", null);
    await postFormAs(PARTNER, `/lists/${list.id}/move`, { to: "mine" });
    expect(getList(list.id)!.user_id).toBe(partnerId);
    expect(sidenav(await getTextAs(OWNER, "/inbox"))).not.toContain(
      "Groceries",
    );
    expect(sidenav(await getTextAs(PARTNER, "/inbox"))).toContain("Groceries");
  });

  test("a switched list goes to the end of its new group", async () => {
    createList("Fam A", null);
    const moving = createList("Moving", ownerId);
    createList("Fam B", null);
    await postFormAs(OWNER, `/lists/${moving.id}/move`, { to: "family" });
    const nav = sidenav(await getTextAs(OWNER, "/inbox"));
    expect(nav.indexOf("Fam A")).toBeLessThan(nav.indexOf("Fam B"));
    expect(nav.indexOf("Fam B")).toBeLessThan(nav.indexOf("Moving"));
  });

  test("move rejects a bad target and an unknown list", async () => {
    const list = createList("L", ownerId);
    expect(
      (await postFormAs(OWNER, `/lists/${list.id}/move`, { to: "partner" }))
        .status,
    ).toBe(400);
    expect(getList(list.id)!.user_id).toBe(ownerId);
    expect(
      (await postFormAs(OWNER, "/lists/9999/move", { to: "family" })).status,
    ).toBe(404);
  });

  test("reordering one group leaves the other group's order alone", async () => {
    createList("Mine 1", ownerId);
    const f1 = createList("Fam 1", null);
    createList("Mine 2", ownerId);
    const f2 = createList("Fam 2", null);
    const res = await requestAs(OWNER, "/lists/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `id=${f2.id}&id=${f1.id}`,
    });
    expect(res.status).toBe(204);
    const nav = sidenav(await getTextAs(OWNER, "/inbox"));
    expect(nav.indexOf("Mine 1")).toBeLessThan(nav.indexOf("Mine 2"));
    expect(nav.indexOf("Mine 2")).toBeLessThan(nav.indexOf("Fam 2"));
    expect(nav.indexOf("Fam 2")).toBeLessThan(nav.indexOf("Fam 1"));
  });
});

describe("inbox: only my private items", () => {
  beforeEach(() => {
    createInboxItem("text", "owner thought", ownerId);
    createInboxItem("text", "partner thought", partnerId);
    createInboxItem("text", "family thought", null);
  });

  test("/inbox shows the owner only their own items", async () => {
    const html = await getTextAs(OWNER, "/inbox");
    expect(html).toContain("owner thought");
    expect(html).not.toContain("partner thought");
    expect(html).not.toContain("family thought");
    expect(html).toContain("unprocessed (1)");
  });

  test("/inbox shows the partner only their own items", async () => {
    const html = await getTextAs(PARTNER, "/inbox");
    expect(html).toContain("partner thought");
    expect(html).not.toContain("owner thought");
    expect(html).not.toContain("family thought");
  });

  test("the inbox badge counts only my unprocessed items", async () => {
    createInboxItem("text", "another of mine", ownerId);
    expect(badgeOf(navLink(await getTextAs(OWNER, "/due"), "/inbox"))).toBe(
      "2",
    );
    expect(badgeOf(navLink(await getTextAs(PARTNER, "/due"), "/inbox"))).toBe(
      "1",
    );
  });

  test("the family badge counts unprocessed family items, for everyone", async () => {
    createInboxItem("text", "second family thing", null);
    const done = createInboxItem("text", "already handled", null);
    await postFormAs(OWNER, `/inbox/${done.id}/process`);
    for (const who of [OWNER, PARTNER]) {
      const html = await getTextAs(who, "/lists");
      expect(badgeOf(navLink(html, "/family"))).toBe("2");
      expect(navLink(html, "/family")).toContain("badge active");
    }
  });

  test("the mobile topbar links to /family with its badge", async () => {
    const html = await getTextAs(OWNER, "/inbox");
    const topbar = html.match(/<nav class="topbar">[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(topbar).toContain('href="/inbox"');
    expect(topbar).toMatch(/href="\/family"[^>]*>family <span class="badge active">1<\/span>/);
  });
});

describe("capture: mine | family", () => {
  test("the capture bar has the toggle as plain radios", async () => {
    const html = await getTextAs(OWNER, "/inbox");
    const bar = html.match(/<form class="capture global"[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(bar).toContain('<input type="radio" name="to" value="mine"');
    expect(bar).toContain('<input type="radio" name="to" value="family"');
    // Enter still submits the whole form, toggle included.
    expect(bar).toContain("this.form.requestSubmit()");
  });

  test("defaults to mine on ordinary pages and private list pages", async () => {
    const mine = createList("Mine", ownerId);
    for (const path of ["/inbox", "/due", "/lists", "/settings", `/lists/${mine.id}`]) {
      expect(captureDefault(await getTextAs(OWNER, path))).toBe("mine");
    }
  });

  test("defaults to family on /family and on family list pages", async () => {
    const fam = createList("Groceries", null);
    expect(captureDefault(await getTextAs(OWNER, "/family"))).toBe("family");
    expect(captureDefault(await getTextAs(PARTNER, `/lists/${fam.id}`))).toBe(
      "family",
    );
  });

  test("to=family puts the item in the family inbox", async () => {
    const res = await postFormAs(PARTNER, "/inbox", {
      raw_content: "buy milk",
      to: "family",
    });
    expect(res.status).toBe(303);
    const [item] = listInboxItems("unprocessed");
    expect(item!.user_id).toBeNull();
    expect(await getTextAs(OWNER, "/family")).toContain("buy milk");
    expect(await getTextAs(PARTNER, "/inbox")).not.toContain("buy milk");
  });

  test("to=mine (or no toggle at all) puts it in the capturer's inbox", async () => {
    await postFormAs(PARTNER, "/inbox", { raw_content: "a", to: "mine" });
    await postFormAs(PARTNER, "/inbox", { raw_content: "b" });
    expect(listInboxItems("unprocessed").map((i) => i.user_id)).toEqual([
      partnerId,
      partnerId,
    ]);
  });

  test("an unknown target is rejected", async () => {
    const res = await postFormAs(OWNER, "/inbox", {
      raw_content: "x",
      to: "neighbors",
    });
    expect(res.status).toBe(400);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("still redirects back to the page that captured", async () => {
    const fam = createList("Groceries", null);
    const res = await postWithReferer(OWNER, "/inbox", `/lists/${fam.id}`, {
      raw_content: "eggs",
      to: "family",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/lists/${fam.id}`);
  });
});

describe("moving an inbox item between mine and family", () => {
  test("rows on /inbox offer 'move to family'; rows on /family offer 'move to mine'", async () => {
    const mine = createInboxItem("text", "mine", ownerId);
    const fam = createInboxItem("text", "fam", null);
    const inbox = await getTextAs(OWNER, "/inbox");
    expect(inbox).toContain(`action="/inbox/${mine.id}/move"`);
    expect(inbox).toContain("move to family");
    const family = await getTextAs(OWNER, "/family");
    expect(family).toContain(`action="/inbox/${fam.id}/move"`);
    expect(family).toContain("move to mine");
  });

  test("the process page has the button too", async () => {
    const mine = createInboxItem("text", "mine", ownerId);
    const fam = createInboxItem("text", "fam", null);
    expect(await getTextAs(OWNER, `/inbox/${mine.id}`)).toContain(
      "move to family",
    );
    expect(await getTextAs(OWNER, `/inbox/${fam.id}`)).toContain(
      "move to mine",
    );
  });

  test("move to family: leaves my inbox, shows up on /family", async () => {
    const item = createInboxItem("text", "plan the trip", ownerId);
    const res = await postWithReferer(
      OWNER,
      `/inbox/${item.id}/move`,
      "/inbox",
      { to: "family" },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
    expect(getInboxItem(item.id)!.user_id).toBeNull();
    expect(await getTextAs(OWNER, "/inbox")).not.toContain("plan the trip");
    expect(await getTextAs(PARTNER, "/family")).toContain("plan the trip");
  });

  test("move to mine: the family item becomes the mover's", async () => {
    const item = createInboxItem("text", "fix the gate", null);
    const res = await postFormAs(PARTNER, `/inbox/${item.id}/move`, {
      to: "mine",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
    expect(getInboxItem(item.id)!.user_id).toBe(partnerId);
    expect(await getTextAs(PARTNER, "/inbox")).toContain("fix the gate");
    expect(await getTextAs(OWNER, "/inbox")).not.toContain("fix the gate");
    expect(await getTextAs(OWNER, "/family")).not.toContain("fix the gate");
  });

  test("rejects a bad target and an unknown item", async () => {
    const item = createInboxItem("text", "x", ownerId);
    expect(
      (await postFormAs(OWNER, `/inbox/${item.id}/move`, { to: "" })).status,
    ).toBe(400);
    expect(getInboxItem(item.id)!.user_id).toBe(ownerId);
    expect(
      (await postFormAs(OWNER, "/inbox/9999/move", { to: "family" })).status,
    ).toBe(404);
  });
});

describe("/family", () => {
  test("is linked from the sidenav and highlighted when open", async () => {
    const html = await getTextAs(OWNER, "/family");
    expect(navLink(html, "/family")).toContain('class="nav-item active"');
  });

  test("shows unprocessed family items only", async () => {
    createInboxItem("text", "family thing", null);
    createInboxItem("text", "owner thing", ownerId);
    const done = createInboxItem("text", "old family thing", null);
    await postFormAs(OWNER, `/inbox/${done.id}/process`);
    const html = await getTextAs(PARTNER, "/family");
    expect(html).toContain("family inbox (1)");
    expect(html).toContain("family thing");
    expect(html).not.toContain("owner thing");
    expect(html).not.toContain("old family thing");
  });

  test("says when the family inbox is empty", async () => {
    createList("Groceries", null);
    const html = await getTextAs(OWNER, "/family");
    expect(html).toContain("Family inbox is empty.");
    expect(html).not.toContain("No family lists yet");
  });

  test("quick-accept offers family lists only", async () => {
    const mine = createList("Owner Private", ownerId);
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    const html = await getTextAs(OWNER, "/family");
    const form = html.match(
      new RegExp(`<form[^>]*action="/inbox/${item.id}/accept"[\\s\\S]*?</form>`),
    )?.[0] ?? "";
    expect(form).toContain(`value="${fam.id}"`);
    expect(form).not.toContain(`value="${mine.id}"`);
    expect(form).not.toContain("Owner Private");
    expect(html).toContain(`action="/inbox/${item.id}/process"`);
  });

  test("with no family lists, says so and links to /lists", async () => {
    createList("Owner Private", ownerId);
    createInboxItem("text", "milk", null);
    const html = await getTextAs(OWNER, "/family");
    expect(html).toMatch(/No family lists yet\. <a href="\/lists">/);
    expect(html).not.toContain("/accept");
  });

  test("quick-accepting a family item lands back on /family", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/accept`, {
      list_id: String(fam.id),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
    expect(tasksFromInboxItem(item.id)[0]!.list_id).toBe(fam.id);
    expect(getInboxItem(item.id)!.status).toBe("processed");
  });

  test("a family item can't be accepted onto a private list", async () => {
    const mine = createList("Owner Private", ownerId);
    const item = createInboxItem("text", "milk", null);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/accept`, {
      list_id: String(mine.id),
    });
    expect(res.status).toBe(400);
    expect(tasksFromInboxItem(item.id)).toHaveLength(0);
    expect(getInboxItem(item.id)!.status).toBe("unprocessed");

    const res2 = await postFormAs(OWNER, `/inbox/${item.id}/tasks`, {
      title: "milk",
      list_id: String(mine.id),
      due_date: "",
    });
    expect(res2.status).toBe(400);
    expect(tasksFromInboxItem(item.id)).toHaveLength(0);
  });

  test("discarding a family item lands back on /family", async () => {
    const item = createInboxItem("text", "junk", null);
    const res = await postFormAs(PARTNER, `/inbox/${item.id}/process`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
  });

  test("finishing a family item on the process page lands back on /family", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/tasks?finish=1`, {
      title: "milk",
      list_id: String(fam.id),
      due_date: "",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
  });

  test("private items still land back on /inbox", async () => {
    const fam = createList("Groceries", null);
    const a = createInboxItem("text", "a", ownerId);
    const b = createInboxItem("text", "b", ownerId);
    expect(
      (await postFormAs(OWNER, `/inbox/${a.id}/process`)).headers.get(
        "location",
      ),
    ).toBe("/inbox");
    expect(
      (
        await postFormAs(OWNER, `/inbox/${b.id}/tasks?finish=1`, {
          title: "b",
          list_id: String(fam.id),
          due_date: "",
        })
      ).headers.get("location"),
    ).toBe("/inbox");
  });
});

describe("process page: which lists an item can be filed to", () => {
  function listSelect(html: string): string {
    return html.match(/<select name="list_id" required[^>]*>[\s\S]*?<\/select>/)?.[0] ?? "";
  }

  test("a private item: my lists and family lists, grouped; never the partner's", async () => {
    createList("Owner Private", ownerId);
    createList("Partner Private", partnerId);
    createList("Groceries", null);
    const item = createInboxItem("text", "x", ownerId);
    const select = listSelect(await getTextAs(OWNER, `/inbox/${item.id}`));
    expect(select).toMatch(
      /<optgroup label="mine">[\s\S]*Owner Private[\s\S]*<\/optgroup><optgroup label="family">[\s\S]*Groceries/,
    );
    expect(select).not.toContain("Partner Private");
  });

  test("a family item: family lists only", async () => {
    createList("Owner Private", ownerId);
    createList("Groceries", null);
    createList("Chores", null);
    const item = createInboxItem("text", "x", null);
    const html = await getTextAs(OWNER, `/inbox/${item.id}`);
    const select = listSelect(html);
    expect(select).toContain("Groceries");
    expect(select).toContain("Chores");
    expect(select).not.toContain("Owner Private");
    expect(select).not.toContain("optgroup");
    // It belongs to the family page, not the inbox.
    expect(html).toContain('<a href="/family">← family</a>');
    expect(navLink(html, "/family")).toContain("nav-item active");
  });

  test("a family item with no family lists asks for one", async () => {
    createList("Owner Private", ownerId);
    const item = createInboxItem("text", "x", null);
    const html = await getTextAs(OWNER, `/inbox/${item.id}`);
    expect(html).toContain('Create a <a href="/lists">family list</a>');
    expect(listSelect(html)).toBe("");
    expect(html).toContain("discard (no task)");
  });

  test("the inbox quick-accept offers my lists and family lists, not the partner's", async () => {
    const mine = createList("Owner Private", ownerId);
    const theirs = createList("Partner Private", partnerId);
    const fam = createList("Groceries", null);
    createInboxItem("text", "x", ownerId);
    const html = await getTextAs(OWNER, "/inbox");
    const form = html.match(/<form[^>]*class="accept-form"[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(form).toContain(`value="${mine.id}"`);
    expect(form).toContain(`value="${fam.id}"`);
    expect(form).not.toContain(`value="${theirs.id}"`);
  });

  test("tasks already made from an item name their list even if I can't see it", async () => {
    const theirs = createList("Partner Private", partnerId);
    const item = createInboxItem("text", "x", partnerId);
    createTask(theirs.id, "made by partner", { originInboxId: item.id });
    const html = await getTextAs(OWNER, `/inbox/${item.id}`);
    expect(html).toContain("→ Partner Private");
  });
});

describe("/due and the due badge: my lists and family lists", () => {
  test("lists due tasks on my lists and family lists, not the partner's", async () => {
    const mine = createList("Owner Private", ownerId);
    const theirs = createList("Partner Private", partnerId);
    const fam = createList("Groceries", null);
    createTask(mine.id, "my due thing", { dueDate: "2099-01-01" });
    createTask(theirs.id, "their due thing", { dueDate: "2099-01-01" });
    createTask(fam.id, "family due thing", { dueDate: "2099-01-01" });
    const html = await getTextAs(OWNER, "/due");
    expect(html).toContain("my due thing");
    expect(html).toContain("family due thing");
    expect(html).not.toContain("their due thing");
    const partnerHtml = await getTextAs(PARTNER, "/due");
    expect(partnerHtml).toContain("their due thing");
    expect(partnerHtml).not.toContain("my due thing");
  });

  test("the badge ignores the partner's private tasks", async () => {
    const theirs = createList("Partner Private", partnerId);
    createTask(theirs.id, "their overdue thing", { dueDate: "2000-01-01" });
    expect(navLink(await getTextAs(OWNER, "/inbox"), "/due")).not.toContain(
      "badge",
    );
    expect(navLink(await getTextAs(PARTNER, "/inbox"), "/due")).toContain(
      "badge overdue",
    );
  });

  test("the badge counts family tasks", async () => {
    const fam = createList("Groceries", null);
    createTask(fam.id, "family overdue", { dueDate: "2000-01-01" });
    expect(navLink(await getTextAs(OWNER, "/inbox"), "/due")).toContain(
      "badge overdue",
    );
  });
});
