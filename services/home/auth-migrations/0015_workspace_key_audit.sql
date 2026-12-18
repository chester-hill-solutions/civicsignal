-- Workspace key audit trail. Lives in Home's APP_AUTH_DB beside the sessions and
-- rate-limit counters: actor ids and source IPs are Home identity data and must
-- never enter the sealed auth/corpus export (AUTH_DB). No foreign keys: the key
-- row is in another database and this is a record, not a child.
CREATE TABLE IF NOT EXISTS workspace_key_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('mint', 'revoke', 'rotate')),
  key_kind TEXT NOT NULL CHECK (key_kind IN ('server', 'temporary')),
  source_ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_key_audit_workspace_idx
  ON workspace_key_audit(workspace_id, created_at DESC);
