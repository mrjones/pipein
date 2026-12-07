import { db } from "./index.ts";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  created_at: string;
}

export const MAX_NAME_LENGTH = 40;

// "alice@example.com" → "alice".
export function defaultName(email: string): string {
  return email.split("@", 1)[0]!.slice(0, MAX_NAME_LENGTH) || email;
}

export function allUsers(): UserRow[] {
  return db
    .query<UserRow, []>(
      "SELECT id, email, name, created_at FROM users ORDER BY id",
    )
    .all();
}

export function getUser(id: number): UserRow | null {
  return (
    db
      .query<UserRow, [number]>(
        "SELECT id, email, name, created_at FROM users WHERE id = ?",
      )
      .get(id) ?? null
  );
}

export function userByEmail(email: string): UserRow | null {
  return (
    db
      .query<UserRow, [string]>(
        "SELECT id, email, name, created_at FROM users WHERE email = ?",
      )
      .get(email.toLowerCase()) ?? null
  );
}

// Returns the user for this address, creating it (with the default name) if
// there isn't one yet.
export function ensureUser(email: string): UserRow {
  const existing = userByEmail(email);
  if (existing) return existing;
  const lower = email.toLowerCase();
  db.query("INSERT OR IGNORE INTO users (email, name) VALUES (?, ?)").run(
    lower,
    defaultName(lower),
  );
  return userByEmail(lower)!;
}

// Makes sure every allowlisted address has a row, so a person can be given
// tasks before they first log in. Never deletes: someone taken off the
// allowlist loses their login, not their row. Runs on every logged-in
// request, so it reads first and only writes when someone is missing.
export function syncUsers(emails: Iterable<string>): void {
  const existing = new Set(allUsers().map((u) => u.email));
  for (const email of emails) {
    if (!existing.has(email.toLowerCase())) ensureUser(email);
  }
}

export function renameUser(id: number, name: string): void {
  db.query("UPDATE users SET name = ? WHERE id = ?").run(name, id);
}
