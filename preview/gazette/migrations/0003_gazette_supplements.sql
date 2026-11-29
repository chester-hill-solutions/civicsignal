CREATE TABLE IF NOT EXISTS gazette_supplement_records (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  issue_date TEXT NOT NULL,
  volume INTEGER NOT NULL CHECK (volume > 0),
  supplement_number INTEGER NOT NULL CHECK (supplement_number > 0),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  search_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS gazette_supplement_scope
ON gazette_supplement_records (language, issue_date, volume, supplement_number);
