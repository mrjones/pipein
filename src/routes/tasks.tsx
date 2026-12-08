import type { Context } from "hono";
import { Hono } from "hono";
import { getInboxItem } from "../db/inbox.ts";
import { getList, takesOwners } from "../db/lists.ts";
import {
  createTask,
  deleteTask,
  doneTasksForList,
  getTask,
  hasOlderDoneTasks,
  hasSnoozedTasks,
  reorderTasks,
  setTaskOwner,
  tasksForList,
  toggleDone,
  updateTask,
} from "../db/tasks.ts";
import { ownerFromForm, type UserRow } from "../db/users.ts";
import {
  familyMembers,
  myDoneThisWeek,
  myTasks,
  visibleDueTasks,
} from "../db/visible.ts";
import {
  DuePage,
  EditTaskPage,
  ListPage,
  MyTasksPage,
  type OwnerNames,
  ownerNamesOf,
  TASKS_AREA_ID,
  TasksFragment,
} from "../views/tasks.tsx";

export const tasksRouter = new Hono();

function showDoneFromQuery(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

function showSnoozedFromQuery(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function isHxRequest(c: Context): boolean {
  return c.req.header("HX-Request") === "true";
}

// An HTMX request from a list page, which swaps #tasks-area with the
// fragment. /me's tick buttons target their own area and get the usual
// redirect back, which HTMX follows and picks the area out of.
function isTasksAreaRequest(c: Context): boolean {
  return isHxRequest(c) && c.req.header("HX-Target") === TASKS_AREA_ID;
}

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

// Family to-do list pages show each task's owner; private lists and
// collections don't.
function ownerNamesFor(user: UserRow, listId: number): OwnerNames | null {
  const list = getList(listId);
  if (!list || !takesOwners(list)) return null;
  return ownerNamesOf(familyMembers(user));
}

function renderTasksFragment(
  c: Context,
  listId: number,
  showDone: boolean,
  showSnoozed: boolean,
) {
  const today = todayIso();
  return (
    <TasksFragment
      listId={listId}
      tasks={tasksForList(listId, { includeSnoozed: showSnoozed, today })}
      doneTasks={doneTasksForList(listId, showDone)}
      showDone={showDone}
      showSnoozed={showSnoozed}
      hasOlderDone={hasOlderDoneTasks(listId)}
      hasSnoozed={hasSnoozedTasks(listId, today)}
      today={today}
      ownerNames={ownerNamesFor(c.get("user"), listId)}
    />
  );
}

tasksRouter.get("/due", (c) => {
  const today = todayIso();
  const user = c.get("user");
  return c.html(
    <DuePage
      user={user}
      tasks={visibleDueTasks(user, today)}
      today={today}
    />,
  );
});

tasksRouter.get("/me", (c) => {
  const today = todayIso();
  const user = c.get("user");
  return c.html(
    <MyTasksPage
      user={user}
      tasks={myTasks(user, today)}
      doneTasks={myDoneThisWeek(user)}
      today={today}
    />,
  );
});

tasksRouter.get("/lists/:id", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const list = getList(id);
  if (!list) return c.text("not found", 404);
  const showDone = showDoneFromQuery(c.req.query("show_done"));
  const showSnoozed = showSnoozedFromQuery(c.req.query("show_snoozed"));
  const today = todayIso();
  return c.html(
    <ListPage
      user={c.get("user")}
      list={list}
      tasks={tasksForList(id, { includeSnoozed: showSnoozed, today })}
      doneTasks={doneTasksForList(id, showDone)}
      showDone={showDone}
      showSnoozed={showSnoozed}
      hasOlderDone={hasOlderDoneTasks(id)}
      hasSnoozed={hasSnoozedTasks(id, today)}
      today={today}
      ownerNames={ownerNamesFor(c.get("user"), id)}
    />,
  );
});

tasksRouter.post("/lists/:id/tasks", async (c) => {
  const listId = Number(c.req.param("id"));
  if (!Number.isInteger(listId)) return c.text("bad id", 400);
  if (!getList(listId)) return c.text("not found", 404);
  const form = await c.req.formData();
  const title = String(form.get("title") ?? "").trim();
  if (title.length === 0) return c.text("title required", 400);
  createTask(listId, title);
  const showDone = showDoneFromQuery(c.req.query("show_done"));
  const showSnoozed = showSnoozedFromQuery(c.req.query("show_snoozed"));
  return c.html(renderTasksFragment(c, listId, showDone, showSnoozed));
});

tasksRouter.post("/tasks/order", async (c) => {
  const form = await c.req.formData();
  const ids = form
    .getAll("id")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n));
  if (ids.length === 0) return c.text("no ids", 400);
  reorderTasks(ids);
  return new Response(null, { status: 204 });
});

