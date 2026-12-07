import type { FC } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import type { ListRow } from "../db/lists.ts";
import type { DueTaskRow, TaskRow } from "../db/tasks.ts";
import type { UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

function rowState(task: TaskRow, today: string): "done" | "snoozed" | "active" {
  if (task.done === 1) return "done";
  if (task.snooze_until && task.snooze_until > today) return "snoozed";
  return "active";
}

const TaskRowItem: FC<{
  task: TaskRow;
  showDone: boolean;
  showSnoozed: boolean;
  today: string;
}> = ({ task, showDone, showSnoozed, today }) => {
  const state = rowState(task, today);
  const stateParams = `show_done=${showDone ? 1 : 0}&show_snoozed=${
    showSnoozed ? 1 : 0
  }`;
  const classes = ["task"];
  if (state === "done") classes.push("done");
  if (state === "snoozed") classes.push("snoozed");
  return (
    <li class={classes.join(" ")} data-id={task.id}>
      <span class="drag" aria-label="reorder">
        ⋮⋮
      </span>
      <button
        class="check"
        aria-label={task.done === 1 ? "mark not done" : "mark done"}
        hx-post={`/tasks/${task.id}/toggle?${stateParams}`}
        hx-target="#tasks-area"
        hx-swap="outerHTML"
      >
        {task.done === 1 ? "✓" : "○"}
      </button>
      <a class="title" href={`/tasks/${task.id}/edit`}>
        {task.title}
      </a>
      {state === "snoozed" && (
        <span class="snooze-until">snoozed until {task.snooze_until}</span>
      )}
      {task.due_date ? <span class="due">{task.due_date}</span> : null}
      <button
        class="danger"
        hx-post={`/tasks/${task.id}/delete?${stateParams}`}
        hx-target="#tasks-area"
        hx-swap="outerHTML"
      >
        delete
      </button>
    </li>
  );
};

function toggleHref(
  flip: "done" | "snoozed",
  showDone: boolean,
  showSnoozed: boolean,
): string {
  const nextDone = flip === "done" ? !showDone : showDone;
  const nextSnoozed = flip === "snoozed" ? !showSnoozed : showSnoozed;
  return `?show_done=${nextDone ? 1 : 0}&show_snoozed=${nextSnoozed ? 1 : 0}`;
}

export const TasksFragment: FC<{
  listId: number;
  tasks: TaskRow[];
  showDone: boolean;
  showSnoozed: boolean;
  hasDone: boolean;
  hasSnoozed: boolean;
  today: string;
}> = ({ tasks, showDone, showSnoozed, hasDone, hasSnoozed, today }) => (
  <div id="tasks-area">
    {tasks.length === 0 ? (
      <p class="empty">No tasks yet.</p>
    ) : (
      <ul class="tasks" data-sortable="tasks" data-reorder-url="/tasks/order">
        {tasks.map((t) => (
          <TaskRowItem
            task={t}
            showDone={showDone}
            showSnoozed={showSnoozed}
            today={today}
          />
        ))}
      </ul>
    )}
    {(hasSnoozed || showSnoozed || hasDone || showDone) && (
      <p class="toggles">
        {(hasSnoozed || showSnoozed) && (
          <a href={toggleHref("snoozed", showDone, showSnoozed)}>
            {showSnoozed ? "hide snoozed" : "show snoozed"}
          </a>
        )}
        {(hasDone || showDone) && (
          <a href={toggleHref("done", showDone, showSnoozed)}>
            {showDone ? "hide completed" : "show completed"}
          </a>
        )}
      </p>
    )}
  </div>
);

export const ListPage: FC<{
  user: UserRow;
  list: ListRow;
  tasks: TaskRow[];
  showDone: boolean;
  showSnoozed: boolean;
  hasDone: boolean;
  hasSnoozed: boolean;
  today: string;
}> = ({
  user,
  list,
  tasks,
  showDone,
  showSnoozed,
  hasDone,
  hasSnoozed,
  today,
}) => (
  <Layout
    title={list.name}
    activePath={`/lists/${list.id}`}
    user={user}
    captureTo={list.user_id === null ? "family" : "mine"}
  >
    <h1>{list.name}</h1>
    <form
      class="inline"
      hx-post={`/lists/${list.id}/tasks?show_done=${showDone ? 1 : 0}&show_snoozed=${showSnoozed ? 1 : 0}`}
      hx-target="#tasks-area"
      hx-swap="outerHTML"
      hx-on--after-request="this.reset(); this.querySelector('input').focus()"
    >
      <input
        type="text"
        name="title"
        placeholder="new task"
        autocomplete="off"
        autofocus
        required
      />
      <button type="submit">add</button>
    </form>
    <TasksFragment
      listId={list.id}
      tasks={tasks}
      showDone={showDone}
      showSnoozed={showSnoozed}
      hasDone={hasDone}
      hasSnoozed={hasSnoozed}
      today={today}
    />
  </Layout>
);

export const DuePage: FC<{
  user: UserRow;
  tasks: DueTaskRow[];
  today: string;
}> = ({ user, tasks, today }) => (
  <Layout title="due" activePath="/due" user={user}>
    <h1>due</h1>
    {tasks.length === 0 ? (
      <p class="empty">Nothing upcoming.</p>
    ) : (
      <ul class="due-list">
        {tasks.map((t) => {
          const isOverdue = t.due_date! < today;
          return (
            <li class={isOverdue ? "task overdue" : "task"} data-id={t.id}>
              <form
                method="post"
                action={`/tasks/${t.id}/toggle`}
                class="row-form"
              >
                <button type="submit" class="check" aria-label="mark done">
                  ○
                </button>
              </form>
              <a class="title" href={`/tasks/${t.id}/edit`}>
                {t.title}
              </a>
              <a class="list-tag" href={`/lists/${t.list_id}`}>
                {t.list_name}
              </a>
              <span class={isOverdue ? "due overdue" : "due"}>
                {t.due_date}
              </span>
              <form
                method="post"
                action={`/tasks/${t.id}/delete`}
                class="row-form"
              >
                <button type="submit" class="danger">
                  delete
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    )}
  </Layout>
);

export const EditTaskPage: FC<{
  user: UserRow;
  task: TaskRow;
  list: ListRow;
  origin?: InboxItemRow | null;
}> = ({ user, task, list, origin }) => (
  <Layout
    title={`edit · ${task.title}`}
    activePath={`/lists/${list.id}`}
    user={user}
  >
    <p class="crumbs">
      <a href={`/lists/${list.id}`}>← {list.name}</a>
    </p>
    <h1>edit task</h1>
    <form class="stack" method="post" action={`/tasks/${task.id}`}>
      <label>
        <span>title</span>
        <input
          type="text"
          name="title"
          value={task.title}
          autocomplete="off"
          required
        />
      </label>
      <label>
        <span>description</span>
        <textarea name="description" rows={4}>
          {task.description ?? ""}
        </textarea>
      </label>
      <label>
        <span>due date</span>
        <input
          type="date"
          name="due_date"
          value={task.due_date ?? ""}
        />
      </label>
      <label>
        <span>snooze until</span>
        <input
          type="date"
          name="snooze_until"
          value={task.snooze_until ?? ""}
        />
      </label>
      <div class="actions">
        <button type="submit">save</button>
        <a class="cancel" href={`/lists/${list.id}`}>
          cancel
        </a>
      </div>
    </form>
    {origin && (
      <details class="origin-details">
        <summary>
          Originally captured {origin.created_at} · {origin.source}
        </summary>
        <pre>{origin.raw_content}</pre>
      </details>
    )}
  </Layout>
);
