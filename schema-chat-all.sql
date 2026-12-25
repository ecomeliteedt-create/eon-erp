-- Team chat: ALL tables in one file (the base and the five feature parts, in order). Additive: new tables and indexes only,
-- no existing table of the app is touched. Safe to run again (IF NOT EXISTS). One step for the live database:
--   npx wrangler d1 execute store-erp-apac --remote --file=schema-chat-all.sql
-- Built from schema-chat.sql + schema-chat-a.sql … schema-chat-f.sql + schema-chat-h.sql (tests/chat-all.test.mjs checks that it still matches them).

-- ======== schema-chat.sql ========
-- Team chat (direct and group chats between the app's users). Additive: new tables only, no existing table is touched.
-- Safe to run again (IF NOT EXISTS). Apply:  wrangler d1 execute store-erp-apac --remote --file=schema-chat.sql
-- ver = change number: every change in a chat (message, delete, read mark, members, name) gives the chat the next number,
-- so a device can ask "what changed for me after number N?".
CREATE TABLE IF NOT EXISTS chat_rooms (
  id   TEXT PRIMARY KEY,            -- random, not guessable
  kind TEXT NOT NULL,               -- 'd' = two people, 'g' = group
  name TEXT,                        -- group name
  dkey TEXT UNIQUE,                 -- two people: both user ids, sorted, "a|b" (one chat per pair); empty for a group
  by   TEXT NOT NULL,               -- who made it (a group: who may change it)
  at   INTEGER NOT NULL,
  ver  INTEGER NOT NULL DEFAULT 0,
  last INTEGER NOT NULL DEFAULT 0   -- id of the newest message
);
CREATE INDEX IF NOT EXISTS chat_rooms_ver ON chat_rooms(ver);
CREATE TABLE IF NOT EXISTS chat_members (
  chat TEXT NOT NULL,
  uid  TEXT NOT NULL,               -- user id (the 'ops' record)
  seen INTEGER NOT NULL DEFAULT 0,  -- read up to this message id
  gone INTEGER NOT NULL DEFAULT 0,  -- 0 = member; else the chat's change number when the user left or was removed
  at   INTEGER NOT NULL,
  PRIMARY KEY (chat, uid)
);
CREATE INDEX IF NOT EXISTS chat_members_uid ON chat_members(uid, gone);
CREATE TABLE IF NOT EXISTS chat_msgs (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT NOT NULL,
  uid  TEXT NOT NULL,               -- sender
  at   INTEGER NOT NULL,
  body TEXT,
  img  INTEGER NOT NULL DEFAULT 0,  -- 1 = has a photo (kept in chat_imgs)
  re   INTEGER,                     -- reply to this message id
  del  INTEGER NOT NULL DEFAULT 0,  -- 1 = deleted by its sender (text and photo removed)
  ver  INTEGER NOT NULL DEFAULT 0,
  cid  TEXT,                        -- the sending device's own id for the message (a repeat send is not posted twice)
  kind TEXT NOT NULL DEFAULT 'text',-- kind of message: 'text' (with or without a photo); more kinds can be added without a new column
  meta TEXT                         -- what a kind needs besides the text, as JSON
);
CREATE INDEX IF NOT EXISTS chat_msgs_chat ON chat_msgs(chat, id);
CREATE INDEX IF NOT EXISTS chat_msgs_ver ON chat_msgs(chat, ver);
CREATE INDEX IF NOT EXISTS chat_msgs_uid ON chat_msgs(uid, at);
CREATE TABLE IF NOT EXISTS chat_imgs (
  msg  INTEGER PRIMARY KEY,         -- the message id
  chat TEXT NOT NULL,
  data TEXT NOT NULL                -- the photo (small JPEG as a data URL, 700,000 letters at most)
);

-- ======== schema-chat-a.sql ========
-- Team chat, group a: files and voice notes. Additive (a new table and one index on a chat table); safe to run again.
-- Apply after schema-chat.sql:  wrangler d1 execute store-erp-apac --remote --file=schema-chat-a.sql
-- The bytes of a file, as base64 text in pieces of 1,000,000 letters (a D1 row holds 2 MB at most).
CREATE TABLE IF NOT EXISTS chat_files (
  fid  TEXT NOT NULL,               -- random file id, known only to the message's meta ($.fid)
  n    INTEGER NOT NULL,            -- piece number, from 0
  chat TEXT NOT NULL,               -- the chat it was sent in
  uid  TEXT NOT NULL,               -- who sent it
  at   INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (fid, n)
);
CREATE INDEX IF NOT EXISTS chat_files_at ON chat_files(at);
-- "is there still a message that points to this file?" (clearing the bytes of deleted messages)
CREATE INDEX IF NOT EXISTS chat_msgs_fid ON chat_msgs(json_extract(meta,'$.fid')) WHERE kind IN ('file','voice');

-- ======== schema-chat-b.sql ========
-- Team chat, part b: reactions, pinned messages (mentions and "forwarded" need no table: they are in chat_msgs.meta).
-- Additive: new tables only. Safe to run again (IF NOT EXISTS). Run after schema-chat.sql:
--   wrangler d1 execute store-erp-apac --remote --file=schema-chat-b.sql
CREATE TABLE IF NOT EXISTS chat_reacts (
  msg  INTEGER NOT NULL,            -- the message id
  uid  TEXT NOT NULL,               -- who reacted
  e    TEXT NOT NULL,               -- the reaction (one of the fixed set in the API file)
  chat TEXT NOT NULL,
  at   INTEGER NOT NULL,
  PRIMARY KEY (msg, uid, e)
);
CREATE INDEX IF NOT EXISTS chat_reacts_chat ON chat_reacts(chat, msg);
CREATE TABLE IF NOT EXISTS chat_pins (
  chat TEXT NOT NULL,
  msg  INTEGER NOT NULL,            -- the pinned message id
  by   TEXT NOT NULL,               -- who pinned it
  at   INTEGER NOT NULL,
  PRIMARY KEY (chat, msg)
);
-- How often a user did something that can be repeated fast (reactions, pins): one row per user, action and minute.
CREATE TABLE IF NOT EXISTS chat_rate (
  uid  TEXT NOT NULL,
  k    TEXT NOT NULL,               -- the action ('react', 'pin')
  slot INTEGER NOT NULL,            -- the minute (time / 60,000)
  n    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, k, slot)
);

