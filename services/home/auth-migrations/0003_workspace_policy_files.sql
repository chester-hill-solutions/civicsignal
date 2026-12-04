CREATE TABLE policy_file (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE policy_file_note (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  id TEXT NOT NULL,
  author_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  citation TEXT,
  source_url TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, file_id, id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE,
  CHECK ((citation IS NULL) = (source_url IS NULL))
);
