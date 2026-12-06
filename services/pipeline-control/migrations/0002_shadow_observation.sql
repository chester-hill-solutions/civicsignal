-- Shadow semantics: a claimed occurrence with starts disabled settles as
-- 'observed' (terminal by policy), never as a stuck 'starting'. Adds the
-- operator-facing reason/policy/tick fields and replaces started with
-- start_result (none/attempted/created/failed).
DROP INDEX pipeline_runs_by_family;
DROP INDEX pipeline_runs_by_status;
ALTER TABLE pipeline_runs RENAME TO pipeline_runs_v1;
CREATE TABLE pipeline_runs (
  job TEXT NOT NULL,
  service TEXT NOT NULL,
  cron TEXT NOT NULL,
  expected_at INTEGER NOT NULL,
  family TEXT NOT NULL,
  collection TEXT NOT NULL,
  scheduler_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('expected','starting','started','observed','complete','degraded','failed','skipped')),
  reason TEXT,
  policy TEXT,
  tick_id TEXT,
  seen_at TEXT,
  start_result TEXT NOT NULL DEFAULT 'none' CHECK (start_result IN ('none','attempted','created','failed')),
  workflow_state TEXT NOT NULL,
  receipt_state TEXT NOT NULL,
  coverage TEXT NOT NULL,
  serving TEXT NOT NULL,
  verdict TEXT,
  next_action TEXT,
  receipt_key TEXT,
  backfill INTEGER NOT NULL DEFAULT 0 CHECK (backfill IN (0,1)),
  admitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job, expected_at)
);
INSERT INTO pipeline_runs
  (job,service,cron,expected_at,family,collection,scheduler_id,instance_id,status,reason,policy,tick_id,seen_at,
   start_result,workflow_state,receipt_state,coverage,serving,verdict,next_action,receipt_key,backfill,admitted_at,updated_at)
SELECT job,service,cron,expected_at,family,substr(job, instr(job,'.')+1),scheduler_id,instance_id,
  CASE status WHEN 'starting' THEN 'observed' ELSE status END,
  CASE status WHEN 'starting' THEN 'shadow: starts disabled' END,
  CASE status WHEN 'starting' THEN 'shadow-v1' END,
  NULL,NULL,'none',workflow_state,receipt_state,coverage,serving,
  CASE status WHEN 'starting' THEN 'observed-not-started' END,
  CASE status WHEN 'starting' THEN 'none; starts are disabled in shadow mode' END,
  receipt_key,backfill,admitted_at,updated_at
FROM pipeline_runs_v1;
DROP TABLE pipeline_runs_v1;
CREATE INDEX pipeline_runs_by_family ON pipeline_runs(family, status);
CREATE INDEX pipeline_runs_by_status ON pipeline_runs(status, expected_at);
