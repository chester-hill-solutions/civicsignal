-- Receipt deadline. A fixed attempt cap terminalized a receipt as absent after
-- three ticks even while its owner was legitimately still running (for
-- example a parliament occurrence that takes six minutes against a
-- five-minute tick). The deadline is the occurrence's expected window,
-- expected_at + expectedWindow.graceMinutes, captured at admission so a later
-- registry change cannot move an admitted occurrence's window. Reads continue
-- until the deadline closes; rows admitted before this migration keep the
-- attempt cap because their deadline is unknown (NULL).
ALTER TABLE pipeline_runs ADD COLUMN receipt_deadline INTEGER;
