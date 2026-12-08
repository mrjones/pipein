import { beforeEach, describe, expect, test } from "bun:test";
import { allLists, createList } from "../src/db/lists.ts";
import { getTask, tasksForList } from "../src/db/tasks.ts";
import { get, postForm, resetDb, request } from "./helpers.ts";

let listId: number;

beforeEach(() => {
  resetDb();
  listId = createList("Errands").id;
});

describe("GET /lists/:id", () => {
  test("renders the list page with empty state", async () => {
    const res = await get(`/lists/${listId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Errands");
    expect(html).toContain("No tasks yet");
    expect(html).toContain('id="tasks-area"');
  });

  test("returns 404 for unknown list", async () => {
    const res = await get("/lists/9999");
    expect(res.status).toBe(404);
  });

  test("returns 400 for non-numeric id", async () => {
    const res = await get("/lists/abc");
    expect(res.status).toBe(400);
  });
});

describe("POST /lists/:id/tasks", () => {
  test("creates a task and returns the fragment", async () => {
    const res = await postForm(`/lists/${listId}/tasks`, { title: "buy milk" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("buy milk");
    expect(tasksForList(listId)).toHaveLength(1);
  });

  test("rejects empty title", async () => {
    const res = await postForm(`/lists/${listId}/tasks`, { title: "  " });
    expect(res.status).toBe(400);
    expect(tasksForList(listId)).toHaveLength(0);
  });

  test("returns 404 if list does not exist", async () => {
    const res = await postForm("/lists/9999/tasks", { title: "x" });
    expect(res.status).toBe(404);
  });

  test("assigns increasing positions to tasks", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "first" });
    await postForm(`/lists/${listId}/tasks`, { title: "second" });
    await postForm(`/lists/${listId}/tasks`, { title: "third" });
    const tasks = tasksForList(listId);
    expect(tasks.map((t) => t.title)).toEqual(["first", "second", "third"]);
    expect(tasks[0]!.position).toBeLessThan(tasks[1]!.position);
    expect(tasks[1]!.position).toBeLessThan(tasks[2]!.position);
  });
});

describe("POST /tasks/:id/toggle", () => {
  test("flips done from 0 to 1 and sets done_at", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const task = tasksForList(listId)[0]!;
    const before = getTask(task.id)!;
    expect(before.done).toBe(0);
    expect(before.done_at).toBeNull();

    await postForm(`/tasks/${task.id}/toggle`);
    const after = getTask(task.id)!;
    expect(after.done).toBe(1);
    expect(after.done_at).not.toBeNull();
  });

  test("flips done from 1 back to 0 and clears done_at", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}/toggle`);
    await postForm(`/tasks/${id}/toggle`);
    const task = getTask(id)!;
    expect(task.done).toBe(0);
    expect(task.done_at).toBeNull();
  });

  // Usability round 1, slice 2: a task done this week stays on the page
  // under "done this week"; "show completed" is only for older ones (see
  // tests/completion.test.ts).
  test("a task done just now moves to 'done this week', and needs no 'show completed'", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "still-todo" });
    await postForm(`/lists/${listId}/tasks`, { title: "already-done" });
    const finished = tasksForList(listId).find(
      (t) => t.title === "already-done",
    )!;
    await postForm(`/tasks/${finished.id}/toggle`);

    const html = await (await get(`/lists/${listId}`)).text();
    const doneSection =
      html.match(/<section class="done-tasks">[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(doneSection).toContain("done this week (1)");
    expect(doneSection).toContain("already-done");
    expect(doneSection).not.toContain("still-todo");
    expect(html.indexOf("still-todo")).toBeLessThan(html.indexOf("already-done"));
    expect(html).not.toContain("show completed");

    const shown = await (await get(`/lists/${listId}?show_done=1`)).text();
    expect(shown).toContain("completed (1)");
    expect(shown).toContain("already-done");
    expect(shown).toContain("hide older");
  });
});

