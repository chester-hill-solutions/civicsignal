-- Extend the existing evidence and observation stores to bills. SQLite cannot
-- alter a CHECK constraint in place. Both tables are children of the file and
-- workspace, with no inbound foreign keys; replace them without disabling FKs.
CREATE TABLE policy_file_source_evidence_bill_migration (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('committee', 'hansard', 'bill')),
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

INSERT INTO policy_file_source_evidence_bill_migration SELECT * FROM policy_file_source_evidence;
DROP TABLE policy_file_source_evidence;
ALTER TABLE policy_file_source_evidence_bill_migration RENAME TO policy_file_source_evidence;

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

-- Keep bill records metadata-only even for writes outside the service.
CREATE TRIGGER policy_file_source_evidence_bill_metadata_only
BEFORE INSERT ON policy_file_source_evidence
WHEN NEW.source = 'bill'
BEGIN
  SELECT RAISE(ABORT, 'bill evidence must contain only catalogue metadata')
  WHERE NEW.excerpt IS NOT NULL OR NEW.anchors_json IS NOT NULL
    OR NEW.chamber IS NOT NULL OR NEW.speaker IS NOT NULL
    OR NEW.kind <> 'bill' OR NEW.revision_basis <> 'metadata-fingerprint-v1'
    OR length(NEW.revision_id) <> 64 OR NEW.revision_id GLOB '*[^0-9a-f]*'
    OR json_type(NEW.metadata_json, '$.session') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.key') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.status') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.status'))) NOT BETWEEN 1 AND 1000
    OR json_type(NEW.metadata_json, '$.legisInfoId') IS NOT 'integer'
    OR json_extract(NEW.metadata_json, '$.legisInfoId') NOT BETWEEN 1 AND 9007199254740991
    OR COALESCE(json_type(NEW.metadata_json, '$.firstReadingDate') NOT IN ('text', 'null'), 1)
    OR json_extract(NEW.metadata_json, '$.firstReadingDate') IS NOT NEW.source_date
    OR NEW.source_id <> json_extract(NEW.metadata_json, '$.session') || '/' || json_extract(NEW.metadata_json, '$.key')
    OR json_remove(NEW.metadata_json, '$.session', '$.key', '$.status', '$.legisInfoId', '$.firstReadingDate') <> '{}';
END;

CREATE TABLE policy_file_source_evidence_observation_bill_migration (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('statute', 'committee', 'hansard', 'bill')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 500),
  revision_id TEXT NOT NULL CHECK (length(revision_id) BETWEEN 1 AND 500),
  revision_basis TEXT NOT NULL CHECK (revision_basis IN (
    'source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1',
    'legacy-metadata-fingerprint-v1'
  )),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  observation_id TEXT NOT NULL CHECK (length(observation_id) = 36),
  observed_at TEXT NOT NULL,
  CHECK (source <> 'bill' OR revision_basis = 'metadata-fingerprint-v1'),
  PRIMARY KEY (workspace_id, file_id, source, source_id, revision_id, revision_basis, language, observation_id),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

INSERT INTO policy_file_source_evidence_observation_bill_migration SELECT * FROM policy_file_source_evidence_observation;
DROP TABLE policy_file_source_evidence_observation;
ALTER TABLE policy_file_source_evidence_observation_bill_migration RENAME TO policy_file_source_evidence_observation;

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
