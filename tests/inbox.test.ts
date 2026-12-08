import { beforeEach, describe, expect, test } from "bun:test";
import {
  getInboxItem,
  listInboxItems,
  unprocessedCount,
} from "../src/db/inbox.ts";
import { createList } from "../src/db/lists.ts";
import {
  tasksForList,
  tasksFromInboxItem,
} from "../src/db/tasks.ts";
import { get, postForm, resetDb, request } from "./helpers.ts";

beforeEach(() => {
  resetDb();
});

describe("GET /inbox", () => {
  test("renders the empty state and capture form", async () => {
    const html = await (await get("/inbox")).text();
    expect(html).toContain("Inbox is empty");
    expect(html).toContain('name="raw_content"');
  });

  test("capture textarea submits on plain enter (and not when modifiers are held)", async () => {
    const html = await (await get("/inbox")).text();
    // plain Enter with no shift/ctrl/meta/alt triggers requestSubmit
    expect(html).toMatch(
      /onkeydown=.*key === &#39;Enter&#39;.*!event\.shiftKey.*!event\.ctrlKey.*!event\.metaKey.*!event\.altKey.*requestSubmit/,
    );
    // placeholder hints at the new behavior
    expect(html).toContain("(enter to submit)");
    expect(html).not.toContain("(shift+enter to submit)");
  });

  test("init.js wires '/' to focus the global capture textarea", async () => {
    const js = await (await get("/static/init.js")).text();
    expect(js).toContain('e.key !== "/"');
    expect(js).toContain('form.capture.global textarea');
    expect(js).toContain("isEditableTarget");
  });

  test("init.js htmx:afterSettle handler re-scans the whole document, not e.detail.target", async () => {
    // Regression: with outerHTML swaps, e.detail.target is the detached old
    // element, so init code that walks only that subtree never finds the new
    // Sortable container. The handler must walk the document instead.
    const js = await (await get("/static/init.js")).text();
    expect(js).toMatch(
      /htmx:afterSettle[\s\S]{0,200}initSortable\(\s*\)/,
    );
    expect(js).not.toMatch(
      /htmx:afterSettle[\s\S]{0,120}initSortable\(\s*e\.detail\.target/,
    );
  });
});

describe("POST /inbox (capture)", () => {
  test("creates an unprocessed item with source=text and redirects", async () => {
    const res = await postForm("/inbox", { raw_content: "buy milk" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
    const items = listInboxItems("unprocessed");
    expect(items).toHaveLength(1);
    expect(items[0]!.raw_content).toBe("buy milk");
    expect(items[0]!.source).toBe("text");
    expect(items[0]!.status).toBe("unprocessed");
  });

  test("rejects empty raw_content", async () => {
    const res = await postForm("/inbox", { raw_content: "  " });
    expect(res.status).toBe(400);
    expect(unprocessedCount()).toBe(0);
  });

  test("trims surrounding whitespace", async () => {
    await postForm("/inbox", { raw_content: "  hello\n\n  " });
    expect(listInboxItems("unprocessed")[0]!.raw_content).toBe("hello");
  });
});

describe("sidenav inbox link", () => {
  test("shows unprocessed count on every page", async () => {
    await postForm("/inbox", { raw_content: "first" });
    await postForm("/inbox", { raw_content: "second" });
    const html = await (await get("/inbox")).text();
    expect(html).toContain('href="/inbox"');
    expect(html).toContain(">2<");
  });

  test("badge has 'active' class when unprocessed > 0", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const html = await (await get("/inbox")).text();
    expect(html).toContain("badge active");
  });

  test("badge plain when nothing unprocessed", async () => {
    const html = await (await get("/lists")).text();
    expect(html).toContain('class="badge"');
    expect(html).not.toContain("badge active");
  });
});

describe("layout chrome", () => {
  test("global capture bar appears on every page", async () => {
    const inboxHtml = await (await get("/inbox")).text();
    const listsHtml = await (await get("/lists")).text();
    expect(inboxHtml).toContain("capture-bar");
    expect(listsHtml).toContain("capture-bar");
    expect(inboxHtml).toContain('name="raw_content"');
    expect(listsHtml).toContain('name="raw_content"');
  });

  test("sidenav appears on every page with brand and inbox", async () => {
    const html = await (await get("/inbox")).text();
    expect(html).toContain('id="sidenav"');
    expect(html).toContain("pipein");
    expect(html).toContain('href="/inbox"');
    expect(html).toContain('href="/lists"');
  });

  test("favicon link is in head and file is served", async () => {
    const html = await (await get("/inbox")).text();
    expect(html).toContain('href="/static/favicon.svg"');
    expect(html).toContain('rel="icon"');
    const res = await get("/static/favicon.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("svg");
    const svg = await res.text();
    expect(svg).toContain("<svg");
  });

  test("active class is applied to the current page in sidenav", async () => {
    const inboxHtml = await (await get("/inbox")).text();
    expect(inboxHtml).toMatch(
      /href="\/inbox"[^>]*class="nav-item active"|class="nav-item active"[^>]*href="\/inbox"/,
    );
  });

  // Usability round 1: "open the app, type" needs no click, but only on
  // /inbox (the page / lands on); other pages are for reading and ticking.
  test("the capture box has autofocus on /inbox and nowhere else", async () => {
    const captureBox = (html: string) =>
      html.match(/<textarea name="raw_content"[^>]*>/)?.[0] ?? "";
    expect(captureBox(await (await get("/inbox")).text())).toContain(
      "autofocus",
    );
    const list = createList("Errands");
    await postForm("/inbox", { raw_content: "party next week" });
    const itemId = listInboxItems("unprocessed")[0]!.id;
    for (const path of [
      "/family",
      "/me",
      "/due",
      `/lists/${list.id}`,
      "/lists",
      "/settings",
      `/inbox/${itemId}`,
    ]) {
      const box = captureBox(await (await get(path)).text());
      expect(box).toContain('name="raw_content"');
      expect(box).not.toContain("autofocus");
    }
  });

  test("the capture button and a list page's add button are primary buttons", async () => {
    const inbox = await (await get("/inbox")).text();
    expect(inbox).toMatch(
      /<form class="capture global"[\s\S]*?<button type="submit" class="primary">capture<\/button>/,
    );
    const list = createList("Errands");
    const page = await (await get(`/lists/${list.id}`)).text();
    expect(page).toContain('<button type="submit" class="primary">add</button>');
    const css = await (await get("/static/style.css")).text();
    expect(css).toContain("button.primary {");
    expect(css).toContain("button.primary:hover");
    expect(css).toContain("button.primary:focus-visible");
  });

  test("capture redirects back to the page that submitted", async () => {
    const res = await request("/inbox", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: "http://localhost/lists/42",
      },
      body: "raw_content=hello",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/lists/42");
  });

  test("capture redirects to /inbox when no Referer", async () => {
    const res = await request("/inbox", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "raw_content=hello",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
  });
});

describe("GET /inbox/:id (process page)", () => {
  test("renders the raw content, list dropdown, and the three action buttons in order", async () => {
    await postForm("/inbox", { raw_content: "party next week" });
    const id = listInboxItems("unprocessed")[0]!.id;
    createList("Errands");
    const html = await (await get(`/inbox/${id}`)).text();
    expect(html).toContain("party next week");
    expect(html).toContain('name="title"');
    expect(html).toContain("Errands");
    expect(html).toContain(`/inbox/${id}/tasks?finish=1`);
    expect(html).toContain(`/inbox/${id}/process`);

    const idxAddFinish = html.indexOf("add task &amp; discard");
    const idxAdd = html.indexOf("add task &amp; don&#39;t discard");
    const idxNoTask = html.indexOf("discard (no task)");
    expect(idxAddFinish).toBeGreaterThan(-1);
    expect(idxAdd).toBeGreaterThan(idxAddFinish);
    expect(idxNoTask).toBeGreaterThan(idxAdd);
  });

  test("discard-no-task button is shown even when no lists exist", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const html = await (await get(`/inbox/${id}`)).text();
    expect(html).toContain("Create a");
    expect(html).toContain("discard (no task)");
    expect(html).toContain(`/inbox/${id}/process`);
  });

  test("title field is pre-filled from first line of raw_content", async () => {
    await postForm("/inbox", {
      raw_content: "buy gift for J\nalso pick up card",
    });
    const id = listInboxItems("unprocessed")[0]!.id;
    createList("L");
    const html = await (await get(`/inbox/${id}`)).text();
    expect(html).toContain('value="buy gift for J"');
  });

  test("returns 404 for unknown item", async () => {
    const res = await get("/inbox/9999");
    expect(res.status).toBe(404);
  });

  test("warns when no lists exist", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const html = await (await get(`/inbox/${id}`)).text();
    expect(html).toContain("Create a");
  });
});

describe("POST /inbox/:id/tasks", () => {
  test("creates a task linked back to the inbox item", async () => {
    await postForm("/inbox", { raw_content: "party next week" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const listId = createList("Errands").id;

    const res = await postForm(`/inbox/${inboxId}/tasks`, {
      title: "buy gift",
      list_id: String(listId),
      due_date: "",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/inbox/${inboxId}`);

    const tasks = tasksFromInboxItem(inboxId);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.title).toBe("buy gift");
    expect(tasks[0]!.list_id).toBe(listId);
    expect(tasks[0]!.origin_inbox_id).toBe(inboxId);
  });

  test("captures an optional due date on creation", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const listId = createList("L").id;
    await postForm(`/inbox/${inboxId}/tasks`, {
      title: "x",
      list_id: String(listId),
      due_date: "2026-09-01",
    });
    expect(tasksFromInboxItem(inboxId)[0]!.due_date).toBe("2026-09-01");
  });

  test("rejects unknown list", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const res = await postForm(`/inbox/${inboxId}/tasks`, {
      title: "x",
      list_id: "9999",
      due_date: "",
    });
    expect(res.status).toBe(404);
  });

  test("rejects malformed due_date", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const listId = createList("L").id;
    const res = await postForm(`/inbox/${inboxId}/tasks`, {
      title: "x",
      list_id: String(listId),
      due_date: "soon",
    });
    expect(res.status).toBe(400);
  });

  test("tasks created from the process page also land at the top", async () => {
    const listId = createList("L").id;
    await postForm(`/lists/${listId}/tasks`, { title: "older" });
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    await postForm(`/inbox/${inboxId}/tasks`, {
      title: "from-process",
      list_id: String(listId),
      due_date: "",
    });
    const titles = tasksForList(listId).map((t) => t.title);
    expect(titles[0]).toBe("from-process");
  });

  test("?finish=1 creates the task AND marks the item processed", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const listId = createList("L").id;
    const res = await postForm(`/inbox/${inboxId}/tasks?finish=1`, {
      title: "the only task",
      list_id: String(listId),
      due_date: "",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
    expect(tasksFromInboxItem(inboxId)).toHaveLength(1);
    expect(getInboxItem(inboxId)!.status).toBe("processed");
  });

  test("inbox item stays unprocessed while tasks are created", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const listId = createList("L").id;
    await postForm(`/inbox/${inboxId}/tasks`, {
      title: "a",
      list_id: String(listId),
      due_date: "",
    });
    await postForm(`/inbox/${inboxId}/tasks`, {
      title: "b",
      list_id: String(listId),
      due_date: "",
    });
    expect(getInboxItem(inboxId)!.status).toBe("unprocessed");
    expect(tasksForList(listId)).toHaveLength(2);
  });
});

describe("POST /inbox/:id/process", () => {
  test("marks the item processed and sets processed_at", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const res = await postForm(`/inbox/${id}/process`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
    const item = getInboxItem(id)!;
    expect(item.status).toBe("processed");
    expect(item.processed_at).not.toBeNull();
    expect(unprocessedCount()).toBe(0);
  });
});

describe("inbox listing preview", () => {
  test("only the first line of raw_content appears in the listing", async () => {
    await postForm("/inbox", {
      raw_content: "first line preview\nsecond line should be hidden",
    });
    const html = await (await get("/inbox")).text();
    expect(html).toContain("first line preview");
    expect(html).not.toContain("second line should be hidden");
  });

  test(".raw span has overflow/ellipsis CSS hooks", async () => {
    // Full content is still in the DB / detail page; only the listing is clipped.
    await postForm("/inbox", { raw_content: "anything" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const detail = await (await get(`/inbox/${id}`)).text();
    expect(detail).toContain("anything");
    const css = await (await get("/static/style.css")).text();
    expect(css).toMatch(/\.raw\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe("inbox list quick actions", () => {
  test("inbox listing shows a quick 'discard' action per item", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const html = await (await get("/inbox")).text();
    expect(html).toContain(`action="/inbox/${id}/process"`);
    expect(html).toContain(">discard<");
    expect(html).not.toContain(">delete<");
  });

  test("inbox listing shows an accept dropdown when lists exist", async () => {
    const listId = createList("Errands").id;
    await postForm("/inbox", { raw_content: "x" });
    const id = listInboxItems("unprocessed")[0]!.id;
    const html = await (await get("/inbox")).text();
    expect(html).toContain(`action="/inbox/${id}/accept"`);
    expect(html).toContain(`value="${listId}"`);
    expect(html).toContain("Errands");
  });

  test("accept dropdown is hidden when no lists exist", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const html = await (await get("/inbox")).text();
    expect(html).not.toContain("/accept");
  });
});

describe("POST /inbox/:id/accept", () => {
  test("creates a task on the chosen list, links origin, marks processed", async () => {
    const listId = createList("Errands").id;
    await postForm("/inbox", { raw_content: "buy milk" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;

    const res = await postForm(`/inbox/${inboxId}/accept`, {
      list_id: String(listId),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
    expect(getInboxItem(inboxId)!.status).toBe("processed");

    const tasks = tasksFromInboxItem(inboxId);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.title).toBe("buy milk");
    expect(tasks[0]!.list_id).toBe(listId);
    expect(tasks[0]!.origin_inbox_id).toBe(inboxId);
  });

  test("accepted tasks land at the top of the list", async () => {
    const listId = createList("Errands").id;
    // Pre-populate the list with two existing tasks (manual creation, bottom).
    await postForm(`/lists/${listId}/tasks`, { title: "older A" });
    await postForm(`/lists/${listId}/tasks`, { title: "older B" });
    // Now accept from inbox.
    await postForm("/inbox", { raw_content: "newly accepted" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    await postForm(`/inbox/${inboxId}/accept`, { list_id: String(listId) });
    const titles = tasksForList(listId).map((t) => t.title);
    expect(titles[0]).toBe("newly accepted");
    expect(titles).toEqual(["newly accepted", "older A", "older B"]);
  });

  test("multiple accepts land newest-on-top", async () => {
    const listId = createList("L").id;
    for (const s of ["first", "second", "third"]) {
      await postForm("/inbox", { raw_content: s });
      const inboxId = listInboxItems("unprocessed")[0]!.id;
      await postForm(`/inbox/${inboxId}/accept`, { list_id: String(listId) });
    }
    expect(tasksForList(listId).map((t) => t.title)).toEqual([
      "third",
      "second",
      "first",
    ]);
  });

  test("title comes from the first line of raw_content (truncated)", async () => {
    const listId = createList("L").id;
    await postForm("/inbox", {
      raw_content: "first line — gets used\nsecond line ignored",
    });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    await postForm(`/inbox/${inboxId}/accept`, { list_id: String(listId) });
    expect(tasksFromInboxItem(inboxId)[0]!.title).toBe(
      "first line — gets used",
    );
  });

  test("redirects back via Referer when present", async () => {
    const listId = createList("L").id;
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const res = await request(`/inbox/${inboxId}/accept`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: "http://localhost/inbox",
      },
      body: `list_id=${listId}`,
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/inbox");
  });

  test("rejects unknown list", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const res = await postForm(`/inbox/${inboxId}/accept`, {
      list_id: "9999",
    });
    expect(res.status).toBe(404);
  });

  test("rejects unknown inbox item", async () => {
    const listId = createList("L").id;
    const res = await postForm("/inbox/9999/accept", {
      list_id: String(listId),
    });
    expect(res.status).toBe(404);
  });

  test("rejects bad list_id", async () => {
    await postForm("/inbox", { raw_content: "x" });
    const inboxId = listInboxItems("unprocessed")[0]!.id;
    const res = await postForm(`/inbox/${inboxId}/accept`, {
      list_id: "not-a-number",
    });
    expect(res.status).toBe(400);
  });
});