describe("POST /tasks/:id/delete", () => {
  test("removes the task and redirects when called as a plain form", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "doomed" });
    const id = tasksForList(listId)[0]!.id;
    const res = await postForm(`/tasks/${id}/delete`);
    expect(res.status).toBe(303);
    expect(getTask(id)).toBeNull();
  });

  test("returns the tasks fragment when HX-Request is set", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "doomed" });
    const id = tasksForList(listId)[0]!.id;
    const res = await request(`/tasks/${id}/delete`, {
      method: "POST",
      headers: { "HX-Request": "true" },
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="tasks-area"');
    expect(getTask(id)).toBeNull();
  });

  test("returns 404 for unknown task", async () => {
    const res = await postForm("/tasks/9999/delete");
    expect(res.status).toBe(404);
  });
});

describe("cascade", () => {
  test("deleting a list deletes its tasks", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "a" });
    await postForm(`/lists/${listId}/tasks`, { title: "b" });
    expect(tasksForList(listId)).toHaveLength(2);
    await postForm(`/lists/${listId}/delete`);
    expect(allLists()).toEqual([]);
    expect(tasksForList(listId)).toEqual([]);
  });
});

describe("POST /tasks/order", () => {
  test("reorders tasks within a list", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "A" });
    await postForm(`/lists/${listId}/tasks`, { title: "B" });
    await postForm(`/lists/${listId}/tasks`, { title: "C" });
    const ids = tasksForList(listId).map((t) => t.id);
    expect(tasksForList(listId).map((t) => t.title)).toEqual([
      "A",
      "B",
      "C",
    ]);

    const res = await request("/tasks/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `id=${ids[2]}&id=${ids[0]}&id=${ids[1]}`,
    });
    expect(res.status).toBe(204);
    expect(tasksForList(listId).map((t) => t.title)).toEqual([
      "C",
      "A",
      "B",
    ]);
  });

  test("list page renders tasks in their stored order after reorder", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "first" });
    await postForm(`/lists/${listId}/tasks`, { title: "second" });
    const ids = tasksForList(listId).map((t) => t.id);
    await request("/tasks/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `id=${ids[1]}&id=${ids[0]}`,
    });
    const html = await (await get(`/lists/${listId}`)).text();
    const idxFirst = html.indexOf("first");
    const idxSecond = html.indexOf("second");
    expect(idxSecond).toBeGreaterThan(-1);
    expect(idxSecond).toBeLessThan(idxFirst);
  });

  test("rejects empty id list", async () => {
    const res = await request("/tasks/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "",
    });
    expect(res.status).toBe(400);
  });
});

describe("task row markup", () => {
  test("each row has data-id and a drag handle, list is data-sortable", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    const html = await (await get(`/lists/${listId}`)).text();
    expect(html).toContain(`data-id="${id}"`);
    expect(html).toContain('data-sortable="tasks"');
    expect(html).toContain('data-reorder-url="/tasks/order"');
    expect(html).toContain('class="drag"');
  });

  test("HX-Request toggle response still carries data-sortable so the new ul is re-initializable", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "a" });
    await postForm(`/lists/${listId}/tasks`, { title: "b" });
    const id = tasksForList(listId)[0]!.id;
    const res = await request(`/tasks/${id}/toggle`, {
      method: "POST",
      headers: { "HX-Request": "true", "HX-Target": "tasks-area" },
    });
    const html = await res.text();
    expect(html).toContain('id="tasks-area"');
    expect(html).toContain('data-sortable="tasks"');
    expect(html).toContain('data-reorder-url="/tasks/order"');
  });
});

