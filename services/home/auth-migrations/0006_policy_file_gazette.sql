CREATE TABLE policy_file_gazette_watch (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  term TEXT NOT NULL CHECK (length(term) BETWEEN 1 AND 300),
  version TEXT NOT NULL,
  cursor TEXT CHECK (length(cursor) <= 4096),
  page_id TEXT,
  latest_page TEXT CHECK (length(latest_page) <= 49152),
  lease_id TEXT,
  lease_until INTEGER,
  PRIMARY KEY (workspace_id, file_id, language),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE,
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK ((page_id IS NULL) = (latest_page IS NULL)),
  CHECK ((page_id IS NULL) = (cursor IS NULL))
);

CREATE TABLE policy_file_gazette_reference (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  event_key TEXT NOT NULL CHECK (length(event_key) = 64),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 600),
  source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 1500),
  part TEXT NOT NULL CHECK (part IN ('I', 'II')),
  kind TEXT NOT NULL CHECK (kind IN ('added', 'corrected', 'removed')),
  publication_date TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  saved_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, file_id, event_key),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
