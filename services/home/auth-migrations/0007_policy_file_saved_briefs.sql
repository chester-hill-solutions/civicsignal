CREATE TABLE policy_file_saved_brief (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  copy_text TEXT NOT NULL CHECK (length(copy_text) > 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  PRIMARY KEY (workspace_id, file_id, id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE,
  CHECK (length(CAST(copy_text AS BLOB)) + length(CAST(snapshot_json AS BLOB)) <= 262144)
);

CREATE INDEX policy_file_saved_brief_history ON policy_file_saved_brief(workspace_id, file_id, saved_at DESC, id DESC);
