-- Extend the existing settings store with explicit group/scope/document identity.
-- Existing source-lane values and audit rows are retained and backfilled in place.
ALTER TABLE runtime_setting ADD COLUMN setting_group TEXT
  CHECK (setting_group IS NULL OR setting_group IN ('source-lane', 'feature-gates', 'brief-sharing', 'notifications', 'qualification'));
ALTER TABLE runtime_setting ADD COLUMN scope_type TEXT
  CHECK (scope_type IS NULL OR scope_type IN ('platform', 'workspace', 'qualification'));
ALTER TABLE runtime_setting ADD COLUMN scope_id TEXT;
ALTER TABLE runtime_setting ADD COLUMN document_key TEXT;

ALTER TABLE runtime_setting_audit ADD COLUMN setting_group TEXT
  CHECK (setting_group IS NULL OR setting_group IN ('source-lane', 'feature-gates', 'brief-sharing', 'notifications', 'qualification'));
ALTER TABLE runtime_setting_audit ADD COLUMN scope_type TEXT
  CHECK (scope_type IS NULL OR scope_type IN ('platform', 'workspace', 'qualification'));
ALTER TABLE runtime_setting_audit ADD COLUMN scope_id TEXT;
ALTER TABLE runtime_setting_audit ADD COLUMN document_key TEXT;

UPDATE runtime_setting
SET setting_group = 'source-lane', scope_type = 'platform', scope_id = 'platform', document_key = key
WHERE setting_group IS NULL;

UPDATE runtime_setting_audit
SET setting_group = 'source-lane', scope_type = 'platform', scope_id = 'platform', document_key = key
WHERE setting_group IS NULL;

CREATE UNIQUE INDEX runtime_setting_scoped_identity_idx
  ON runtime_setting(setting_group, scope_type, scope_id, document_key);

CREATE INDEX runtime_setting_audit_scoped_history_idx
  ON runtime_setting_audit(setting_group, scope_type, scope_id, document_key, version DESC, created_at DESC, id);

CREATE TRIGGER runtime_setting_audit_identity_required_insert
BEFORE INSERT ON runtime_setting_audit
WHEN NEW.setting_group IS NULL OR NEW.scope_type IS NULL OR NEW.scope_id IS NULL OR NEW.document_key IS NULL
BEGIN
  SELECT RAISE(ABORT, 'runtime setting audit scoped identity is required');
END;

CREATE TRIGGER runtime_setting_identity_required_insert
BEFORE INSERT ON runtime_setting
WHEN NEW.setting_group IS NULL OR NEW.scope_type IS NULL OR NEW.scope_id IS NULL OR NEW.document_key IS NULL
BEGIN
  SELECT RAISE(ABORT, 'runtime setting scoped identity is required');
END;

CREATE TRIGGER runtime_setting_identity_immutable
BEFORE UPDATE ON runtime_setting
WHEN OLD.setting_group <> NEW.setting_group
  OR OLD.scope_type <> NEW.scope_type
  OR OLD.scope_id <> NEW.scope_id
  OR OLD.document_key <> NEW.document_key
BEGIN
  SELECT RAISE(ABORT, 'runtime setting scoped identity is immutable');
END;

-- Notification policy is preview-only in this wave. Even a direct D1 write
-- cannot enable delivery, configure a provider, or move digest out of preview.
CREATE TRIGGER runtime_setting_notification_delivery_disabled_insert
BEFORE INSERT ON runtime_setting
WHEN NEW.setting_group = 'notifications'
  AND (COALESCE(json_extract(NEW.value_json, '$.deliveryEnabled'), 1) <> 0
    OR COALESCE(json_extract(NEW.value_json, '$.providerEnabled'), 1) <> 0
    OR COALESCE(json_extract(NEW.value_json, '$.digestMode'), '') <> 'preview-only')
BEGIN
  SELECT RAISE(ABORT, 'notification delivery and providers are disabled');
END;

CREATE TRIGGER runtime_setting_notification_delivery_disabled_update
BEFORE UPDATE ON runtime_setting
WHEN NEW.setting_group = 'notifications'
  AND (COALESCE(json_extract(NEW.value_json, '$.deliveryEnabled'), 1) <> 0
    OR COALESCE(json_extract(NEW.value_json, '$.providerEnabled'), 1) <> 0
    OR COALESCE(json_extract(NEW.value_json, '$.digestMode'), '') <> 'preview-only')
BEGIN
  SELECT RAISE(ABORT, 'notification delivery and providers are disabled');
END;
