import type { FC } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import { type ListRow, takesOwners } from "../db/lists.ts";
import type { TaskRow, TaskWithListRow } from "../db/tasks.ts";
import type { UserRow } from "../db/users.ts";
import type { OwnerTasks, VisibleLists } from "../db/visible.ts";
import { Layout } from "./layout.tsx";
import { CrossListRow, OwnerButton, OwnerSelect } from "./tasks.tsx";

function isFamily(item: InboxItemRow): boolean {
  return item.user_id === null;
}

// <option>s for a list dropdown: grouped under "mine" / "family" when both
// groups have lists, flat otherwise.
const ListOptions: FC<{ lists: VisibleLists }> = ({ lists }) => {
  const opts = (ls: ListRow[]) => ls.map((l) => <option value={l.id}>{l.name}</option>);
  if (lists.mine.length > 0 && lists.family.length > 0) {
    return (
      <>
        <optgroup label="mine">{opts(lists.mine)}</optgroup>
        <optgroup label="family">{opts(lists.family)}</optgroup>
      </>
    );
  }
  return <>{opts([...lists.mine, ...lists.family])}</>;
};

// "move to family" on a private item, "move to mine" on a family one.
const MoveButton: FC<{ item: InboxItemRow }> = ({ item }) => (
  <form method="post" action={`/inbox/${item.id}/move`} class="move-form">
    <input
      type="hidden"
      name="to"
      value={isFamily(item) ? "mine" : "family"}
    />
    <button type="submit">
      {isFamily(item) ? "move to mine" : "move to family"}
    </button>
  </form>
);

