import type { Context } from "hono";
import { Hono } from "hono";
import { getInboxItem } from "../db/inbox.ts";
import { getList } from "../db/lists.ts";
import {
  activeTasksWithDueDate,
  createTask,
  deleteTask,
  getTask,
  hasDoneTasks,
  reorderTasks,
  tasksForList,
  toggleDone,
  updateTask,
} from "../db/tasks.ts";
import {
  DuePage,
  EditTaskPage,
  ListPage,
  TasksFragment,
} from "../views/tasks.tsx";

export const tasksRouter = new Hono();

function showDoneFromQuery(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

function isHxRequest(c: Context): boolean {
  return c.req.header("HX-Request") === "true";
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

function renderTasksFragment(listId: number, showDone: boolean) {
  return (
    <TasksFragment
      listId={listId}
      tasks={tasksForList(listId, showDone)}
      showDone={showDone}
      hasDone={hasDoneTasks(listId)}
    />
  );
}

tasksRouter.get("/due", (c) => {
  const today = new Date().toISOString().slice(0, 10);
  return c.html(<DuePage tasks={activeTasksWithDueDate()} today={today} />);
});

tasksRouter.get("/lists/:id", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const list = getList(id);
  if (!list) return c.text("not found", 404);
  const showDone = showDoneFromQuery(c.req.query("show_done"));
  return c.html(
    <ListPage
      list={list}
      tasks={tasksForList(id, showDone)}
      showDone={showDone}
      hasDone={hasDoneTasks(id)}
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
  return c.html(renderTasksFragment(listId, showDone));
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
  toggleDone(id);
  if (isHxRequest(c)) {
    const showDone = showDoneFromQuery(c.req.query("show_done"));
    return c.html(renderTasksFragment(task.list_id, showDone));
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
  return c.html(<EditTaskPage task={task} list={list} origin={origin} />);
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

  updateTask(id, { title, description, due_date });
  return c.redirect(`/lists/${task.list_id}`, 303);
});

tasksRouter.post("/tasks/:id/delete", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const task = getTask(id);
  if (!task) return c.text("not found", 404);
  deleteTask(id);
  if (isHxRequest(c)) {
    const showDone = showDoneFromQuery(c.req.query("show_done"));
    return c.html(renderTasksFragment(task.list_id, showDone));
  }
  return redirectBack(c, `/lists/${task.list_id}`);
});
