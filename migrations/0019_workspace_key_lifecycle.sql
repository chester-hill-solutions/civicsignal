-- Self-serve workspace key lifecycle (AUTH_DB): recorded expiry for the
-- rotation overlap. Applied explicitly to AUTH_DB, like every auth-store
-- migration; existing rows keep no recorded expiry and behave exactly as
-- before.

-- Nullable: existing rows keep no recorded expiry.
ALTER TABLE workspace_api_key ADD COLUMN expires_at INTEGER;
CREATE INDEX IF NOT EXISTS workspace_api_key_expiry_idx
  ON workspace_api_key(expires_at) WHERE expires_at IS NOT NULL;
