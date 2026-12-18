-- Extend source evidence and observations to metadata-only consultations
-- (D-08, 2026-12-18). SQLite cannot alter a CHECK constraint in place.
-- Both tables are children of the file and workspace, with no inbound
-- foreign keys; replace them without disabling FKs and preserve all rows.
CREATE TABLE policy_file_source_evidence_consultation_migration (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('committee', 'hansard', 'bill', 'consultation')),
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
  attribution TEXT NOT NULL CHECK (length(attribution) BETWEEN 1 AND 1600),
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

INSERT INTO policy_file_source_evidence_consultation_migration SELECT * FROM policy_file_source_evidence;
DROP TABLE policy_file_source_evidence;
ALTER TABLE policy_file_source_evidence_consultation_migration RENAME TO policy_file_source_evidence;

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

-- Keep consultation records metadata-only even for writes outside the service.
-- D-08 approved scope only: no descriptions, reports, participation notices,
-- submissions, excerpts or free-text bodies.
CREATE TRIGGER policy_file_source_evidence_consultation_metadata_only
BEFORE INSERT ON policy_file_source_evidence
WHEN NEW.source = 'consultation'
BEGIN
  SELECT RAISE(ABORT, 'consultation evidence must contain only catalogue metadata')
  WHERE NEW.excerpt IS NOT NULL OR NEW.anchors_json IS NOT NULL
    OR NEW.chamber IS NOT NULL OR NEW.speaker IS NOT NULL
    OR NEW.kind <> 'consultation' OR NEW.revision_basis <> 'metadata-fingerprint-v1'
    OR length(NEW.revision_id) <> 64 OR NEW.revision_id GLOB '*[^0-9a-f]*'
    OR length(NEW.metadata_json) > 8192
    OR length(trim(NEW.source_id)) NOT BETWEEN 1 AND 500
    OR length(trim(NEW.title)) NOT BETWEEN 1 AND 500
    OR length(trim(NEW.citation)) NOT BETWEEN 1 AND 1000
    OR length(NEW.attribution) NOT BETWEEN 1 AND 1600
    OR length(NEW.observed_at) < 1
    OR NEW.language NOT IN ('en', 'fr')
    OR json_type(NEW.metadata_json, '$.id') IS NOT 'text'
    OR NEW.source_id IS NOT json_extract(NEW.metadata_json, '$.id')
    OR json_type(NEW.metadata_json, '$.ownerOrg') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.ownerOrg'))) NOT BETWEEN 1 AND 200
    OR json_type(NEW.metadata_json, '$.registrationNumber') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.registrationNumber'))) NOT BETWEEN 1 AND 100
    OR json_type(NEW.metadata_json, '$.language') IS NOT 'text'
    OR NEW.language IS NOT json_extract(NEW.metadata_json, '$.language')
    OR json_type(NEW.metadata_json, '$.title') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.title'))) NOT BETWEEN 1 AND 500
    OR NEW.title IS NOT json_extract(NEW.metadata_json, '$.title')
    OR json_type(NEW.metadata_json, '$.issuer') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.issuer'))) NOT BETWEEN 1 AND 300
    OR json_type(NEW.metadata_json, '$.statusCode') IS NOT 'text'
    OR length(json_extract(NEW.metadata_json, '$.statusCode')) NOT BETWEEN 1 AND 3
    OR json_type(NEW.metadata_json, '$.status') IS NOT 'text'
    OR length(trim(json_extract(NEW.metadata_json, '$.status'))) NOT BETWEEN 1 AND 200
    OR COALESCE(json_type(NEW.metadata_json, '$.startDate') NOT IN ('text', 'null'), 1)
    OR COALESCE(json_type(NEW.metadata_json, '$.endDate') NOT IN ('text', 'null'), 1)
    OR NEW.source_date IS NOT json_extract(NEW.metadata_json, '$.startDate')
    OR json_type(NEW.metadata_json, '$.officialUrl') IS NOT 'text'
    OR NEW.official_url IS NOT json_extract(NEW.metadata_json, '$.officialUrl')
    OR json_type(NEW.metadata_json, '$.sourceLinkKind') IS NOT 'text'
    OR json_extract(NEW.metadata_json, '$.sourceLinkKind') NOT IN ('official', 'third-party-wrapper', 'missing', 'unparsable')
    OR json_type(NEW.metadata_json, '$.sourceLinkGap') NOT IN ('true', 'false')
    OR json_type(NEW.metadata_json, '$.observedAt') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.revision') IS NOT 'integer'
    OR json_extract(NEW.metadata_json, '$.revision') NOT BETWEEN 0 AND 9007199254740991
    OR json_type(NEW.metadata_json, '$.firstObservedAt') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.attribution') IS NOT 'text'
    OR NEW.attribution IS NOT json_extract(NEW.metadata_json, '$.attribution')
    OR json_type(NEW.metadata_json, '$.licence') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.licenceUrl') IS NOT 'text'
    OR json_type(NEW.metadata_json, '$.datasetUrl') IS NOT 'text'
    OR json_extract(NEW.metadata_json, '$.licence') IS NOT 'Open Government Licence – Canada'
    OR json_extract(NEW.metadata_json, '$.licenceUrl') IS NOT 'https://open.canada.ca/en/open-government-licence-canada'
    OR json_extract(NEW.metadata_json, '$.datasetUrl') IS NOT 'https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d'
    OR NOT (
      (json_extract(NEW.metadata_json, '$.sourceLinkKind') = 'official'
        AND json_type(NEW.metadata_json, '$.sourceLinkGap') = 'false')
      OR (json_extract(NEW.metadata_json, '$.sourceLinkKind') IN ('third-party-wrapper', 'missing', 'unparsable')
        AND json_type(NEW.metadata_json, '$.sourceLinkGap') = 'true'
        AND json_extract(NEW.metadata_json, '$.officialUrl') = 'https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d')
    )
    OR json_remove(NEW.metadata_json,
      '$.id', '$.ownerOrg', '$.registrationNumber', '$.language', '$.title', '$.issuer', '$.statusCode',
      '$.status', '$.startDate', '$.endDate', '$.officialUrl', '$.sourceLinkKind', '$.sourceLinkGap',
      '$.observedAt', '$.revision', '$.firstObservedAt', '$.attribution', '$.licence', '$.licenceUrl',
      '$.datasetUrl') <> '{}';
END;

CREATE TABLE policy_file_source_evidence_observation_consultation_migration (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('statute', 'committee', 'hansard', 'bill', 'consultation')),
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
  CHECK (source <> 'consultation' OR revision_basis = 'metadata-fingerprint-v1'),
  PRIMARY KEY (workspace_id, file_id, source, source_id, revision_id, revision_basis, language, observation_id),
  FOREIGN KEY (workspace_id) REFERENCES workspace(id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);

INSERT INTO policy_file_source_evidence_observation_consultation_migration SELECT * FROM policy_file_source_evidence_observation;
DROP TABLE policy_file_source_evidence_observation;
ALTER TABLE policy_file_source_evidence_observation_consultation_migration RENAME TO policy_file_source_evidence_observation;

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
