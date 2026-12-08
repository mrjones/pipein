import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  migrateDoneBy,
  migrateListKind,
  migrateMineVsFamily,
  migrateSenderUsers,
  migrateTaskOwners,
} from "../src/db/migrations.ts";
import { db as appDb } from "../src/db/index.ts";
import { OWNER, PARTNER } from "./helpers.ts";

// The schema as it was just before family mode slice 2 (lists and inbox
// items with no user_id). This is what the production database looks like
// when the migration first runs.
const LEGACY_SCHEMA = `
CREATE TABLE users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT    NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE lists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  position    REAL    NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE inbox_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT    NOT NULL CHECK (source IN ('text','email','share','voice')),
  raw_content  TEXT    NOT NULL,
  status       TEXT    NOT NULL CHECK (status IN ('unprocessed','processed'))
                       DEFAULT 'unprocessed',
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);
CREATE TABLE tasks (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id          INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  title            TEXT    NOT NULL,
  description      TEXT,
  due_date         TEXT,
  done             INTEGER NOT NULL DEFAULT 0,
  done_at          TEXT,
  position         REAL    NOT NULL,
  origin_inbox_id  INTEGER REFERENCES inbox_items(id) ON DELETE SET NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  snooze_until     TEXT
);
`;

function legacyDb({ withRows = true } = {}): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(LEGACY_SCHEMA);
  if (withRows) {
    db.exec(`
      INSERT INTO lists (name, position) VALUES ('Errands', 1), ('Work', 2);
      INSERT INTO inbox_items (source, raw_content) VALUES ('text', 'buy milk');
      INSERT INTO inbox_items (source, raw_content, status, processed_at)
        VALUES ('email', 'old email', 'processed', datetime('now'));
      INSERT INTO tasks (list_id, title, position, origin_inbox_id)
        VALUES (1, 'milk', 1, 1), (2, 'report', 1, NULL);
    `);
  }
  return db;
}

// Everything in the tables the migration touches, for before/after checks.
function snapshot(db: Database) {
  return {
    users: db.query("SELECT * FROM users ORDER BY id").all(),
    lists: db.query("SELECT * FROM lists ORDER BY id").all(),
    inbox: db.query("SELECT * FROM inbox_items ORDER BY id").all(),
    tasks: db.query("SELECT * FROM tasks ORDER BY id").all(),
  };
}

function userIds(db: Database, table: string): (number | null)[] {
  return db
    .query<{ user_id: number | null }, []>(
      `SELECT user_id FROM ${table} ORDER BY id`,
    )
    .all()
    .map((r) => r.user_id);
}

function hasUserId(db: Database, table: string): boolean {
  return (
    db
      .query("SELECT 1 FROM pragma_table_info(?) WHERE name = 'user_id'")
      .get(table) !== null
  );
}

