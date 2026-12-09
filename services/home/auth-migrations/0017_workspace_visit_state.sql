-- Migration 0017 — Per-user-per-workspace visit baseline (Overview inbox).
--
-- Mirrors procurement_review_state (migrations/0012_procurement_workspace.sql)
-- at workspace scope: one row per (workspace, user), visited_at stored as an
-- ISO timestamp at second precision. Submitting Reviewed on the Overview moves
-- this baseline, deleting nothing and writing no shared state — each member
-- keeps their own baseline. "New since visit" counts are computed from the
-- existing watch, brief and file rows against this baseline. There is no
-- change journal.

CREATE TABLE IF NOT EXISTS workspace_visit_state (
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  visited_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);
