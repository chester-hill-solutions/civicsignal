CREATE TABLE policy_file_feed_observation (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  criteria_hash TEXT NOT NULL,
  monitored_languages TEXT NOT NULL CHECK (json_valid(monitored_languages)),
  outcome TEXT NOT NULL CHECK (outcome IN ('unknown', 'failed', 'partial', 'success')),
  attempted_at TEXT,
  last_success_at TEXT,
  coverage_through TEXT,
  attempt_generation INTEGER NOT NULL DEFAULT 0,
  last_success_generation INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, file_id, criteria_hash),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
