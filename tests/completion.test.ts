import { beforeEach, describe, expect, test } from "bun:test";
import { db } from "../src/db/index.ts";
import { createList, setListKind } from "../src/db/lists.ts";
import { createTask, getTask } from "../src/db/tasks.ts";
import { ensureUser, renameUser } from "../src/db/users.ts";
import {
  backdateDone,
  getTextAs,
  OWNER,
  PARTNER,
  postFormAs,
  requestAs,
  resetDb,
} from "./helpers.ts";

// Usability round 1, slice 2: satisfying completion. Who ticked a task
// off, "done this week" on list pages and /me, and the markup and assets
// behind the tick flourish and the view-transition move.

let ownerId: number;
let partnerId: number;

beforeEach(() => {
  resetDb();
  ownerId = ensureUser(OWNER).id;
  partnerId = ensureUser(PARTNER).id;
  renameUser(ownerId, "Matt");
  renameUser(partnerId, "Sam");
});

function main(html: string): string {
  return html.match(/<main>[\s\S]*<\/main>/)?.[0] ?? "";
}

function section(html: string, cls: string): string {
  return (
    html.match(new RegExp(`<section class="${cls}">[\\s\\S]*?</section>`))?.[0] ??
    ""
  );
}

// The draggable active tasks on a list page (empty if there are none).
function activeList(html: string): string {
  return html.match(/<ul class="tasks" data-sortable[\s\S]*?<\/ul>/)?.[0] ?? "";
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

function tick(email: string, taskId: number): Promise<Response> {
  return postFormAs(email, `/tasks/${taskId}/toggle`);
}

// A toggle the way a list page sends it: HTMX, aimed at #tasks-area.
function tickFromListPage(email: string, taskId: number): Promise<Response> {
  return requestAs(email, `/tasks/${taskId}/toggle?show_done=0&show_snoozed=0`, {
    method: "POST",
    headers: { "HX-Request": "true", "HX-Target": "tasks-area" },
  });
}

describe("who ticked it", () => {
  test("ticking records who did it; unticking clears it with done_at", async () => {
    const fam = createList("Groceries", null);
    const milk = createTask(fam.id, "milk");
    const eggs = createTask(fam.id, "eggs");

    await tick(OWNER, milk.id);
    await tick(PARTNER, eggs.id);
    expect(getTask(milk.id)!.done_by).toBe(ownerId);
    expect(getTask(eggs.id)!.done_by).toBe(partnerId);

    await tick(PARTNER, milk.id);
    const unticked = getTask(milk.id)!;
    expect(unticked.done).toBe(0);
    expect(unticked.done_at).toBeNull();
    expect(unticked.done_by).toBeNull();
  });

  test("the HTMX tick from a list page records it too", async () => {
    const mine = createList("Errands", partnerId);
    const task = createTask(mine.id, "post office");
    await tickFromListPage(PARTNER, task.id);
    expect(getTask(task.id)!.done_by).toBe(partnerId);
  });

  test("a new task has nobody", () => {
    const task = createTask(createList("Errands", ownerId).id, "x");
    expect(task.done_by).toBeNull();
  });
});

describe("done this week, on a list page", () => {
  test("a task done now is under 'done this week' with the count, crossed off and not draggable", async () => {
    const list = createList("Errands", ownerId);
    const done = createTask(list.id, "post office");
    const todo = createTask(list.id, "bank");
    await tick(OWNER, done.id);

    const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
    const doneSection = section(html, "done-tasks");
    expect(doneSection).toContain("<h2>done this week (1)</h2>");
    const r = row(doneSection, done.id);
    expect(r).toContain('class="task done"');
    expect(r).toContain('aria-label="mark not done"');
    expect(r).toContain(`href="/tasks/${done.id}/edit"`);
    expect(r).toContain(`/tasks/${done.id}/delete`);
    expect(r).not.toContain('class="drag"');
    expect(doneSection).not.toContain("data-sortable");

    expect(activeList(html)).toContain("bank");
    expect(activeList(html)).not.toContain("post office");
    expect(row(activeList(html), todo.id)).toContain('class="drag"');
  });

  test("newest first; a task done 8 days ago is left out and brings back 'show completed'", async () => {
    const list = createList("Errands", ownerId);
    const older = createTask(list.id, "last week thing");
    const tuesday = createTask(list.id, "six days ago");
    const today = createTask(list.id, "today thing");
    for (const t of [older, tuesday, today]) await tick(OWNER, t.id);
    backdateDone(older.id, 8);
    backdateDone(tuesday.id, 6);

    const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
    const doneSection = section(html, "done-tasks");
    expect(doneSection).toContain("done this week (2)");
    expect(doneSection).not.toContain("last week thing");
    expect(doneSection.indexOf("today thing")).toBeLessThan(
      doneSection.indexOf("six days ago"),
    );
    expect(doneSection.indexOf("six days ago")).toBeGreaterThan(-1);
    expect(html).toContain('href="?show_done=1&amp;show_snoozed=0">show completed</a>');
  });

  test("with only this week's done tasks there is no 'show completed'", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "post office");
    await tick(OWNER, task.id);
    const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
    expect(html).toContain("done this week (1)");
    expect(html).not.toContain("show completed");
    expect(html).not.toContain('class="toggles"');
  });

  test("show_done=1 lists every completed task, newest first, under 'completed (N)'", async () => {
    const list = createList("Errands", ownerId);
    const older = createTask(list.id, "last month thing");
    const recent = createTask(list.id, "today thing");
    createTask(list.id, "still to do");
    await tick(OWNER, older.id);
    await tick(OWNER, recent.id);
    backdateDone(older.id, 30);

    const html = main(await getTextAs(OWNER, `/lists/${list.id}?show_done=1`));
    const doneSection = section(html, "done-tasks");
    expect(doneSection).toContain("<h2>completed (2)</h2>");
    expect(doneSection).not.toContain("done this week");
    expect(doneSection.indexOf("today thing")).toBeGreaterThan(-1);
    expect(doneSection.indexOf("today thing")).toBeLessThan(
      doneSection.indexOf("last month thing"),
    );
    expect(doneSection).not.toContain("still to do");
    expect(html).toContain('href="?show_done=0&amp;show_snoozed=0">hide older</a>');
  });

  test("a done task with no done_at counts as older, not this week", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "ancient");
    db.query("UPDATE tasks SET done = 1, done_at = NULL WHERE id = ?").run(task.id);
    const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
    expect(html).not.toContain("ancient");
    expect(html).toContain("show completed");
    const all = main(await getTextAs(OWNER, `/lists/${list.id}?show_done=1`));
    expect(section(all, "done-tasks")).toContain("ancient");
  });

  test("unticking from the done section moves it back to the active tasks", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "post office");
    await tick(OWNER, task.id);
    const res = await tickFromListPage(OWNER, task.id);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(row(activeList(fragment), task.id)).toContain("post office");
    expect(fragment).not.toContain("done this week");
    expect(getTask(task.id)!.done).toBe(0);
  });

  test("the empty-list message is only for a list with nothing at all", async () => {
    const list = createList("Errands", ownerId);
    expect(await getTextAs(OWNER, `/lists/${list.id}`)).toContain("No tasks yet.");
    const task = createTask(list.id, "post office");
    await tick(OWNER, task.id);
    const html = await getTextAs(OWNER, `/lists/${list.id}`);
    expect(html).not.toContain("No tasks yet.");
    expect(html).toContain("done this week (1)");
  });

  test("a collection's list page has the section too", async () => {
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    const task = createTask(movies.id, "Paddington 2");
    await tick(OWNER, task.id);
    const html = main(await getTextAs(OWNER, `/lists/${movies.id}`));
    expect(section(html, "done-tasks")).toContain("done this week (1)");
    expect(section(html, "done-tasks")).toContain("Paddington 2");
  });
});

