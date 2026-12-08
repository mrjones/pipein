import { db } from "./index.ts";
import type { InboxItemRow } from "./inbox.ts";
import type { ListRow } from "./lists.ts";
import { DONE_THIS_WEEK, type TaskWithListRow } from "./tasks.ts";
import { allUsers, type UserRow } from "./users.ts";

// What a user sees: every query behind a page, the sidenav, a dropdown or a
// badge that lists things goes through here and takes the current user.
// Other people's private lists and inbox items are left out. This is noise
// control, not privacy (see "Family mode" in PLAN.md): rows loaded by id
// elsewhere are not checked. Real privacy would add those checks and keep
// these queries as they are.
//
// A null user_id means family. A null owner_id means nobody has picked the
// task up (it is only ever set on family to-do lists).

const LIST_COLS = "id, name, position, created_at, user_id, kind";
const INBOX_COLS =
  "id, source, raw_content, status, created_at, processed_at, user_id";

// A task plus its list, as TaskWithListRow. Queries using it join
// `tasks t` to `lists l`.
const TASK_WITH_LIST_COLS = `t.id, t.list_id, t.title, t.description,
  t.due_date, t.done, t.done_at, t.position, t.origin_inbox_id, t.created_at,
  t.snooze_until, t.owner_id, t.done_by, l.name AS list_name,
  l.user_id AS list_user_id`;

// Not done and not snoozed; binds `today`. The rule /due has always used.
const ACTIVE = "t.done = 0 AND (t.snooze_until IS NULL OR t.snooze_until <= ?)";

// On a to-do list, not a collection. Owners, /me, the family page's owner
// sections and the family badge are about to-do lists only.
const TODO_LIST = "l.kind = 'todo'";

// "My tasks": on my private lists, or on family lists and mine or nobody's.
// Binds the user's id twice. A family task someone else owns is theirs.
const MY_TASK = `(l.user_id = ?
  OR (l.user_id IS NULL AND (t.owner_id IS NULL OR t.owner_id = ?)))`;

export interface VisibleLists {
  mine: ListRow[];
  family: ListRow[];
}

export function myLists(user: UserRow): ListRow[] {
  return db
    .query<ListRow, [number]>(
      `SELECT ${LIST_COLS} FROM lists WHERE user_id = ?
       ORDER BY position ASC, id ASC`,
    )
    .all(user.id);
}

// Takes the user like everything else here, though today everyone sees
// every family list.
export function familyLists(_user: UserRow): ListRow[] {
  return db
    .query<ListRow, []>(
      `SELECT ${LIST_COLS} FROM lists WHERE user_id IS NULL
       ORDER BY position ASC, id ASC`,
    )
    .all();
}

export function visibleLists(user: UserRow): VisibleLists {
  return { mine: myLists(user), family: familyLists(user) };
}

// The lists an inbox item can be filed to: a private item to my lists or a
// family list, a family item to family lists only.
export function filingTargets(
  user: UserRow,
  item: InboxItemRow,
): VisibleLists {
  return item.user_id === null
    ? { mine: [], family: familyLists(user) }
    : visibleLists(user);
}

