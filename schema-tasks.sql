-- Tasks: to-dos the app's users give each other, with people, a checklist, comments and an activity log.
-- Additive: new tables and indexes only; no existing table is touched. Safe to run again (IF NOT EXISTS).
-- Apply to the live database BEFORE the release that uses it:
--   wrangler d1 execute store-erp-apac --remote --file=schema-tasks.sql
-- Independent of the team chat tables (chat_tasks is the chat's own task list and is not changed).

-- One task. by_uid = who made it (the 'ops' user id). Dates are YYYY-MM-DD, times HH:MM, '' = none.
CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'todo',      -- todo | doing | waiting | done
  priority    TEXT NOT NULL DEFAULT 'normal',    -- low | normal | high | urgent
  due         TEXT DEFAULT '',                   -- YYYY-MM-DD or ''
  due_time    TEXT DEFAULT '',                   -- HH:MM or ''
  project_id  TEXT,                              -- task_projects.id, or NULL
  by_uid      TEXT NOT NULL,                     -- who made it
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  done_at     INTEGER,                           -- set when status becomes done, cleared when reopened
  repeat      TEXT DEFAULT 'never',              -- never | daily | weekly
  description TEXT,                              -- plain text
  source      TEXT DEFAULT 'manual'              -- manual | chat | voice
);
CREATE INDEX IF NOT EXISTS tasks_status_due ON tasks(status, due);
CREATE INDEX IF NOT EXISTS tasks_by_uid ON tasks(by_uid);

-- Who a task is given to (several people per task).
CREATE TABLE IF NOT EXISTS task_assignees (
  task_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  PRIMARY KEY (task_id, uid)
);
CREATE INDEX IF NOT EXISTS task_assignees_uid ON task_assignees(uid);

-- Projects: a short shared list of names a task can belong to.
CREATE TABLE IF NOT EXISTS task_projects (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER
);
-- One project per name (any capitals): a second save of the same name finds the first.
CREATE UNIQUE INDEX IF NOT EXISTS task_projects_name ON task_projects(lower(name));

-- Checklist items of a task, in the order of pos.
CREATE TABLE IF NOT EXISTS task_items (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT,
  text    TEXT,
  done    INTEGER DEFAULT 0,
  pos     INTEGER
);
CREATE INDEX IF NOT EXISTS task_items_task ON task_items(task_id, pos);

-- Comments on a task (500 per task at most, enforced by the server).
CREATE TABLE IF NOT EXISTS task_comments (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT,
  uid     TEXT,
  text    TEXT,
  at      INTEGER
);
CREATE INDEX IF NOT EXISTS task_comments_task ON task_comments(task_id);

-- What happened to a task, one row per change: "moved to Done", "due changed to 2026-12-30", "assigned to Asha Demo" ...
CREATE TABLE IF NOT EXISTS task_activity (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT,
  uid     TEXT,
  what    TEXT,
  at      INTEGER
);
CREATE INDEX IF NOT EXISTS task_activity_task ON task_activity(task_id);
-- Batch 8 (CT109): sort indexes for the task lists (additive; apply with CREATE ... IF NOT EXISTS only).
CREATE INDEX IF NOT EXISTS tasks_updated ON tasks(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS tasks_proj_updated ON tasks(project_id, updated_at DESC, id DESC);
-- Rate limits (create, comment, checklist): one row per accepted change, kept for a minute or so. A delete does not remove it.
CREATE TABLE IF NOT EXISTS task_rate (
  uid     TEXT NOT NULL,
  kind    TEXT NOT NULL,                     -- create | comment | item
  task_id TEXT NOT NULL DEFAULT '',          -- the task for comment and item, '' for create
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS task_rate_uid ON task_rate(uid, kind, at);
-- A short record of each deleted task (the task and its activity are gone with it): who deleted it, and its title.
CREATE TABLE IF NOT EXISTS task_deleted (
  task_id TEXT NOT NULL,
  title   TEXT,
  by_uid  TEXT,
  uid     TEXT NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS task_deleted_task ON task_deleted(task_id);
