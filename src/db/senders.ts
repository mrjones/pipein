import { db } from "./index.ts";

export interface AllowedSenderRow {
  email: string;
  created_at: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return EMAIL.test(email) ? email : null;
}

export function allowedSenders(): AllowedSenderRow[] {
  return db
    .query<AllowedSenderRow, []>(
      "SELECT email, created_at FROM allowed_senders ORDER BY email",
    )
    .all();
}

export function isAllowedSender(email: string): boolean {
  return (
    db
      .query<{ one: number }, [string]>(
        "SELECT 1 AS one FROM allowed_senders WHERE email = ?",
      )
      .get(email.toLowerCase()) !== null
  );
}

// Returns false for an invalid address. Adding an existing one is a no-op.
export function addAllowedSender(input: string): boolean {
  const email = normalizeEmail(input);
  if (!email) return false;
  db.query("INSERT OR IGNORE INTO allowed_senders (email) VALUES (?)").run(
    email,
  );
  return true;
}

export function removeAllowedSender(email: string): void {
  db.query("DELETE FROM allowed_senders WHERE email = ?").run(
    email.toLowerCase(),
  );
}
