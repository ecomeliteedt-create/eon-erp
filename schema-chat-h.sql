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