describe("done by, on a family to-do list", () => {
  test("a done row says who ticked it, in place of the owner tag", async () => {
    const fam = createList("Groceries", null);
    const milk = createTask(fam.id, "milk", { ownerId: partnerId });
    const eggs = createTask(fam.id, "eggs");
    const bread = createTask(fam.id, "bread");
    await tick(OWNER, milk.id);
    await tick(PARTNER, eggs.id);
    // Done before done_by existed, with no owner: nobody to name.
    db.query("UPDATE tasks SET done = 1, done_at = datetime('now') WHERE id = ?").run(
      bread.id,
    );

    const html = main(await getTextAs(OWNER, `/lists/${fam.id}`));
    const milkRow = row(html, milk.id);
    expect(milkRow).toContain('<span class="done-by">done by Matt</span>');
    expect(milkRow).not.toContain('class="owner');
    expect(row(html, eggs.id)).toContain('<span class="done-by">done by Sam</span>');
    expect(row(html, bread.id)).not.toContain("done by");
    expect(row(html, bread.id)).not.toContain("no owner");
  });

  test("active rows still show the owner", async () => {
    const fam = createList("Groceries", null);
    const milk = createTask(fam.id, "milk", { ownerId: partnerId });
    const eggs = createTask(fam.id, "eggs");
    await tick(OWNER, eggs.id);
    const html = main(await getTextAs(OWNER, `/lists/${fam.id}`));
    expect(row(html, milk.id)).toContain('<span class="owner">Sam</span>');
  });

  test("a private list and a family collection name nobody", async () => {
    const mine = createList("Errands", ownerId);
    const games = createList("Board games", null);
    setListKind(games.id, "collection");
    const a = createTask(mine.id, "post office");
    const b = createTask(games.id, "Wingspan");
    await tick(OWNER, a.id);
    await tick(PARTNER, b.id);
    for (const list of [mine, games]) {
      const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
      expect(html).toContain("done this week (1)");
      expect(html).not.toContain("done by");
    }
  });
});