describe("migrateMineVsFamily", () => {
  test("gives every existing list and inbox item to the first allowlisted user", () => {
    const db = legacyDb();
    migrateMineVsFamily(db, OWNER);

    const owner = db
      .query<{ id: number; name: string }, [string]>(
        "SELECT id, name FROM users WHERE email = ?",
      )
      .get(OWNER)!;
    expect(owner.name).toBe("owner");
    expect(userIds(db, "lists")).toEqual([owner.id, owner.id]);
    expect(userIds(db, "inbox_items")).toEqual([owner.id, owner.id]);
  });

  test("loses nothing", () => {
    const db = legacyDb();
    const before = snapshot(db);
    migrateMineVsFamily(db, OWNER);
    const after = snapshot(db);

    const strip = (rows: unknown[]) =>
      rows.map((r) => {
        const { user_id: _, ...rest } = r as Record<string, unknown>;
        return rest;
      });
    expect(strip(after.lists)).toEqual(before.lists);
    expect(strip(after.inbox)).toEqual(before.inbox);
    expect(after.tasks).toEqual(before.tasks);
  });

  test("uses an existing user row (from slice 1) without touching it", () => {
    const db = legacyDb();
    db.exec(`
      INSERT INTO users (email, name) VALUES ('${PARTNER}', 'Sam');
      INSERT INTO users (email, name) VALUES ('${OWNER}', 'Matt');
    `);
    migrateMineVsFamily(db, OWNER);
    expect(db.query("SELECT email, name FROM users ORDER BY id").all()).toEqual(
      [
        { email: PARTNER, name: "Sam" },
        { email: OWNER, name: "Matt" },
      ],
    );
    expect(userIds(db, "lists")).toEqual([2, 2]);
    expect(userIds(db, "inbox_items")).toEqual([2, 2]);
  });

  test("running it a second time changes nothing", () => {
    const db = legacyDb();
    migrateMineVsFamily(db, OWNER);
    const once = snapshot(db);
    migrateMineVsFamily(db, OWNER);
    expect(snapshot(db)).toEqual(once);
    // Even with a different allowlist.
    migrateMineVsFamily(db, PARTNER);
    expect(snapshot(db)).toEqual(once);
  });

  test("family rows created afterwards stay family across a re-run", () => {
    const db = legacyDb();
    migrateMineVsFamily(db, OWNER);
    db.exec(`
      INSERT INTO lists (name, position, user_id) VALUES ('Groceries', 3, NULL);
      INSERT INTO inbox_items (source, raw_content, user_id) VALUES ('text', 'family thing', NULL);
    `);
    migrateMineVsFamily(db, OWNER);
    expect(userIds(db, "lists")).toEqual([1, 1, null]);
    expect(userIds(db, "inbox_items")).toEqual([1, 1, null]);
  });

  test("with rows and no allowlisted address, it fails loudly and changes nothing", () => {
    const db = legacyDb();
    const before = snapshot(db);
    expect(() => migrateMineVsFamily(db, null)).toThrow(/login allowlist/);
    // Rolled back: the columns weren't added, so the next start retries.
    expect(hasUserId(db, "lists")).toBe(false);
    expect(hasUserId(db, "inbox_items")).toBe(false);
    expect(snapshot(db)).toEqual(before);

    migrateMineVsFamily(db, OWNER);
    expect(userIds(db, "lists")).toEqual([1, 1]);
  });

  test("an empty legacy database needs no allowlisted address", () => {
    const db = legacyDb({ withRows: false });
    migrateMineVsFamily(db, null);
    expect(hasUserId(db, "lists")).toBe(true);
    expect(hasUserId(db, "inbox_items")).toBe(true);
    expect(db.query("SELECT * FROM users").all()).toEqual([]);
  });

  test("only inbox items to hand out still needs an owner", () => {
    const db = legacyDb({ withRows: false });
    db.exec("INSERT INTO inbox_items (source, raw_content) VALUES ('text', 'x')");
    expect(() => migrateMineVsFamily(db, null)).toThrow();
    expect(hasUserId(db, "inbox_items")).toBe(false);
  });

  test("the app's own database has the columns, with foreign keys to users", () => {
    for (const table of ["lists", "inbox_items"]) {
      expect(hasUserId(appDb, table)).toBe(true);
      const fk = appDb
        .query<{ table: string; from: string }, [string]>(
          'SELECT "table", "from" FROM pragma_foreign_key_list(?)',
        )
        .all(table);
      expect(fk).toContainEqual({ table: "users", from: "user_id" });
    }
  });

  test("the added column refuses a user that doesn't exist", () => {
    const db = legacyDb();
    migrateMineVsFamily(db, OWNER);
    expect(() =>
      db.exec("INSERT INTO lists (name, user_id) VALUES ('x', 999)"),
    ).toThrow();
  });
});

// The schema as it was just before family mode slice 3: tasks with no
// owner_id. This is what the production database looks like when
// migrateTaskOwners first runs.
function preOwnersDb(): Database {
  const db = legacyDb();
  migrateMineVsFamily(db, OWNER);
  db.exec(`
    INSERT INTO users (email, name) VALUES ('${PARTNER}', 'partner');
    INSERT INTO lists (name, position, user_id) VALUES ('Groceries', 3, NULL);
    INSERT INTO tasks (list_id, title, position, done, done_at)
      VALUES (3, 'eggs', 1, 1, datetime('now'));
  `);
  return db;
}

