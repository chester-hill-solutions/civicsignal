-- Migration 0017 — link only newly saved Gazette references to exact durable events.
-- Existing event_key values remain opaque legacy/direct-save keys and are not backfilled.

CREATE TABLE policy_file_gazette_reference_event_link (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  PRIMARY KEY (workspace_id, file_id, event_key),
  UNIQUE (workspace_id, file_id, position),
  FOREIGN KEY (workspace_id, file_id, event_key)
    REFERENCES policy_file_gazette_reference(workspace_id, file_id, event_key) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, file_id, position)
    REFERENCES policy_file_event(workspace_id, file_id, position) ON DELETE RESTRICT
);
