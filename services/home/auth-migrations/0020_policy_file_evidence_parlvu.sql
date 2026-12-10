-- 0020: let policy-file evidence hold ParlVu clip citations (S8).
--
-- SQLite cannot alter a CHECK constraint, so policy_file_evidence is rebuilt
-- with corpus_id IN ('statutes-canada', 'parlvu-hoc'). Every other column,
-- CHECK, foreign key and the primary key stay exactly as in 0004.
--
-- policy_file_watch references policy_file_evidence ON DELETE CASCADE, and a
-- migration cannot turn foreign keys off (the pragma is a no-op in D1), so
-- dropping the old table would cascade into the watch rows. They are copied
-- aside and restored after the rebuild. There are no indexes on the table.

CREATE TABLE policy_file_watch_rebuild AS SELECT * FROM policy_file_watch;

CREATE TABLE policy_file_evidence_rebuild (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  corpus_id TEXT NOT NULL CHECK (corpus_id IN ('statutes-canada', 'parlvu-hoc')),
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

INSERT INTO policy_file_evidence_rebuild(workspace_id, file_id, corpus_id, source_id, language, act, section,
    citation, source_url, attribution, excerpt, observed_at, saved_by, saved_at)
  SELECT workspace_id, file_id, corpus_id, source_id, language, act, section, citation, source_url, attribution,
    excerpt, observed_at, saved_by, saved_at
  FROM policy_file_evidence;

DROP TABLE policy_file_evidence;

ALTER TABLE policy_file_evidence_rebuild RENAME TO policy_file_evidence;

INSERT INTO policy_file_watch(id, workspace_id, file_id, corpus_id, source_id, language, followed_at,
    last_started_at, last_result)
  SELECT id, workspace_id, file_id, corpus_id, source_id, language, followed_at, last_started_at, last_result
  FROM policy_file_watch_rebuild;

DROP TABLE policy_file_watch_rebuild;
