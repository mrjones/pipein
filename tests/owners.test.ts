import { beforeEach, describe, expect, test } from "bun:test";
import { createInboxItem, getInboxItem } from "../src/db/inbox.ts";
import { createList } from "../src/db/lists.ts";
import {
  createTask,
  getTask,
  setTaskOwner,
  tasksFromInboxItem,
  updateTask,
} from "../src/db/tasks.ts";
import { ensureUser, renameUser } from "../src/db/users.ts";
import {
  getTextAs,
  OWNER,
  PARTNER,
  postFormAs,
  requestAs,
  resetDb,
} from "./helpers.ts";

// Family mode, slice 3: a task on a family list can have an owner (one
// person or nobody). /family shows who has what, /me shows what's mine,
// and /due narrows to the same set.

let ownerId: number;
let partnerId: number;

beforeEach(() => {
  resetDb();
  ownerId = ensureUser(OWNER).id;
  partnerId = ensureUser(PARTNER).id;
  renameUser(ownerId, "Matt");
  renameUser(partnerId, "Sam");
});

const TODAY = new Date().toISOString().slice(0, 10);
const FUTURE = "2099-01-01";
const PAST = "2000-01-01";

function sidenav(html: string): string {
  return html.match(/<aside class="sidenav"[\s\S]*?<\/aside>/)?.[0] ?? "";
}

function navLink(html: string, href: string): string {
  return (
    sidenav(html).match(
      new RegExp(`<a href="${href}"[^>]*>[\\s\\S]*?</a>`),
    )?.[0] ?? ""
  );
}

function topbarLink(html: string, href: string): string {
  const topbar = html.match(/<nav class="topbar">[\s\S]*?<\/nav>/)?.[0] ?? "";
  return (
    topbar.match(new RegExp(`<a href="${href}"[^>]*>[\\s\\S]*?</a>`))?.[0] ??
    ""
  );
}

function badgeOf(link: string): string | null {
  return link.match(/<span class="badge[^"]*">([^<]*)<\/span>/)?.[1] ?? null;
}

function main(html: string): string {
  return html.match(/<main>[\s\S]*<\/main>/)?.[0] ?? "";
}

function section(html: string, cls: string): string {
  return (
    html.match(new RegExp(`<section class="${cls}">[\\s\\S]*?</section>`))?.[0] ??
    ""
  );
}

// The <li> for a task, on any page.
function row(html: string, taskId: number): string {
  return (
    html.match(
      new RegExp(
        `<li class="task[^"]*" data-id="${taskId}"[^>]*>[\\s\\S]*?</li>`,
      ),
    )?.[0] ?? ""
  );
}

function ownerSelect(html: string): string {
  return html.match(/<select name="owner_id">[\s\S]*?<\/select>/)?.[0] ?? "";
}

async function postWithReferer(
  email: string,
  path: string,
  from: string,
  fields: Record<string, string>,
): Promise<Response> {
  return requestAs(email, path, {
    method: "POST",
    headers: { Referer: `http://localhost${from}` },
    body: new URLSearchParams(fields),
  });
}

