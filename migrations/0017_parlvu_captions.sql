-- Migration 0017 - ParlVu caption tracks and timed segments (read contract).
--
-- The capture/transcription pipeline owns the write side; this product only
-- reads it through the public Home surface. The exact shape is documented in
-- docs/parlvu/06-captions.md so both teams match one contract.
--
-- Timeline: start_ms/end_ms are integer milliseconds from the start of the
-- official ParlVu player timeline (0 = mediaStartTime). They are the same
-- clock as the WebVTT cues, so a cue maps directly to the player's position.
--
-- Status:
--   pending   - a track exists but no audio has been transcribed yet
--   streaming - the live pump is appending segments
--   complete  - the track is final; served from R2 (or from segments)
--   failed    - capture gave up; the UI says unavailable, never "no speech"
--
-- A row is independent of parlvu_live_session retention: a caption may outlive
-- the pruned live row and is still its own record. There is no foreign key.

CREATE TABLE IF NOT EXISTS parlvu_caption_track (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL,
  language      TEXT NOT NULL CHECK (language IN ('en', 'fr', 'fl')),
  status        TEXT NOT NULL CHECK (status IN ('pending', 'streaming', 'complete', 'failed')),
  source        TEXT NOT NULL CHECK (source IN ('asr', 'publisher')),
  model         TEXT,
  model_version TEXT,
  -- R2 keys. Defaults if NULL: parlvu/captions/v1/{session_id}/{language}/transcript.{json,vtt}
  transcript_key TEXT,
  vtt_key        TEXT,
  started_at    INTEGER,
  completed_at  INTEGER,
  updated_at    INTEGER NOT NULL,
  UNIQUE (session_id, language)
);

CREATE TABLE IF NOT EXISTS parlvu_caption_segment (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  language   TEXT NOT NULL CHECK (language IN ('en', 'fr', 'fl')),
  seq        INTEGER NOT NULL,
  start_ms   INTEGER NOT NULL CHECK (start_ms >= 0),
  end_ms     INTEGER NOT NULL CHECK (end_ms > start_ms),
  text       TEXT NOT NULL,
  confidence REAL,
  created_at INTEGER NOT NULL,
  UNIQUE (session_id, language, seq)
);

CREATE INDEX IF NOT EXISTS idx_parlvu_caption_segment_timeline
  ON parlvu_caption_segment (session_id, language, start_ms);

CREATE INDEX IF NOT EXISTS idx_parlvu_caption_track_status
  ON parlvu_caption_track (status, updated_at);
