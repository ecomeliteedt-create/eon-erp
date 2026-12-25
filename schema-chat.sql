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
