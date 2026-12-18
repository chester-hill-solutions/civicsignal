-- Live end detection, empty-tail accounting and bounded fetch failures.
--
-- A sitting that adjourns does not stop the publisher's stream: it keeps
-- serving silent segments. ending the run therefore needs the page state
-- (meetingStatus -1 / mediaEndTime) plus a short empty tail, not an idle
-- playlist alone.

ALTER TABLE caption_run ADD COLUMN media_end_at TEXT;
ALTER TABLE caption_run ADD COLUMN empty_tail INTEGER NOT NULL DEFAULT 0;
ALTER TABLE caption_run ADD COLUMN last_text_at INTEGER;
ALTER TABLE caption_run ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
