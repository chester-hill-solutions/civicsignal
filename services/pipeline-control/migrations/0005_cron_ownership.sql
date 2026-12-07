-- Cron ownership truth. Every occurrence row keeps the epoch-ms identity
-- (expected_at) and also stores its UTC and America/Toronto local text, the
-- owning Cloudflare script, and every configured cron that matched it.
-- Pre-0005 rows keep NULL for the new columns: unknown, never guessed.
ALTER TABLE pipeline_runs ADD COLUMN cron_owner TEXT;
ALTER TABLE pipeline_runs ADD COLUMN crons TEXT;
ALTER TABLE pipeline_runs ADD COLUMN expected_at_utc TEXT;
ALTER TABLE pipeline_runs ADD COLUMN expected_at_local TEXT;

-- One row per (owning script, cron, job), upserted from the loaded registry on
-- every tick. The canonical ownership query is:
--   SELECT DISTINCT script_name FROM pipeline_crons WHERE cron = ?
CREATE TABLE pipeline_crons (
  script_name TEXT NOT NULL,
  cron TEXT NOT NULL,
  job TEXT NOT NULL,
  family TEXT NOT NULL,
  PRIMARY KEY (script_name, cron, job)
);
CREATE INDEX pipeline_crons_by_cron ON pipeline_crons(cron);