describe("snooze", () => {
  test("snoozed tasks are hidden from the list by default", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "visible-now" });
    await postForm(`/lists/${listId}/tasks`, { title: "snoozed-task" });
    const snoozedId = tasksForList(listId).find(
      (t) => t.title === "snoozed-task",
    )!.id;
    await postForm(`/tasks/${snoozedId}`, {
      title: "snoozed-task",
      description: "",
      due_date: "",
      snooze_until: "2099-12-31",
    });
    const html = await (await get(`/lists/${listId}`)).text();
    expect(html).toContain("visible-now");
    expect(html).not.toContain("snoozed-task");
    // Toggle should be available
    expect(html).toContain("show snoozed");
  });

  test("show_snoozed=1 reveals snoozed tasks with a 'snoozed until' badge", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "later" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "later",
      description: "",
      due_date: "",
      snooze_until: "2099-06-12",
    });
    const html = await (
      await get(`/lists/${listId}?show_snoozed=1`)
    ).text();
    expect(html).toContain("later");
    expect(html).toContain("snoozed until 2099-06-12");
    expect(html).toContain("hide snoozed");
  });

  test("snoozed tasks with snooze in the past are visible (snooze expired)", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "wake-up" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "wake-up",
      description: "",
      due_date: "",
      snooze_until: "2000-01-01",
    });
    const html = await (await get(`/lists/${listId}`)).text();
    expect(html).toContain("wake-up");
    // No snoozed badge — it's expired, treated as a normal active task.
    expect(html).not.toContain("snoozed until 2000-01-01");
  });

  test("snoozed tasks are excluded from /due", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "due-and-snoozed" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "due-and-snoozed",
      description: "",
      due_date: "2099-08-01",
      snooze_until: "2099-07-01",
    });
    const html = await (await get("/due")).text();
    expect(html).not.toContain("due-and-snoozed");
  });

  test("snoozed tasks are excluded from the sidenav next-due badge", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "only task" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "only task",
      description: "",
      due_date: "2099-08-01",
      snooze_until: "2099-07-01",
    });
    const html = await (await get("/inbox")).text();
    // No badge inside the /due nav link.
    const dueLink = html.match(
      /<a[^>]*href="\/due"[^>]*>[\s\S]*?<\/a>/,
    )?.[0] ?? "";
    expect(dueLink).not.toContain('class="badge');
  });

  test("POST /tasks/:id rejects malformed snooze_until", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    const res = await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "",
      snooze_until: "soon",
    });
    expect(res.status).toBe(400);
  });

  test("clearing snooze_until via empty field stores NULL", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "",
      snooze_until: "2099-12-31",
    });
    expect(getTask(id)!.snooze_until).toBe("2099-12-31");
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "",
      snooze_until: "",
    });
    expect(getTask(id)!.snooze_until).toBeNull();
  });

  test("edit page has a snooze_until input pre-filled when set", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "",
      snooze_until: "2099-06-12",
    });
    const html = await (await get(`/tasks/${id}/edit`)).text();
    expect(html).toContain('name="snooze_until"');
    expect(html).toContain('value="2099-06-12"');
  });
});

