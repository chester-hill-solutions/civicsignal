-- AI brief proposals and their decisions (S3 of the brief authoring surface).
--
-- Two tables only, exactly the data contract in
-- docs/design/2026-12-07-brief-authoring-surface.md section 7.1: the proposal
-- record (prompt/model/input identity, allowlisted output, status summary) and
-- the authoritative accept/reject transition log. A proposal never touches the
-- brief head or a version. Accepting returns a merged document to editor state
-- and the author still saves explicitly.
--
-- UNIQUE(brief_id, operation_id) on each table makes a retry a replay, never a
-- second row (design 7.6). SQLite treats NULLs as distinct in UNIQUE
-- constraints, so a nullable decision column on the proposal could not enforce
-- one decision per operation id, so the decision table is the log and the
-- proposal's status is a summary updated in the same batch.
CREATE TABLE policy_file_brief_proposal (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  mode TEXT NOT NULL CHECK (mode IN ('draft', 'rewrite', 'sections', 'citations')),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  prompt_version TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_params_json TEXT NOT NULL CHECK (json_valid(model_params_json)),
  input_version INTEGER NOT NULL CHECK (input_version >= 1),
  input_fingerprint TEXT NOT NULL CHECK (length(input_fingerprint) = 64),
  selection_fingerprint TEXT NOT NULL CHECK (length(selection_fingerprint) = 64),
  output_json TEXT NOT NULL CHECK (json_valid(output_json)),
  generation_mode TEXT NOT NULL CHECK (generation_mode IN ('ai', 'deterministic')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, brief_id, id),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_brief(workspace_id, file_id, id) ON DELETE CASCADE
);
CREATE INDEX policy_file_brief_proposal_pending
  ON policy_file_brief_proposal(workspace_id, file_id, brief_id, status, created_at DESC);

CREATE TABLE policy_file_brief_proposal_decision (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  decision TEXT NOT NULL CHECK (decision IN ('accept', 'reject')),
  block_ids_json TEXT NOT NULL CHECK (json_valid(block_ids_json)),
  decided_by TEXT NOT NULL,
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, brief_id, proposal_id, id),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id, proposal_id)
    REFERENCES policy_file_brief_proposal(workspace_id, file_id, brief_id, id) ON DELETE CASCADE
);
