-- Migration 0015 - ParlVu event times from the E7 list API (S2).
--
-- The list event reports its scheduled start and the actual start/end of the
-- sitting. They are kept as the upstream wall-clock strings (America/Toronto,
-- no offset) so the live layer can show the planned and the observed times
-- side by side. All three are nullable: a future event has no actual times,
-- and a meeting can be adjourned before it starts.

ALTER TABLE parlvu_live_session ADD COLUMN scheduled_start_at TEXT;
ALTER TABLE parlvu_live_session ADD COLUMN actual_start_at TEXT;
ALTER TABLE parlvu_live_session ADD COLUMN actual_end_at TEXT;
