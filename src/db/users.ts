import { db } from "./index.ts";
import { defaultName } from "./names.ts";
import { addAllowedSender } from "./senders.ts";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  created_at: string;
}

export { defaultName, MAX_NAME_LENGTH } from "./names.ts";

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
// there isn't one yet. A new user's login address also becomes one of their
// email senders, unless it's already someone's. Only at creation: if they
// remove it later, it stays removed.
export function ensureUser(email: string): UserRow {
  const existing = userByEmail(email);
  if (existing) return existing;
  const lower = email.toLowerCase();
  const create = db.transaction(() => {
    const { changes } = db
      .query("INSERT OR IGNORE INTO users (email, name) VALUES (?, ?)")
      .run(lower, defaultName(lower));
    const user = userByEmail(lower)!;
    if (changes > 0) addAllowedSender(user.id, lower);
    return user;
  });
  return create();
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

// Reads an owner form field: empty means nobody, otherwise it must be an
// existing user's id. Anything else gives undefined (callers answer 400).
export function ownerFromForm(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+$/.test(trimmed)) return undefined;
  return getUser(Number(trimmed))?.id ?? undefined;
}
