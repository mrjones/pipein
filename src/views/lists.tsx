import type { FC } from "hono/jsx";
import type { ListRow } from "../db/lists.ts";
import type { UserRow } from "../db/users.ts";
import type { VisibleLists } from "../db/visible.ts";
import { Layout } from "./layout.tsx";

const DisplayRow: FC<{ list: ListRow }> = ({ list }) => (
  <li data-id={list.id}>
    <span class="drag" aria-label="reorder">
      ⋮⋮
    </span>
    <a class="name" href={`/lists/${list.id}`}>
      {list.name}
      {list.kind === "collection" && <span class="kind-tag">collection</span>}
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
      class="edit"
      hx-post={`/lists/${list.id}/move`}
      hx-vals={JSON.stringify({ to: list.user_id === null ? "mine" : "family" })}
      hx-target="#lists-area"
      hx-swap="outerHTML"
    >
      {list.user_id === null ? "make mine" : "make family"}
    </button>
    <button
      class="edit"
      hx-post={`/lists/${list.id}/kind`}
      hx-vals={JSON.stringify({
        to: list.kind === "collection" ? "todo" : "collection",
      })}
      hx-target="#lists-area"
      hx-swap="outerHTML"
    >
      {list.kind === "collection" ? "make to-do list" : "make collection"}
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

// One group (mine or family), reorderable within itself: each group is its
// own Sortable container, so a list can't be dragged across.
const ListGroup: FC<{
  lists: ListRow[];
  group: "mine" | "family";
  editingId?: number;
  empty: string;
}> = ({ lists, group, editingId, empty }) =>
  lists.length === 0 ? (
    <p class="empty">{empty}</p>
  ) : (
    <ul
      class="lists"
      data-group={group}
      data-sortable="lists"
      data-reorder-url="/lists/order"
    >
      {lists.map((l) =>
        editingId === l.id ? <EditingRow list={l} /> : <DisplayRow list={l} />,
      )}
    </ul>
  );

export const ListsFragment: FC<{
  lists: VisibleLists;
  editingId?: number;
}> = ({ lists, editingId }) => (
  <div id="lists-area">
    {lists.mine.length === 0 && lists.family.length === 0 ? (
      <p class="empty">No lists yet. Create one above.</p>
    ) : (
      <>
        <h2>mine</h2>
        <ListGroup
          lists={lists.mine}
          group="mine"
          editingId={editingId}
          empty="No lists of your own."
        />
        <h2>family</h2>
        <ListGroup
          lists={lists.family}
          group="family"
          editingId={editingId}
          empty="No family lists."
        />
      </>
    )}
  </div>
);

export const ManageListsPage: FC<{ user: UserRow; lists: VisibleLists }> = ({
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
      <label class="family-option">
        <input type="checkbox" name="family" value="1" />
        <span>family</span>
      </label>
      <button type="submit">add list</button>
    </form>
    <ListsFragment lists={lists} />
  </Layout>
);
