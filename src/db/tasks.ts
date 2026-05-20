import { db } from "./index.ts";

export interface TaskRow {
  id: number;
  list_id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  done: number;
  done_at: string | null;
  position: number;
  origin_inbox_id: number | null;
  created_at: string;
}

export function hasDoneTasks(listId: number): boolean {
  const row = db
    .query<{ n: number }, [number]>(
      "SELECT COUNT(*) AS n FROM tasks WHERE list_id = ? AND done = 1",
    )
    .get(listId);
  return (row?.n ?? 0) > 0;
}

export function tasksForList(listId: number, includeDone: boolean): TaskRow[] {
  const sql = includeDone
    ? `SELECT id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at
       FROM tasks
       WHERE list_id = ?
       ORDER BY done ASC,
                CASE WHEN done = 0 THEN position END ASC,
                CASE WHEN done = 1 THEN done_at END DESC`
    : `SELECT id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at
       FROM tasks
       WHERE list_id = ? AND done = 0
       ORDER BY position ASC`;
  return db.query<TaskRow, [number]>(sql).all(listId);
}

export function getTask(id: number): TaskRow | null {
  return (
    db
      .query<TaskRow, [number]>(
        `SELECT id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at
         FROM tasks WHERE id = ?`,
      )
      .get(id) ?? null
  );
}

export interface NewTaskOptions {
  originInboxId?: number | null;
  dueDate?: string | null;
  atTop?: boolean;
}

export function createTask(
  listId: number,
  title: string,
  options: NewTaskOptions = {},
): TaskRow {
  let position: number;
  if (options.atTop) {
    const min = db
      .query<{ min_pos: number | null }, [number]>(
        "SELECT MIN(position) AS min_pos FROM tasks WHERE list_id = ?",
      )
      .get(listId);
    position = (min?.min_pos ?? 1) - 1.0;
  } else {
    const max = db
      .query<{ max_pos: number | null }, [number]>(
        "SELECT MAX(position) AS max_pos FROM tasks WHERE list_id = ?",
      )
      .get(listId);
    position = (max?.max_pos ?? 0) + 1.0;
  }
  return db
    .query<
      TaskRow,
      [number, string, string | null, number, number | null]
    >(
      `INSERT INTO tasks (list_id, title, due_date, position, origin_inbox_id)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at`,
    )
    .get(
      listId,
      title,
      options.dueDate ?? null,
      position,
      options.originInboxId ?? null,
    )!;
}

export function reorderTasks(ids: number[]): void {
  const update = db.prepare<unknown, [number, number]>(
    "UPDATE tasks SET position = ? WHERE id = ?",
  );
  const tx = db.transaction((orderedIds: number[]) => {
    orderedIds.forEach((id, idx) => {
      update.run(idx + 1, id);
    });
  });
  tx(ids);
}

export interface DueTaskRow extends TaskRow {
  list_name: string;
}

export function nextDueDate(): string | null {
  const row = db
    .query<{ next_due: string | null }, []>(
      "SELECT MIN(due_date) AS next_due FROM tasks WHERE done = 0 AND due_date IS NOT NULL",
    )
    .get();
  return row?.next_due ?? null;
}

export function activeTasksWithDueDate(): DueTaskRow[] {
  return db
    .query<DueTaskRow, []>(
      `SELECT t.id, t.list_id, t.title, t.description, t.due_date,
              t.done, t.done_at, t.position, t.origin_inbox_id, t.created_at,
              l.name AS list_name
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE t.done = 0 AND t.due_date IS NOT NULL
       ORDER BY t.due_date ASC, t.position ASC, t.id ASC`,
    )
    .all();
}

export function tasksFromInboxItem(inboxId: number): TaskRow[] {
  return db
    .query<TaskRow, [number]>(
      `SELECT id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at
       FROM tasks
       WHERE origin_inbox_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(inboxId);
}

export function toggleDone(id: number): void {
  db.query<unknown, [number]>(
    `UPDATE tasks
     SET done = 1 - done,
         done_at = CASE WHEN done = 0 THEN datetime('now') ELSE NULL END
     WHERE id = ?`,
  ).run(id);
}

export function deleteTask(id: number): void {
  db.query<unknown, [number]>("DELETE FROM tasks WHERE id = ?").run(id);
}

export interface TaskUpdate {
  title: string;
  description: string | null;
  due_date: string | null;
}

export function updateTask(id: number, fields: TaskUpdate): void {
  db.query<unknown, [string, string | null, string | null, number]>(
    `UPDATE tasks
     SET title = ?, description = ?, due_date = ?
     WHERE id = ?`,
  ).run(fields.title, fields.description, fields.due_date, id);
}

