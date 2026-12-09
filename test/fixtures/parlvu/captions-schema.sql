-- TEST FIXTURE ONLY. Mirrors the caption capture service's schema
-- (services/parlvu-captions/migrations/0001_captions.sql on the capture
-- branch as of 2026-12-09). It is not a product migration: the capture
-- service owns the real tables in CAPTIONS_DB. The sitting-answer tests apply
-- this to an in-memory SQLite so the read contract is exercised end to end.

CREATE TABLE IF NOT EXISTS caption_run (
  id                  TEXT PRIMARY KEY,
  content_entity_id   TEXT NOT NULL,
  event_date          TEXT NOT NULL,
  title               TEXT NOT NULL,
  track               TEXT NOT NULL CHECK (track IN ('fl', 'en', 'fr')),
  mode                TEXT NOT NULL CHECK (mode IN ('backfill', 'live')),
  player_url          TEXT NOT NULL,
  playlist_url        TEXT NOT NULL,
  media_start_at      TEXT NOT NULL,
  pre_roll_ms         INTEGER NOT NULL DEFAULT 0,
  model               TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('pending', 'running', 'complete', 'failed')),
  last_sequence       INTEGER,
  last_source_end_ms  INTEGER,
  audio_ms            INTEGER NOT NULL DEFAULT 0,
  speech_ms           INTEGER NOT NULL DEFAULT 0,
  segments            INTEGER NOT NULL DEFAULT 0,
  asr_calls           INTEGER NOT NULL DEFAULT 0,
  neurons             REAL NOT NULL DEFAULT 0,
  idle_polls          INTEGER NOT NULL DEFAULT 0,
  vtt_key             TEXT,
  manifest_key        TEXT,
  first_published_at  INTEGER,
  published_through_ms INTEGER,
  updated_at          INTEGER NOT NULL,
  ended_at            INTEGER,
  last_error          TEXT,
  UNIQUE (content_entity_id, event_date, track)
);

CREATE INDEX IF NOT EXISTS idx_caption_run_date ON caption_run (event_date);
CREATE INDEX IF NOT EXISTS idx_caption_run_status ON caption_run (status, updated_at);

CREATE TABLE IF NOT EXISTS caption_segment (
  id             TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL,
  sequence       INTEGER NOT NULL,
  source_start_ms INTEGER NOT NULL,
  source_end_ms  INTEGER NOT NULL,
  start_ms       INTEGER NOT NULL,
  end_ms         INTEGER NOT NULL,
  language       TEXT NOT NULL CHECK (language IN ('en', 'fr', 'und')),
  text           TEXT NOT NULL,
  audio_sha256   TEXT NOT NULL,
  model          TEXT NOT NULL,
  avg_logprob    REAL,
  no_speech_prob REAL,
  observed_at    INTEGER NOT NULL,
  published_at   INTEGER NOT NULL,
  UNIQUE (run_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_caption_segment_run ON caption_segment (run_id, sequence);
CREATE INDEX IF NOT EXISTS idx_caption_segment_audio ON caption_segment (audio_sha256);
