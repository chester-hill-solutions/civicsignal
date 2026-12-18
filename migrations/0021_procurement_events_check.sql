-- Migration 0021 — Repair the procurement_events timestamp check for D1.
--
-- Migration 0013 enforced the UTC-second timestamp shape with a twenty-group
-- GLOB character-class pattern. D1 rejects inserts into that table with
-- "LIKE or GLOB pattern too complex: SQLITE_ERROR", which also blocks every
-- watch, unwatch and review event. Recreate the table with an equivalent
-- strftime-based format check, preserving every row, id and index.

CREATE TABLE procurement_events_next (
  event_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  action       TEXT NOT NULL CHECK (action IN ('watch','unwatch','review')),
  entity_id    TEXT NOT NULL,
  occurred_at  TEXT NOT NULL CHECK (
    length(occurred_at) = 20
    AND strftime('%Y-%m-%dT%H:%M:%SZ', occurred_at) IS NOT NULL
    AND strftime('%Y-%m-%dT%H:%M:%SZ', occurred_at) = occurred_at
  ),
  CHECK (action <> 'review' OR entity_id = workspace_id)
);

INSERT INTO procurement_events_next (event_id, workspace_id, user_id, action, entity_id, occurred_at)
SELECT event_id, workspace_id, user_id, action, entity_id, occurred_at
FROM procurement_events;

DROP TABLE procurement_events;

ALTER TABLE procurement_events_next RENAME TO procurement_events;

CREATE INDEX IF NOT EXISTS idx_procurement_events_user
  ON procurement_events (workspace_id, user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_procurement_events_review
  ON procurement_events (workspace_id, user_id, action, occurred_at DESC);