describe("process page: owner dropdown", () => {
  test("shown when a family list is a target: nobody plus each person by name", async () => {
    createList("Owner Private", ownerId);
    createList("Groceries", null);
    const item = createInboxItem("text", "milk", ownerId);
    const select = ownerSelect(await getTextAs(OWNER, `/inbox/${item.id}`));
    expect(select).toContain('<option value="" selected="">nobody</option>');
    expect(select).toContain(`<option value="${ownerId}">Matt</option>`);
    expect(select).toContain(`<option value="${partnerId}">Sam</option>`);
  });

  test("shown for a family item too", async () => {
    createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    expect(ownerSelect(await getTextAs(PARTNER, `/inbox/${item.id}`))).toContain(
      "nobody",
    );
  });

  test("not shown when only private lists are targets", async () => {
    createList("Owner Private", ownerId);
    const item = createInboxItem("text", "milk", ownerId);
    const html = await getTextAs(OWNER, `/inbox/${item.id}`);
    expect(html).toContain('name="list_id"');
    expect(ownerSelect(html)).toBe("");
  });

  test("filing onto a family list keeps the owner", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/tasks`, {
      title: "milk",
      list_id: String(fam.id),
      due_date: "",
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(tasksFromInboxItem(item.id)[0]!.owner_id).toBe(partnerId);
  });

  test("filing onto a private list ignores the owner", async () => {
    const mine = createList("Owner Private", ownerId);
    createList("Groceries", null);
    const item = createInboxItem("text", "milk", ownerId);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/tasks?finish=1`, {
      title: "milk",
      list_id: String(mine.id),
      due_date: "",
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    const task = tasksFromInboxItem(item.id)[0]!;
    expect(task.list_id).toBe(mine.id);
    expect(task.owner_id).toBeNull();
  });

  test("nobody, or no field at all, makes an unowned task", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    await postFormAs(OWNER, `/inbox/${item.id}/tasks`, {
      title: "a",
      list_id: String(fam.id),
      owner_id: "",
    });
    await postFormAs(OWNER, `/inbox/${item.id}/tasks`, {
      title: "b",
      list_id: String(fam.id),
    });
    expect(tasksFromInboxItem(item.id).map((t) => t.owner_id)).toEqual([
      null,
      null,
    ]);
  });

  test("an owner that isn't a user is a 400 and makes no task", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    for (const bad of ["999", "abc", "-1", "1.5"]) {
      const res = await postFormAs(OWNER, `/inbox/${item.id}/tasks?finish=1`, {
        title: "milk",
        list_id: String(fam.id),
        owner_id: bad,
      });
      expect(res.status).toBe(400);
    }
    expect(tasksFromInboxItem(item.id)).toHaveLength(0);
    expect(getInboxItem(item.id)!.status).toBe("unprocessed");
  });

  test("quick-accept still makes an unowned task", async () => {
    const fam = createList("Groceries", null);
    const item = createInboxItem("text", "milk", null);
    const res = await postFormAs(PARTNER, `/inbox/${item.id}/accept`, {
      list_id: String(fam.id),
    });
    expect(res.status).toBe(303);
    expect(tasksFromInboxItem(item.id)[0]!.owner_id).toBeNull();
    expect(await getTextAs(PARTNER, "/family")).not.toContain(
      '<select name="owner_id">',
    );
  });
});

describe("task edit page: owner field", () => {
  test("a family task's edit page has the field, with its owner selected", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { ownerId: partnerId });
    const select = ownerSelect(await getTextAs(OWNER, `/tasks/${task.id}/edit`));
    expect(select).toContain('<option value="">nobody</option>');
    expect(select).toContain(
      `<option value="${partnerId}" selected="">Sam</option>`,
    );
    expect(select).toContain(`<option value="${ownerId}">Matt</option>`);
  });

  test("a private task's edit page has no owner field", async () => {
    const mine = createList("Owner Private", ownerId);
    const task = createTask(mine.id, "milk");
    expect(ownerSelect(await getTextAs(OWNER, `/tasks/${task.id}/edit`))).toBe(
      "",
    );
  });

  test("saving sets and clears the owner", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk");
    const res = await postFormAs(OWNER, `/tasks/${task.id}`, {
      title: "milk",
      owner_id: String(ownerId),
    });
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.owner_id).toBe(ownerId);

    await postFormAs(OWNER, `/tasks/${task.id}`, {
      title: "milk",
      owner_id: "",
    });
    expect(getTask(task.id)!.owner_id).toBeNull();
  });

  test("a form without the field leaves the owner alone", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { ownerId: partnerId });
    await postFormAs(OWNER, `/tasks/${task.id}`, { title: "oat milk" });
    expect(getTask(task.id)!.title).toBe("oat milk");
    expect(getTask(task.id)!.owner_id).toBe(partnerId);
  });

  test("a bad owner is a 400 and saves nothing", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { ownerId: partnerId });
    const res = await postFormAs(OWNER, `/tasks/${task.id}`, {
      title: "changed",
      owner_id: "999",
    });
    expect(res.status).toBe(400);
    expect(getTask(task.id)!.title).toBe("milk");
    expect(getTask(task.id)!.owner_id).toBe(partnerId);
  });

  test("an owner posted for a private task is ignored", async () => {
    const mine = createList("Owner Private", ownerId);
    const task = createTask(mine.id, "milk");
    const res = await postFormAs(OWNER, `/tasks/${task.id}`, {
      title: "milk",
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.owner_id).toBeNull();
  });
});

