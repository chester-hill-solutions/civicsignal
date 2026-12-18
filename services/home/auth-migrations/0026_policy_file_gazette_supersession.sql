-- M10 — an exact, file-scoped Gazette correction edge and its audit are one
-- immutable reviewer attestation. This ledger does not assert publisher lineage.
CREATE TABLE policy_file_gazette_supersession (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  old_position INTEGER NOT NULL CHECK (old_position > 0),
  correction_position INTEGER NOT NULL CHECK (correction_position > old_position),
  brief_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL CHECK (length(trim(actor_user_id)) > 0),
  proof_url TEXT NOT NULL CHECK (length(proof_url) BETWEEN 1 AND 1500),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  attested_at INTEGER NOT NULL CHECK (attested_at > 0),
  PRIMARY KEY (workspace_id, file_id, old_position),
  UNIQUE (workspace_id, file_id, correction_position),
  FOREIGN KEY (workspace_id, file_id, old_position)
    REFERENCES policy_file_gazette_reference_event_link(workspace_id, file_id, position) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, correction_position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_saved_brief(workspace_id, file_id, id) ON DELETE RESTRICT
);

-- Guard replacement too: SQLite REPLACE can delete a conflicting row without
-- running its delete trigger when recursive triggers are off.
CREATE TRIGGER policy_file_gazette_supersession_no_replace
BEFORE INSERT ON policy_file_gazette_supersession
WHEN EXISTS (
  SELECT 1 FROM policy_file_gazette_supersession AS prior
  WHERE prior.workspace_id = NEW.workspace_id AND prior.file_id = NEW.file_id
    AND (prior.old_position = NEW.old_position OR prior.correction_position = NEW.correction_position)
)
BEGIN
  SELECT RAISE(ABORT, 'Gazette correction attestations are append-only');
END;

CREATE TRIGGER policy_file_gazette_supersession_no_update
BEFORE UPDATE ON policy_file_gazette_supersession
BEGIN
  SELECT RAISE(ABORT, 'Gazette correction attestations are append-only');
END;

CREATE TRIGGER policy_file_gazette_supersession_no_delete
BEFORE DELETE ON policy_file_gazette_supersession
BEGIN
  SELECT RAISE(ABORT, 'Gazette correction attestations are append-only');
END;