-- CivicSignal tenancy with the CHS auth-d1 workspace and authorization tables.
CREATE TABLE workspace (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT,
  slug TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE workspace_role (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  workspace_id TEXT REFERENCES workspace(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE UNIQUE INDEX workspace_role_workspace_name_idx
  ON workspace_role(workspace_id, name);

CREATE TABLE workspace_member (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES workspace_role(id),
  invited_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE UNIQUE INDEX workspace_member_workspace_user_idx
  ON workspace_member(workspace_id, user_id);
CREATE INDEX workspace_member_user_idx ON workspace_member(user_id);

CREATE TABLE workspace_feature (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  workspace_id TEXT REFERENCES workspace(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE UNIQUE INDEX workspace_feature_workspace_name_idx
  ON workspace_feature(workspace_id, name);

CREATE TABLE workspace_feature_permission (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT REFERENCES workspace(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES workspace_role(id) ON DELETE CASCADE,
  feature_id TEXT NOT NULL REFERENCES workspace_feature(id) ON DELETE CASCADE,
  allowed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE UNIQUE INDEX workspace_feature_permission_scope_idx
  ON workspace_feature_permission(workspace_id, role_id, feature_id);
CREATE UNIQUE INDEX workspace_feature_permission_default_idx
  ON workspace_feature_permission(role_id, feature_id) WHERE workspace_id IS NULL;

INSERT INTO workspace_role(id, name, rank) VALUES
  ('owner', 'owner', 3), ('admin', 'admin', 2), ('member', 'member', 1), ('viewer', 'viewer', 0);

INSERT INTO workspace_feature(id, name) VALUES
  ('workspace.read', 'workspace.read'),
  ('workspace.policy.write', 'workspace.policy.write'),
  ('workspace.members.manage', 'workspace.members.manage');

INSERT INTO workspace_feature_permission(id, role_id, feature_id, allowed)
SELECT role.id || ':' || feature.id, role.id, feature.id, 1
FROM workspace_role AS role CROSS JOIN workspace_feature AS feature
WHERE feature.id = 'workspace.read'
  OR (feature.id = 'workspace.policy.write' AND role.id IN ('owner', 'admin', 'member'))
  OR (feature.id = 'workspace.members.manage' AND role.id IN ('owner', 'admin'));
