import type { Database } from "bun:sqlite";
import { defaultName } from "./names.ts";

// Migrations that need more than a line or two, written against a Database
// handle so tests can run them on a hand-built legacy database. Must not
// import anything that imports `db` from index.ts (index.ts runs these).

function hasColumn(db: Database, table: string, column: string): boolean {
  return (
    db
      .query<{ name: string }, [string, string]>(
        "SELECT name FROM pragma_table_info(?) WHERE name = ?",
      )
      .get(table, column) !== null
  );
}

function rowCount(db: Database, table: string): number {
  return (
    db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()
      ?.n ?? 0
  );
}

// Family mode, slice 2: lists and inbox items get a nullable user_id (empty
// means family). Databases from before it hold one person's data, so at the
// moment each column is added every existing row is given to `ownerEmail`
// (the first address in the login allowlist), creating that user if needed.
// Whether the column exists is the "already ran" marker: once it does, an
// empty user_id is a real family row and is never touched again.
//
// Throws, changing nothing, if there are rows to hand out and no owner:
// better to refuse to start than to quietly make everything family.
export function migrateMineVsFamily(
  db: Database,
  ownerEmail: string | null,
): void {
  const run = db.transaction(() => {
    let ownerId: number | null = null;
    const owner = (): number =>
      (ownerId ??= ensureOwner(db, ownerEmail, "lists and inbox items"));

    for (const table of ["lists", "inbox_items"]) {
      if (hasColumn(db, table, "user_id")) continue;
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN user_id INTEGER REFERENCES users(id)`,
      );
      if (rowCount(db, table) > 0) {
        db.query(`UPDATE ${table} SET user_id = ?`).run(owner());
      }
    }
  });
  run();
}

// The user existing rows are handed to by a migration: `ownerEmail`,
// created with the default name if needed. Throws without one.
function ensureOwner(
  db: Database,
  ownerEmail: string | null,
  what: string,
): number {
  if (!ownerEmail) {
    throw new Error(
      `migration needs an owner for existing ${what}: ` +
        "put the author's address first in the login allowlist",
    );
  }
  const email = ownerEmail.toLowerCase();
  db.query("INSERT OR IGNORE INTO users (email, name) VALUES (?, ?)").run(
    email,
    defaultName(email),
  );
  return db
    .query<{ id: number }, [string]>("SELECT id FROM users WHERE email = ?")
    .get(email)!.id;
}

// Family mode, slice 3: tasks get a nullable owner_id (empty means nobody).
// No backfill: every task before it is on a private list, where the owner
// stays empty, or on a family list made since, where it starts unowned.
export function migrateTaskOwners(db: Database): void {
  if (hasColumn(db, "tasks", "owner_id")) return;
  db.exec("ALTER TABLE tasks ADD COLUMN owner_id INTEGER REFERENCES users(id)");
}

// Family mode, slice 4: each allowed sender belongs to a user (the address
// stays the primary key, so it belongs to exactly one). Same pattern as
// migrateMineVsFamily: the column's existence is the "already ran" marker,
// existing rows go to `ownerEmail` (the first allowlisted address), and with
// rows but no owner it throws and changes nothing.
export function migrateSenderUsers(
  db: Database,
  ownerEmail: string | null,
): void {
  if (hasColumn(db, "allowed_senders", "user_id")) return;
  const run = db.transaction(() => {
    db.exec(
      "ALTER TABLE allowed_senders ADD COLUMN user_id INTEGER REFERENCES users(id)",
    );
    if (rowCount(db, "allowed_senders") > 0) {
      const ownerId = ensureOwner(db, ownerEmail, "allowed senders");
      db.query("UPDATE allowed_senders SET user_id = ?").run(ownerId);
    }
  });
  run();
}

// Usability round 1, slice 1: each list is a to-do list or a collection
// (`kind`, 'todo' or 'collection'). The column's default makes every
// existing list a to-do list, so there is no backfill; its existence is
// the "already ran" marker.
export function migrateListKind(db: Database): void {
  if (hasColumn(db, "lists", "kind")) return;
  db.exec(
    "ALTER TABLE lists ADD COLUMN kind TEXT NOT NULL DEFAULT 'todo' " +
      "CHECK (kind IN ('todo','collection'))",
  );
}

// Usability round 1, slice 2: tasks record who ticked them off (`done_by`).
// Tasks already done are attributed as well as we can: on a private list
// to the list's person, on a family list to the task's owner if it had
// one, otherwise to nobody. The column's existence is the "already ran"
// marker, so a later empty done_by is left alone.
export function migrateDoneBy(db: Database): void {
  if (hasColumn(db, "tasks", "done_by")) return;
  const run = db.transaction(() => {
    db.exec("ALTER TABLE tasks ADD COLUMN done_by INTEGER REFERENCES users(id)");
    db.exec(
      `UPDATE tasks
       SET done_by = COALESCE(
         (SELECT user_id FROM lists WHERE lists.id = tasks.list_id),
         owner_id)
       WHERE done = 1`,
    );
  });
  run();
}