-- ======== schema-chat-c.sql ========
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

-- ======== schema-chat-d.sql ========
-- Team chat, part d: announcement chats. Additive: one new table, no existing table is touched. Safe to run again.
-- Apply after schema-chat.sql:  wrangler d1 execute store-erp-apac --remote --file=schema-chat-d.sql
-- A row here makes the chat (a group in chat_rooms) an announcement chat: only app admins and the chat's own admin post.
-- (ERP link cards and message search need no table or index of their own.)
CREATE TABLE IF NOT EXISTS chat_ann (
  chat TEXT PRIMARY KEY,            -- chat_rooms.id
  evr  INTEGER NOT NULL DEFAULT 0   -- 1 = for everyone: every user with the chat right is a member (also users made later), no one can leave
);
CREATE INDEX IF NOT EXISTS chat_ann_evr ON chat_ann(evr) WHERE evr = 1;

-- ======== schema-chat-e.sql ========
-- Team chat, part e: message info (when a member read), mute a chat, presence ("online" / "last seen") and "typing…".
-- Additive: four new small tables, no existing table is touched. Safe to run again (IF NOT EXISTS).
-- Apply after schema-chat.sql:  wrangler d1 execute store-erp-apac --remote --file=schema-chat-e.sql
-- When a member's read marker last moved: the messages after `prev` up to `seen` were read at `at`.
-- (chat_members.seen stays the marker itself; this only adds the time. Written by POST /api/chat/read.)
CREATE TABLE IF NOT EXISTS chat_e_seen (
  chat TEXT NOT NULL,
  uid  TEXT NOT NULL,
  seen INTEGER NOT NULL,            -- the marker after the move (message id)
  prev INTEGER NOT NULL DEFAULT 0,  -- the marker before the move
  at   INTEGER NOT NULL,            -- when it moved
  PRIMARY KEY (chat, uid)
);
-- A chat muted by one user (their own setting; nobody else sees it).
CREATE TABLE IF NOT EXISTS chat_e_mute (
  chat  TEXT NOT NULL,
  uid   TEXT NOT NULL,
  until INTEGER NOT NULL,           -- -1 = not muted, 0 = until turned back on, else muted until this time (ms)
  at    INTEGER NOT NULL,           -- start of the minute in which the changes are counted (rate limit)
  n     INTEGER NOT NULL DEFAULT 1, -- changes in that minute
  PRIMARY KEY (chat, uid)
);
CREATE INDEX IF NOT EXISTS chat_e_mute_uid ON chat_e_mute(uid);
-- Presence: when the user's app last asked for chat news (written at most once a minute per user).
CREATE TABLE IF NOT EXISTS chat_e_pres (
  uid TEXT PRIMARY KEY,
  at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_e_pres_at ON chat_e_pres(at);
-- Typing: when the user last pressed a key in the chat's message box (one row per member and chat, written at most
-- every 2 s while typing; a row older than 6 s means "not typing"; 0 = stopped).
CREATE TABLE IF NOT EXISTS chat_e_typing (
  chat TEXT NOT NULL,
  uid  TEXT NOT NULL,
  at   INTEGER NOT NULL,
  PRIMARY KEY (chat, uid)
);
CREATE INDEX IF NOT EXISTS chat_e_typing_at ON chat_e_typing(at);

-- ======== schema-chat-f.sql ========
-- Team chat, bug fixes (group f). Additive and safe to run again. Apply after schema-chat.sql:
--   wrangler d1 execute store-erp-apac --remote --file=schema-chat-f.sql
-- One message per sender, chat and device message id (cid): a send that is repeated at the same moment (double tap, a retry
-- while the first try is still on its way) cannot be saved twice. It also makes the "was this already sent?" look-up one index read.
CREATE UNIQUE INDEX IF NOT EXISTS chat_msgs_cid ON chat_msgs(chat, uid, cid) WHERE cid IS NOT NULL;

-- ======== schema-chat-h.sql ========
-- Team chat, part h: earlier messages hidden from a person who is added to a group (again). Additive: one new table,
-- no existing table is touched. Safe to run again (IF NOT EXISTS). Apply after schema-chat.sql:
--   wrangler d1 execute store-erp-apac --remote --file=schema-chat-h.sql
-- A row: this user may not see the messages of this chat with a < id <= b, for good. A user can have several rows
-- (left and added again several times). Written when a person leaves or is removed (an open row: b = 9007199254740991,
-- "from message a on") and when a person is added: "Show them the earlier messages" not ticked closes the open row at the
-- chat's newest message of that moment (a person who was never in the chat: a = 0); ticked removes the person's rows.
-- No row = nothing is hidden (direct chats, and everyone who was in a group all along).
CREATE TABLE IF NOT EXISTS chat_h_gap (
  chat TEXT NOT NULL,               -- chat_rooms.id
  uid  TEXT NOT NULL,               -- the user the messages are hidden from
  a    INTEGER NOT NULL,            -- the last message id the user could see before (0 = none)
  b    INTEGER NOT NULL,            -- the newest message id of the chat when the user was added again; 9007199254740991 = not added again yet
  PRIMARY KEY (chat, uid, a)
);
