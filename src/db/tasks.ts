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
  snooze_until: string | null;
  // Who has picked it up; null means nobody. Only ever set on family to-do
  // lists (see clearDisallowedOwners).
  owner_id: number | null;
  // Who ticked it off; null while not done.
  done_by: number | null;
}

const COLS =
  "id, list_id, title, description, due_date, done, done_at, position, origin_inbox_id, created_at, snooze_until, owner_id, done_by";

// "Done this week": ticked off within the last 7×24 hours, rolling, so it
// never empties on a Monday. done_at is UTC datetime('now') text, which
// compares as text. The one definition of the window, for list pages and
// /me; queries using it call the tasks table `t`. False, not NULL, for a
// done task with no done_at.
export const DONE_THIS_WEEK = `(t.done = 1 AND t.done_at IS NOT NULL
  AND t.done_at >= datetime('now', '-7 days'))`;

// Whether the list has tasks completed before this week, which only
// "show completed" lists.
export function hasOlderDoneTasks(listId: number): boolean {
  const row = db
    .query<{ n: number }, [number]>(
      `SELECT COUNT(*) AS n FROM tasks t
       WHERE t.list_id = ? AND t.done = 1 AND NOT ${DONE_THIS_WEEK}`,
    )
    .get(listId);
  return (row?.n ?? 0) > 0;
}

// A list's completed tasks, newest first: this week's, or with `all`
// every one ever completed ("show completed").
export function doneTasksForList(listId: number, all: boolean): TaskRow[] {
  return db
    .query<TaskRow, [number]>(
      `SELECT ${COLS} FROM tasks t
       WHERE t.list_id = ? AND ${all ? "t.done = 1" : DONE_THIS_WEEK}
       ORDER BY t.done_at DESC, t.position ASC, t.id ASC`,
    )
    .all(listId);
}

export function hasSnoozedTasks(listId: number, today: string): boolean {
  const row = db
    .query<{ n: number }, [number, string]>(
      "SELECT COUNT(*) AS n FROM tasks WHERE list_id = ? AND done = 0 AND snooze_until IS NOT NULL AND snooze_until > ?",
    )
    .get(listId, today);
  return (row?.n ?? 0) > 0;
}

export interface TasksForListOptions {
  includeSnoozed?: boolean;
  today?: string;
}

// Returns a list's not-done tasks in two logical sections, concatenated:
//   1. active   (done=0, snooze elapsed or null), ordered by position
//   2. snoozed  (done=0, snooze_until in future), ordered by snooze_until ASC
// Section 2 is gated by the includeSnoozed flag. Done tasks come from
// doneTasksForList.
//
// `today` is the YYYY-MM-DD string used as the boundary for snooze. When
// `includeSnoozed` is omitted/true the snooze filter is inert anyway (we
// add all snoozed tasks), so callers can leave `today` undefined in that
// case. Callers that pass `includeSnoozed: false` should pass `today`.
export function tasksForList(
  listId: number,
  options: TasksForListOptions = {},
): TaskRow[] {
  const includeSnoozed = options.includeSnoozed ?? true;
  const today = options.today ?? "9999-12-31";

  const out: TaskRow[] = [];

  out.push(
    ...db
      .query<TaskRow, [number, string]>(
        `SELECT ${COLS} FROM tasks
         WHERE list_id = ? AND done = 0
           AND (snooze_until IS NULL OR snooze_until <= ?)
         ORDER BY position ASC, id ASC`,
      )
      .all(listId, today),
  );

  if (includeSnoozed) {
    out.push(
      ...db
        .query<TaskRow, [number, string]>(
          `SELECT ${COLS} FROM tasks
           WHERE list_id = ? AND done = 0
             AND snooze_until IS NOT NULL AND snooze_until > ?
           ORDER BY snooze_until ASC, position ASC, id ASC`,
        )
        .all(listId, today),
    );
  }

  return out;
}

