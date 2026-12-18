-- M19: write-only workspace retrieval credentials and encrypted vault storage.
-- The raw workspace API key is encrypted in vault_secret; metadata and audit
-- tables carry no secret value or hash. Audit/version rows are append-only.

CREATE TABLE IF NOT EXISTS vault_secret (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  key text NOT NULL,
  encrypted_value text NOT NULL,
  created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at text,
  expires_at text,
  CONSTRAINT vault_secret_workspace_key_unique UNIQUE(workspace_id, key)
);

CREATE TABLE workspace_retrieval_credential (
  workspace_id TEXT PRIMARY KEY NOT NULL,
  api_key_id TEXT NOT NULL,
  display_prefix TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_by TEXT NOT NULL CHECK (length(trim(updated_by)) BETWEEN 1 AND 200),
  updated_at INTEGER NOT NULL CHECK (updated_at > 0),
  last_reason TEXT NOT NULL CHECK (length(trim(last_reason)) BETWEEN 1 AND 500)
);

CREATE TABLE workspace_credential_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('credential.issued', 'credential.replaced', 'credential.revoked')),
  actor_user_id TEXT NOT NULL CHECK (length(trim(actor_user_id)) BETWEEN 1 AND 200),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  api_key_id TEXT NOT NULL,
  previous_api_key_id TEXT,
  display_prefix TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at INTEGER NOT NULL CHECK (created_at > 0)
);

CREATE TABLE workspace_credential_lock (
  workspace_id TEXT PRIMARY KEY NOT NULL,
  lock_token TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX workspace_credential_audit_workspace_idx
  ON workspace_credential_audit(workspace_id, created_at DESC, id DESC);

CREATE TRIGGER workspace_credential_audit_no_update
BEFORE UPDATE ON workspace_credential_audit
BEGIN
  SELECT RAISE(ABORT, 'workspace credential audit is append-only');
END;

CREATE TRIGGER workspace_credential_audit_no_delete
BEFORE DELETE ON workspace_credential_audit
BEGIN
  SELECT RAISE(ABORT, 'workspace credential audit is append-only');
END;