// Every task, read with a fresh statement: db.query caches statements, and
// a cached SELECT * keeps the column list it had before the ALTER.
function tasksNow(db: Database): Record<string, unknown>[] {
  return db.prepare("SELECT * FROM tasks ORDER BY id").all() as Record<
    string,
    unknown
  >[];
}

function hasOwnerId(db: Database): boolean {
  return (
    db
      .query("SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'owner_id'")
      .get() !== null
  );
}

describe("migrateTaskOwners", () => {
  test("adds an empty owner_id to every task and changes nothing else", () => {
    const db = preOwnersDb();
    expect(hasOwnerId(db)).toBe(false);
    const before = snapshot(db);
    migrateTaskOwners(db);
    expect(hasOwnerId(db)).toBe(true);
    const after = snapshot(db);
    const tasks = tasksNow(db);
    expect(tasks.map((t) => t.owner_id)).toEqual([null, null, null]);
    expect(tasks.map(({ owner_id: _, ...rest }) => rest)).toEqual(
      before.tasks as Record<string, unknown>[],
    );
    expect(after.users).toEqual(before.users);
    expect(after.lists).toEqual(before.lists);
    expect(after.inbox).toEqual(before.inbox);
  });

  test("running it a second time changes nothing", () => {
    const db = preOwnersDb();
    migrateTaskOwners(db);
    db.exec("UPDATE tasks SET owner_id = 1 WHERE id = 3");
    const once = tasksNow(db);
    migrateTaskOwners(db);
    expect(tasksNow(db)).toEqual(once);
    expect(once[2]!.owner_id).toBe(1);
  });

  test("the added column refuses a user that doesn't exist", () => {
    const db = preOwnersDb();
    migrateTaskOwners(db);
    expect(() =>
      db.exec("UPDATE tasks SET owner_id = 999 WHERE id = 3"),
    ).toThrow();
    db.exec("UPDATE tasks SET owner_id = 2 WHERE id = 3");
  });

  test("the app's own database has the column, with a foreign key to users", () => {
    expect(hasOwnerId(appDb)).toBe(true);
    const fk = appDb
      .query<{ table: string; from: string }, []>(
        "SELECT \"table\", \"from\" FROM pragma_foreign_key_list('tasks')",
      )
      .all();
    expect(fk).toContainEqual({ table: "users", from: "owner_id" });
  });
});

