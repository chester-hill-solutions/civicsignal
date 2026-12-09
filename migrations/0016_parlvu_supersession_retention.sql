-- Migration 0016 - ParlVu Hansard supersession, publisher archive and retention.
--
-- Supersession: when a Hansard edition exists for the same chamber and
-- sitting date, the live row keeps that edition's identity and official
-- citation. Hansard is the authoritative record once it is published.
--
-- Retention: 21 days after event_date, and only for a row that Hansard has
-- superseded. The number is the measured Hansard lag (two weekly refresh
-- cycles) plus a one-week buffer; an unsuperseded row is never pruned because
-- it is the only record of that sitting. See docs/parlvu/05-live-operations.md.
--
-- streams_json keeps the validated track list, media and playlist URLs
-- included. Those URLs are session-scoped, so they are redacted from D1 after
-- 7 days even while the row itself is retained.
--
-- archive_manifest_json records the content-addressed R2 objects holding the
-- exact publisher bytes (list JSON and player HTML) this row was parsed from.

ALTER TABLE parlvu_live_session ADD COLUMN hansard_chamber TEXT CHECK (hansard_chamber IN ('house', 'senate'));
ALTER TABLE parlvu_live_session ADD COLUMN hansard_sitting_id TEXT;
ALTER TABLE parlvu_live_session ADD COLUMN hansard_language TEXT CHECK (hansard_language IN ('en', 'fr'));
ALTER TABLE parlvu_live_session ADD COLUMN hansard_citation_url TEXT;
ALTER TABLE parlvu_live_session ADD COLUMN superseded_at INTEGER;
ALTER TABLE parlvu_live_session ADD COLUMN archive_manifest_json TEXT;

CREATE INDEX IF NOT EXISTS idx_parlvu_live_session_retention
  ON parlvu_live_session (superseded_at, event_date);
