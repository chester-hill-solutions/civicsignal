-- Migration 0012 — Procurement watch, review and brief state.
--
-- All tables stay in the procurement_ namespace. Migration 0011 owns the read
-- model; this migration owns per-user state. Do not apply remotely until release.

CREATE TABLE IF NOT EXISTS procurement_watches (
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  chain_id     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, chain_id)
);
CREATE INDEX IF NOT EXISTS idx_procurement_watches_user
  ON procurement_watches (workspace_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS procurement_review_state (
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  reviewed_at  TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS procurement_briefs (
  brief_id     TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  title        TEXT NOT NULL,
  prepared_at  TEXT NOT NULL,
  as_of        TEXT NOT NULL,
  brief_json   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_procurement_briefs_workspace
  ON procurement_briefs (workspace_id, user_id, prepared_at DESC);