// The schema as it was just before family mode slice 4: allowed_senders
// with no user_id. This is what the production database looks like when
// migrateSenderUsers first runs.
function preSenderUsersDb({ withSenders = true } = {}): Database {
  const db = preOwnersDb();
  migrateTaskOwners(db);
  db.exec(`
    CREATE TABLE allowed_senders (
      email       TEXT PRIMARY KEY,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  if (withSenders) {
    db.exec(`
      INSERT INTO allowed_senders (email) VALUES ('${OWNER}'), ('work@example.com');
    `);
  }
  return db;
}

// Read with a fresh statement, for the same reason as tasksNow.
function sendersNow(db: Database): Record<string, unknown>[] {
  return db
    .prepare("SELECT * FROM allowed_senders ORDER BY email")
    .all() as Record<string, unknown>[];
}

function sendersHaveUserId(db: Database): boolean {
  return (
    db
      .query(
        "SELECT 1 FROM pragma_table_info('allowed_senders') WHERE name = 'user_id'",
      )
      .get() !== null
  );
}

describe("migrateSenderUsers", () => {
  test("gives every existing sender to the first allowlisted user", () => {
    const db = preSenderUsersDb();
    const before = sendersNow(db);
    const usersBefore = snapshot(db).users;
    migrateSenderUsers(db, OWNER);
    const after = sendersNow(db);
    expect(after.map((r) => r.user_id)).toEqual([1, 1]);
    expect(after.map(({ user_id: _, ...rest }) => rest)).toEqual(before);
    expect(snapshot(db).users).toEqual(usersBefore);
  });

  test("creates the owner's user row if it isn't there yet", () => {
    const db = preSenderUsersDb();
    migrateSenderUsers(db, "newauthor@example.com");
    const author = db
      .query<{ id: number; name: string }, [string]>(
        "SELECT id, name FROM users WHERE email = ?",
      )
      .get("newauthor@example.com")!;
    expect(author.name).toBe("newauthor");
    expect(sendersNow(db).map((r) => r.user_id)).toEqual([author.id, author.id]);
  });

  test("an empty table needs no allowlisted address", () => {
    const db = preSenderUsersDb({ withSenders: false });
    const usersBefore = snapshot(db).users;
    migrateSenderUsers(db, null);
    expect(sendersHaveUserId(db)).toBe(true);
    expect(snapshot(db).users).toEqual(usersBefore);
  });

  test("with senders and no allowlisted address, it fails loudly and changes nothing", () => {
    const db = preSenderUsersDb();
    const before = sendersNow(db);
    expect(() => migrateSenderUsers(db, null)).toThrow(/login allowlist/);
    expect(sendersHaveUserId(db)).toBe(false);
    expect(sendersNow(db)).toEqual(before);

    migrateSenderUsers(db, OWNER);
    expect(sendersNow(db).map((r) => r.user_id)).toEqual([1, 1]);
  });

  test("running it a second time changes nothing", () => {
    const db = preSenderUsersDb();
    migrateSenderUsers(db, OWNER);
    db.exec(
      "INSERT INTO allowed_senders (email, user_id) VALUES ('pat@example.net', 2)",
    );
    const once = sendersNow(db);
    migrateSenderUsers(db, PARTNER);
    expect(sendersNow(db)).toEqual(once);
    migrateSenderUsers(db, null);
    expect(sendersNow(db)).toEqual(once);
  });

  test("the added column refuses a user that doesn't exist", () => {
    const db = preSenderUsersDb();
    migrateSenderUsers(db, OWNER);
    expect(() =>
      db.exec(
        "INSERT INTO allowed_senders (email, user_id) VALUES ('x@example.com', 999)",
      ),
    ).toThrow();
  });

  test("the app's own database has the column, with a foreign key to users", () => {
    expect(sendersHaveUserId(appDb)).toBe(true);
    const fk = appDb
      .query<{ table: string; from: string }, []>(
        "SELECT \"table\", \"from\" FROM pragma_foreign_key_list('allowed_senders')",
      )
      .all();
    expect(fk).toContainEqual({ table: "users", from: "user_id" });
  });
});

// The schema as it was just before usability round 1, slice 1: lists with
// no kind. This is what the production database looks like when
// migrateListKind first runs.
function preListKindDb(): Database {
  const db = preSenderUsersDb();
  migrateSenderUsers(db, OWNER);
  return db;
}

// Read with a fresh statement, for the same reason as tasksNow.
function listsNow(db: Database): Record<string, unknown>[] {
  return db.prepare("SELECT * FROM lists ORDER BY id").all() as Record<
    string,
    unknown
  >[];
}

function hasKind(db: Database): boolean {
  return (
    db
      .query("SELECT 1 FROM pragma_table_info('lists') WHERE name = 'kind'")
      .get() !== null
  );
}

describe("migrateListKind", () => {
  test("makes every existing list a to-do list and changes nothing else", () => {
    const db = preListKindDb();
    expect(hasKind(db)).toBe(false);
    const before = snapshot(db);
    const listsBefore = listsNow(db);
    expect(listsBefore).toHaveLength(3);
    migrateListKind(db);
    expect(hasKind(db)).toBe(true);
    const lists = listsNow(db);
    expect(lists.map((l) => l.kind)).toEqual(["todo", "todo", "todo"]);
    expect(lists.map(({ kind: _, ...rest }) => rest)).toEqual(listsBefore);
    const after = snapshot(db);
    expect(after.users).toEqual(before.users);
    expect(after.inbox).toEqual(before.inbox);
    expect(tasksNow(db)).toEqual(before.tasks as Record<string, unknown>[]);
  });

  test("new lists default to to-do lists; only the two kinds are allowed", () => {
    const db = preListKindDb();
    migrateListKind(db);
    db.exec("INSERT INTO lists (name, position) VALUES ('New', 4)");
    expect(listsNow(db)[3]!.kind).toBe("todo");
    db.exec("UPDATE lists SET kind = 'collection' WHERE id = 4");
    expect(() => db.exec("UPDATE lists SET kind = 'other' WHERE id = 4")).toThrow();
    expect(() => db.exec("UPDATE lists SET kind = NULL WHERE id = 4")).toThrow();
  });

  test("running it a second time changes nothing", () => {
    const db = preListKindDb();
    migrateListKind(db);
    db.exec("UPDATE lists SET kind = 'collection' WHERE id = 2");
    const once = listsNow(db);
    migrateListKind(db);
    expect(listsNow(db)).toEqual(once);
    expect(once[1]!.kind).toBe("collection");
  });

  test("the app's own database has the column, NOT NULL with a to-do default", () => {
    const col = appDb
      .query<{ notnull: number; dflt_value: string }, []>(
        "SELECT \"notnull\", dflt_value FROM pragma_table_info('lists') WHERE name = 'kind'",
      )
      .get();
    expect(col).toEqual({ notnull: 1, dflt_value: "'todo'" });
  });
});

// The schema as it was just before usability round 1, slice 2: tasks with
// no done_by. On top of the earlier rows (milk and report not done on the
// author's lists, eggs done on the family list with no owner): a done task
// on a private list, a done family task with an owner, and a not-done
// family task with one.
function preDoneByDb(): Database {
  const db = preListKindDb();
  migrateListKind(db);
  db.exec(`
    INSERT INTO tasks (list_id, title, position, done, done_at)
      VALUES (1, 'bank', 2, 1, datetime('now'));
    INSERT INTO tasks (list_id, title, position, done, done_at, owner_id)
      VALUES (3, 'bread', 2, 1, datetime('now'), 2);
    INSERT INTO tasks (list_id, title, position, owner_id)
      VALUES (3, 'butter', 3, 2);
  `);
  return db;
}

function hasDoneBy(db: Database): boolean {
  return (
    db
      .query("SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'done_by'")
      .get() !== null
  );
}

describe("migrateDoneBy", () => {
  test("attributes done tasks: private list to its person, family to the owner, else nobody", () => {
    const db = preDoneByDb();
    expect(hasDoneBy(db)).toBe(false);
    const before = snapshot(db);
    const tasksBefore = tasksNow(db);
    migrateDoneBy(db);
    expect(hasDoneBy(db)).toBe(true);
    const tasks = tasksNow(db);
    expect(tasks.map((t) => [t.title, t.done_by])).toEqual([
      ["milk", null], // not done
      ["report", null], // not done
      ["eggs", null], // done, family, no owner
      ["bank", 1], // done, the author's list
      ["bread", 2], // done, family, owned by partner
      ["butter", null], // not done, though owned
    ]);
    expect(tasks.map(({ done_by: _, ...rest }) => rest)).toEqual(tasksBefore);
    const after = snapshot(db);
    expect(after.users).toEqual(before.users);
    expect(after.lists).toEqual(before.lists);
    expect(after.inbox).toEqual(before.inbox);
  });

  test("running it a second time changes nothing", () => {
    const db = preDoneByDb();
    migrateDoneBy(db);
    // Ticked by the partner after the migration, and an attribution cleared.
    db.exec("UPDATE tasks SET done = 1, done_by = 2 WHERE id = 1");
    db.exec("UPDATE tasks SET done_by = NULL WHERE id = 4");
    const once = tasksNow(db);
    migrateDoneBy(db);
    expect(tasksNow(db)).toEqual(once);
    expect(once[0]!.done_by).toBe(2);
    expect(once[3]!.done_by).toBeNull();
  });

  test("the added column refuses a user that doesn't exist", () => {
    const db = preDoneByDb();
    migrateDoneBy(db);
    expect(() =>
      db.exec("UPDATE tasks SET done_by = 999 WHERE id = 3"),
    ).toThrow();
  });

  test("the app's own database has the column, with a foreign key to users", () => {
    expect(hasDoneBy(appDb)).toBe(true);
    const fk = appDb
      .query<{ table: string; from: string }, []>(
        "SELECT \"table\", \"from\" FROM pragma_foreign_key_list('tasks')",
      )
      .all();
    expect(fk).toContainEqual({ table: "users", from: "done_by" });
  });
});