describe("POST /tasks/:id/owner: give, take, release", () => {
  test("gives a family task to someone and lands back on the page", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk");
    const res = await postWithReferer(OWNER, `/tasks/${task.id}/owner`, "/family", {
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
    expect(getTask(task.id)!.owner_id).toBe(partnerId);
  });

  test("anyone can take or reassign; empty releases it to nobody", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { ownerId: ownerId });
    await postFormAs(PARTNER, `/tasks/${task.id}/owner`, {
      owner_id: String(partnerId),
    });
    expect(getTask(task.id)!.owner_id).toBe(partnerId);
    const res = await postFormAs(PARTNER, `/tasks/${task.id}/owner`, {
      owner_id: "",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/family");
    expect(getTask(task.id)!.owner_id).toBeNull();
  });

  test("rejects owners that aren't users, a missing field, and unknown tasks", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { ownerId: ownerId });
    for (const bad of ["999", "abc", "-1", "0", " 2x"]) {
      const res = await postFormAs(OWNER, `/tasks/${task.id}/owner`, {
        owner_id: bad,
      });
      expect(res.status).toBe(400);
    }
    expect((await postFormAs(OWNER, `/tasks/${task.id}/owner`, {})).status).toBe(
      400,
    );
    expect(getTask(task.id)!.owner_id).toBe(ownerId);
    expect(
      (await postFormAs(OWNER, "/tasks/999/owner", { owner_id: "" })).status,
    ).toBe(404);
    expect(
      (await postFormAs(OWNER, "/tasks/abc/owner", { owner_id: "" })).status,
    ).toBe(400);
  });

  test("on a private list the owner is ignored", async () => {
    const mine = createList("Owner Private", ownerId);
    const task = createTask(mine.id, "milk");
    const res = await postFormAs(OWNER, `/tasks/${task.id}/owner`, {
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.owner_id).toBeNull();
  });
});

describe("private list means no owner", () => {
  test("a task created on a private list never gets one", () => {
    const mine = createList("Owner Private", ownerId);
    expect(createTask(mine.id, "milk", { ownerId: partnerId }).owner_id).toBeNull();
    const fam = createList("Groceries", null);
    expect(createTask(fam.id, "eggs", { ownerId: partnerId }).owner_id).toBe(
      partnerId,
    );
  });

  test("switching a family list to mine clears its tasks' owners", async () => {
    const fam = createList("Groceries", null);
    const a = createTask(fam.id, "a", { ownerId: partnerId });
    const b = createTask(fam.id, "b", { ownerId: ownerId });
    const other = createList("Chores", null);
    const c = createTask(other.id, "c", { ownerId: partnerId });
    const res = await postFormAs(OWNER, `/lists/${fam.id}/move`, { to: "mine" });
    expect(res.status).toBe(200);
    expect(getTask(a.id)!.owner_id).toBeNull();
    expect(getTask(b.id)!.owner_id).toBeNull();
    // Other family lists are untouched.
    expect(getTask(c.id)!.owner_id).toBe(partnerId);
  });

  test("switching it back to family leaves its tasks unowned", async () => {
    const list = createList("Groceries", ownerId);
    const task = createTask(list.id, "milk");
    await postFormAs(OWNER, `/lists/${list.id}/move`, { to: "family" });
    expect(getTask(task.id)!.owner_id).toBeNull();
    expect(section(await getTextAs(PARTNER, "/family"), "family-unowned")).toContain(
      "milk",
    );
  });

  test("setting an owner on a task on a private list doesn't stick", () => {
    const mine = createList("Owner Private", ownerId);
    const task = createTask(mine.id, "milk");
    setTaskOwner(task.id, partnerId);
    expect(getTask(task.id)!.owner_id).toBeNull();
  });
});

