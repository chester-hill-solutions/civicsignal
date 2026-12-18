-- M19 bounded slice: platform-scoped runtime settings for source-lane cadence, grace,
-- enablement and pause. Values are validated in src/admin/settings.ts; this schema only
-- enforces shape. No workspace column and no secret-value columns: secrets stay write-only
-- references in code (never serialized into a setting value or audit row).
CREATE TABLE runtime_setting (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_by TEXT NOT NULL CHECK (length(trim(updated_by)) BETWEEN 1 AND 200),
  updated_at INTEGER NOT NULL CHECK (updated_at > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500)
);

-- Append-only audit ledger. Audit identities and JSON snapshots intentionally do not
-- reference a user row: this ledger is immutable historical evidence.
CREATE TABLE runtime_setting_audit (
  id TEXT PRIMARY KEY NOT NULL,
  key TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('setting.changed', 'setting.rolled-back')),
  actor_user_id TEXT NOT NULL CHECK (length(trim(actor_user_id)) BETWEEN 1 AND 200),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at INTEGER NOT NULL CHECK (created_at > 0)
);

CREATE INDEX runtime_setting_audit_key_version_idx
  ON runtime_setting_audit(key, version);

CREATE INDEX runtime_setting_audit_recent_idx
  ON runtime_setting_audit(key, created_at DESC, id);

CREATE TRIGGER runtime_setting_audit_no_update
BEFORE UPDATE ON runtime_setting_audit
BEGIN
  SELECT RAISE(ABORT, 'runtime setting audit is append-only');
END;

CREATE TRIGGER runtime_setting_audit_no_delete
BEFORE DELETE ON runtime_setting_audit
BEGIN
  SELECT RAISE(ABORT, 'runtime setting audit is append-only');
END;
