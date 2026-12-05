-- Search-only index. The raw full text is never returned by the API.
CREATE TABLE IF NOT EXISTS hansard_search (
  id TEXT PRIMARY KEY,
  corpus_id TEXT NOT NULL,
  search_text_full TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hansard_search_full ON hansard_search (search_text_full);
