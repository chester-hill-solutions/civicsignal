-- Platform-scoped revision ledger for the authoritative global RBAC rows.
-- Fail closed if M18's built-in role/capability catalogue or owner grant has drifted.
SELECT CASE WHEN
  (SELECT COUNT(*) FROM workspace_role
    WHERE workspace_id IS NULL AND id IN ('owner', 'admin', 'member', 'viewer')) = 4
  AND (SELECT COUNT(*) FROM workspace_feature
    WHERE workspace_id IS NULL AND id IN (
      'workspace.read', 'workspace.policy.write', 'workspace.members.manage', 'workspace.roles.manage',
      'workspace.brief.publish.internal', 'workspace.brief.publish.external', 'workspace.items.assign', 'workspace.owner'
    )) = 8
  AND (SELECT COUNT(*) FROM workspace_feature_permission
    WHERE workspace_id IS NULL AND feature_id = 'workspace.owner' AND role_id = 'owner' AND allowed = 1) = 1
  AND NOT EXISTS (SELECT 1 FROM workspace_feature_permission
    WHERE workspace_id IS NULL AND feature_id = 'workspace.owner' AND role_id <> 'owner' AND allowed = 1)
THEN 1 ELSE abs(-9223372036854775808) END;

-- No workspace_id or magic workspace is used: revisions cover only platform defaults.
CREATE TABLE admin_rbac_template_version (
  role_id TEXT PRIMARY KEY NOT NULL CHECK (role_id IN ('owner', 'admin', 'member', 'viewer')),
  version INTEGER NOT NULL CHECK (version >= 1),
  operation_id TEXT NOT NULL CHECK (length(trim(operation_id)) BETWEEN 1 AND 200)
);

INSERT INTO admin_rbac_template_version(role_id, version, operation_id)
SELECT id, 1, 'migration:0024:' || id
FROM workspace_role
WHERE workspace_id IS NULL AND id IN ('owner', 'admin', 'member', 'viewer');

CREATE TRIGGER admin_rbac_template_version_increment_only
BEFORE UPDATE ON admin_rbac_template_version
WHEN NEW.role_id <> OLD.role_id OR NEW.version <> OLD.version + 1 OR NEW.operation_id = OLD.operation_id
BEGIN
  SELECT RAISE(ABORT, 'admin RBAC template revisions must increment once');
END;

CREATE TRIGGER admin_rbac_template_version_no_delete
BEFORE DELETE ON admin_rbac_template_version
BEGIN
  SELECT RAISE(ABORT, 'admin RBAC template revisions cannot be deleted');
END;

-- Full matrix snapshots make every successful revision independently auditable
-- and allow rollback without creating a second source of permission truth.
CREATE TABLE admin_rbac_template_audit (
  id TEXT PRIMARY KEY NOT NULL,
  role_id TEXT NOT NULL CHECK (role_id IN ('owner', 'admin', 'member', 'viewer')),
  action TEXT NOT NULL CHECK (action IN ('template.changed', 'template.rolled-back')),
  actor_user_id TEXT NOT NULL CHECK (length(trim(actor_user_id)) BETWEEN 1 AND 200),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  before_json TEXT NOT NULL CHECK (json_valid(before_json) AND json_type(before_json) = 'object'),
  after_json TEXT NOT NULL CHECK (json_valid(after_json) AND json_type(after_json) = 'object'),
  version INTEGER NOT NULL CHECK (version >= 2),
  operation_id TEXT NOT NULL CHECK (length(trim(operation_id)) BETWEEN 1 AND 200),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  UNIQUE (role_id, version),
  UNIQUE (operation_id)
);

CREATE INDEX admin_rbac_template_audit_recent_idx
  ON admin_rbac_template_audit(role_id, version DESC, created_at DESC, id);

CREATE TRIGGER admin_rbac_template_audit_revision_required
BEFORE INSERT ON admin_rbac_template_audit
WHEN NOT EXISTS (
  SELECT 1 FROM admin_rbac_template_version
  WHERE role_id = NEW.role_id AND version = NEW.version AND operation_id = NEW.operation_id
)
BEGIN
  SELECT RAISE(ABORT, 'admin RBAC template audit must match its revision');
END;

CREATE TRIGGER admin_rbac_template_audit_no_update
BEFORE UPDATE ON admin_rbac_template_audit
BEGIN
  SELECT RAISE(ABORT, 'admin RBAC template audit is append-only');
END;

CREATE TRIGGER admin_rbac_template_audit_no_delete
BEFORE DELETE ON admin_rbac_template_audit
BEGIN
  SELECT RAISE(ABORT, 'admin RBAC template audit is append-only');
END;
