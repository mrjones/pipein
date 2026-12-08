import { db } from "./index.ts";
import { clearDisallowedOwners } from "./tasks.ts";

// A to-do list is work to get through; a collection is anything else
// (movies to watch). Owners, /me and the family page's owner sections
// apply to to-do lists only.
export type ListKind = "todo" | "collection";

export interface ListRow {
  id: number;
  name: string;
  position: number;
  created_at: string;
  // Whose list it is; null means family.
  user_id: number | null;
  kind: ListKind;
}

const COLS = "id, name, position, created_at, user_id, kind";

// Whether the list's tasks can have owners: family to-do lists only. The
// same rule in SQL is clearDisallowedOwners (tasks.ts).
export function takesOwners(list: ListRow): boolean {
  return list.user_id === null && list.kind === "todo";
}

// Every list, anyone's. Pages, the sidenav and dropdowns use the per-user
// queries in visible.ts instead.
export function allLists(): ListRow[] {
  return db
    .query<ListRow, []>(
      `SELECT ${COLS} FROM lists ORDER BY position ASC, id ASC`,
    )
    .all();
}

export function getList(id: number): ListRow | null {
  return (
    db
      .query<ListRow, [number]>(`SELECT ${COLS} FROM lists WHERE id = ?`)
      .get(id) ?? null
  );
}

function nextPosition(): number {
  const max = db
    .query<{ max_pos: number | null }, []>(
      "SELECT MAX(position) AS max_pos FROM lists",
    )
    .get();
  return (max?.max_pos ?? 0) + 1.0;
}

// `userId` null (the default) makes a family list.
export function createList(name: string, userId: number | null = null): ListRow {
  return db
    .query<ListRow, [string, number, number | null]>(
      `INSERT INTO lists (name, position, user_id) VALUES (?, ?, ?) RETURNING ${COLS}`,
    )
    .get(name, nextPosition(), userId)!;
}

// Makes a list someone's (or the family's, with null). It goes to the end
// of its new group. Going private clears its tasks' owners; going family
// leaves them unowned.
export function setListOwner(id: number, userId: number | null): void {
  db.transaction(() => {
    db.query<unknown, [number | null, number, number]>(
      "UPDATE lists SET user_id = ?, position = ? WHERE id = ?",
    ).run(userId, nextPosition(), id);
    clearDisallowedOwners(id);
  })();
}

// Makes a list a to-do list or a collection. It keeps its place. Becoming
// a collection clears its tasks' owners; becoming a to-do list leaves them
// unowned.
export function setListKind(id: number, kind: ListKind): void {
  db.transaction(() => {
    db.query<unknown, [ListKind, number]>(
      "UPDATE lists SET kind = ? WHERE id = ?",
    ).run(kind, id);
    clearDisallowedOwners(id);
  })();
}

export function deleteList(id: number): void {
  db.query<unknown, [number]>("DELETE FROM lists WHERE id = ?").run(id);
}

export function renameList(id: number, name: string): void {
  db.query<unknown, [string, number]>(
    "UPDATE lists SET name = ? WHERE id = ?",
  ).run(name, id);
}

export function reorderLists(ids: number[]): void {
  const update = db.prepare<unknown, [number, number]>(
    "UPDATE lists SET position = ? WHERE id = ?",
  );
  const tx = db.transaction((orderedIds: number[]) => {
    orderedIds.forEach((id, idx) => {
      update.run(idx + 1, id);
    });
  });
  tx(ids);
}
