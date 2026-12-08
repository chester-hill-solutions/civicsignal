-- Receipt attempts. The receipt reader is capacity-bounded per tick; without
-- an attempt bound a permanently absent receipt is retried forever and
-- starves every later occurrence. Every read that does not classify a row
-- increments this counter, and at the cap the row is terminalized as
-- 'absent' (nothing in the bucket) or 'unreadable' (present but unusable).
ALTER TABLE pipeline_runs ADD COLUMN receipt_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX pipeline_runs_by_receipt ON pipeline_runs(receipt_state, receipt_attempts, expected_at);
