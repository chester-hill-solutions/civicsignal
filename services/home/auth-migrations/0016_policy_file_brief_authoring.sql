-- Authored brief persistence (S2 of the brief authoring surface).
--
-- Two tables only: the brief head and its append-only, immutable versions.
-- Proposals and proposal decisions are S3 and deliberately absent here.
-- DDL is the data contract in docs/design/2026-12-07-brief-authoring-surface.md
-- section 7.1. Readers migrate old documents in memory and never rewrite
-- rows. Writers always store the current schema version.
CREATE TABLE policy_file_brief (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'final')),
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  current_version INTEGER NOT NULL CHECK (current_version >= 1),
  PRIMARY KEY (workspace_id, file_id, id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX policy_file_brief_status
  ON policy_file_brief(workspace_id, file_id, status, updated_at DESC, id DESC);

CREATE TABLE policy_file_brief_version (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
  document_json TEXT NOT NULL CHECK (json_valid(document_json)),
  text TEXT NOT NULL CHECK (length(text) > 0),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  parent_version INTEGER CHECK (parent_version IS NULL OR parent_version < version),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  PRIMARY KEY (workspace_id, file_id, brief_id, version),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_brief(workspace_id, file_id, id) ON DELETE CASCADE,
  CHECK (length(CAST(document_json AS BLOB)) + length(CAST(text AS BLOB)) <= 262144)
);