describe("list pages show owners on family lists only", () => {
  test("a family list page shows each task's owner or 'no owner'", async () => {
    const fam = createList("Groceries", null);
    const owned = createTask(fam.id, "milk", { ownerId: partnerId });
    const unowned = createTask(fam.id, "eggs");
    const html = await getTextAs(OWNER, `/lists/${fam.id}`);
    expect(row(html, owned.id)).toContain('<span class="owner">Sam</span>');
    expect(row(html, unowned.id)).toContain(
      '<span class="owner none">no owner</span>',
    );
  });

  test("the HTMX fragment after ticking a task off keeps the owners", async () => {
    const fam = createList("Groceries", null);
    const owned = createTask(fam.id, "milk", { ownerId: partnerId });
    const other = createTask(fam.id, "eggs");
    const res = await requestAs(OWNER, `/tasks/${other.id}/toggle`, {
      method: "POST",
      headers: { "HX-Request": "true", "HX-Target": "tasks-area" },
    });
    const html = await res.text();
    expect(row(html, owned.id)).toContain('<span class="owner">Sam</span>');
  });

  test("a private list page shows no owners", async () => {
    const mine = createList("Owner Private", ownerId);
    createTask(mine.id, "milk");
    const html = await getTextAs(OWNER, `/lists/${mine.id}`);
    expect(html).toContain("milk");
    expect(main(html)).not.toContain('class="owner');
  });
});

