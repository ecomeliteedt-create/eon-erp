-- Team chat, part d: announcement chats. Additive: one new table, no existing table is touched. Safe to run again.
-- Apply after schema-chat.sql:  wrangler d1 execute store-erp-apac --remote --file=schema-chat-d.sql
-- A row here makes the chat (a group in chat_rooms) an announcement chat: only app admins and the chat's own admin post.
-- (ERP link cards and message search need no table or index of their own.)
CREATE TABLE IF NOT EXISTS chat_ann (
  chat TEXT PRIMARY KEY,            -- chat_rooms.id
  evr  INTEGER NOT NULL DEFAULT 0   -- 1 = for everyone: every user with the chat right is a member (also users made later), no one can leave
);
CREATE INDEX IF NOT EXISTS chat_ann_evr ON chat_ann(evr) WHERE evr = 1;
