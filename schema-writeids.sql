-- T57: request ids of saves (a save sent again with the same id is answered as saved, not saved twice). Additive: safe to run again.
CREATE TABLE IF NOT EXISTS write_ids (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