// Unprocessed items in my private inbox, oldest first.
export function myInboxItems(user: UserRow): InboxItemRow[] {
  return db
    .query<InboxItemRow, [number]>(
      `SELECT ${INBOX_COLS} FROM inbox_items
       WHERE status = 'unprocessed' AND user_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(user.id);
}

// Unprocessed items in the family inbox, oldest first.
export function familyInboxItems(_user: UserRow): InboxItemRow[] {
  return db
    .query<InboxItemRow, []>(
      `SELECT ${INBOX_COLS} FROM inbox_items
       WHERE status = 'unprocessed' AND user_id IS NULL
       ORDER BY created_at ASC, id ASC`,
    )
    .all();
}

export function myInboxCount(user: UserRow): number {
  return (
    db
      .query<{ n: number }, [number]>(
        `SELECT COUNT(*) AS n FROM inbox_items
         WHERE status = 'unprocessed' AND user_id = ?`,
      )
      .get(user.id)?.n ?? 0
  );
}

// Unprocessed items in the family inbox.
export function familyInboxCount(_user: UserRow): number {
  return (
    db
      .query<{ n: number }, []>(
        `SELECT COUNT(*) AS n FROM inbox_items
         WHERE status = 'unprocessed' AND user_id IS NULL`,
      )
      .get()?.n ?? 0
  );
}

// Everyone a task can be given to, oldest account first. Family means
// everyone with a users row (see "Family mode" in PLAN.md).
export function familyMembers(_user: UserRow): UserRow[] {
  return allUsers();
}

// Active family to-do tasks nobody has picked up, in list (nav) order.
export function unownedFamilyTasks(
  _user: UserRow,
  today: string,
): TaskWithListRow[] {
  return db
    .query<TaskWithListRow, [string]>(
      `SELECT ${TASK_WITH_LIST_COLS}
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE l.user_id IS NULL AND ${TODO_LIST} AND t.owner_id IS NULL
         AND ${ACTIVE}
       ORDER BY l.position ASC, l.id ASC, t.position ASC, t.id ASC`,
    )
    .all(today);
}

export function unownedFamilyTaskCount(_user: UserRow, today: string): number {
  return (
    db
      .query<{ n: number }, [string]>(
        `SELECT COUNT(*) AS n
         FROM tasks t
         JOIN lists l ON l.id = t.list_id
         WHERE l.user_id IS NULL AND ${TODO_LIST} AND t.owner_id IS NULL
           AND ${ACTIVE}`,
      )
      .get(today)?.n ?? 0
  );
}

export interface OwnerTasks {
  owner: UserRow;
  tasks: TaskWithListRow[];
}

// Active family to-do tasks that someone has picked up, one group per person who
// has any (oldest account first), each in list (nav) order.
export function familyTasksByOwner(
  user: UserRow,
  today: string,
): OwnerTasks[] {
  const rows = db
    .query<TaskWithListRow, [string]>(
      `SELECT ${TASK_WITH_LIST_COLS}
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE l.user_id IS NULL AND ${TODO_LIST} AND t.owner_id IS NOT NULL
         AND ${ACTIVE}
       ORDER BY l.position ASC, l.id ASC, t.position ASC, t.id ASC`,
    )
    .all(today);
  return familyMembers(user)
    .map((owner) => ({
      owner,
      tasks: rows.filter((t) => t.owner_id === owner.id),
    }))
    .filter((g) => g.tasks.length > 0);
}

// The /family badge: everything still needing an owner, i.e. unprocessed
// family inbox items plus active family to-do tasks with no owner.
export function familyBadgeCount(user: UserRow, today: string): number {
  return familyInboxCount(user) + unownedFamilyTaskCount(user, today);
}

// Active to-do tasks that are mine (see MY_TASK): my private lists first,
// then family lists, each in nav order; collections are left out. Powers
// /me.
export function myTasks(user: UserRow, today: string): TaskWithListRow[] {
  return db
    .query<TaskWithListRow, [number, number, string]>(
      `SELECT ${TASK_WITH_LIST_COLS}
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE ${MY_TASK} AND ${TODO_LIST} AND ${ACTIVE}
       ORDER BY l.user_id IS NULL ASC, l.position ASC, l.id ASC,
                t.position ASC, t.id ASC`,
    )
    .all(user.id, user.id, today);
}

// To-do tasks I ticked off this week (see DONE_THIS_WEEK), across lists,
// newest first: /me's "done this week". Who ticked it is what counts, so a
// family task shows only for that person, whoever owned it.
export function myDoneThisWeek(user: UserRow): TaskWithListRow[] {
  return db
    .query<TaskWithListRow, [number]>(
      `SELECT ${TASK_WITH_LIST_COLS}
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE t.done_by = ? AND ${TODO_LIST} AND ${DONE_THIS_WEEK}
       ORDER BY t.done_at DESC, t.id DESC`,
    )
    .all(user.id);
}

// My active tasks that have a due date, soonest first: the /me set plus
// collections' tasks (a due date counts on any list). Powers /due.
export function visibleDueTasks(
  user: UserRow,
  today: string,
): TaskWithListRow[] {
  return db
    .query<TaskWithListRow, [number, number, string]>(
      `SELECT ${TASK_WITH_LIST_COLS}
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE ${MY_TASK} AND ${ACTIVE}
         AND t.due_date IS NOT NULL
       ORDER BY t.due_date ASC, t.position ASC, t.id ASC`,
    )
    .all(user.id, user.id, today);
}

// The earliest due date among visibleDueTasks, for the sidenav badge.
export function nextVisibleDueDate(
  user: UserRow,
  today: string,
): string | null {
  return (
    db
      .query<{ next_due: string | null }, [number, number, string]>(
        `SELECT MIN(t.due_date) AS next_due
         FROM tasks t
         JOIN lists l ON l.id = t.list_id
         WHERE ${MY_TASK} AND ${ACTIVE}
           AND t.due_date IS NOT NULL`,
      )
      .get(user.id, user.id, today)?.next_due ?? null
  );
}
