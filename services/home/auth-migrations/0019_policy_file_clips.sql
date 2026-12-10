-- ParlVu clip records and copied excerpts (S6 of the live surface).
--
-- A clip is a record against official playback, never media: it stores stream
-- clock timestamps, the copied transcript excerpt(s) and links to the official
-- player and record. Excerpts have no TTL because they are what survives
-- transcript purge. Deleting the policy file cascades both tables. Deleting the
-- author only clears attribution.
--
-- UNIQUE(workspace_id, file_id, operation_id) makes a retried save a replay,
-- never a second row. The overlap index serves the duplicate query on
-- (workspace, file, session) intervals.

CREATE TABLE policy_file_clip (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  session_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  official_url TEXT NOT NULL CHECK (length(official_url) BETWEEN 1 AND 1500),
  in_ms INTEGER NOT NULL,
  out_ms INTEGER NOT NULL CHECK (out_ms > in_ms),
  clock_source TEXT NOT NULL CHECK (clock_source IN ('stream', 'asr', 'wall')),
  asr_offset_ms INTEGER NOT NULL DEFAULT 0,
  note TEXT CHECK (length(note) <= 4000),
  author_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  asr_model TEXT,
  asr_version TEXT,
  confidence_flag TEXT CHECK (confidence_flag IN ('high', 'medium', 'low', 'unknown')),
  transcript_available INTEGER NOT NULL CHECK (transcript_available IN (0, 1)),
  official_record_url TEXT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, file_id, operation_id)
);

CREATE INDEX policy_file_clip_file_created
  ON policy_file_clip(workspace_id, file_id, created_at DESC);
CREATE INDEX policy_file_clip_overlap
  ON policy_file_clip(workspace_id, file_id, session_key, in_ms, out_ms);

CREATE TABLE policy_file_clip_excerpt (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES policy_file_clip(id) ON DELETE CASCADE,
  language TEXT CHECK (language IN ('en', 'fr', 'und')),
  track TEXT CHECK (track IN ('fl', 'en', 'fr')),
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
  text TEXT NOT NULL CHECK (length(text) <= 4000),
  asr_model TEXT,
  asr_version TEXT,
  confidence_flag TEXT CHECK (confidence_flag IN ('high', 'medium', 'low', 'unknown')),
  created_at INTEGER NOT NULL
);

CREATE INDEX policy_file_clip_excerpt_clip ON policy_file_clip_excerpt(clip_id);
