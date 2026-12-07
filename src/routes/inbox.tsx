import { Hono } from "hono";
import {
  createInboxItem,
  getInboxItem,
  listInboxItems,
  markProcessed,
} from "../db/inbox.ts";
import { allLists, getList } from "../db/lists.ts";
import { createTask, tasksFromInboxItem } from "../db/tasks.ts";
import { InboxPage, ProcessPage } from "../views/inbox.tsx";

export const inboxRouter = new Hono();

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

inboxRouter.get("/", (c) => c.redirect("/inbox", 302));

inboxRouter.get("/inbox", (c) => {
  const items = listInboxItems("unprocessed");
  return c.html(
    <InboxPage user={c.get("user")} items={items} lists={allLists()} />,
  );
});

inboxRouter.post("/inbox", async (c) => {
  const form = await c.req.formData();
  const raw = String(form.get("raw_content") ?? "").trim();
  if (raw.length === 0) return c.text("raw_content required", 400);
  createInboxItem("text", raw);
  // Capture is global — redirect back to whichever page submitted, falling
  // back to /inbox if Referer is missing or off-origin.
  const ref = c.req.header("referer");
  if (ref) {
    try {
      const url = new URL(ref);
      return c.redirect(url.pathname + url.search, 303);
    } catch {
      /* fall through */
    }
  }
  return c.redirect("/inbox", 303);
});

inboxRouter.get("/inbox/:id", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);
  return c.html(
    <ProcessPage
      user={c.get("user")}
      item={item}
      lists={allLists()}
      tasks={tasksFromInboxItem(id)}
    />,
  );
});

inboxRouter.post("/inbox/:id/tasks", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);

  const form = await c.req.formData();
  const title = String(form.get("title") ?? "").trim();
  if (title.length === 0) return c.text("title required", 400);

  const listId = Number(form.get("list_id"));
  if (!Number.isInteger(listId)) return c.text("bad list_id", 400);
  if (!getList(listId)) return c.text("list not found", 404);

  const dueRaw = String(form.get("due_date") ?? "").trim();
  let dueDate: string | null = null;
  if (dueRaw.length > 0) {
    if (!ISO_DATE.test(dueRaw)) return c.text("bad due_date", 400);
    dueDate = dueRaw;
  }

  createTask(listId, title, { originInboxId: id, dueDate, atTop: true });

  if (c.req.query("finish") === "1") {
    markProcessed(id);
    return c.redirect("/inbox", 303);
  }
  return c.redirect(`/inbox/${id}`, 303);
});

inboxRouter.post("/inbox/:id/process", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  if (!getInboxItem(id)) return c.text("not found", 404);
  markProcessed(id);
  return c.redirect("/inbox", 303);
});

inboxRouter.post("/inbox/:id/accept", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);

  const form = await c.req.formData();
  const listId = Number(form.get("list_id"));
  if (!Number.isInteger(listId)) return c.text("bad list_id", 400);
  if (!getList(listId)) return c.text("list not found", 404);

  const firstLine =
    item.raw_content.split(/\r?\n/, 1)[0]?.slice(0, 200) ?? "";
  const title = firstLine.trim();
  if (title.length === 0) return c.text("empty title", 400);

  createTask(listId, title, { originInboxId: id, atTop: true });
  markProcessed(id);

  const ref = c.req.header("referer");
  if (ref) {
    try {
      const url = new URL(ref);
      return c.redirect(url.pathname + url.search, 303);
    } catch {
      /* fall through */
    }
  }
  return c.redirect("/inbox", 303);
});
