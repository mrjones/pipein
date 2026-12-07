import { db } from "./index.ts";
import type { InboxItemRow } from "./inbox.ts";
import type { ListRow } from "./lists.ts";
import type { DueTaskRow } from "./tasks.ts";
import type { UserRow } from "./users.ts";

// What a user sees: every query behind a page, the sidenav, a dropdown or a
// badge that lists things goes through here and takes the current user.
// Other people's private lists and inbox items are left out. This is noise
// control, not privacy (see "Family mode" in PLAN.md): rows loaded by id
// elsewhere are not checked. Real privacy would add those checks and keep
// these queries as they are.
//
// A null user_id means family.

const LIST_COLS = "id, name, position, created_at, user_id";
const INBOX_COLS =
  "id, source, raw_content, status, created_at, processed_at, user_id";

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

// The /family badge. Slice 3 adds family tasks with no owner to it.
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

// Active, unsnoozed tasks with a due date on lists I see (mine + family),
// soonest first. Powers /due. Slice 3 narrows the family part by owner.
export function visibleDueTasks(user: UserRow, today: string): DueTaskRow[] {
  return db
    .query<DueTaskRow, [number, string]>(
      `SELECT t.id, t.list_id, t.title, t.description, t.due_date,
              t.done, t.done_at, t.position, t.origin_inbox_id, t.created_at,
              t.snooze_until, l.name AS list_name
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       WHERE (l.user_id = ? OR l.user_id IS NULL)
         AND t.done = 0
         AND t.due_date IS NOT NULL
         AND (t.snooze_until IS NULL OR t.snooze_until <= ?)
       ORDER BY t.due_date ASC, t.position ASC, t.id ASC`,
    )
    .all(user.id, today);
}

// The earliest due date among visibleDueTasks, for the sidenav badge.
export function nextVisibleDueDate(
  user: UserRow,
  today: string,
): string | null {
  return (
    db
      .query<{ next_due: string | null }, [number, string]>(
        `SELECT MIN(t.due_date) AS next_due
         FROM tasks t
         JOIN lists l ON l.id = t.list_id
         WHERE (l.user_id = ? OR l.user_id IS NULL)
           AND t.done = 0
           AND t.due_date IS NOT NULL
           AND (t.snooze_until IS NULL OR t.snooze_until <= ?)`,
      )
      .get(user.id, today)?.next_due ?? null
  );
}
