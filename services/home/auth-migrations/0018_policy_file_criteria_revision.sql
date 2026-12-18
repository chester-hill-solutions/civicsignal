-- Immutable per-file monitoring criteria revisions, plus a mutable optimistic head.
-- Historical match rule_revision_id values remain opaque and are not rewritten.

ALTER TABLE policy_file_event_match
  ADD COLUMN origin TEXT NOT NULL DEFAULT 'live' CHECK (origin IN ('live', 'backfill'));

ALTER TABLE policy_file_gazette_watch
  ADD COLUMN criteria_revision_id TEXT CHECK (
    criteria_revision_id IS NULL OR length(criteria_revision_id) BETWEEN 1 AND 500
  );

CREATE TABLE policy_file_criteria_revision (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  revision_id TEXT NOT NULL CHECK (length(revision_id) BETWEEN 1 AND 500),
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  previous_revision_id TEXT,
  criteria_json TEXT NOT NULL CHECK (
    json_valid(criteria_json) AND json_type(criteria_json) = 'object'
    AND length(CAST(criteria_json AS BLOB)) <= 32768
  ),
  origin TEXT NOT NULL CHECK (origin IN ('setup', 'legacy-seed', 'edit')),
  -- Keep the historical identity as opaque text; deleting a user must never update this immutable row.
  actor_user_id TEXT,
  created_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 500),
  PRIMARY KEY (workspace_id, file_id, revision_id),
  UNIQUE (workspace_id, file_id, sequence),
  UNIQUE (workspace_id, file_id, operation_id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, previous_revision_id)
    REFERENCES policy_file_criteria_revision(workspace_id, file_id, revision_id) ON DELETE RESTRICT
);

CREATE TABLE policy_file_criteria_head (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  current_revision_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  PRIMARY KEY (workspace_id, file_id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, current_revision_id)
    REFERENCES policy_file_criteria_revision(workspace_id, file_id, revision_id) ON DELETE RESTRICT
);

CREATE INDEX policy_file_criteria_revision_history_idx
  ON policy_file_criteria_revision(workspace_id, file_id, sequence DESC);

CREATE TRIGGER policy_file_criteria_revision_no_update
BEFORE UPDATE ON policy_file_criteria_revision
BEGIN
  SELECT RAISE(ABORT, 'policy file criteria revisions are append-only');
END;

CREATE TRIGGER policy_file_criteria_revision_no_delete
BEFORE DELETE ON policy_file_criteria_revision
BEGIN
  SELECT RAISE(ABORT, 'policy file criteria revisions are append-only');
END;

-- Seed exactly one immutable baseline per existing file. Confirmed setup criteria
-- supply the question and exclusions; extant Gazette lanes are authoritative for
-- their language where they differ. Unconfigured legacy files remain empty.
INSERT INTO policy_file_criteria_revision (
  workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json,
  origin, actor_user_id, created_at, reason, operation_id
)
SELECT file.workspace_id, file.id, 'legacy-seed:' || file.workspace_id || ':' || file.id, 1, NULL,
  json_object(
    'question', COALESCE(json_extract(setup.draft_json, '$.question'), ''),
    'termEn', COALESCE((SELECT lane.term FROM policy_file_gazette_watch AS lane
      WHERE lane.workspace_id = file.workspace_id AND lane.file_id = file.id AND lane.language = 'en'),
      json_extract(setup.draft_json, '$.termEn'), ''),
    'termFr', COALESCE((SELECT lane.term FROM policy_file_gazette_watch AS lane
      WHERE lane.workspace_id = file.workspace_id AND lane.file_id = file.id AND lane.language = 'fr'),
      json_extract(setup.draft_json, '$.termFr'), ''),
    'exclusionsEn', json(COALESCE(json_extract(setup.draft_json, '$.exclusionsEn'), '[]')),
    'exclusionsFr', json(COALESCE(json_extract(setup.draft_json, '$.exclusionsFr'), '[]'))
  ),
  CASE WHEN setup.id IS NULL THEN 'legacy-seed' ELSE 'setup' END,
  COALESCE(setup.created_by, file.created_by),
  COALESCE(setup.confirmed_at, file.created_at),
  CASE WHEN setup.id IS NULL
    THEN 'Seeded from retained local criteria and current Gazette watch terms.'
    ELSE 'Seeded from confirmed guided setup and current Gazette watch terms.' END,
  'legacy-seed:' || file.workspace_id || ':' || file.id
FROM policy_file AS file
LEFT JOIN policy_file_setup AS setup
  ON setup.workspace_id = file.workspace_id AND setup.id = file.id AND setup.confirmed_at IS NOT NULL;

INSERT INTO policy_file_criteria_head (workspace_id, file_id, current_revision_id, version)
SELECT workspace_id, file_id, revision_id, sequence
FROM policy_file_criteria_revision
WHERE sequence = 1;

UPDATE policy_file_gazette_watch
SET criteria_revision_id = (
  SELECT head.current_revision_id FROM policy_file_criteria_head AS head
  WHERE head.workspace_id = policy_file_gazette_watch.workspace_id
    AND head.file_id = policy_file_gazette_watch.file_id
)
WHERE criteria_revision_id IS NULL;
