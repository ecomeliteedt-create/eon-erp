-- Team chat, group c: tasks and polls. Additive: new tables only (IF NOT EXISTS), safe to run again.
-- Apply after schema-chat.sql:  wrangler d1 execute store-erp-apac --remote --file=schema-chat-c.sql
-- A task is one chat message of kind 'task'; a poll is one chat message of kind 'poll' (its question, options and votes are in the message's meta).
CREATE TABLE IF NOT EXISTS chat_tasks (
  msg     INTEGER PRIMARY KEY,       -- the id of the task's card message (chat_msgs.id) = the task's id
  chat    TEXT NOT NULL,
  by      TEXT NOT NULL,             -- who gave the task
  to_uid  TEXT NOT NULL,             -- who does it (a member of the chat when it was given)
  title   TEXT NOT NULL,
  due     TEXT,                      -- YYYY-MM-DD or empty
  st      TEXT NOT NULL DEFAULT 'open', -- 'open', 'done', 'x' = cancelled
  at      INTEGER NOT NULL,
  done_by TEXT,
  done_at INTEGER,
  ver     INTEGER NOT NULL DEFAULT 0 -- the chat's change number at the task's last change
);
CREATE INDEX IF NOT EXISTS chat_tasks_to ON chat_tasks(to_uid, st);
CREATE INDEX IF NOT EXISTS chat_tasks_by ON chat_tasks(by, st);
CREATE INDEX IF NOT EXISTS chat_tasks_chat ON chat_tasks(chat, st);
CREATE TABLE IF NOT EXISTS chat_votes (
  msg  INTEGER NOT NULL,             -- the id of the poll's card message
  chat TEXT NOT NULL,
  uid  TEXT NOT NULL,                -- who voted
  opts TEXT NOT NULL,                -- the option numbers ticked, as JSON: [0] or [1,3]
  at   INTEGER NOT NULL,
  PRIMARY KEY (msg, uid)
);
CREATE TABLE IF NOT EXISTS chat_c_rate (
  uid TEXT PRIMARY KEY,              -- one row per user: how many card changes (done, edit, vote, close) in the present minute
  win INTEGER NOT NULL,
  n   INTEGER NOT NULL
);
