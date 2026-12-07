import type { Context } from "hono";
import { Hono } from "hono";
import {
  createInboxItem,
  getInboxItem,
  type InboxItemRow,
  markProcessed,
  setInboxItemOwner,
} from "../db/inbox.ts";
import { getList, type ListRow } from "../db/lists.ts";
import { createTask, tasksFromInboxItem } from "../db/tasks.ts";
import { ownerFromForm } from "../db/users.ts";
import {
  familyInboxItems,
  familyLists,
  familyMembers,
  familyTasksByOwner,
  filingTargets,
  myInboxItems,
  unownedFamilyTasks,
  visibleLists,
} from "../db/visible.ts";
import { FamilyPage, InboxPage, ProcessPage } from "../views/inbox.tsx";

export const inboxRouter = new Hono();

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Where an item lives: done with a family item, you land on /family.
function homeOf(item: InboxItemRow): string {
  return item.user_id === null ? "/family" : "/inbox";
}

// Redirects back to the page that submitted (via Referer), else `fallback`.
function redirectBack(c: Context, fallback: string): Response {
  const ref = c.req.header("referer");
  if (ref) {
    try {
      const url = new URL(ref);
      return c.redirect(url.pathname + url.search, 303);
    } catch {
      /* fall through */
    }
  }
  return c.redirect(fallback, 303);
}

// A family item can only become a task on a family list.
function fileableTo(item: InboxItemRow, list: ListRow): boolean {
  return item.user_id !== null || list.user_id === null;
}

inboxRouter.get("/", (c) => c.redirect("/inbox", 302));

inboxRouter.get("/inbox", (c) => {
  const user = c.get("user");
  return c.html(
    <InboxPage
      user={user}
      items={myInboxItems(user)}
      lists={visibleLists(user)}
    />,
  );
});

inboxRouter.get("/family", (c) => {
  const user = c.get("user");
  const today = todayIso();
  return c.html(
    <FamilyPage
      user={user}
      items={familyInboxItems(user)}
      familyLists={familyLists(user)}
      unowned={unownedFamilyTasks(user, today)}
      byOwner={familyTasksByOwner(user, today)}
      members={familyMembers(user)}
      today={today}
    />,
  );
});

// `to=family` captures into the family inbox; `to=mine` (or nothing) into
// the current user's.
inboxRouter.post("/inbox", async (c) => {
  const form = await c.req.formData();
  const raw = String(form.get("raw_content") ?? "").trim();
  if (raw.length === 0) return c.text("raw_content required", 400);
  const to = String(form.get("to") ?? "mine");
  if (to !== "mine" && to !== "family") return c.text("bad to", 400);
  createInboxItem("text", raw, to === "family" ? null : c.get("user").id);
  // Capture is global — redirect back to whichever page submitted, falling
  // back to /inbox if Referer is missing or off-origin.
  return redirectBack(c, "/inbox");
});

inboxRouter.get("/inbox/:id", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);
  const tasks = tasksFromInboxItem(id);
  const listNames = new Map<number, string>();
  for (const t of tasks) {
    const list = getList(t.list_id);
    if (list) listNames.set(list.id, list.name);
  }
  return c.html(
    <ProcessPage
      user={c.get("user")}
      item={item}
      lists={filingTargets(c.get("user"), item)}
      tasks={tasks}
      listNames={listNames}
      members={familyMembers(c.get("user"))}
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
  const list = getList(listId);
  if (!list) return c.text("list not found", 404);
  if (!fileableTo(item, list)) {
    return c.text("family items go on family lists", 400);
  }

  const dueRaw = String(form.get("due_date") ?? "").trim();
  let dueDate: string | null = null;
  if (dueRaw.length > 0) {
    if (!ISO_DATE.test(dueRaw)) return c.text("bad due_date", 400);
    dueDate = dueRaw;
  }

  // Only kept on a family list; createTask drops it on a private one.
  const ownerId = ownerFromForm(String(form.get("owner_id") ?? ""));
  if (ownerId === undefined) return c.text("bad owner_id", 400);

  createTask(listId, title, {
    originInboxId: id,
    dueDate,
    atTop: true,
    ownerId,
  });

  if (c.req.query("finish") === "1") {
    markProcessed(id);
    return c.redirect(homeOf(item), 303);
  }
  return c.redirect(`/inbox/${id}`, 303);
});

inboxRouter.post("/inbox/:id/process", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);
  markProcessed(id);
  return c.redirect(homeOf(item), 303);
});

inboxRouter.post("/inbox/:id/accept", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);

  const form = await c.req.formData();
  const listId = Number(form.get("list_id"));
  if (!Number.isInteger(listId)) return c.text("bad list_id", 400);
  const list = getList(listId);
  if (!list) return c.text("list not found", 404);
  if (!fileableTo(item, list)) {
    return c.text("family items go on family lists", 400);
  }

  const firstLine =
    item.raw_content.split(/\r?\n/, 1)[0]?.slice(0, 200) ?? "";
  const title = firstLine.trim();
  if (title.length === 0) return c.text("empty title", 400);

  createTask(listId, title, { originInboxId: id, atTop: true });
  markProcessed(id);
  return redirectBack(c, homeOf(item));
});

// Moves an item between the family inbox (`to=family`) and the current
// user's (`to=mine`), for captures that landed in the wrong one.
inboxRouter.post("/inbox/:id/move", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const item = getInboxItem(id);
  if (!item) return c.text("not found", 404);
  const form = await c.req.formData();
  const to = String(form.get("to") ?? "");
  if (to !== "mine" && to !== "family") return c.text("bad to", 400);
  setInboxItemOwner(id, to === "family" ? null : c.get("user").id);
  return redirectBack(c, homeOf(item));
});
