-- Heartbeat ownership. The heartbeat row records which script wrote it, so a
-- reader outside that script can attribute what stopped. Existing rows keep
-- NULL: unknown, never guessed.
ALTER TABLE pipeline_heartbeats ADD COLUMN script_name TEXT;
