import type { FC } from "hono/jsx";
import type { ListRow } from "../db/lists.ts";
import type { UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

const DisplayRow: FC<{ list: ListRow }> = ({ list }) => (
  <li data-id={list.id}>
    <span class="drag" aria-label="reorder">
      ⋮⋮
    </span>
    <a class="name" href={`/lists/${list.id}`}>
      {list.name}
    </a>
    <button
      class="edit"
      hx-get={`/lists/${list.id}/edit`}
      hx-target="#lists-area"
      hx-swap="outerHTML"
    >
      rename
    </button>
    <button
      class="danger"
      hx-post={`/lists/${list.id}/delete`}
      hx-target="#lists-area"
      hx-swap="outerHTML"
      hx-confirm={`Delete list "${list.name}" and all its tasks?`}
    >
      delete
    </button>
  </li>
);

const EditingRow: FC<{ list: ListRow }> = ({ list }) => (
  <li class="editing" data-id={list.id}>
    <form
      class="rename-inline"
      hx-post={`/lists/${list.id}/rename`}
      hx-target="#lists-area"
      hx-swap="outerHTML"
    >
      <input
        type="text"
        name="name"
        value={list.name}
        autocomplete="off"
        autofocus
        required
      />
      <button type="submit">save</button>
      <button
        type="button"
        class="cancel"
        hx-get="/lists?fragment=1"
        hx-target="#lists-area"
        hx-swap="outerHTML"
      >
        cancel
      </button>
    </form>
  </li>
);

export const ListsFragment: FC<{
  lists: ListRow[];
  editingId?: number;
}> = ({ lists, editingId }) => (
  <div id="lists-area">
    {lists.length === 0 ? (
      <p class="empty">No lists yet. Create one above.</p>
    ) : (
      <ul class="lists" data-sortable="lists" data-reorder-url="/lists/order">
        {lists.map((l) =>
          editingId === l.id ? (
            <EditingRow list={l} />
          ) : (
            <DisplayRow list={l} />
          ),
        )}
      </ul>
    )}
  </div>
);

export const ManageListsPage: FC<{ user: UserRow; lists: ListRow[] }> = ({
  user,
  lists,
}) => (
  <Layout title="manage lists" activePath="/lists" user={user}>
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
