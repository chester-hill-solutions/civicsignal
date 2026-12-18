-- M18: workspace-scoped custom roles use the CHS role/feature/permission catalogue.
ALTER TABLE workspace_role ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE UNIQUE INDEX workspace_role_workspace_name_ci_idx
  ON workspace_role(workspace_id, lower(name))
  WHERE workspace_id IS NOT NULL;

INSERT INTO workspace_feature(id, name) VALUES
  ('workspace.roles.manage', 'workspace.roles.manage'),
  ('workspace.brief.publish.internal', 'workspace.brief.publish.internal'),
  ('workspace.brief.publish.external', 'workspace.brief.publish.external'),
  ('workspace.items.assign', 'workspace.items.assign'),
  ('workspace.owner', 'workspace.owner');

-- Preserve the existing read/write/member defaults and add explicit capabilities.
INSERT INTO workspace_feature_permission(id, role_id, feature_id, allowed)
SELECT role.id || ':' || feature.id, role.id, feature.id, 1
FROM workspace_role AS role
CROSS JOIN workspace_feature AS feature
WHERE role.workspace_id IS NULL AND (
  (feature.id = 'workspace.roles.manage' AND role.id IN ('owner', 'admin'))
  OR (feature.id = 'workspace.brief.publish.internal' AND role.id IN ('owner', 'admin', 'member'))
  OR (feature.id = 'workspace.brief.publish.external' AND role.id IN ('owner', 'admin'))
  OR (feature.id = 'workspace.items.assign' AND role.id IN ('owner', 'admin', 'member'))
  OR (feature.id = 'workspace.owner' AND role.id = 'owner')
);

CREATE TRIGGER workspace_custom_role_no_owner_insert
BEFORE INSERT ON workspace_feature_permission
WHEN NEW.feature_id = 'workspace.owner' AND NEW.allowed = 1
  AND EXISTS (SELECT 1 FROM workspace_role WHERE id = NEW.role_id AND workspace_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'custom workspace roles cannot receive workspace.owner');
END;

CREATE TRIGGER workspace_custom_role_no_owner_update
BEFORE UPDATE OF role_id, feature_id, allowed ON workspace_feature_permission
WHEN NEW.feature_id = 'workspace.owner' AND NEW.allowed = 1
  AND EXISTS (SELECT 1 FROM workspace_role WHERE id = NEW.role_id AND workspace_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'custom workspace roles cannot receive workspace.owner');
END;

-- Audit identities and JSON snapshots intentionally do not cascade with users,
-- roles, or workspaces: this ledger is immutable historical evidence.
CREATE TABLE workspace_role_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('role.created', 'capability.changed')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  before_json TEXT CHECK (before_json IS NULL OR (json_valid(before_json) AND json_type(before_json) IN ('object', 'array'))),
  after_json TEXT NOT NULL CHECK (json_valid(after_json) AND json_type(after_json) IN ('object', 'array')),
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at INTEGER NOT NULL
);

CREATE INDEX workspace_role_audit_recent_idx
  ON workspace_role_audit(workspace_id, role_id, created_at DESC, id);

CREATE TRIGGER workspace_role_audit_no_update
BEFORE UPDATE ON workspace_role_audit
BEGIN
  SELECT RAISE(ABORT, 'workspace role audit is append-only');
END;

CREATE TRIGGER workspace_role_audit_no_delete
BEFORE DELETE ON workspace_role_audit
BEGIN
  SELECT RAISE(ABORT, 'workspace role audit is append-only');
END;
