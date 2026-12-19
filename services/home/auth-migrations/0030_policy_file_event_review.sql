-- Migration 0030 — append-only, undoable shown-set inbox reviews.
--
-- Personal "Mark shown read" captures the exact event identities the member
-- was shown (not a position watermark). Legacy read receipts remain untouched
-- and keep their existing watermark semantics for history; an active review
-- covers only the exact (file, position, event_id) rows it captured. Undo is a
-- separate append-only row so reviewed events become unread again unless a
-- legacy receipt or another active review still covers them. No shared team
-- Reviewed baseline is introduced.

CREATE TABLE policy_file_event_read_review (
  review_id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('inbox-shown')),
  captured_at TEXT NOT NULL,
  shown_count INTEGER NOT NULL CHECK (shown_count > 0 AND shown_count <= 50),
  UNIQUE (review_id, workspace_id, user_id),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES user(id) ON DELETE RESTRICT,
  CHECK (length(trim(review_id)) > 0),
  CHECK (length(trim(workspace_id)) > 0),
  CHECK (length(trim(user_id)) > 0),
  CHECK (length(trim(captured_at)) > 0)
);

CREATE TABLE policy_file_event_read_review_event (
  review_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  event_id TEXT NOT NULL,
  PRIMARY KEY (review_id, workspace_id, user_id, file_id, position),
  FOREIGN KEY (review_id, workspace_id, user_id)
    REFERENCES policy_file_event_read_review(review_id, workspace_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES user(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id, position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT,
  CHECK (length(trim(review_id)) > 0),
  CHECK (length(trim(workspace_id)) > 0),
  CHECK (length(trim(user_id)) > 0),
  CHECK (length(trim(file_id)) > 0),
  CHECK (length(trim(event_id)) > 0)
);

CREATE INDEX policy_file_event_read_review_event_lookup_idx
  ON policy_file_event_read_review_event(workspace_id, user_id, file_id, position, event_id);

CREATE TABLE policy_file_event_read_review_undo (
  review_id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  undone_at TEXT NOT NULL,
  FOREIGN KEY (review_id, workspace_id, user_id)
    REFERENCES policy_file_event_read_review(review_id, workspace_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES user(id) ON DELETE RESTRICT,
  CHECK (length(trim(review_id)) > 0),
  CHECK (length(trim(workspace_id)) > 0),
  CHECK (length(trim(user_id)) > 0),
  CHECK (length(trim(undone_at)) > 0)
);

CREATE TRIGGER policy_file_event_read_review_no_update
BEFORE UPDATE ON policy_file_event_read_review
BEGIN
  SELECT RAISE(ABORT, 'policy file event read reviews are append-only');
END;

CREATE TRIGGER policy_file_event_read_review_no_delete
BEFORE DELETE ON policy_file_event_read_review
BEGIN
  SELECT RAISE(ABORT, 'policy file event read reviews are append-only');
END;

CREATE TRIGGER policy_file_event_read_review_event_no_update
BEFORE UPDATE ON policy_file_event_read_review_event
BEGIN
  SELECT RAISE(ABORT, 'policy file event read review events are append-only');
END;

CREATE TRIGGER policy_file_event_read_review_event_no_delete
BEFORE DELETE ON policy_file_event_read_review_event
BEGIN
  SELECT RAISE(ABORT, 'policy file event read review events are append-only');
END;

CREATE TRIGGER policy_file_event_read_review_undo_no_update
BEFORE UPDATE ON policy_file_event_read_review_undo
BEGIN
  SELECT RAISE(ABORT, 'policy file event read review undo rows are append-only');
END;

CREATE TRIGGER policy_file_event_read_review_undo_no_delete
BEFORE DELETE ON policy_file_event_read_review_undo
BEGIN
  SELECT RAISE(ABORT, 'policy file event read review undo rows are append-only');
END;
