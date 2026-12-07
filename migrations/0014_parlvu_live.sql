-- Migration 0014 - ParlVu live session discovery (S1).
--
-- One row per ParlVu event identity: id is `{content_entity_id}:{event_date}`.
-- Streams are stored as a validated JSON track list (playlist URLs are data;
-- capture never fetches them). clock_anchor_* and clock_source stay NULL until
-- the stream clock lands in S3.
--
-- Retention: 30 days after event_date, then purged. The purge job is S4/S10;
-- this migration only creates the table.

CREATE TABLE IF NOT EXISTS parlvu_live_session (
  id                  TEXT PRIMARY KEY,
  content_entity_id   TEXT NOT NULL,
  event_date          TEXT NOT NULL,
  title               TEXT NOT NULL,
  category_id         TEXT,
  venue               TEXT,
  channel_kind        TEXT CHECK (channel_kind IN ('chamber', 'committee', 'joint', 'other')),
  player_url          TEXT NOT NULL,
  status              TEXT CHECK (status IN ('live', 'adjourned', 'unknown')),
  media_start_at      TEXT,
  media_end_at        TEXT,
  streams_json        TEXT,
  clock_anchor_ms     INTEGER,
  clock_anchor_wall_ms INTEGER,
  clock_source        TEXT CHECK (clock_source IN ('page', 'asr', 'wall')),
  asr_offset_ms       INTEGER NOT NULL DEFAULT 0,
  discovered_at       INTEGER NOT NULL,
  last_seen_at        INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  UNIQUE (content_entity_id, event_date)
);

CREATE INDEX IF NOT EXISTS idx_parlvu_live_session_status_seen
  ON parlvu_live_session (status, last_seen_at);

CREATE INDEX IF NOT EXISTS idx_parlvu_live_session_event_date
  ON parlvu_live_session (event_date);