import { db } from "./index.ts";

export type InboxSource = "text" | "email" | "share" | "voice";
export type InboxStatus = "unprocessed" | "processed";

export interface InboxItemRow {
  id: number;
  source: InboxSource;
  raw_content: string;
  status: InboxStatus;
  created_at: string;
  processed_at: string | null;
  // Whose inbox it's in; null means the family inbox.
  user_id: number | null;
}

const COLS = "id, source, raw_content, status, created_at, processed_at, user_id";

// `userId` null (the default) puts the item in the family inbox.
export function createInboxItem(
  source: InboxSource,
  rawContent: string,
  userId: number | null = null,
): InboxItemRow {
  return db
    .query<InboxItemRow, [string, string, number | null]>(
      `INSERT INTO inbox_items (source, raw_content, user_id)
       VALUES (?, ?, ?)
       RETURNING ${COLS}`,
    )
    .get(source, rawContent, userId)!;
}

export function getInboxItem(id: number): InboxItemRow | null {
  return (
    db
      .query<InboxItemRow, [number]>(
        `SELECT ${COLS} FROM inbox_items WHERE id = ?`,
      )
      .get(id) ?? null
  );
}

// Every inbox's items, anyone's. Pages and badges use the per-user queries
// in visible.ts instead.
export function listInboxItems(status: InboxStatus): InboxItemRow[] {
  return db
    .query<InboxItemRow, [string]>(
      `SELECT ${COLS}
       FROM inbox_items
       WHERE status = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(status);
}

// Unprocessed items across every inbox. See listInboxItems.
export function unprocessedCount(): number {
  const row = db
    .query<{ n: number }, []>(
      "SELECT COUNT(*) AS n FROM inbox_items WHERE status = 'unprocessed'",
    )
    .get();
  return row?.n ?? 0;
}

export function markProcessed(id: number): void {
  db.query<unknown, [number]>(
    `UPDATE inbox_items
     SET status = 'processed', processed_at = datetime('now')
     WHERE id = ?`,
  ).run(id);
}

// Moves an item to someone's inbox (or the family's, with null).
export function setInboxItemOwner(id: number, userId: number | null): void {
  db.query<unknown, [number | null, number]>(
    "UPDATE inbox_items SET user_id = ? WHERE id = ?",
  ).run(userId, id);
}