describe("done this week, on /me", () => {
  test("my ticks this week from my private to-do list and a family to-do list, newest first, with the list's name", async () => {
    const mine = createList("Errands", ownerId);
    const fam = createList("Groceries", null);
    const a = createTask(mine.id, "post office");
    const b = createTask(fam.id, "milk");
    createTask(mine.id, "still to do");
    await tick(OWNER, a.id);
    await tick(OWNER, b.id);
    backdateDone(a.id, 2);

    const html = main(await getTextAs(OWNER, "/me"));
    const done = section(html, "done-this-week");
    expect(done).toContain("<h2>done this week (2)</h2>");
    expect(done.indexOf("milk")).toBeGreaterThan(-1);
    expect(done.indexOf("milk")).toBeLessThan(done.indexOf("post office"));
    expect(row(done, a.id)).toContain(`href="/lists/${mine.id}">Errands</a>`);
    expect(row(done, b.id)).toContain(`href="/lists/${fam.id}">Groceries</a>`);
    expect(row(done, b.id)).toContain('class="task done"');
    expect(row(done, b.id)).toContain('aria-label="mark not done"');
    expect(row(done, b.id)).toContain(`action="/tasks/${b.id}/toggle"`);
    expect(done).not.toContain("still to do");
    // The active part comes first.
    expect(html.indexOf("still to do")).toBeLessThan(html.indexOf("done this week"));
  });

  test("a family task shows only for whoever ticked it, whoever owned it", async () => {
    const fam = createList("Groceries", null);
    const mineTicked = createTask(fam.id, "owned by partner, ticked by me", {
      ownerId: partnerId,
    });
    const theirs = createTask(fam.id, "partner ticked this");
    await tick(OWNER, mineTicked.id);
    await tick(PARTNER, theirs.id);

    const ownerDone = section(main(await getTextAs(OWNER, "/me")), "done-this-week");
    expect(ownerDone).toContain("owned by partner, ticked by me");
    expect(ownerDone).not.toContain("partner ticked this");

    const partnerDone = section(
      main(await getTextAs(PARTNER, "/me")),
      "done-this-week",
    );
    expect(partnerDone).toContain("partner ticked this");
    expect(partnerDone).not.toContain("owned by partner, ticked by me");
  });

  test("leaves out collections and anything older than 7 days", async () => {
    const mine = createList("Errands", ownerId);
    const movies = createList("Movies", ownerId);
    setListKind(movies.id, "collection");
    const old = createTask(mine.id, "eight days ago");
    const film = createTask(movies.id, "Paddington 2");
    const recent = createTask(mine.id, "today thing");
    for (const t of [old, film, recent]) await tick(OWNER, t.id);
    backdateDone(old.id, 8);

    const done = section(main(await getTextAs(OWNER, "/me")), "done-this-week");
    expect(done).toContain("done this week (1)");
    expect(done).toContain("today thing");
    expect(done).not.toContain("eight days ago");
    expect(done).not.toContain("Paddington 2");
  });

  test("hidden when empty; shown when nothing is left on my plate", async () => {
    const mine = createList("Errands", ownerId);
    const task = createTask(mine.id, "post office");
    expect(main(await getTextAs(OWNER, "/me"))).not.toContain("done this week");

    await tick(OWNER, task.id);
    const html = main(await getTextAs(OWNER, "/me"));
    expect(html).toContain("Nothing on your plate.");
    expect(section(html, "done-this-week")).toContain("post office");
  });

  test("unticking from /me puts it back with the active tasks", async () => {
    const mine = createList("Errands", ownerId);
    const task = createTask(mine.id, "post office");
    await tick(OWNER, task.id);
    await tick(OWNER, task.id);
    const html = main(await getTextAs(OWNER, "/me"));
    expect(section(html, "my-list")).toContain("post office");
    expect(html).not.toContain("done this week");
  });
});

