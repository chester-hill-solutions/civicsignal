-- Migration 0028 — append-only per-event shared workflow state.
--
-- Assignment, optional backup, optional due date, resolution outcome and reopen
-- are recorded as immutable action rows for a policy-file event in Home auth D1.
-- This is shared team state, separate from personal read receipts and from the
-- immutable event/revision history. Membership eligibility is re-resolved at
-- read time; removing a member never deletes or rewrites their history.

CREATE TABLE policy_file_event_workflow (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  action TEXT NOT NULL CHECK (action IN ('assign', 'resolve', 'reopen')),
  assignee_user_id TEXT,
  backup_user_id TEXT,
  due_date TEXT,
  outcome TEXT,
  actor_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT,
  CHECK (length(trim(workspace_id)) > 0),
  CHECK (length(trim(file_id)) > 0),
  CHECK (length(trim(event_id)) > 0),
  CHECK (length(trim(actor_user_id)) > 0),
  CHECK (length(trim(created_at)) > 0),
  CHECK (
    (action = 'assign'
      AND assignee_user_id IS NOT NULL AND length(trim(assignee_user_id)) > 0
      AND (backup_user_id IS NULL OR (length(trim(backup_user_id)) > 0 AND backup_user_id <> assignee_user_id))
      AND (due_date IS NULL OR (
        length(due_date) = 10
        AND due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
        AND COALESCE(date(due_date) = due_date, 0)
      ))
      AND outcome IS NULL)
    OR
    (action = 'resolve'
      AND assignee_user_id IS NULL AND backup_user_id IS NULL AND due_date IS NULL
      AND outcome IS NOT NULL AND length(trim(outcome)) > 0 AND length(outcome) <= 1000)
    OR
    (action = 'reopen'
      AND assignee_user_id IS NULL AND backup_user_id IS NULL AND due_date IS NULL
      AND outcome IS NULL)
  )
);

CREATE INDEX policy_file_event_workflow_event_idx
  ON policy_file_event_workflow(workspace_id, file_id, position, sequence DESC);

CREATE TRIGGER policy_file_event_workflow_no_update
BEFORE UPDATE ON policy_file_event_workflow
BEGIN
  SELECT RAISE(ABORT, 'policy file event workflow is append-only');
END;

CREATE TRIGGER policy_file_event_workflow_no_delete
BEFORE DELETE ON policy_file_event_workflow
BEGIN
  SELECT RAISE(ABORT, 'policy file event workflow is append-only');
END;
