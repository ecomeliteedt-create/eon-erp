-- Team chat, bug fixes (group f). Additive and safe to run again. Apply after schema-chat.sql:
--   wrangler d1 execute store-erp-apac --remote --file=schema-chat-f.sql
-- One message per sender, chat and device message id (cid): a send that is repeated at the same moment (double tap, a retry
-- while the first try is still on its way) cannot be saved twice. It also makes the "was this already sent?" look-up one index read.
CREATE UNIQUE INDEX IF NOT EXISTS chat_msgs_cid ON chat_msgs(chat, uid, cid) WHERE cid IS NOT NULL;
