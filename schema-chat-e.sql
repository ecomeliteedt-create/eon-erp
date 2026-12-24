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
