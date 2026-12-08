import { beforeEach, describe, expect, test } from "bun:test";
import { createInboxItem } from "../src/db/inbox.ts";
import { createList, getList, setListKind } from "../src/db/lists.ts";
import {
  createTask,
  getTask,
  setTaskOwner,
  tasksFromInboxItem,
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

// Usability round 1, slice 1: a list is a to-do list (the default) or a
// collection. Owners, /me, the family page's owner sections and the family
// badge are about to-do lists only; everything else (ticking, due dates,
// /due, filing) is the same for both.

let ownerId: number;
let partnerId: number;

beforeEach(() => {
  resetDb();
  ownerId = ensureUser(OWNER).id;
  partnerId = ensureUser(PARTNER).id;
  renameUser(ownerId, "Matt");
  renameUser(partnerId, "Sam");
});

const FUTURE = "2099-01-01";

function main(html: string): string {
  return html.match(/<main>[\s\S]*<\/main>/)?.[0] ?? "";
}

function section(html: string, cls: string): string {
  return (
    html.match(new RegExp(`<section class="${cls}">[\\s\\S]*?</section>`))?.[0] ??
    ""
  );
}

function familyBadge(html: string): string | null {
  const aside = html.match(/<aside class="sidenav"[\s\S]*?<\/aside>/)?.[0] ?? "";
  const link =
    aside.match(/<a href="\/family"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
  return link.match(/<span class="badge[^"]*">([^<]*)<\/span>/)?.[1] ?? null;
}

// The <li> for a list on /lists.
function listRow(html: string, listId: number): string {
  return (
    html.match(
      new RegExp(`<li data-id="${listId}">[\\s\\S]*?</li>`),
    )?.[0] ?? ""
  );
}

function ownerSelect(html: string): string {
  return html.match(/<select name="owner_id">[\s\S]*?<\/select>/)?.[0] ?? "";
}

function kindOf(listId: number): string {
  return getList(listId)!.kind;
}

describe("to-do list or collection", () => {
  test("new lists are to-do lists, family or mine", async () => {
    await postFormAs(OWNER, "/lists", { name: "Errands" });
    await postFormAs(OWNER, "/lists", { name: "Groceries", family: "1" });
    const html = await getTextAs(OWNER, "/lists");
    for (const id of [1, 2]) {
      expect(kindOf(id)).toBe("todo");
      const r = listRow(html, id);
      expect(r).toContain(`hx-post="/lists/${id}/kind"`);
      expect(r).toContain("make collection");
      expect(r).not.toContain('class="kind-tag"');
    }
  });

  test("the flip goes both ways and re-renders the fragment", async () => {
    const list = createList("Movies", ownerId);
    let res = await postFormAs(OWNER, `/lists/${list.id}/kind`, {
      to: "collection",
    });
    expect(res.status).toBe(200);
    let html = await res.text();
    expect(html).toContain('id="lists-area"');
    expect(kindOf(list.id)).toBe("collection");
    let r = listRow(html, list.id);
    expect(r).toContain('<span class="kind-tag">collection</span>');
    expect(r).toContain("make to-do list");
    expect(r).toContain("&quot;to&quot;:&quot;todo&quot;");
    // The mine/family button is still there, beside it.
    expect(r).toContain("make family");

    res = await postFormAs(OWNER, `/lists/${list.id}/kind`, { to: "todo" });
    expect(res.status).toBe(200);
    expect(kindOf(list.id)).toBe("todo");
    r = listRow(await res.text(), list.id);
    expect(r).toContain("make collection");
    expect(r).not.toContain("kind-tag");
  });

  test("the /lists page labels a collection", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    const r = listRow(await getTextAs(PARTNER, "/lists"), fam.id);
    expect(r).toContain('<span class="kind-tag">collection</span>');
    expect(r).toContain("make to-do list");
    expect(r).toContain("make mine");
  });

  test("flipping keeps the list's place", async () => {
    const a = createList("A", ownerId);
    const b = createList("B", ownerId);
    await postFormAs(OWNER, `/lists/${a.id}/kind`, { to: "collection" });
    expect(getList(a.id)!.position).toBe(a.position);
    expect(getList(a.id)!.position).toBeLessThan(getList(b.id)!.position);
  });

  test("bad input is a 400, unknown lists a 404, and nothing changes", async () => {
    const list = createList("Movies", ownerId);
    for (const bad of ["", "Collection", "todo-list", "family"]) {
      const res = await postFormAs(OWNER, `/lists/${list.id}/kind`, {
        to: bad,
      });
      expect(res.status).toBe(400);
    }
    expect((await postFormAs(OWNER, `/lists/${list.id}/kind`)).status).toBe(400);
    expect(kindOf(list.id)).toBe("todo");
    expect(
      (await postFormAs(OWNER, "/lists/999/kind", { to: "collection" })).status,
    ).toBe(404);
    expect(
      (await postFormAs(OWNER, "/lists/abc/kind", { to: "collection" })).status,
    ).toBe(400);
  });

  test("a collection's list page has a 'collection' label; a to-do list's doesn't", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    const errands = createList("Errands", ownerId);
    expect(main(await getTextAs(OWNER, `/lists/${movies.id}`))).toMatch(
      /<h1>Movies<span class="kind-tag">collection<\/span><\/h1>/,
    );
    expect(main(await getTextAs(OWNER, `/lists/${errands.id}`))).not.toContain(
      "kind-tag",
    );
  });
});

