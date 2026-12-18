-- M16 — per-brief immutable share links with fixed lifetimes.
--
-- A share points at one immutable saved brief snapshot and freezes a
-- sanitized copy of it: notes, membership and other files are excluded, and
-- only public https source identities survive. The token is stored only as a
-- SHA-256 hash. External recipients are unauthenticated, so no viewer identity
-- is recorded anywhere. Fixed 7/30-day lifetimes are enforced here so no
-- application path can mint an unbounded link.
CREATE TABLE policy_brief_share (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  audience TEXT NOT NULL CHECK (audience IN ('internal', 'external')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT,
  correction_state TEXT NOT NULL DEFAULT 'current' CHECK (
    correction_state IN ('current', 'correction-needed', 'superseded')
  ),
  superseded_at INTEGER,
  reissued_from_share_id TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  PRIMARY KEY (workspace_id, file_id, brief_id, id),
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_saved_brief(workspace_id, file_id, id) ON DELETE CASCADE,
  CHECK (expires_at > created_at),
  CHECK (expires_at - created_at IN (604800000, 2592000000))
);

CREATE INDEX policy_brief_share_brief
  ON policy_brief_share(workspace_id, file_id, brief_id, created_at DESC, id);

-- Access outcomes only. A known share logs against its composite key; an
-- unknown token has no share to attach to, so every share key stays NULL and
-- no token material or viewer identity is retained.
CREATE TABLE policy_brief_share_access (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT,
  file_id TEXT,
  brief_id TEXT,
  share_id TEXT,
  accessed_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('view', 'denied-expired', 'denied-revoked', 'denied-unknown')),
  -- No foreign key: the rows are append-only, and a cascading delete would
  -- fire the append-only trigger and abort the workspace delete. Access
  -- history therefore outlives the share it names, holding ids only.
  CHECK (
    (share_id IS NULL AND workspace_id IS NULL AND file_id IS NULL AND brief_id IS NULL
      AND outcome = 'denied-unknown')
    OR (share_id IS NOT NULL AND workspace_id IS NOT NULL AND file_id IS NOT NULL AND brief_id IS NOT NULL
      AND outcome <> 'denied-unknown')
  )
);

CREATE INDEX policy_brief_share_access_share
  ON policy_brief_share_access(workspace_id, file_id, brief_id, share_id, accessed_at DESC);

CREATE TRIGGER policy_brief_share_access_no_update
BEFORE UPDATE ON policy_brief_share_access
BEGIN
  SELECT RAISE(ABORT, 'policy brief share access is append-only');
END;

CREATE TRIGGER policy_brief_share_access_no_delete
BEFORE DELETE ON policy_brief_share_access
BEGIN
  SELECT RAISE(ABORT, 'policy brief share access is append-only');
END;

-- Revision lineage: a revision starts from the parent snapshot and never
-- rewrites it. Unique child prevents one brief from claiming two parents.
CREATE TABLE policy_brief_revision (
  parent_brief_id TEXT NOT NULL,
  child_brief_id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (parent_brief_id, child_brief_id)
  -- No foreign key, for the same reason as access: append-only lineage must
  -- not be cascade-deleted, so it keeps brief ids after a brief is removed.
);

CREATE INDEX policy_brief_revision_parent
  ON policy_brief_revision(workspace_id, file_id, parent_brief_id, created_at DESC);

CREATE TRIGGER policy_brief_revision_no_update
BEFORE UPDATE ON policy_brief_revision
BEGIN
  SELECT RAISE(ABORT, 'policy brief revision lineage is append-only');
END;

CREATE TRIGGER policy_brief_revision_no_delete
BEFORE DELETE ON policy_brief_revision
BEGIN
  SELECT RAISE(ABORT, 'policy brief revision lineage is append-only');
END;

-- Actor-attributed audit for publish, revoke, revision and correction.
CREATE TABLE policy_brief_share_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  share_id TEXT,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'share.published', 'share.revoked', 'revision.created', 'correction.changed'
  )),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL
);

CREATE INDEX policy_brief_share_audit_recent
  ON policy_brief_share_audit(workspace_id, file_id, brief_id, created_at DESC, id);

CREATE TRIGGER policy_brief_share_audit_no_update
BEFORE UPDATE ON policy_brief_share_audit
BEGIN
  SELECT RAISE(ABORT, 'policy brief share audit is append-only');
END;

CREATE TRIGGER policy_brief_share_audit_no_delete
BEFORE DELETE ON policy_brief_share_audit
BEGIN
  SELECT RAISE(ABORT, 'policy brief share audit is append-only');
END;