export function getTask(id: number): TaskRow | null {
  return (
    db
      .query<TaskRow, [number]>(`SELECT ${COLS} FROM tasks WHERE id = ?`)
      .get(id) ?? null
  );
}

export interface NewTaskOptions {
  originInboxId?: number | null;
  dueDate?: string | null;
  atTop?: boolean;
  // Ignored (left empty) unless the list is a family to-do list.
  ownerId?: number | null;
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
  const task = db
    .query<
      TaskRow,
      [number, string, string | null, number, number | null, number | null]
    >(
      `INSERT INTO tasks (list_id, title, due_date, position, origin_inbox_id, owner_id)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING ${COLS}`,
    )
    .get(
      listId,
      title,
      options.dueDate ?? null,
      position,
      options.originInboxId ?? null,
      options.ownerId ?? null,
    )!;
  if (task.owner_id === null) return task;
  clearDisallowedOwners(listId);
  return getTask(task.id)!;
}

// The owner rule, and the only place it lives in SQL: an owner means
// something only on a family to-do list. On a private list the list's
// person is the implicit owner, and a collection has no owners, so
// owner_id stays empty on both. Every write that can put an owner where it
// isn't allowed calls this for the list concerned afterwards: creating a
// task, setting its owner, a list going private (setListOwner) and a list
// becoming a collection (setListKind). A future "move task to another
// list" must call it too. takesOwners (lists.ts) is the same rule for a
// loaded list, for deciding what to show.
export function clearDisallowedOwners(listId: number): void {
  db.query<unknown, [number, number]>(
    `UPDATE tasks SET owner_id = NULL
     WHERE list_id = ? AND owner_id IS NOT NULL
       AND (SELECT user_id IS NOT NULL OR kind <> 'todo'
            FROM lists WHERE id = ?)`,
  ).run(listId, listId);
}

// Gives a task to someone, or to nobody with null. Where owners aren't
// allowed it is dropped (see clearDisallowedOwners).
export function setTaskOwner(id: number, ownerId: number | null): void {
  const task = getTask(id);
  if (!task) return;
  db.query<unknown, [number | null, number]>(
    "UPDATE tasks SET owner_id = ? WHERE id = ?",
  ).run(ownerId, id);
  clearDisallowedOwners(task.list_id);
}

// A task plus its list's name and whose list it is, for the cross-list
// pages (/due, /me, /family). The queries live in visible.ts.
export interface TaskWithListRow extends TaskRow {
  list_name: string;
  // The list's user_id: null means a family list.
  list_user_id: number | null;
}

// Ticks a task off as `userId`, or unticks it (clearing when and by whom).
export function toggleDone(id: number, userId: number): void {
  db.query<unknown, [number, number]>(
    `UPDATE tasks
     SET done = 1 - done,
         done_at = CASE WHEN done = 0 THEN datetime('now') ELSE NULL END,
         done_by = CASE WHEN done = 0 THEN ? ELSE NULL END
     WHERE id = ?`,
  ).run(userId, id);
}

export function deleteTask(id: number): void {
  db.query<unknown, [number]>("DELETE FROM tasks WHERE id = ?").run(id);
}

export interface TaskUpdate {
  title: string;
  description: string | null;
  due_date: string | null;
  snooze_until: string | null;
}

export function updateTask(id: number, fields: TaskUpdate): void {
  db.query<
    unknown,
    [string, string | null, string | null, string | null, number]
  >(
    `UPDATE tasks
     SET title = ?, description = ?, due_date = ?, snooze_until = ?
     WHERE id = ?`,
  ).run(
    fields.title,
    fields.description,
    fields.due_date,
    fields.snooze_until,
    id,
  );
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

export function tasksFromInboxItem(inboxId: number): TaskRow[] {
  return db
    .query<TaskRow, [number]>(
      `SELECT ${COLS} FROM tasks
       WHERE origin_inbox_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(inboxId);
}
