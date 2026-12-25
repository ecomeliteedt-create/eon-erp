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
