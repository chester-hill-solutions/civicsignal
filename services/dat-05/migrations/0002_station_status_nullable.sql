-- HYDAT has nine stations with no hydrometric status; serve the absence
-- rather than invent one. The table is empty until the first dataset activates.
ALTER TABLE dat05_stations RENAME TO dat05_stations_not_null;
CREATE TABLE dat05_stations (
  revision TEXT NOT NULL,
  station TEXT NOT NULL,
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  status TEXT,
  latitude REAL,
  longitude REAL,
  drainage_area REAL,
  real_time INTEGER NOT NULL,
  PRIMARY KEY (revision, station)
);
DROP TABLE dat05_stations_not_null;
