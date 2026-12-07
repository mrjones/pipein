-- Schema for pipein. Idempotent: safe to run on every startup.

CREATE TABLE IF NOT EXISTS lists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  position    REAL    NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
-- idx_lists_position is created in src/db/index.ts after the position
-- migration runs, since pre-position dev DBs don't yet have the column.

CREATE TABLE IF NOT EXISTS inbox_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT    NOT NULL CHECK (source IN ('text','email','share','voice')),
  raw_content  TEXT    NOT NULL,
  status       TEXT    NOT NULL CHECK (status IN ('unprocessed','processed'))
                       DEFAULT 'unprocessed',
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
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

CREATE INDEX IF NOT EXISTS idx_tasks_list   ON tasks(list_id, position);
CREATE INDEX IF NOT EXISTS idx_tasks_done   ON tasks(list_id, done, done_at);
CREATE INDEX IF NOT EXISTS idx_inbox_status ON inbox_items(status, created_at);

-- Who may send email into the inbox (see "Email ingest verification" in
-- PLAN.md). Edited on /settings. Addresses are stored lowercased.
CREATE TABLE IF NOT EXISTS allowed_senders (
  email       TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- People who can log in (see "Family mode" in PLAN.md). Rows come from the
-- login allowlist and are never deleted when someone is removed from it.
-- Emails are stored lowercased.
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT    NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
