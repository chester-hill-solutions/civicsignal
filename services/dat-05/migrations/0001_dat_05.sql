-- DAT-05: the hosted HYDAT bulk lane's serving database.
-- Rows are revision-tagged; exactly one revision is active, and serving always
-- reads the active one. Older revisions are pruned after a newer one activates.

CREATE TABLE dat05_releases (
  release_id TEXT PRIMARY KEY,
  release_date TEXT NOT NULL,
  member_sha256 TEXT NOT NULL,
  member_bytes INTEGER NOT NULL,
  zip_sha256 TEXT NOT NULL,
  zip_bytes INTEGER NOT NULL,
  stations INTEGER NOT NULL,
  internal_release TEXT NOT NULL,
  retained_at TEXT NOT NULL
);

CREATE TABLE dat05_datasets (
  revision TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES dat05_releases(release_id),
  package_manifest_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  stations INTEGER NOT NULL,
  first_year INTEGER,
  last_year INTEGER,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1))
);

CREATE UNIQUE INDEX dat05_datasets_one_active ON dat05_datasets(active) WHERE active = 1;

CREATE TABLE dat05_stations (
  revision TEXT NOT NULL,
  station TEXT NOT NULL,
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  status TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  drainage_area REAL,
  real_time INTEGER NOT NULL,
  PRIMARY KEY (revision, station)
);

-- One row per station, series and year: the rowid range of that year in the
-- retained HYDAT, so serving reads a few pages instead of a gigabyte.
CREATE TABLE dat05_series (
  revision TEXT NOT NULL,
  station TEXT NOT NULL,
  series TEXT NOT NULL CHECK (series IN ('flow', 'level')),
  year INTEGER NOT NULL,
  first_rowid INTEGER NOT NULL,
  last_rowid INTEGER NOT NULL,
  months INTEGER NOT NULL,
  days INTEGER NOT NULL,
  PRIMARY KEY (revision, station, series, year)
);
