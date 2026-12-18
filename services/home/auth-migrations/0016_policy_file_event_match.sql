-- Migration 0016 — append-only, observation-scoped event/rule matches.
-- Match history is deliberately separate from event identity and payload.

CREATE UNIQUE INDEX policy_file_event_source_observation_scope_idx
  ON policy_file_event_source_observation(observation_id, workspace_id, file_id);

CREATE TABLE policy_file_event_match (
  match_position INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  event_position INTEGER NOT NULL CHECK (event_position > 0),
  observation_id TEXT NOT NULL,
  rule_revision_id TEXT NOT NULL CHECK (length(trim(rule_revision_id)) > 0),
  reason_codes_json TEXT NOT NULL CHECK (
    json_valid(reason_codes_json)
    AND json_type(reason_codes_json) = 'array'
    AND reason_codes_json IN (
      '["watch-term-before"]',
      '["watch-term-after"]',
      '["watch-term-before","watch-term-after"]'
    )
  ),
  UNIQUE (workspace_id, file_id, event_position, observation_id, rule_revision_id),
  FOREIGN KEY (workspace_id, file_id, event_position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT,
  FOREIGN KEY (observation_id, workspace_id, file_id)
    REFERENCES policy_file_event_source_observation(observation_id, workspace_id, file_id) ON DELETE RESTRICT
);

CREATE INDEX policy_file_event_match_file_position_idx
  ON policy_file_event_match(workspace_id, file_id, match_position DESC);

CREATE INDEX policy_file_event_match_event_position_idx
  ON policy_file_event_match(workspace_id, file_id, event_position, match_position);

CREATE TRIGGER policy_file_event_match_no_update
BEFORE UPDATE ON policy_file_event_match
BEGIN
  SELECT RAISE(ABORT, 'policy file event matches are append-only');
END;

CREATE TRIGGER policy_file_event_match_no_delete
BEFORE DELETE ON policy_file_event_match
BEGIN
  SELECT RAISE(ABORT, 'policy file event matches are append-only');
END;
