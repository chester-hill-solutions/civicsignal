CREATE TABLE policy_file_feed_flag (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  record_key TEXT NOT NULL CHECK (length(record_key) BETWEEN 1 AND 300),
  flag TEXT NOT NULL CHECK (flag IN ('priority', 'review', 'follow-up', 'irrelevant')),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, record_key, flag),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX policy_file_feed_flag_recent
  ON policy_file_feed_flag(workspace_id, file_id, created_at DESC);
