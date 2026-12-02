-- REG-05: publisher-listed consultation outcome ("What we heard") reports.
-- One row per report keeps the stable publisher identity; one row per language
-- edition keeps its content-addressed capture. Verified editions are append-only:
-- a later partial run may add an edition but never downgrades or deletes one.
CREATE TABLE consultation_outcome_reports (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source='canada'),
  registration_number TEXT NOT NULL,
  owner_org TEXT NOT NULL,
  report_hash TEXT NOT NULL CHECK (length(report_hash)=64),
  editions_verified INTEGER NOT NULL CHECK (editions_verified IN (1,2)),
  catalogue_revision TEXT NOT NULL,
  catalogue_observed_at TEXT NOT NULL,
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  last_selected_at TEXT NOT NULL
);

CREATE TABLE consultation_outcome_editions (
  report_id TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en','fr')),
  status TEXT NOT NULL CHECK (status IN ('verified','not-outcome-report','verification-page',
    'missing-link','unrecognized-link-kind','unrecognized-host','unrecognized-url','insecure-url',
    'redirect-refused','http-error','fetch-error','archive-budget','request-budget')),
  published_url TEXT,
  source_url TEXT,
  final_url TEXT,
  media_type TEXT,
  body_sha256 TEXT CHECK (body_sha256 IS NULL OR length(body_sha256)=64),
  body_bytes INTEGER CHECK (body_bytes IS NULL OR body_bytes > 0),
  object_key TEXT,
  checked_at TEXT NOT NULL,
  catalogue_revision TEXT NOT NULL,
  catalogue_observed_at TEXT NOT NULL,
  detail TEXT,
  PRIMARY KEY (report_id, language),
  CHECK ((status='verified') = (body_sha256 IS NOT NULL AND body_bytes IS NOT NULL AND object_key IS NOT NULL)),
  CHECK (object_key IS NULL OR object_key = 'consultations/outcomes/' || body_sha256 || '.html')
);
CREATE INDEX consultation_outcome_editions_by_status ON consultation_outcome_editions(status,report_id);

-- A run records one observation of one selection. The result hash makes a retry
-- of the same occurrence a no-op instead of a second set of writes.
CREATE TABLE consultation_outcome_runs (
  id TEXT PRIMARY KEY CHECK (length(id)=64),
  observed_at TEXT NOT NULL,
  catalogue_revision TEXT NOT NULL,
  catalogue_observed_at TEXT NOT NULL,
  window_start TEXT NOT NULL,
  result_hash TEXT NOT NULL CHECK (length(result_hash)=64),
  coverage TEXT NOT NULL CHECK (coverage IN ('complete','degraded')),
  candidates INTEGER NOT NULL,
  checks INTEGER NOT NULL,
  verified INTEGER NOT NULL,
  reused INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  committed_at TEXT NOT NULL
);

-- Attempts keep the honest per-edition outcome of a run, including the ones that
-- must not overwrite a verified edition.
CREATE TABLE consultation_outcome_attempts (
  run_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en','fr')),
  source_url TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  detail TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (run_id, report_id, language)
);
CREATE INDEX consultation_outcome_attempts_by_status ON consultation_outcome_attempts(status);