describe("/family: no owner, and per person", () => {
  test("unowned active family tasks, each with a give button per person", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { dueDate: FUTURE });
    const html = await getTextAs(OWNER, "/family");
    const unowned = section(html, "family-unowned");
    expect(unowned).toContain("no owner (1)");
    const r = row(unowned, task.id);
    expect(r).toContain(`href="/tasks/${task.id}/edit"`);
    expect(r).toContain(`href="/lists/${fam.id}">Groceries</a>`);
    expect(r).toContain(`<span class="due">${FUTURE}</span>`);
    expect(r).toContain(`action="/tasks/${task.id}/owner"`);
    expect(r).toContain(`value="${ownerId}"`);
    expect(r).toContain("give to Matt");
    expect(r).toContain(`value="${partnerId}"`);
    expect(r).toContain("give to Sam");
  });

  test("leaves out owned, done, snoozed and private tasks; an elapsed snooze counts", async () => {
    const fam = createList("Groceries", null);
    const mine = createList("Owner Private", ownerId);
    createTask(fam.id, "owned thing", { ownerId: partnerId });
    const done = createTask(fam.id, "done thing");
    await postFormAs(OWNER, `/tasks/${done.id}/toggle`);
    const snoozed = createTask(fam.id, "snoozed thing");
    updateTask(snoozed.id, {
      title: "snoozed thing",
      description: null,
      due_date: null,
      snooze_until: FUTURE,
    });
    const woke = createTask(fam.id, "woken thing");
    updateTask(woke.id, {
      title: "woken thing",
      description: null,
      due_date: null,
      snooze_until: TODAY,
    });
    createTask(mine.id, "private thing");
    const unowned = section(await getTextAs(OWNER, "/family"), "family-unowned");
    expect(unowned).toContain("no owner (1)");
    expect(unowned).toContain("woken thing");
    for (const t of ["owned thing", "done thing", "snoozed thing", "private thing"]) {
      expect(unowned).not.toContain(t);
    }
  });

  test("says so when every family task has an owner", async () => {
    const html = await getTextAs(OWNER, "/family");
    expect(section(html, "family-unowned")).toContain(
      "Every family task has an owner.",
    );
  });

  test("owned active family tasks, grouped by person, each with release", async () => {
    const fam = createList("Groceries", null);
    const chores = createList("Chores", null);
    const a = createTask(fam.id, "milk", { ownerId: partnerId });
    const b = createTask(chores.id, "vacuum", { ownerId: partnerId });
    const c = createTask(fam.id, "eggs", { ownerId: ownerId });
    const done = createTask(fam.id, "done thing", { ownerId: partnerId });
    await postFormAs(OWNER, `/tasks/${done.id}/toggle`);
    const html = await getTextAs(PARTNER, "/family");
    const owned = section(html, "family-owned");
    // One group per person, oldest account first.
    const matt = owned.indexOf("Matt (1)");
    const sam = owned.indexOf("Sam (2)");
    expect(matt).toBeGreaterThan(-1);
    expect(sam).toBeGreaterThan(matt);
    expect(owned.indexOf("eggs")).toBeGreaterThan(matt);
    expect(owned.indexOf("eggs")).toBeLessThan(sam);
    expect(owned.indexOf("milk")).toBeGreaterThan(sam);
    expect(owned.indexOf("vacuum")).toBeGreaterThan(owned.indexOf("milk"));
    expect(owned).not.toContain("done thing");
    for (const t of [a, b, c]) {
      const r = row(owned, t.id);
      expect(r).toContain(`action="/tasks/${t.id}/owner"`);
      expect(r).toContain('<input type="hidden" name="owner_id" value=""/>');
      expect(r).toContain("release");
    }
    // Owned tasks aren't in the no-owner section.
    expect(section(html, "family-unowned")).not.toContain("milk");
  });

  test("no group for someone with no active family tasks", async () => {
    const fam = createList("Groceries", null);
    createTask(fam.id, "milk", { ownerId: partnerId });
    const owned = section(await getTextAs(OWNER, "/family"), "family-owned");
    expect(owned).toContain("Sam (1)");
    expect(owned).not.toContain("Matt");
  });

  test("give then release, end to end", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk");
    await postWithReferer(OWNER, `/tasks/${task.id}/owner`, "/family", {
      owner_id: String(partnerId),
    });
    let html = await getTextAs(OWNER, "/family");
    expect(section(html, "family-unowned")).not.toContain("milk");
    expect(section(html, "family-owned")).toContain("milk");
    await postWithReferer(PARTNER, `/tasks/${task.id}/owner`, "/family", {
      owner_id: "",
    });
    html = await getTextAs(OWNER, "/family");
    expect(section(html, "family-unowned")).toContain("milk");
    expect(section(html, "family-owned")).not.toContain("milk");
  });
});

describe("the family badge: inbox items plus unowned family tasks", () => {
  test("adds active unowned family tasks to unprocessed family items, for everyone", async () => {
    const fam = createList("Groceries", null);
    const mine = createList("Owner Private", ownerId);
    createInboxItem("text", "family item", null);
    createTask(fam.id, "a");
    const b = createTask(fam.id, "b");
    createTask(fam.id, "owned", { ownerId: partnerId });
    const done = createTask(fam.id, "done");
    await postFormAs(OWNER, `/tasks/${done.id}/toggle`);
    const snoozed = createTask(fam.id, "snoozed");
    updateTask(snoozed.id, {
      title: "snoozed",
      description: null,
      due_date: null,
      snooze_until: FUTURE,
    });
    createTask(mine.id, "private");

    for (const who of [OWNER, PARTNER]) {
      const html = await getTextAs(who, "/inbox");
      expect(badgeOf(navLink(html, "/family"))).toBe("3");
      expect(badgeOf(topbarLink(html, "/family"))).toBe("3");
    }

    await postFormAs(PARTNER, `/tasks/${b.id}/owner`, {
      owner_id: String(partnerId),
    });
    expect(badgeOf(navLink(await getTextAs(OWNER, "/inbox"), "/family"))).toBe(
      "2",
    );
  });

  test("zero when nothing needs an owner", async () => {
    const fam = createList("Groceries", null);
    createTask(fam.id, "owned", { ownerId: ownerId });
    const link = navLink(await getTextAs(OWNER, "/inbox"), "/family");
    expect(link).toContain('<span class="badge">0</span>');
  });
});

