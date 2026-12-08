import type { FC, PropsWithChildren } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import type { ListRow } from "../db/lists.ts";
import type { TaskRow, TaskWithListRow } from "../db/tasks.ts";
import type { UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

function rowState(task: TaskRow, today: string): "done" | "snoozed" | "active" {
  if (task.done === 1) return "done";
  if (task.snooze_until && task.snooze_until > today) return "snoozed";
  return "active";
}

// user id -> name, for showing owners. Only passed for family to-do
// lists: private lists and collections don't show owners.
export type OwnerNames = Map<number, string>;

export function ownerNamesOf(users: UserRow[]): OwnerNames {
  return new Map(users.map((u) => [u.id, u.name]));
}

// A task's owner on a family to-do list: the name, or a muted "no owner".
const OwnerTag: FC<{ task: TaskRow; ownerNames: OwnerNames }> = ({
  task,
  ownerNames,
}) =>
  task.owner_id === null ? (
    <span class="owner none">no owner</span>
  ) : (
    <span class="owner">
      {ownerNames.get(task.owner_id) ?? `user ${task.owner_id}`}
    </span>
  );

// An owner dropdown (`owner_id`): "nobody" plus each family member.
export const OwnerSelect: FC<{
  members: UserRow[];
  selected: number | null;
}> = ({ members, selected }) => (
  <select name="owner_id">
    <option value="" selected={selected === null}>
      nobody
    </option>
    {members.map((m) => (
      <option value={String(m.id)} selected={selected === m.id}>
        {m.name}
      </option>
    ))}
  </select>
);

// A one-click form that gives a task to someone, or to nobody with
// ownerId null. Used on /family and /me.
export const OwnerButton: FC<{
  task: TaskRow;
  ownerId: number | null;
  label: string;
}> = ({ task, ownerId, label }) => (
  <form
    method="post"
    action={`/tasks/${task.id}/owner`}
    class="row-form owner-form"
  >
    <input
      type="hidden"
      name="owner_id"
      value={ownerId === null ? "" : String(ownerId)}
    />
    <button type="submit">{label}</button>
  </form>
);

const TaskRowItem: FC<{
  task: TaskRow;
  showDone: boolean;
  showSnoozed: boolean;
  today: string;
  ownerNames: OwnerNames | null;
}> = ({ task, showDone, showSnoozed, today, ownerNames }) => {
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
      {ownerNames && <OwnerTag task={task} ownerNames={ownerNames} />}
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
  // Set for family to-do lists, whose rows show each task's owner.
  ownerNames: OwnerNames | null;
}> = ({
  tasks,
  showDone,
  showSnoozed,
  hasDone,
  hasSnoozed,
  today,
  ownerNames,
}) => (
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
            ownerNames={ownerNames}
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
  ownerNames: OwnerNames | null;
}> = ({
  user,
  list,
  tasks,
  showDone,
  showSnoozed,
  hasDone,
  hasSnoozed,
  today,
  ownerNames,
}) => (
  <Layout
    title={list.name}
    activePath={`/lists/${list.id}`}
    user={user}
    captureTo={list.user_id === null ? "family" : "mine"}
  >
    <h1>
      {list.name}
      {list.kind === "collection" && <span class="kind-tag">collection</span>}
    </h1>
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
      <button type="submit" class="primary">
        add
      </button>
    </form>
    <TasksFragment
      listId={list.id}
      tasks={tasks}
      showDone={showDone}
      showSnoozed={showSnoozed}
      hasDone={hasDone}
      hasSnoozed={hasSnoozed}
      today={today}
      ownerNames={ownerNames}
    />
  </Layout>
);

// One active task on a page that spans lists (/due, /me, /family): tick
// box, title linking to the edit page, the list's name (unless the page
// already groups by list), the due date, then `children` as extra actions.
// Plain form POSTs, so each action lands back on the page.
export const CrossListRow: FC<
  PropsWithChildren<{ task: TaskWithListRow; today: string; showList?: boolean }>
> = ({ task, today, showList = true, children }) => {
  const isOverdue = task.due_date !== null && task.due_date < today;
  return (
    <li class={isOverdue ? "task overdue" : "task"} data-id={task.id}>
      <form method="post" action={`/tasks/${task.id}/toggle`} class="row-form">
        <button type="submit" class="check" aria-label="mark done">
          ○
        </button>
      </form>
      <a class="title" href={`/tasks/${task.id}/edit`}>
        {task.title}
      </a>
      {showList && (
        <a class="list-tag" href={`/lists/${task.list_id}`}>
          {task.list_name}
        </a>
      )}
      {task.due_date && (
        <span class={isOverdue ? "due overdue" : "due"}>{task.due_date}</span>
      )}
      {children}
    </li>
  );
};

export const DuePage: FC<{
  user: UserRow;
  tasks: TaskWithListRow[];
  today: string;
}> = ({ user, tasks, today }) => (
  <Layout title="due" activePath="/due" user={user}>
    <h1>due</h1>
    {tasks.length === 0 ? (
      <p class="empty">Nothing upcoming.</p>
    ) : (
      <ul class="due-list">
        {tasks.map((t) => (
          <CrossListRow task={t} today={today}>
            <form
              method="post"
              action={`/tasks/${t.id}/delete`}
              class="row-form"
            >
              <button type="submit" class="danger">
                delete
              </button>
            </form>
          </CrossListRow>
        ))}
      </ul>
    )}
  </Layout>
);

// /me: my active tasks grouped by list, my lists first then family lists.
// Family tasks nobody has picked up are marked and can be taken in one
// click.
export const MyTasksPage: FC<{
  user: UserRow;
  tasks: TaskWithListRow[];
  today: string;
}> = ({ user, tasks, today }) => {
  const groups: TaskWithListRow[][] = [];
  for (const t of tasks) {
    const last = groups[groups.length - 1];
    if (last && last[0]!.list_id === t.list_id) last.push(t);
    else groups.push([t]);
  }
  return (
    <Layout title="my tasks" activePath="/me" user={user}>
      <h1>my tasks</h1>
      {groups.length === 0 ? (
        <p class="empty">Nothing on your plate.</p>
      ) : (
        groups.map((g) => {
          const first = g[0]!;
          const family = first.list_user_id === null;
          return (
            <section class="my-list">
              <h2>
                <a href={`/lists/${first.list_id}`}>{first.list_name}</a>
                {family && <span class="family-tag">family</span>}
              </h2>
              <ul class="due-list">
                {g.map((t) => (
                  <CrossListRow task={t} today={today} showList={false}>
                    {family && t.owner_id === null && (
                      <>
                        <span class="owner none">no owner</span>
                        <OwnerButton
                          task={t}
                          ownerId={user.id}
                          label="take it"
                        />
                      </>
                    )}
                  </CrossListRow>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Layout>
  );
};

export const EditTaskPage: FC<{
  user: UserRow;
  task: TaskRow;
  list: ListRow;
  origin?: InboxItemRow | null;
  // Who the task can be given to. Only for a task on a family to-do list.
  members: UserRow[] | null;
}> = ({ user, task, list, origin, members }) => (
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
      {members && (
        <label>
          <span>owner</span>
          <OwnerSelect members={members} selected={task.owner_id} />
        </label>
      )}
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