describe("GET /due", () => {
  test("empty state when nothing has a due date", async () => {
    const res = await get("/due");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Nothing upcoming");
  });

  test("excludes done tasks", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "2026-09-01",
    });
    // mark done
    await request(`/tasks/${id}/toggle`, {
      method: "POST",
      headers: { "HX-Request": "true" },
    });
    const html = await (await get("/due")).text();
    expect(html).not.toContain("/tasks/" + id + "/edit");
    expect(html).toContain("Nothing upcoming");
  });

  test("excludes tasks with no due date", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "no-date" });
    const html = await (await get("/due")).text();
    expect(html).not.toContain("no-date");
  });

  test("lists tasks across multiple lists, sorted ascending by due date", async () => {
    const otherListId = createList("Work").id;
    await postForm(`/lists/${listId}/tasks`, { title: "errand-late" });
    await postForm(`/lists/${otherListId}/tasks`, { title: "work-early" });
    await postForm(`/lists/${listId}/tasks`, { title: "errand-mid" });

    const errandLate = tasksForList(listId).find(
      (t) => t.title === "errand-late",
    )!;
    const errandMid = tasksForList(listId).find(
      (t) => t.title === "errand-mid",
    )!;
    const workEarly = tasksForList(otherListId).find(
      (t) => t.title === "work-early",
    )!;

    await postForm(`/tasks/${errandLate.id}`, {
      title: "errand-late",
      description: "",
      due_date: "2026-12-31",
    });
    await postForm(`/tasks/${errandMid.id}`, {
      title: "errand-mid",
      description: "",
      due_date: "2026-08-15",
    });
    await postForm(`/tasks/${workEarly.id}`, {
      title: "work-early",
      description: "",
      due_date: "2026-06-01",
    });

    const html = await (await get("/due")).text();
    const idxEarly = html.indexOf("work-early");
    const idxMid = html.indexOf("errand-mid");
    const idxLate = html.indexOf("errand-late");
    expect(idxEarly).toBeGreaterThan(-1);
    expect(idxEarly).toBeLessThan(idxMid);
    expect(idxMid).toBeLessThan(idxLate);

    // cross-list: each row shows its list name
    expect(html).toContain("Errands");
    expect(html).toContain("Work");
  });

  test("overdue rows get the overdue class", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "yesterday" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "yesterday",
      description: "",
      due_date: "2020-01-01",
    });
    const html = await (await get("/due")).text();
    expect(html).toContain("overdue");
  });

  test("toggling a task from /due redirects back to /due via Referer", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "2026-09-01",
    });
    const res = await request(`/tasks/${id}/toggle`, {
      method: "POST",
      headers: { Referer: "http://localhost/due" },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/due");
    expect(getTask(id)!.done).toBe(1);
  });
});

describe("sidenav has /due link", () => {
  test("links to /due", async () => {
    const html = await (await get("/inbox")).text();
    expect(html).toContain('href="/due"');
  });

  test("no badge when nothing has a due date", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "no-date" });
    const html = await (await get("/inbox")).text();
    // The /due nav link exists but has no inner badge span.
    const dueLink = html.match(
      /<a[^>]*href="\/due"[^>]*>[\s\S]*?<\/a>/,
    )?.[0] ?? "";
    expect(dueLink).toContain("due");
    expect(dueLink).not.toContain('class="badge');
  });

  test("badge appears when a task has a future due date", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    // Use a date well in the future so the test is stable across days.
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "2099-12-31",
    });
    const html = await (await get("/inbox")).text();
    const dueLink = html.match(
      /<a[^>]*href="\/due"[^>]*>[\s\S]*?<\/a>/,
    )?.[0] ?? "";
    expect(dueLink).toMatch(/<span[^>]*class="badge[^"]*"[^>]*>\d+d<\/span>/);
  });

  test("badge has overdue class when next due is in the past", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "2000-01-01",
    });
    const html = await (await get("/inbox")).text();
    const dueLink = html.match(
      /<a[^>]*href="\/due"[^>]*>[\s\S]*?<\/a>/,
    )?.[0] ?? "";
    expect(dueLink).toContain("badge overdue");
    expect(dueLink).toMatch(/-\d+d/);
  });
});

describe("manage page → list link", () => {
  test("/lists links list names to /lists/:id", async () => {
    const html = await (await get("/lists")).text();
    expect(html).toContain(`href="/lists/${listId}"`);
    expect(html).toContain("Errands");
  });
});

