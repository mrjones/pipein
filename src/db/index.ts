import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { firstAllowedEmail } from "../auth/config.ts";
import {
  migrateDoneBy,
  migrateListKind,
  migrateMineVsFamily,
  migrateSenderUsers,
  migrateTaskOwners,
} from "./migrations.ts";

const DB_PATH = process.env.PIPEIN_DB ?? "data/pipein.db";

if (DB_PATH !== ":memory:") {
  mkdirSync(dirname(DB_PATH), { recursive: true });
}

export const db = new Database(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

const schemaSql = await Bun.file(new URL("./schema.sql", import.meta.url)).text();
db.exec(schemaSql);

// Migrate legacy 'dropped' inbox items into 'processed' (the two were coalesced).
// Safe no-op on tables created with the new tighter CHECK constraint.
db.exec("UPDATE inbox_items SET status='processed' WHERE status='dropped'");

// Migration: lists.position was added later. For dev DBs that pre-date it,
// add the column and seed positions from id so existing order is preserved.
const hasPosition = db
  .query<{ name: string }, []>(
    "SELECT name FROM pragma_table_info('lists') WHERE name='position'",
  )
  .get();
if (!hasPosition) {
  db.exec("ALTER TABLE lists ADD COLUMN position REAL NOT NULL DEFAULT 0");
  db.exec("UPDATE lists SET position = id WHERE position = 0");
}
db.exec("CREATE INDEX IF NOT EXISTS idx_lists_position ON lists(position)");

// Migration: tasks.snooze_until was added later. For dev DBs that pre-date
// it, add the column. New databases get it from schema.sql.
const hasSnoozeUntil = db
  .query<{ name: string }, []>(
    "SELECT name FROM pragma_table_info('tasks') WHERE name='snooze_until'",
  )
  .get();
if (!hasSnoozeUntil) {
  db.exec("ALTER TABLE tasks ADD COLUMN snooze_until TEXT");
}

// Migration: lists and inbox items gain user_id (family mode). Existing rows
// go to the first allowlisted address; throws (so the server won't start)
// if there are rows and no allowlist. See src/db/migrations.ts.
migrateMineVsFamily(db, firstAllowedEmail());

// Migration: tasks gain owner_id (family mode, slice 3). No backfill.
migrateTaskOwners(db);

// Migration: allowed senders gain user_id (family mode, slice 4). Existing
// addresses go to the first allowlisted address; throws if there are some
// and no allowlist. See src/db/migrations.ts.
migrateSenderUsers(db, firstAllowedEmail());

// Migration: lists gain kind, to-do list or collection (usability round 1,
// slice 1). Every existing list becomes a to-do list.
migrateListKind(db);

// Migration: tasks gain done_by, who ticked them off (usability round 1,
// slice 2). Tasks already done go to the list's person, or on a family
// list to the task's owner. See src/db/migrations.ts.
migrateDoneBy(db);
