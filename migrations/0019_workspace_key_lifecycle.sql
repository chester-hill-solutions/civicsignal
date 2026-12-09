-- Self-serve workspace key lifecycle (AUTH_DB): recorded expiry for the
-- rotation overlap and a durable audit trail. Applied explicitly to AUTH_DB,
-- like every auth-store migration; existing rows keep no recorded expiry and
-- behave exactly as before.

-- Nullable: existing rows keep no recorded expiry.
ALTER TABLE workspace_api_key ADD COLUMN expires_at INTEGER;
CREATE INDEX IF NOT EXISTS workspace_api_key_expiry_idx
  ON workspace_api_key(expires_at) WHERE expires_at IS NOT NULL;

-- One row per successful key mutation. No foreign keys: `user` lives in the
-- other database and the audit is a record, not a child of the key row. Never
-- stores the raw key or its hash.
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
