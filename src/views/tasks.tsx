import type { FC } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import type { ListRow } from "../db/lists.ts";
import type { DueTaskRow, TaskRow } from "../db/tasks.ts";
import { Layout } from "./layout.tsx";

const TaskRowItem: FC<{ task: TaskRow; showDone: boolean }> = ({
  task,
  showDone,
}) => (
  <li class={task.done === 1 ? "task done" : "task"} data-id={task.id}>
    <span class="drag" aria-label="reorder">
      ⋮⋮
    </span>
    <button
      class="check"
      aria-label={task.done === 1 ? "mark not done" : "mark done"}
      hx-post={`/tasks/${task.id}/toggle?show_done=${showDone ? 1 : 0}`}
      hx-target="#tasks-area"
      hx-swap="outerHTML"
    >
      {task.done === 1 ? "✓" : "○"}
    </button>
    <a class="title" href={`/tasks/${task.id}/edit`}>
      {task.title}
    </a>
    {task.due_date ? <span class="due">{task.due_date}</span> : null}
    <button
      class="danger"
      hx-post={`/tasks/${task.id}/delete?show_done=${showDone ? 1 : 0}`}
      hx-target="#tasks-area"
      hx-swap="outerHTML"
    >
      delete
    </button>
  </li>
);

export const TasksFragment: FC<{
  listId: number;
  tasks: TaskRow[];
  showDone: boolean;
  hasDone: boolean;
}> = ({ tasks, showDone, hasDone }) => (
  <div id="tasks-area">
    {tasks.length === 0 ? (
      <p class="empty">No tasks yet.</p>
    ) : (
      <ul class="tasks" data-sortable="tasks" data-reorder-url="/tasks/order">
        {tasks.map((t) => (
          <TaskRowItem task={t} showDone={showDone} />
        ))}
      </ul>
    )}
    {(hasDone || showDone) && (
      <p class="toggle-done">
        {showDone ? (
          <a href="?show_done=0">hide completed</a>
        ) : (
          <a href="?show_done=1">show completed</a>
        )}
      </p>
    )}
  </div>
);

export const ListPage: FC<{
  list: ListRow;
  tasks: TaskRow[];
  showDone: boolean;
  hasDone: boolean;
}> = ({ list, tasks, showDone, hasDone }) => (
  <Layout title={list.name} activePath={`/lists/${list.id}`}>
    <h1>{list.name}</h1>
    <form
      class="inline"
      hx-post={`/lists/${list.id}/tasks?show_done=${showDone ? 1 : 0}`}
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
      hasDone={hasDone}
    />
  </Layout>
);

export const DuePage: FC<{ tasks: DueTaskRow[]; today: string }> = ({
  tasks,
  today,
}) => (
  <Layout title="due" activePath="/due">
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
  task: TaskRow;
  list: ListRow;
  origin?: InboxItemRow | null;
}> = ({ task, list, origin }) => (
  <Layout title={`edit · ${task.title}`} activePath={`/lists/${list.id}`}>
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
