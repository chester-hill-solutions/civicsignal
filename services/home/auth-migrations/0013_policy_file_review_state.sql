-- Migration 0013 — Per-user-per-file Reviewed baseline (Phase-5 week-change).
--
-- Mirrors procurement_review_state (migrations/0012_procurement_workspace.sql)
-- at policy-file scope: one row per (workspace, user, file), reviewed_at stored
-- date-only. "Reviewed" moves this baseline to today. It deletes nothing and
-- writes no shared state — each file member keeps their own baseline.
-- The week-change aggregation is computed deterministically from feed rows,
-- coverage and dismissals against this baseline. There is no change journal.

CREATE TABLE IF NOT EXISTS policy_file_review_state (
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  file_id      TEXT NOT NULL,
  reviewed_at  TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, file_id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
