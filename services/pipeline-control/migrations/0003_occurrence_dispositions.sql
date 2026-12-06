-- Occurrence dispositions: machine-readable reason_code and policy_version
-- alongside the human reason/verdict/next_action text from 0002. A stuck
-- 'starting' row is swept by tick() regardless of age; its disposition is
-- written here, never inferred from absence of a row.
ALTER TABLE pipeline_runs ADD COLUMN reason_code TEXT;
ALTER TABLE pipeline_runs ADD COLUMN policy_version TEXT;
UPDATE pipeline_runs SET
  reason_code = CASE
    WHEN status = 'observed' THEN 'observed-not-started-by-policy'
    WHEN workflow_state = 'missing' THEN 'missing-confirmed-by-exact-get'
    ELSE NULL END,
  policy_version = policy;
CREATE INDEX pipeline_runs_by_reason_code ON pipeline_runs(reason_code, status);
