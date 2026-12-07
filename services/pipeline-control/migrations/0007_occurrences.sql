-- Occurrence spine. One row per scheduled occurrence, generated forward from
-- the loaded registry over a bounded horizon; pipeline_runs stays the outcome
-- extension with the same (job, expected_at) identity. Every occurrence has
-- exactly one outcome row, written after it when the occurrence becomes due.
-- No foreign keys: the adapter does not guarantee enforcement, so the
-- one-outcome-per-occurrence invariant is enforced by write order and tested.
CREATE TABLE pipeline_occurrences (
  job TEXT NOT NULL,
  expected_at INTEGER NOT NULL,
  service TEXT NOT NULL,
  collection TEXT NOT NULL,
  inventory_id TEXT NOT NULL,
  crons TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  receipt_key TEXT NOT NULL,
  registry_version TEXT NOT NULL,
  expected_at_utc TEXT NOT NULL,
  expected_at_local TEXT NOT NULL,
  admitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job, expected_at)
);
CREATE INDEX pipeline_occurrences_by_inventory ON pipeline_occurrences(inventory_id, expected_at);
CREATE INDEX pipeline_occurrences_by_expected ON pipeline_occurrences(expected_at);

-- Backfill every existing run so Admin loses no history. Identity fields are
-- copied as-is; missing pre-0005 text falls back to a derived UTC time and the
-- single cron label, and the version is an explicit legacy marker.
INSERT INTO pipeline_occurrences (job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key, registry_version, expected_at_utc, expected_at_local, admitted_at, updated_at)
SELECT job, expected_at, service, collection, family,
  COALESCE(crons, '["' || replace(cron, '"', '""') || '"]'),
  instance_id, COALESCE(receipt_key, ''),
  'legacy-pre-0007',
  COALESCE(expected_at_utc, strftime('%Y-%m-%dT%H:%M:%SZ', expected_at / 1000, 'unixepoch')),
  COALESCE(expected_at_local, ''),
  admitted_at, updated_at
FROM pipeline_runs;
