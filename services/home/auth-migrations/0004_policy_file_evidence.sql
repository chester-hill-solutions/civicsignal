CREATE TABLE policy_file_evidence (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  corpus_id TEXT NOT NULL CHECK (corpus_id = 'statutes-canada'),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 240),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  act TEXT NOT NULL CHECK (length(act) BETWEEN 1 AND 200),
  section TEXT NOT NULL CHECK (length(section) BETWEEN 1 AND 60),
  citation TEXT NOT NULL CHECK (length(citation) BETWEEN 1 AND 240),
  source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 1500),
  attribution TEXT NOT NULL CHECK (length(attribution) BETWEEN 1 AND 500),
  excerpt TEXT CHECK (length(excerpt) <= 1800),
  observed_at TEXT NOT NULL,
  saved_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  saved_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, file_id, corpus_id, source_id, language),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
