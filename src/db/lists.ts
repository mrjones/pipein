import { db } from "./index.ts";

export interface ListRow {
  id: number;
  name: string;
  position: number;
  created_at: string;
}

export function allLists(): ListRow[] {
  return db
    .query<ListRow, []>(
      "SELECT id, name, position, created_at FROM lists ORDER BY position ASC, id ASC",
    )
    .all();
}

export function getList(id: number): ListRow | null {
  return (
    db
      .query<ListRow, [number]>(
        "SELECT id, name, position, created_at FROM lists WHERE id = ?",
      )
      .get(id) ?? null
  );
}

export function createList(name: string): ListRow {
  const max = db
    .query<{ max_pos: number | null }, []>(
      "SELECT MAX(position) AS max_pos FROM lists",
    )
    .get();
  const position = (max?.max_pos ?? 0) + 1.0;
  return db
    .query<ListRow, [string, number]>(
      "INSERT INTO lists (name, position) VALUES (?, ?) RETURNING id, name, position, created_at",
    )
    .get(name, position)!;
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
