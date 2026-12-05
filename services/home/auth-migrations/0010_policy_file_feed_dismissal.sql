CREATE TABLE IF NOT EXISTS policy_file_feed_dismissal (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  record_key TEXT NOT NULL CHECK (length(record_key) BETWEEN 1 AND 300),
  term TEXT NOT NULL CHECK (length(term) BETWEEN 1 AND 300),
  reason TEXT NOT NULL CHECK (reason IN ('off-topic', 'term-ambiguity', 'wrong-subject')),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, record_key, term),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS policy_file_feed_dismissal_recent
  ON policy_file_feed_dismissal(workspace_id, file_id, created_at DESC);