// Unprocessed items with their quick actions. `targets` are the lists
// quick-accept offers.
const InboxRows: FC<{ items: InboxItemRow[]; targets: VisibleLists }> = ({
  items,
  targets,
}) => {
  const hasTargets = targets.mine.length + targets.family.length > 0;
  return (
    <ul class="inbox">
      {items.map((it) => (
        <li>
          <a class="content" href={`/inbox/${it.id}`}>
            <span class="raw">{it.raw_content.split(/\r?\n/, 1)[0] ?? ""}</span>
            <span class="meta">{it.created_at}</span>
          </a>
          <div class="row-actions">
            {hasTargets && (
              <form
                method="post"
                action={`/inbox/${it.id}/accept`}
                class="accept-form"
              >
                <select
                  name="list_id"
                  aria-label="accept into list"
                  onchange="if (this.value) this.form.requestSubmit()"
                >
                  <option value="" disabled selected>
                    accept →…
                  </option>
                  <ListOptions lists={targets} />
                </select>
              </form>
            )}
            <MoveButton item={it} />
            <form
              method="post"
              action={`/inbox/${it.id}/process`}
              class="discard-form"
            >
              <button type="submit">discard</button>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
};

export const InboxPage: FC<{
  user: UserRow;
  items: InboxItemRow[];
  lists: VisibleLists;
}> = ({ user, items, lists }) => (
  <Layout title="inbox" activePath="/inbox" user={user} focusCapture>
    <h1>inbox</h1>
    <h2>unprocessed ({items.length})</h2>
    {items.length === 0 ? (
      <p class="empty">Inbox is empty.</p>
    ) : (
      <InboxRows items={items} targets={lists} />
    )}
  </Layout>
);

// The family page: the family inbox, then active family tasks nobody has
// picked up (one "give to" button per person), then active family tasks
// per person (each can be released back to nobody).
export const FamilyPage: FC<{
  user: UserRow;
  items: InboxItemRow[];
  familyLists: ListRow[];
  unowned: TaskWithListRow[];
  byOwner: OwnerTasks[];
  members: UserRow[];
  today: string;
}> = ({ user, items, familyLists, unowned, byOwner, members, today }) => (
  <Layout title="family" activePath="/family" user={user}>
    <h1>family</h1>
    <section class="family-inbox">
      <h2>family inbox ({items.length})</h2>
      {familyLists.length === 0 && (
        <p class="empty">
          No family lists yet. <a href="/lists">Make one</a> to accept items
          into.
        </p>
      )}
      {items.length === 0 ? (
        <p class="empty">Family inbox is empty.</p>
      ) : (
        <InboxRows items={items} targets={{ mine: [], family: familyLists }} />
      )}
    </section>
    <section class="family-unowned">
      <h2>no owner ({unowned.length})</h2>
      {unowned.length === 0 ? (
        <p class="empty">Every family task has an owner.</p>
      ) : (
        <ul class="due-list">
          {unowned.map((t) => (
            <CrossListRow task={t} today={today}>
              {members.map((m) => (
                <OwnerButton
                  task={t}
                  ownerId={m.id}
                  label={`give to ${m.name}`}
                />
              ))}
            </CrossListRow>
          ))}
        </ul>
      )}
    </section>
    <section class="family-owned">
      {byOwner.map((g) => (
        <>
          <h2>
            {g.owner.name} ({g.tasks.length})
          </h2>
          <ul class="due-list" data-owner={g.owner.id}>
            {g.tasks.map((t) => (
              <CrossListRow task={t} today={today}>
                <OwnerButton task={t} ownerId={null} label="release" />
              </CrossListRow>
            ))}
          </ul>
        </>
      ))}
    </section>
  </Layout>
);

export const ProcessPage: FC<{
  user: UserRow;
  item: InboxItemRow;
  // Lists this item can be filed to (see filingTargets).
  lists: VisibleLists;
  tasks: TaskRow[];
  // Names of the lists `tasks` are on, which needn't be in `lists`.
  listNames: Map<number, string>;
  // Who a task on a family to-do list can be given to.
  members: UserRow[];
}> = ({ user, item, lists, tasks, listNames, members }) => {
  const family = isFamily(item);
  const hasTargets = lists.mine.length + lists.family.length > 0;
  return (
    <Layout
      title="processing inbox item"
      activePath={family ? "/family" : "/inbox"}
      user={user}
    >
      <p class="crumbs">
        {family ? <a href="/family">← family</a> : <a href="/inbox">← inbox</a>}
      </p>
      <h1>process</h1>

      <section class="raw-card">
        <pre>{item.raw_content}</pre>
        <p class="meta">
          captured {item.created_at} · {item.source}
          {family ? " · family inbox" : ""}
        </p>
      </section>

      <h2>tasks created from this item ({tasks.length})</h2>
      {tasks.length === 0 ? (
        <p class="empty">No tasks yet. Add one below, or drop the item.</p>
      ) : (
        <ul class="from-inbox">
          {tasks.map((t) => (
            <li>
              <a href={`/tasks/${t.id}/edit`}>{t.title}</a>
              <span class="meta">
                → {listNames.get(t.list_id) ?? `list ${t.list_id}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2>add task</h2>
      {!hasTargets ? (
        <p class="empty">
          Create a <a href="/lists">{family ? "family list" : "list"}</a>{" "}
          first.
        </p>
      ) : (
        <form class="stack" method="post" action={`/inbox/${item.id}/tasks`}>
          <label>
            <span>title</span>
            <input
              type="text"
              name="title"
              value={item.raw_content.split(/\r?\n/, 1)[0]?.slice(0, 200) ?? ""}
              autocomplete="off"
              required
            />
          </label>
          <label>
            <span>list</span>
            <select name="list_id" required>
              <ListOptions lists={lists} />
            </select>
          </label>
          <label>
            <span>due date (optional)</span>
            <input type="date" name="due_date" />
          </label>
          {lists.family.some(takesOwners) && (
            <label>
              <span>owner (family to-do lists only)</span>
              <OwnerSelect members={members} selected={null} />
            </label>
          )}
          <div class="actions">
            <button
              type="submit"
              formaction={`/inbox/${item.id}/tasks?finish=1`}
            >
              add task & discard
            </button>
            <button type="submit">add task & don't discard</button>
          </div>
        </form>
      )}

      <div class="item-actions">
        <form
          method="post"
          action={`/inbox/${item.id}/process`}
          class="drop-form"
        >
          <button type="submit">discard (no task)</button>
        </form>
        <MoveButton item={item} />
      </div>
    </Layout>
  );
};
