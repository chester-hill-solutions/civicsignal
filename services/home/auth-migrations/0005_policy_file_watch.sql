CREATE TABLE policy_file_watch (
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  corpus_id TEXT NOT NULL CHECK (corpus_id = 'statutes-canada'),
  source_id TEXT NOT NULL,
  language TEXT NOT NULL,
  followed_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  last_started_at INTEGER,
  last_result TEXT CHECK (length(last_result) <= 65536),
  PRIMARY KEY (workspace_id, file_id, corpus_id, source_id, language),
  FOREIGN KEY (workspace_id, file_id, corpus_id, source_id, language)
    REFERENCES policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language) ON DELETE CASCADE,
  CHECK ((last_started_at IS NULL) = (last_result IS NULL))
);