describe("/me", () => {
  test("is linked from the sidenav as 'my tasks' and highlighted when open", async () => {
    const html = await getTextAs(OWNER, "/me");
    const link = navLink(html, "/me");
    expect(link).toContain("my tasks");
    expect(link).toContain('class="nav-item active"');
    expect(navLink(await getTextAs(OWNER, "/inbox"), "/me")).toContain(
      'class="nav-item"',
    );
  });

  test("my private tasks plus family tasks that are mine or nobody's", async () => {
    const mine = createList("Owner Private", ownerId);
    const theirs = createList("Partner Private", partnerId);
    const fam = createList("Groceries", null);
    createTask(mine.id, "my private");
    createTask(theirs.id, "their private");
    createTask(fam.id, "family mine", { ownerId: ownerId });
    createTask(fam.id, "family theirs", { ownerId: partnerId });
    createTask(fam.id, "family nobody");

    const ownerView = main(await getTextAs(OWNER, "/me"));
    for (const t of ["my private", "family mine", "family nobody"]) {
      expect(ownerView).toContain(t);
    }
    expect(ownerView).not.toContain("their private");
    expect(ownerView).not.toContain("family theirs");

    const partnerView = main(await getTextAs(PARTNER, "/me"));
    for (const t of ["their private", "family theirs", "family nobody"]) {
      expect(partnerView).toContain(t);
    }
    expect(partnerView).not.toContain("my private");
    expect(partnerView).not.toContain("family mine");
  });

  test("grouped by list in nav order: my lists, then family lists", async () => {
    const fam = createList("Groceries", null);
    const second = createList("Second Mine", ownerId);
    const first = createList("First Mine", ownerId);
    // Reorder: First Mine before Second Mine.
    await requestAs(OWNER, "/lists/order", {
      method: "POST",
      body: new URLSearchParams([
        ["id", String(first.id)],
        ["id", String(second.id)],
        ["id", String(fam.id)],
      ]),
    });
    createTask(fam.id, "family task");
    createTask(second.id, "second task");
    createTask(first.id, "first task");
    const html = main(await getTextAs(OWNER, "/me"));
    const order = [
      "First Mine",
      "first task",
      "Second Mine",
      "second task",
      "Groceries",
      "family task",
    ].map((s) => html.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('<span class="family-tag">family</span>');
  });

  test("unowned family tasks are marked and can be taken in one click", async () => {
    const fam = createList("Groceries", null);
    const nobody = createTask(fam.id, "family nobody");
    const mineTask = createTask(fam.id, "family mine", { ownerId: ownerId });
    const html = await getTextAs(OWNER, "/me");
    const r = row(html, nobody.id);
    expect(r).toContain('<span class="owner none">no owner</span>');
    expect(r).toContain(`action="/tasks/${nobody.id}/owner"`);
    expect(r).toContain(`value="${ownerId}"`);
    expect(r).toContain("take it");
    const owned = row(html, mineTask.id);
    expect(owned).not.toContain("no owner");
    expect(owned).not.toContain("take it");

    const res = await postWithReferer(OWNER, `/tasks/${nobody.id}/owner`, "/me", {
      owner_id: String(ownerId),
    });
    expect(res.headers.get("location")).toBe("/me");
    expect(getTask(nobody.id)!.owner_id).toBe(ownerId);
    expect(row(await getTextAs(OWNER, "/me"), nobody.id)).not.toContain(
      "take it",
    );
  });

  test("leaves out done and snoozed tasks", async () => {
    const mine = createList("Owner Private", ownerId);
    const done = createTask(mine.id, "done thing");
    await postFormAs(OWNER, `/tasks/${done.id}/toggle`);
    const snoozed = createTask(mine.id, "snoozed thing");
    updateTask(snoozed.id, {
      title: "snoozed thing",
      description: null,
      due_date: null,
      snooze_until: FUTURE,
    });
    createTask(mine.id, "active thing");
    // The done one is under "done this week" (tests/completion.test.ts),
    // not with the active tasks.
    const html = main(await getTextAs(OWNER, "/me"));
    const active = section(html, "my-list");
    expect(active).toContain("active thing");
    expect(active).not.toContain("done thing");
    expect(html).not.toContain("snoozed thing");
    expect(section(html, "done-this-week")).toContain("done thing");
  });

  test("tasks can be ticked off from here", async () => {
    const mine = createList("Owner Private", ownerId);
    const task = createTask(mine.id, "milk", { dueDate: PAST });
    const html = await getTextAs(OWNER, "/me");
    const r = row(html, task.id);
    expect(r).toContain(`action="/tasks/${task.id}/toggle"`);
    expect(r).toContain(`<span class="due overdue">${PAST}</span>`);
    const res = await postWithReferer(OWNER, `/tasks/${task.id}/toggle`, "/me", {});
    expect(res.headers.get("location")).toBe("/me");
    expect(getTask(task.id)!.done).toBe(1);
    const after = main(await getTextAs(OWNER, "/me"));
    expect(section(after, "my-list")).not.toContain("milk");
    expect(section(after, "done-this-week")).toContain("milk");
  });

  test("says so when there's nothing", async () => {
    expect(await getTextAs(PARTNER, "/me")).toContain("Nothing on your plate.");
  });
});

describe("/due and the due badge: family tasks someone else owns drop out", () => {
  test("shows my private tasks and family tasks that are mine or nobody's", async () => {
    const mine = createList("Owner Private", ownerId);
    const fam = createList("Groceries", null);
    createTask(mine.id, "my due", { dueDate: FUTURE });
    createTask(fam.id, "family mine", { dueDate: FUTURE, ownerId: ownerId });
    createTask(fam.id, "family theirs", { dueDate: FUTURE, ownerId: partnerId });
    createTask(fam.id, "family nobody", { dueDate: FUTURE });

    const ownerDue = main(await getTextAs(OWNER, "/due"));
    for (const t of ["my due", "family mine", "family nobody"]) {
      expect(ownerDue).toContain(t);
    }
    expect(ownerDue).not.toContain("family theirs");

    const partnerDue = main(await getTextAs(PARTNER, "/due"));
    expect(partnerDue).toContain("family theirs");
    expect(partnerDue).toContain("family nobody");
    expect(partnerDue).not.toContain("family mine");
    expect(partnerDue).not.toContain("my due");
  });

  test("the badge ignores family tasks someone else owns", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "overdue", {
      dueDate: PAST,
      ownerId: partnerId,
    });
    expect(navLink(await getTextAs(OWNER, "/inbox"), "/due")).not.toContain(
      "badge",
    );
    expect(navLink(await getTextAs(PARTNER, "/inbox"), "/due")).toContain(
      "badge overdue",
    );
    // Released, it's everyone's again.
    await postFormAs(PARTNER, `/tasks/${task.id}/owner`, { owner_id: "" });
    expect(navLink(await getTextAs(OWNER, "/inbox"), "/due")).toContain(
      "badge overdue",
    );
  });
});
