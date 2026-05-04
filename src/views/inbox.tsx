import type { FC } from "hono/jsx";
import type { InboxItemRow } from "../db/inbox.ts";
import type { ListRow } from "../db/lists.ts";
import type { TaskRow } from "../db/tasks.ts";
import { Layout } from "./layout.tsx";

export const InboxPage: FC<{ items: InboxItemRow[] }> = ({ items }) => (
  <Layout title="inbox" activePath="/inbox">
    <h1>inbox</h1>
    <h2>unprocessed ({items.length})</h2>
    {items.length === 0 ? (
      <p class="empty">Inbox is empty.</p>
    ) : (
      <ul class="inbox">
        {items.map((it) => (
          <li>
            <a class="content" href={`/inbox/${it.id}`}>
              <span class="raw">{it.raw_content}</span>
              <span class="meta">{it.created_at}</span>
            </a>
            <div class="row-actions">
              <form
                method="post"
                action={`/inbox/${it.id}/process`}
                style="display:inline"
              >
                <button type="submit">mark processed</button>
              </form>
              <form
                method="post"
                action={`/inbox/${it.id}/delete`}
                style="display:inline"
                onsubmit="return confirm('Permanently delete this inbox item?')"
              >
                <button type="submit" class="danger">
                  delete
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    )}
  </Layout>
);

export const ProcessPage: FC<{
  item: InboxItemRow;
  lists: ListRow[];
  tasks: TaskRow[];
}> = ({ item, lists, tasks }) => (
  <Layout title="processing inbox item" activePath="/inbox">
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
            add task and mark processed
          </button>
          <button type="submit">add task (don't mark processed)</button>
        </div>
      </form>
    )}

    <form
      method="post"
      action={`/inbox/${item.id}/process`}
      class="drop-form"
    >
      <button type="submit">mark processed (no task)</button>
    </form>
  </Layout>
);