tasksRouter.post("/tasks/:id/toggle", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const task = getTask(id);
  if (!task) return c.text("not found", 404);
  toggleDone(id, c.get("user").id);
  if (isTasksAreaRequest(c)) {
    const showDone = showDoneFromQuery(c.req.query("show_done"));
    const showSnoozed = showSnoozedFromQuery(c.req.query("show_snoozed"));
    return c.html(renderTasksFragment(c, task.list_id, showDone, showSnoozed));
  }
  return redirectBack(c, `/lists/${task.list_id}`);
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

tasksRouter.get("/tasks/:id/edit", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const task = getTask(id);
  if (!task) return c.text("not found", 404);
  const list = getList(task.list_id);
  if (!list) return c.text("list not found", 404);
  const origin = task.origin_inbox_id ? getInboxItem(task.origin_inbox_id) : null;
  return c.html(
    <EditTaskPage
      user={c.get("user")}
      task={task}
      list={list}
      origin={origin}
      members={takesOwners(list) ? familyMembers(c.get("user")) : null}
    />,
  );
});

tasksRouter.post("/tasks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const task = getTask(id);
  if (!task) return c.text("not found", 404);

  const form = await c.req.formData();
  const title = String(form.get("title") ?? "").trim();
  if (title.length === 0) return c.text("title required", 400);

  const descriptionRaw = String(form.get("description") ?? "").trim();
  const description = descriptionRaw.length === 0 ? null : descriptionRaw;

  const dueRaw = String(form.get("due_date") ?? "").trim();
  let due_date: string | null = null;
  if (dueRaw.length > 0) {
    if (!ISO_DATE.test(dueRaw)) return c.text("bad due_date", 400);
    due_date = dueRaw;
  }

  const snoozeRaw = String(form.get("snooze_until") ?? "").trim();
  let snooze_until: string | null = null;
  if (snoozeRaw.length > 0) {
    if (!ISO_DATE.test(snoozeRaw)) return c.text("bad snooze_until", 400);
    snooze_until = snoozeRaw;
  }

  // The owner field is only on the form for a family to-do list; without
  // it the owner is left alone.
  const ownerRaw = form.get("owner_id");
  const ownerId =
    ownerRaw === null ? null : ownerFromForm(String(ownerRaw));
  if (ownerId === undefined) return c.text("bad owner_id", 400);

  updateTask(id, { title, description, due_date, snooze_until });
  if (ownerRaw !== null) setTaskOwner(id, ownerId);
  return c.redirect(`/lists/${task.list_id}`, 303);
});

// Gives a task to someone (`owner_id` = their user id) or to nobody
// (`owner_id` empty), in one click from /family or /me. On a private list
// or a collection the owner is ignored (see clearDisallowedOwners). Lands
// back on the page.
tasksRouter.post("/tasks/:id/owner", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  if (!getTask(id)) return c.text("not found", 404);
  const form = await c.req.formData();
  const raw = form.get("owner_id");
  if (raw === null) return c.text("owner_id required", 400);
  const ownerId = ownerFromForm(String(raw));
  if (ownerId === undefined) return c.text("bad owner_id", 400);
  setTaskOwner(id, ownerId);
  return redirectBack(c, "/family");
});

tasksRouter.post("/tasks/:id/delete", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const task = getTask(id);
  if (!task) return c.text("not found", 404);
  deleteTask(id);
  if (isHxRequest(c)) {
    const showDone = showDoneFromQuery(c.req.query("show_done"));
    const showSnoozed = showSnoozedFromQuery(c.req.query("show_snoozed"));
    return c.html(renderTasksFragment(c, task.list_id, showDone, showSnoozed));
  }
  return redirectBack(c, `/lists/${task.list_id}`);
});
