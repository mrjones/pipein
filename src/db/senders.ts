import { db } from "./index.ts";
// Type only: users.ts imports this module (a new user's login address
// becomes one of their senders), so nothing else may come from there.
import type { UserRow } from "./users.ts";

// Addresses a person sends email from (see "Capture" under "Family mode" in
// PLAN.md). Each address belongs to exactly one user.
export interface AllowedSenderRow {
  email: string;
  user_id: number | null;
  created_at: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return EMAIL.test(email) ? email : null;
}

// One user's own addresses.
export function allowedSenders(userId: number): AllowedSenderRow[] {
  return db
    .query<AllowedSenderRow, [number]>(
      `SELECT email, user_id, created_at FROM allowed_senders
       WHERE user_id = ? ORDER BY email`,
    )
    .all(userId);
}

// Whose address this is, or null if nobody's.
export function senderUser(email: string): UserRow | null {
  return (
    db
      .query<UserRow, [string]>(
        `SELECT u.id, u.email, u.name, u.created_at
         FROM allowed_senders s JOIN users u ON u.id = s.user_id
         WHERE s.email = ?`,
      )
      .get(email.toLowerCase()) ?? null
  );
}

export type AddSenderResult =
  | { ok: true }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "taken"; ownerName: string };

// Adding an address you already have is a no-op; one that belongs to
// someone else is refused (an address identifies exactly one person).
export function addAllowedSender(
  userId: number,
  input: string,
): AddSenderResult {
  const email = normalizeEmail(input);
  if (!email) return { ok: false, reason: "invalid" };
  db.query(
    "INSERT OR IGNORE INTO allowed_senders (email, user_id) VALUES (?, ?)",
  ).run(email, userId);
  const owner = db
    .query<{ user_id: number | null; name: string | null }, [string]>(
      `SELECT s.user_id, u.name
       FROM allowed_senders s LEFT JOIN users u ON u.id = s.user_id
       WHERE s.email = ?`,
    )
    .get(email)!;
  if (owner.user_id === userId) return { ok: true };
  return { ok: false, reason: "taken", ownerName: owner.name ?? "someone else" };
}

// Only removes the address if it's this user's.
export function removeAllowedSender(userId: number, email: string): void {
  db.query("DELETE FROM allowed_senders WHERE email = ? AND user_id = ?").run(
    email.toLowerCase(),
    userId,
  );
}
