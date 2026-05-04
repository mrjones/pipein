import type { FC } from "hono/jsx";
import type { ListRow } from "../db/lists.ts";
import { Layout } from "./layout.tsx";

export const ListsFragment: FC<{ lists: ListRow[] }> = ({ lists }) => (
  <div id="lists-area">
    {lists.length === 0 ? (
      <p class="empty">No lists yet. Create one above.</p>
    ) : (
      <ul class="lists" data-sortable="lists" data-reorder-url="/lists/order">
        {lists.map((l) => (
          <li data-id={l.id}>
            <span class="drag" aria-label="reorder">
              ⋮⋮
            </span>
            <a class="name" href={`/lists/${l.id}`}>
              {l.name}
            </a>
            <button
              class="danger"
              hx-post={`/lists/${l.id}/delete`}
              hx-target="#lists-area"
              hx-swap="outerHTML"
              hx-confirm={`Delete list "${l.name}" and all its tasks?`}
            >
              delete
            </button>
          </li>
        ))}
      </ul>
    )}
  </div>
);

export const ManageListsPage: FC<{ lists: ListRow[] }> = ({ lists }) => (
  <Layout title="manage lists" activePath="/lists">
    <h1>lists</h1>
    <form
      class="inline"
      hx-post="/lists"
      hx-target="#lists-area"
      hx-swap="outerHTML"
      hx-on--after-request="this.reset()"
    >
      <input
        type="text"
        name="name"
        placeholder="new list name"
        autocomplete="off"
        required
      />
      <button type="submit">add list</button>
    </form>
    <ListsFragment lists={lists} />
  </Layout>
);
