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
}

export function createInboxItem(
  source: InboxSource,
  rawContent: string,
): InboxItemRow {
  return db
    .query<InboxItemRow, [string, string]>(
      `INSERT INTO inbox_items (source, raw_content)
       VALUES (?, ?)
       RETURNING id, source, raw_content, status, created_at, processed_at`,
    )
    .get(source, rawContent)!;
}

export function getInboxItem(id: number): InboxItemRow | null {
  return (
    db
      .query<InboxItemRow, [number]>(
        `SELECT id, source, raw_content, status, created_at, processed_at
         FROM inbox_items WHERE id = ?`,
      )
      .get(id) ?? null
  );
}

export function listInboxItems(status: InboxStatus): InboxItemRow[] {
  return db
    .query<InboxItemRow, [string]>(
      `SELECT id, source, raw_content, status, created_at, processed_at
       FROM inbox_items
       WHERE status = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(status);
}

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

export function deleteInboxItem(id: number): void {
  db.query<unknown, [number]>("DELETE FROM inbox_items WHERE id = ?").run(id);
}
