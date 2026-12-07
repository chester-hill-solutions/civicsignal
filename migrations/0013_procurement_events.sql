-- Migration 0013 — Procurement action event log.
--
-- Durable local log of the three workspace actions: watch, unwatch and
-- review. Every row names the workspace, the user, the entity and a UTC
-- timestamp at second resolution (YYYY-MM-DDTHH:MM:SSZ). The Reviewed
-- baseline is derived from the latest review event, so it keeps the second
-- the user reviewed instead of only the date.
--
-- entity_id is the chain id for watch/unwatch. A review applies to the whole
-- workspace ledger, so its entity is the workspace id.
--
-- procurement_review_state (migration 0012) is superseded by this log. It is
-- kept read-only for rollback; its rows are copied into the log once below.

CREATE TABLE IF NOT EXISTS procurement_events (
  event_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  action       TEXT NOT NULL CHECK (action IN ('watch','unwatch','review')),
  entity_id    TEXT NOT NULL,
  occurred_at  TEXT NOT NULL CHECK (
    length(occurred_at) = 20
    AND occurred_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z'
  ),
  CHECK (action <> 'review' OR entity_id = workspace_id)
);

CREATE INDEX IF NOT EXISTS idx_procurement_events_user
  ON procurement_events (workspace_id, user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_procurement_events_review
  ON procurement_events (workspace_id, user_id, action, occurred_at DESC);

-- Carry the old date-only baseline forward at midnight UTC, once per user.
INSERT INTO procurement_events (workspace_id, user_id, action, entity_id, occurred_at)
SELECT r.workspace_id, r.user_id, 'review', r.workspace_id,
  CASE
    WHEN length(r.reviewed_at) >= 19 THEN substr(r.reviewed_at, 1, 19) || 'Z'
    ELSE substr(r.reviewed_at, 1, 10) || 'T00:00:00Z'
  END
FROM procurement_review_state r
WHERE NOT EXISTS (
  SELECT 1 FROM procurement_events e
  WHERE e.workspace_id = r.workspace_id AND e.user_id = r.user_id AND e.action = 'review'
);