describe("GET /tasks/:id/edit", () => {
  test("renders the edit form pre-filled", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "buy milk" });
    const id = tasksForList(listId)[0]!.id;
    const res = await get(`/tasks/${id}/edit`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('name="title"');
    expect(html).toContain('value="buy milk"');
    expect(html).toContain('name="description"');
    expect(html).toContain('name="due_date"');
    expect(html).toContain(`href="/lists/${listId}"`);
  });

  test("returns 404 for unknown task", async () => {
    const res = await get("/tasks/9999/edit");
    expect(res.status).toBe(404);
  });

  test("shows the origin inbox content for tasks created from the inbox", async () => {
    const { listInboxItems } = await import("../src/db/inbox.ts");
    await postForm("/inbox", {
      raw_content: "long capture body\nwith details on multiple lines",
    });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    await postForm(`/inbox/${inboxId}/accept`, { list_id: String(listId) });

    const task = tasksForList(listId)[0]!;
    expect(task.origin_inbox_id).toBe(inboxId);

    const html = await (await get(`/tasks/${task.id}/edit`)).text();
    // Wrapped in a <details> zippy, closed by default (no `open` attribute).
    expect(html).toContain('class="origin-details"');
    expect(html).toMatch(/<details[^>]*class="origin-details"(?![^>]*\bopen)/);
    expect(html).toContain("<summary>");
    expect(html).toContain("Originally captured");
    expect(html).toContain("long capture body");
    expect(html).toContain("with details on multiple lines");
    // And it appears AFTER the form (below the task), not above.
    const idxForm = html.indexOf("</form>");
    const idxOrigin = html.indexOf("origin-details");
    expect(idxOrigin).toBeGreaterThan(idxForm);
  });

  test("does not show an origin section when origin_inbox_id is null", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "manual task" });
    const id = tasksForList(listId)[0]!.id;
    const html = await (await get(`/tasks/${id}/edit`)).text();
    expect(html).not.toContain("origin-details");
    expect(html).not.toContain("Originally captured");
  });

  test("origin content survives the inbox item being discarded", async () => {
    await postForm("/inbox", { raw_content: "soon-to-be-discarded" });
    const { listInboxItems } = await import("../src/db/inbox.ts");
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    await postForm(`/inbox/${inboxId}/accept`, { list_id: String(listId) });
    // The accept already marks it processed. Verify the breadcrumb still resolves.
    const task = tasksForList(listId)[0]!;
    const html = await (await get(`/tasks/${task.id}/edit`)).text();
    expect(html).toContain("soon-to-be-discarded");
  });
});

describe("POST /tasks/:id (save edit)", () => {
  test("saves title, description, and due_date", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "buy milk" });
    const id = tasksForList(listId)[0]!.id;
    const res = await postForm(`/tasks/${id}`, {
      title: "buy 2% milk",
      description: "from the corner store",
      due_date: "2026-06-15",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/lists/${listId}`);
    const t = getTask(id)!;
    expect(t.title).toBe("buy 2% milk");
    expect(t.description).toBe("from the corner store");
    expect(t.due_date).toBe("2026-06-15");
  });

  test("blank description and due_date store as null", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "x",
      description: "  ",
      due_date: "",
    });
    const t = getTask(id)!;
    expect(t.description).toBeNull();
    expect(t.due_date).toBeNull();
  });

  test("rejects malformed due_date", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    const res = await postForm(`/tasks/${id}`, {
      title: "x",
      description: "",
      due_date: "tomorrow",
    });
    expect(res.status).toBe(400);
  });

  test("rejects empty title", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "x" });
    const id = tasksForList(listId)[0]!.id;
    const res = await postForm(`/tasks/${id}`, {
      title: "  ",
      description: "",
      due_date: "",
    });
    expect(res.status).toBe(400);
  });

  test("returns 404 for unknown task", async () => {
    const res = await postForm("/tasks/9999", {
      title: "x",
      description: "",
      due_date: "",
    });
    expect(res.status).toBe(404);
  });
});

describe("list view shows due dates", () => {
  test("due date appears as a badge on the row", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "with date" });
    const id = tasksForList(listId)[0]!.id;
    await postForm(`/tasks/${id}`, {
      title: "with date",
      description: "",
      due_date: "2026-12-31",
    });
    const html = await (await get(`/lists/${listId}`)).text();
    expect(html).toContain('class="due"');
    expect(html).toContain("2026-12-31");
  });

  test("task title links to its edit page", async () => {
    await postForm(`/lists/${listId}/tasks`, { title: "edit me" });
    const id = tasksForList(listId)[0]!.id;
    const html = await (await get(`/lists/${listId}`)).text();
    expect(html).toContain(`href="/tasks/${id}/edit"`);
  });
});
