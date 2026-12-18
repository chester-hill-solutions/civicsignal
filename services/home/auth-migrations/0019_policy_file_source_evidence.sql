-- M15 — immutable, revision-addressed source evidence.
-- Existing statute rows remain in policy_file_evidence and receive a runtime
-- legacy metadata-fingerprint projection; this migration does not rewrite them.
ALTER TABLE policy_file_evidence ADD COLUMN revision_id TEXT;
ALTER TABLE policy_file_evidence ADD COLUMN revision_basis TEXT CHECK (
  revision_basis IS NULL OR revision_basis IN (
    'source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1'
  )
);
ALTER TABLE policy_file_evidence ADD COLUMN anchors_json TEXT CHECK (
  anchors_json IS NULL OR json_valid(anchors_json)
);

-- The stable statute identity row remains the parent of provision watches.
-- Further immutable revisions live here, under that same existing statute
-- backing store; this is not a second source-family store.
CREATE TABLE policy_file_evidence_revision (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  corpus_id TEXT NOT NULL CHECK (corpus_id = 'statutes-canada'),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 240),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  revision_id TEXT NOT NULL CHECK (length(revision_id) BETWEEN 1 AND 500),
  revision_basis TEXT NOT NULL CHECK (revision_basis IN (
    'source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1'
  )),
  act TEXT NOT NULL CHECK (length(act) BETWEEN 1 AND 200),
  section TEXT NOT NULL CHECK (length(section) BETWEEN 1 AND 60),
  citation TEXT NOT NULL CHECK (length(citation) BETWEEN 1 AND 240),
  source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 1500),
  attribution TEXT NOT NULL CHECK (length(attribution) BETWEEN 1 AND 500),
  excerpt TEXT CHECK (length(excerpt) <= 1800),
  anchors_json TEXT CHECK (anchors_json IS NULL OR json_valid(anchors_json)),
  observed_at TEXT NOT NULL,
  -- Preserve the actor identity on immutable revisions even after account deletion.
  saved_by TEXT,
  saved_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, file_id, corpus_id, source_id, language, revision_id, revision_basis),
  FOREIGN KEY (workspace_id, file_id, corpus_id, source_id, language)
    REFERENCES policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language) ON DELETE CASCADE
);

CREATE INDEX policy_file_evidence_revision_recent_idx
  ON policy_file_evidence_revision(workspace_id, file_id, source_id, language, saved_at DESC);

CREATE TRIGGER policy_file_evidence_revision_no_update
BEFORE UPDATE ON policy_file_evidence_revision
BEGIN
  SELECT RAISE(ABORT, 'policy file evidence revisions are append-only');
END;

CREATE TRIGGER policy_file_evidence_revision_no_delete
BEFORE DELETE ON policy_file_evidence_revision
BEGIN
  SELECT RAISE(ABORT, 'policy file evidence revisions are append-only');
END;

-- Current supported feed families without an existing durable source-specific
-- reference store. Gazette and statute evidence continue using their existing
-- backing tables. Committee remains metadata-only unless a server-side rights
-- decision explicitly permits one bounded excerpt; Hansard excerpts cap at 400.
CREATE TABLE policy_file_source_evidence (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('committee', 'hansard')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 500),
  revision_id TEXT NOT NULL CHECK (length(revision_id) BETWEEN 1 AND 500),
  revision_basis TEXT NOT NULL CHECK (revision_basis IN (
    'source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1'
  )),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 80),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 1000),
  citation TEXT NOT NULL CHECK (length(citation) BETWEEN 1 AND 1000),
  official_url TEXT NOT NULL CHECK (length(official_url) BETWEEN 1 AND 1500),
  source_date TEXT CHECK (source_date IS NULL OR length(source_date) <= 80),
  chamber TEXT CHECK (chamber IS NULL OR chamber IN ('house', 'senate')),
  speaker TEXT CHECK (speaker IS NULL OR length(speaker) <= 300),
  attribution TEXT NOT NULL CHECK (length(attribution) BETWEEN 1 AND 500),
  excerpt TEXT CHECK (excerpt IS NULL OR length(excerpt) <= 400),
  anchors_json TEXT CHECK (anchors_json IS NULL OR json_valid(anchors_json)),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
  observed_at TEXT NOT NULL,
  -- Auth identity is historical attribution, not a cascading relationship.
  saved_by TEXT,
  saved_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (workspace_id, file_id, source, source_id, revision_id, revision_basis, language),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX policy_file_source_evidence_recent_idx
  ON policy_file_source_evidence(workspace_id, file_id, source, saved_at DESC, source_id, language);

CREATE TRIGGER policy_file_source_evidence_no_update
BEFORE UPDATE ON policy_file_source_evidence
BEGIN
  SELECT RAISE(ABORT, 'policy file source evidence is append-only');
END;

CREATE TRIGGER policy_file_source_evidence_no_delete
BEFORE DELETE ON policy_file_source_evidence
BEGIN
  SELECT RAISE(ABORT, 'policy file source evidence is append-only');
END;

-- Re-observations are provenance, not fabricated content revisions. The
-- observation ID is carried in the actor-scoped proof, so proof replay is
-- idempotent while a fresh server observation can append one provenance row.
CREATE TABLE policy_file_source_evidence_observation (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('statute', 'committee', 'hansard')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 500),
  revision_id TEXT NOT NULL CHECK (length(revision_id) BETWEEN 1 AND 500),
  revision_basis TEXT NOT NULL CHECK (revision_basis IN (
    'source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1',
    'legacy-metadata-fingerprint-v1'
  )),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  observation_id TEXT NOT NULL CHECK (length(observation_id) = 36),
  observed_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, file_id, source, source_id, revision_id, revision_basis, language, observation_id),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX policy_file_source_evidence_observation_idx
  ON policy_file_source_evidence_observation(workspace_id, file_id, source, source_id, revision_id, language, observed_at);

CREATE TRIGGER policy_file_source_evidence_observation_no_update
BEFORE UPDATE ON policy_file_source_evidence_observation
BEGIN
  SELECT RAISE(ABORT, 'source evidence observations are append-only');
END;

CREATE TRIGGER policy_file_source_evidence_observation_no_delete
BEFORE DELETE ON policy_file_source_evidence_observation
BEGIN
  SELECT RAISE(ABORT, 'source evidence observations are append-only');
END;
