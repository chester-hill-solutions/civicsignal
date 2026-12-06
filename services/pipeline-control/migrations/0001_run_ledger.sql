-- Pipeline control run ledger. One row per job occurrence; absence means unknown.
CREATE TABLE pipeline_runs (
  job TEXT NOT NULL,
  service TEXT NOT NULL,
  cron TEXT NOT NULL,
  expected_at INTEGER NOT NULL,
  family TEXT NOT NULL,
  scheduler_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('expected','starting','started','complete','degraded','failed','skipped')),
  started TEXT NOT NULL CHECK (started IN ('yes','no','unknown')),
  workflow_state TEXT NOT NULL,
  receipt_state TEXT NOT NULL,
  coverage TEXT NOT NULL,
  serving TEXT NOT NULL,
  receipt_key TEXT,
  backfill INTEGER NOT NULL DEFAULT 0 CHECK (backfill IN (0,1)),
  admitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job, expected_at)
);
CREATE INDEX pipeline_runs_by_family ON pipeline_runs(family, status);
CREATE INDEX pipeline_runs_by_status ON pipeline_runs(status, expected_at);

CREATE TABLE pipeline_heartbeats (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  tick_count INTEGER NOT NULL
);

-- Persisted gate for real starts. Shadow mode keeps it at 0.
CREATE TABLE pipeline_flags (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO pipeline_flags (name, value) VALUES ('starts_enabled', '0');
