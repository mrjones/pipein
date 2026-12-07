import type { FC } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import type { ListRow } from "../db/lists.ts";
import type { TaskRow } from "../db/tasks.ts";
import type { UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

export const InboxPage: FC<{
  user: UserRow;
  items: InboxItemRow[];
  lists: ListRow[];
}> = ({ user, items, lists }) => (
  <Layout title="inbox" activePath="/inbox" user={user}>
    <h1>inbox</h1>
    <h2>unprocessed ({items.length})</h2>
    {items.length === 0 ? (
      <p class="empty">Inbox is empty.</p>
    ) : (
      <ul class="inbox">
        {items.map((it) => (
          <li>
            <a class="content" href={`/inbox/${it.id}`}>
              <span class="raw">
                {it.raw_content.split(/\r?\n/, 1)[0] ?? ""}
              </span>
              <span class="meta">{it.created_at}</span>
            </a>
            <div class="row-actions">
              {lists.length > 0 && (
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
                    {lists.map((l) => (
                      <option value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </form>
              )}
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
    )}
  </Layout>
);

export const ProcessPage: FC<{
  user: UserRow;
  item: InboxItemRow;
  lists: ListRow[];
  tasks: TaskRow[];
}> = ({ user, item, lists, tasks }) => (
  <Layout title="processing inbox item" activePath="/inbox" user={user}>
    <p class="crumbs">
      <a href="/inbox">← inbox</a>
    </p>
    <h1>process</h1>

    <section class="raw-card">
      <pre>{item.raw_content}</pre>
      <p class="meta">captured {item.created_at} · {item.source}</p>
    </section>

    <h2>tasks created from this item ({tasks.length})</h2>
    {tasks.length === 0 ? (
      <p class="empty">No tasks yet. Add one below, or drop the item.</p>
    ) : (
      <ul class="from-inbox">
        {tasks.map((t) => {
          const list = lists.find((l) => l.id === t.list_id);
          return (
            <li>
              <a href={`/tasks/${t.id}/edit`}>{t.title}</a>
              <span class="meta">→ {list?.name ?? `list ${t.list_id}`}</span>
            </li>
          );
        })}
      </ul>
    )}

    <h2>add task</h2>
    {lists.length === 0 ? (
      <p class="empty">
        Create a <a href="/lists">list</a> first.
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
            {lists.map((l) => (
              <option value={l.id}>{l.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>due date (optional)</span>
          <input type="date" name="due_date" />
        </label>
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

    <form
      method="post"
      action={`/inbox/${item.id}/process`}
      class="drop-form"
    >
      <button type="submit">discard (no task)</button>
    </form>
  </Layout>
);
