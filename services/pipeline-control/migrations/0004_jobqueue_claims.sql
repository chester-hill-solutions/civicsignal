-- Jobqueue claim rules mirrored from @chester-hill-solutions/jobqueue:
-- leased claims (worker + claimed_at), attempt budget with backoff
-- (next_attempt_at), and CAS settle by claim holder. No Postgres path.
ALTER TABLE pipeline_runs ADD COLUMN worker_id TEXT;
ALTER TABLE pipeline_runs ADD COLUMN claimed_at INTEGER;
ALTER TABLE pipeline_runs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pipeline_runs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE pipeline_runs ADD COLUMN next_attempt_at INTEGER;
CREATE INDEX pipeline_runs_by_claim ON pipeline_runs(status, claimed_at);