describe("a family collection's tasks have no owners and stay off the owner views", () => {
  test("not on /me for anyone, not in 'no owner', not in the badge; back when flipped", async () => {
    const fam = createList("Board games", null);
    createTask(fam.id, "Wingspan");
    await postFormAs(OWNER, `/lists/${fam.id}/kind`, { to: "collection" });

    for (const who of [OWNER, PARTNER]) {
      expect(main(await getTextAs(who, "/me"))).not.toContain("Wingspan");
      const family = await getTextAs(who, "/family");
      expect(section(family, "family-unowned")).not.toContain("Wingspan");
      expect(section(family, "family-unowned")).toContain("no owner (0)");
      expect(familyBadge(family)).toBe("0");
    }

    await postFormAs(PARTNER, `/lists/${fam.id}/kind`, { to: "todo" });
    for (const who of [OWNER, PARTNER]) {
      expect(main(await getTextAs(who, "/me"))).toContain("Wingspan");
      const family = await getTextAs(who, "/family");
      expect(section(family, "family-unowned")).toContain("Wingspan");
      expect(familyBadge(family)).toBe("1");
    }
  });

  test("the family inbox still counts in the badge alongside a collection", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createTask(fam.id, "Wingspan");
    createInboxItem("text", "family item", null);
    expect(familyBadge(await getTextAs(OWNER, "/inbox"))).toBe("1");
  });

  test("flipping a family to-do list to a collection clears its owners", async () => {
    const fam = createList("Chores", null);
    const a = createTask(fam.id, "vacuum", { ownerId: partnerId });
    const b = createTask(fam.id, "dishes", { ownerId: ownerId });
    const other = createList("Groceries", null);
    const c = createTask(other.id, "milk", { ownerId: partnerId });

    let owned = section(await getTextAs(OWNER, "/family"), "family-owned");
    expect(owned).toContain("vacuum");

    const res = await postFormAs(OWNER, `/lists/${fam.id}/kind`, {
      to: "collection",
    });
    expect(res.status).toBe(200);
    expect(getTask(a.id)!.owner_id).toBeNull();
    expect(getTask(b.id)!.owner_id).toBeNull();
    // Other family lists are untouched.
    expect(getTask(c.id)!.owner_id).toBe(partnerId);

    owned = section(await getTextAs(OWNER, "/family"), "family-owned");
    expect(owned).not.toContain("vacuum");
    expect(owned).not.toContain("dishes");
    expect(owned).not.toContain("Matt");
    expect(owned).toContain("Sam (1)");
    expect(owned).toContain("milk");

    // Back to a to-do list: unowned, so in "no owner".
    await postFormAs(OWNER, `/lists/${fam.id}/kind`, { to: "todo" });
    expect(getTask(a.id)!.owner_id).toBeNull();
    expect(
      section(await getTextAs(OWNER, "/family"), "family-unowned"),
    ).toContain("vacuum");
  });

  test("an owner posted for a task on a collection is ignored", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    const task = createTask(fam.id, "Wingspan");

    let res = await postFormAs(OWNER, `/tasks/${task.id}/owner`, {
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.owner_id).toBeNull();

    res = await postFormAs(OWNER, `/tasks/${task.id}`, {
      title: "Wingspan",
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.owner_id).toBeNull();

    // A bad owner is still a 400, as anywhere else.
    res = await postFormAs(OWNER, `/tasks/${task.id}/owner`, { owner_id: "999" });
    expect(res.status).toBe(400);

    setTaskOwner(task.id, ownerId);
    expect(getTask(task.id)!.owner_id).toBeNull();
    expect(createTask(fam.id, "Azul", { ownerId: ownerId }).owner_id).toBeNull();
  });

  test("filing onto a collection from the process page drops the owner", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createList("Chores", null);
    const item = createInboxItem("text", "Wingspan", null);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/tasks?finish=1`, {
      title: "Wingspan",
      list_id: String(fam.id),
      owner_id: String(partnerId),
    });
    expect(res.status).toBe(303);
    const [task] = tasksFromInboxItem(item.id);
    expect(task!.list_id).toBe(fam.id);
    expect(task!.owner_id).toBeNull();
  });

  test("the edit page for a task on a collection has no owner field", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    const task = createTask(fam.id, "Wingspan");
    const html = await getTextAs(OWNER, `/tasks/${task.id}/edit`);
    expect(html).toContain('name="title"');
    expect(ownerSelect(html)).toBe("");
  });

  test("a family collection's list page shows no owner tags, its fragments neither", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createTask(fam.id, "Wingspan");
    const other = createTask(fam.id, "Azul");
    const html = main(await getTextAs(OWNER, `/lists/${fam.id}`));
    expect(html).toContain("Wingspan");
    expect(html).not.toContain('class="owner');
    expect(html).not.toContain("no owner");

    const res = await requestAs(OWNER, `/tasks/${other.id}/toggle`, {
      method: "POST",
      headers: { "HX-Request": "true", "HX-Target": "tasks-area" },
    });
    const fragment = await res.text();
    expect(fragment).toContain("Wingspan");
    expect(fragment).not.toContain('class="owner');
  });
});

describe("a private collection", () => {
  test("its tasks are not on /me, but a to-do list's are", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    createTask(movies.id, "Paddington 2");
    const errands = createList("Errands", ownerId);
    createTask(errands.id, "post office");
    const html = main(await getTextAs(OWNER, "/me"));
    expect(html).toContain("post office");
    expect(html).not.toContain("Paddington 2");
    expect(html).not.toContain("Movies");
  });
});

describe("unchanged for collections", () => {
  test("a collection's task with a due date still shows on /due, and in its badge", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    createTask(movies.id, "Paddington 2", { dueDate: FUTURE });
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createTask(fam.id, "Wingspan", { dueDate: FUTURE });

    const ownerDue = main(await getTextAs(OWNER, "/due"));
    expect(ownerDue).toContain("Paddington 2");
    expect(ownerDue).toContain("Wingspan");
    const partnerDue = main(await getTextAs(PARTNER, "/due"));
    expect(partnerDue).toContain("Wingspan");
    expect(partnerDue).not.toContain("Paddington 2");

    const aside =
      (await getTextAs(OWNER, "/inbox")).match(
        /<a href="\/due"[^>]*>[\s\S]*?<\/a>/,
      )?.[0] ?? "";
    expect(aside).toContain('class="badge"');
  });

  test("ticking a task on a collection works", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    const task = createTask(movies.id, "Paddington 2");
    const res = await postFormAs(OWNER, `/tasks/${task.id}/toggle`);
    expect(res.status).toBe(303);
    expect(getTask(task.id)!.done).toBe(1);
  });

  test("a collection is still offered when filing and in the sidenav", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    const item = createInboxItem("text", "Paddington 2", ownerId);
    const html = await getTextAs(OWNER, "/inbox");
    expect(html).toContain(`<option value="${movies.id}">Movies</option>`);
    expect(html).toContain(`<a href="/lists/${movies.id}">Movies</a>`);
    const res = await postFormAs(OWNER, `/inbox/${item.id}/accept`, {
      list_id: String(movies.id),
    });
    expect(res.status).toBe(303);
    expect(main(await getTextAs(OWNER, `/lists/${movies.id}`))).toContain(
      "Paddington 2",
    );
  });

  test("a collection can switch between mine and family and stays a collection", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    await postFormAs(OWNER, `/lists/${movies.id}/move`, { to: "family" });
    expect(getList(movies.id)!.user_id).toBeNull();
    expect(kindOf(movies.id)).toBe("collection");
  });
});

describe("process page owner dropdown", () => {
  test("hidden when the only family list is a collection", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createList("Owner Private", ownerId);
    for (const userId of [ownerId, null]) {
      const item = createInboxItem("text", "Wingspan", userId);
      const html = await getTextAs(OWNER, `/inbox/${item.id}`);
      expect(html).toContain('name="list_id"');
      expect(ownerSelect(html)).toBe("");
      expect(html).not.toContain("owner (family");
    }
  });

  test("shown, with the new label, when there is a family to-do list", async () => {
    const fam = createList("Board games", null);
    setListKind(fam.id, "collection");
    createList("Chores", null);
    const item = createInboxItem("text", "vacuum", null);
    const html = await getTextAs(OWNER, `/inbox/${item.id}`);
    expect(html).toContain("<span>owner (family to-do lists only)</span>");
    expect(ownerSelect(html)).toContain("nobody");
  });
});
