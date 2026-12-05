-- A file-scoped structural link.
--
-- The link is chosen by an analyst and resolved against a real source record
-- before it is written. It records the source snapshot (title, type, date,
-- official URL) so the file keeps a stable citation even if a later fetch of
-- the source is unavailable. The feed treats it as a direct match: structural
-- links are not inferred, and nothing else is auto-promoted.

CREATE TABLE IF NOT EXISTS policy_file_structural_link (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('bill', 'committee', 'committee-report')),
  target_type TEXT NOT NULL CHECK (target_type IN ('bill', 'study', 'report', 'government-response')),
  record_key TEXT NOT NULL CHECK (length(record_key) BETWEEN 1 AND 300),
  kind TEXT NOT NULL CHECK (length(trim(kind)) BETWEEN 1 AND 80),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 500),
  official_url TEXT CHECK (official_url IS NULL OR official_url LIKE 'https://%'),
  language TEXT CHECK (language IN ('en', 'fr')),
  record_date TEXT CHECK (record_date IS NULL OR length(record_date) <= 40),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, source, record_key),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS policy_file_structural_link_recent
  ON policy_file_structural_link(workspace_id, file_id, created_at DESC, title);
