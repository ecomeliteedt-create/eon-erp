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