describe("the tick swap", () => {
  test("a list page's toggle still gets the #tasks-area fragment", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "post office");
    const res = await tickFromListPage(OWNER, task.id);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.startsWith('<div id="tasks-area">')).toBe(true);
    expect(html).toContain("done this week (1)");
  });

  test("a toggle sent the way /me sends it is redirected back to /me", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "post office");
    const res = await requestAs(OWNER, `/tasks/${task.id}/toggle`, {
      method: "POST",
      headers: {
        "HX-Request": "true",
        "HX-Target": "my-tasks",
        Referer: "http://localhost/me",
      },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    expect(getTask(task.id)!.done_by).toBe(ownerId);
    // What HTMX then picks out of the page it follows the redirect to.
    expect(await getTextAs(OWNER, "/me")).toContain('<div id="my-tasks">');
  });

  test("the plain form POST from /me (no JavaScript) still redirects back", async () => {
    const list = createList("Errands", ownerId);
    const task = createTask(list.id, "post office");
    const res = await requestAs(OWNER, `/tasks/${task.id}/toggle`, {
      method: "POST",
      headers: { Referer: "http://localhost/me" },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    expect(getTask(task.id)!.done).toBe(1);
  });

  test("list page rows carry their view-transition name; tick buttons swap with a transition", async () => {
    const list = createList("Errands", ownerId);
    const active = createTask(list.id, "bank");
    const done = createTask(list.id, "post office");
    await tick(OWNER, done.id);
    const html = main(await getTextAs(OWNER, `/lists/${list.id}`));
    for (const t of [active, done]) {
      const r = row(html, t.id);
      expect(r).toContain(`style="view-transition-name: task-${t.id}"`);
      expect(r).toContain(
        `hx-post="/tasks/${t.id}/toggle?show_done=0&amp;show_snoozed=0" hx-target="#tasks-area" hx-swap="outerHTML transition:true"`,
      );
    }
  });

  test("/me rows carry the same names, and tick by HTMX into the page's area", async () => {
    const mine = createList("Errands", ownerId);
    const active = createTask(mine.id, "bank");
    const done = createTask(mine.id, "post office");
    await tick(OWNER, done.id);
    const html = main(await getTextAs(OWNER, "/me"));
    expect(html).toContain('<div id="my-tasks">');
    for (const t of [active, done]) {
      const r = row(html, t.id);
      expect(r).toContain(`style="view-transition-name: task-${t.id}"`);
      expect(r).toContain(
        `action="/tasks/${t.id}/toggle" class="row-form" hx-post="/tasks/${t.id}/toggle" hx-target="#my-tasks" hx-select="#my-tasks" hx-swap="outerHTML transition:true"`,
      );
    }
  });

  test("/due and /family stay plain form POSTs, with the same tick button", async () => {
    const fam = createList("Groceries", null);
    const task = createTask(fam.id, "milk", { dueDate: "2099-01-01" });
    for (const path of ["/due", "/family"]) {
      const r = row(main(await getTextAs(OWNER, path)), task.id);
      expect(r).toContain(`action="/tasks/${task.id}/toggle"`);
      expect(r).toContain('class="check"');
      expect(r).not.toContain("hx-post");
    }
  });
});

describe("static assets for the flourish and the move", () => {
  test("style.css has the flourish, the transition rules and a reduced-motion block", async () => {
    const css = await (await requestAs(OWNER, "/static/style.css")).text();
    expect(css).toContain("li.task:is(.done, .ticking) .check");
    expect(css).toContain("li.task.ticking .check");
    expect(css).toContain("@keyframes tick-pop");
    expect(css).toContain("::view-transition { pointer-events: none; }");
    expect(css).toContain(":root { view-transition-name: none; }");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  test("init.js marks a row as ticking from a delegated click handler", async () => {
    const js = await (await requestAs(OWNER, "/static/init.js")).text();
    expect(js).toContain('document.addEventListener(\n    "click"');
    expect(js).toContain('row.classList.add("ticking")');
    expect(js).not.toContain("setTimeout");
  });
});
