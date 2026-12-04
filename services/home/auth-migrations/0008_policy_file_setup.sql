CREATE TABLE policy_file_setup (
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (length(id) = 36),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  draft_json TEXT NOT NULL CHECK (json_valid(draft_json) AND length(CAST(draft_json AS BLOB)) <= 32768),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  confirmation_token TEXT,
  created_locales TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(created_locales) AND json_type(created_locales) = 'array'),
  PRIMARY KEY (workspace_id, id),
  CHECK ((confirmed_at IS NULL) = (confirmation_token IS NULL))
);

CREATE UNIQUE INDEX policy_file_setup_open_per_writer
  ON policy_file_setup(workspace_id, created_by) WHERE confirmed_at IS NULL;
