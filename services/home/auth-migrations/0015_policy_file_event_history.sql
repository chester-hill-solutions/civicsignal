-- Migration 0015 — private, append-only policy-file event history.
--
-- The event log is tenant/file scoped in Home auth D1. Lane checkpoints are
-- mutable only through guarded page commits; observations and read receipts
-- preserve append-only evidence. This is not the public source journal and it
-- does not alter policy_file_review_state from migration 0013.

CREATE TABLE policy_file_event_lane (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (length(trim(source)) > 0),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr', 'unknown')),
  partition_key TEXT NOT NULL CHECK (length(trim(partition_key)) > 0),
  cursor TEXT,
  lane_version INTEGER NOT NULL DEFAULT 0 CHECK (lane_version >= 0),
  rule_version INTEGER NOT NULL CHECK (rule_version > 0),
  lease_token TEXT,
  lease_until_ms INTEGER,
  last_commit_token TEXT,
  PRIMARY KEY (workspace_id, file_id, source, language, partition_key),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  CHECK ((lease_token IS NULL) = (lease_until_ms IS NULL))
);

CREATE INDEX policy_file_event_lane_lease_idx
  ON policy_file_event_lane(lease_until_ms)
  WHERE lease_token IS NOT NULL;

CREATE TABLE policy_file_event (
  event_id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  source TEXT NOT NULL CHECK (length(trim(source)) > 0),
  native_id TEXT NOT NULL CHECK (length(trim(native_id)) > 0),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr', 'unknown')),
  revision_fingerprint TEXT NOT NULL CHECK (length(trim(revision_fingerprint)) > 0),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('added', 'corrected', 'removed', 'published', 'changed', 'withdrawn', 'translated', 'status-change')),
  jurisdiction TEXT,
  session TEXT,
  source_url TEXT,
  published_at TEXT,
  published_precision TEXT CHECK (published_precision IN ('instant', 'day', 'month', 'year')),
  published_timezone TEXT,
  effective_at TEXT,
  effective_precision TEXT CHECK (effective_precision IN ('instant', 'day', 'month', 'year')),
  effective_timezone TEXT,
  event_at TEXT,
  event_precision TEXT CHECK (event_precision IN ('instant', 'day', 'month', 'year')),
  event_timezone TEXT,
  first_observed_at TEXT NOT NULL,
  predecessor_fingerprint TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json)),
  UNIQUE (workspace_id, file_id, position),
  UNIQUE (workspace_id, file_id, source, native_id, language, revision_fingerprint, event_kind),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  CHECK ((published_at IS NULL) = (published_precision IS NULL)),
  CHECK ((effective_at IS NULL) = (effective_precision IS NULL)),
  CHECK ((event_at IS NULL) = (event_precision IS NULL))
);

-- The leading file/position keys support immutable snapshot keyset reads;
-- the logical-identity index supports replay lookups and conflict detection.
CREATE INDEX policy_file_event_file_position_idx
  ON policy_file_event(workspace_id, file_id, position DESC);
CREATE INDEX policy_file_event_file_source_language_position_idx
  ON policy_file_event(workspace_id, file_id, source, language, position DESC);

CREATE TRIGGER policy_file_event_no_update
BEFORE UPDATE ON policy_file_event
BEGIN
  SELECT RAISE(ABORT, 'policy file events are append-only');
END;

CREATE TRIGGER policy_file_event_no_delete
BEFORE DELETE ON policy_file_event
BEGIN
  SELECT RAISE(ABORT, 'policy file events are append-only');
END;

CREATE TABLE policy_file_event_source_observation (
  observation_id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en', 'fr', 'unknown')),
  partition_key TEXT NOT NULL,
  run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
  page_id TEXT NOT NULL CHECK (length(trim(page_id)) > 0),
  page_fingerprint TEXT NOT NULL CHECK (length(page_fingerprint) = 64),
  cursor_start TEXT,
  cursor_end TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'partial', 'failed')),
  coverage_through TEXT,
  known_gaps_json TEXT NOT NULL CHECK (json_valid(known_gaps_json)),
  official_head_evidence_json TEXT CHECK (official_head_evidence_json IS NULL OR json_valid(official_head_evidence_json)),
  run_complete INTEGER NOT NULL DEFAULT 0 CHECK (run_complete IN (0, 1)),
  UNIQUE (workspace_id, file_id, source, language, partition_key, run_id, page_id),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  CHECK (ended_at >= started_at),
  CHECK (run_complete = 0 OR (outcome = 'success' AND coverage_through IS NOT NULL
    AND official_head_evidence_json IS NOT NULL AND known_gaps_json = '[]'))
);

CREATE INDEX policy_file_event_observation_recent_idx
  ON policy_file_event_source_observation(workspace_id, file_id, source, language, partition_key, ended_at DESC);

CREATE TRIGGER policy_file_event_observation_no_update
BEFORE UPDATE ON policy_file_event_source_observation
BEGIN
  SELECT RAISE(ABORT, 'source observations are append-only');
END;

CREATE TRIGGER policy_file_event_observation_no_delete
BEFORE DELETE ON policy_file_event_source_observation
BEGIN
  SELECT RAISE(ABORT, 'source observations are append-only');
END;

CREATE TABLE policy_file_event_read_receipt (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  read_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, file_id, position),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES user(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT
);

CREATE INDEX policy_file_event_read_receipt_file_user_idx
  ON policy_file_event_read_receipt(workspace_id, file_id, user_id, position);

CREATE TRIGGER policy_file_event_read_receipt_no_update
BEFORE UPDATE ON policy_file_event_read_receipt
BEGIN
  SELECT RAISE(ABORT, 'read receipts are append-only');
END;

CREATE TRIGGER policy_file_event_read_receipt_no_delete
BEFORE DELETE ON policy_file_event_read_receipt
BEGIN
  SELECT RAISE(ABORT, 'read receipts are append-only');
END;
