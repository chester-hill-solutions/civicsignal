CREATE TABLE IF NOT EXISTS hansard_speeches (
  id          TEXT PRIMARY KEY,
  corpus_id   TEXT NOT NULL,
  speaker     TEXT NOT NULL,
  party       TEXT,
  sitting_date TEXT NOT NULL,
  excerpt     TEXT NOT NULL,
  source_url  TEXT NOT NULL,
  topics      TEXT,
  search_text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hansard_search ON hansard_speeches (search_text);
CREATE INDEX IF NOT EXISTS idx_hansard_date ON hansard_speeches (sitting_date);
