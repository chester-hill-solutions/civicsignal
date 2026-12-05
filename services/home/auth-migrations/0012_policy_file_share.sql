-- Member-only shareable preview for one policy file (B1).
--
-- A share is a pointer, not a credential: the token is stored only as a
-- SHA-256 hash, and opening a share still requires a signed-in user who is
-- entitled to read the workspace file. Non-entitled holders get the same
-- not-found response as a missing share. Signed, expiring links for
-- non-members are a later step (B2) and are not created here.
CREATE TABLE IF NOT EXISTS policy_file_share (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (workspace_id, file_id, id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS policy_file_share_file
  ON policy_file_share(workspace_id, file_id, created_at DESC);

-- One row per entitled preview view, so access can be audited without
-- keeping the share token or the viewer's client details.
CREATE TABLE IF NOT EXISTS policy_file_share_access (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  share_id TEXT NOT NULL,
  accessed_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  accessed_at INTEGER NOT NULL,
  FOREIGN KEY (workspace_id, file_id, share_id)
    REFERENCES policy_file_share(workspace_id, file_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS policy_file_share_access_share
  ON policy_file_share_access(workspace_id, file_id, share_id, accessed_at DESC);
