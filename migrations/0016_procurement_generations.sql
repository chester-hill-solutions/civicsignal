-- Add versioned storage keys without replacing the existing read-model tables.
-- Canonical identities remain in dedicated columns; the original unique keys
-- are namespaced only for newly staged generations. Backfill every legacy row
-- to the generation already selected by the last-good pointer. With no pointer,
-- legacy rows are deliberately unpublished and public readers fail closed.
ALTER TABLE procurement_materialization ADD COLUMN generation_id TEXT;
UPDATE procurement_materialization
SET generation_id = 'legacy:' || generation
WHERE id = 1 AND generation_id IS NULL;

ALTER TABLE procurement_sources ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_sources ADD COLUMN canonical_source_url TEXT;
UPDATE procurement_sources
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_source_url = source_url;

ALTER TABLE procurement_chains ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chains ADD COLUMN canonical_chain_id TEXT;
UPDATE procurement_chains
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id;

ALTER TABLE procurement_chain_roles ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chain_roles ADD COLUMN canonical_chain_id TEXT;
UPDATE procurement_chain_roles
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id;

ALTER TABLE procurement_chain_editions ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chain_editions ADD COLUMN canonical_chain_id TEXT;
UPDATE procurement_chain_editions
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id;

ALTER TABLE procurement_chain_changes ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chain_changes ADD COLUMN canonical_chain_id TEXT;
ALTER TABLE procurement_chain_changes ADD COLUMN canonical_change_id TEXT;
UPDATE procurement_chain_changes
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id,
    canonical_change_id = change_id;

ALTER TABLE procurement_chain_awards ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chain_awards ADD COLUMN canonical_chain_id TEXT;
ALTER TABLE procurement_chain_awards ADD COLUMN canonical_award_id TEXT;
UPDATE procurement_chain_awards
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id,
    canonical_award_id = award_id;

ALTER TABLE procurement_chain_proactive ADD COLUMN generation_id TEXT;
ALTER TABLE procurement_chain_proactive ADD COLUMN canonical_chain_id TEXT;
UPDATE procurement_chain_proactive
SET generation_id = COALESCE((SELECT generation_id FROM procurement_materialization WHERE id=1), 'unpublished'),
    canonical_chain_id = chain_id;

CREATE INDEX idx_procurement_sources_generation ON procurement_sources (generation_id, canonical_source_url);
CREATE INDEX idx_procurement_chains_generation_stage ON procurement_chains (generation_id, stage, closing_at);
CREATE INDEX idx_procurement_chains_generation_changed ON procurement_chains (generation_id, updated_at DESC);
CREATE INDEX idx_procurement_chain_roles_generation_org ON procurement_chain_roles (generation_id, org_id, role);
CREATE INDEX idx_procurement_chain_roles_generation_chain ON procurement_chain_roles (generation_id, chain_id);
CREATE INDEX idx_procurement_chain_editions_generation_chain ON procurement_chain_editions (generation_id, chain_id, published_at);
CREATE INDEX idx_procurement_chain_changes_generation_chain ON procurement_chain_changes (generation_id, chain_id, changed_at DESC);
CREATE INDEX idx_procurement_chain_awards_generation_chain ON procurement_chain_awards (generation_id, chain_id, contract_number);
CREATE INDEX idx_procurement_chain_proactive_generation_chain ON procurement_chain_proactive (generation_id, chain_id, reporting_period);

CREATE TABLE IF NOT EXISTS procurement_generations (
  generation_id    TEXT PRIMARY KEY,
  state            TEXT NOT NULL CHECK (state IN ('staging','published')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  lease_expires_at TEXT,
  published_at     TEXT,
  superseded_at    TEXT
);
CREATE INDEX idx_procurement_generations_state ON procurement_generations (state, lease_expires_at);
CREATE INDEX idx_procurement_generations_superseded ON procurement_generations (state, superseded_at);

-- The generation already named by the last-good pointer is the only one that
-- may have been publicly readable before 0016. Older rows are adopted
-- conservatively by garbage collection rather than deleted during migration.
INSERT OR IGNORE INTO procurement_generations
  (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
SELECT generation_id, 'published', COALESCE(completed_at, as_of), COALESCE(completed_at, as_of),
       NULL, COALESCE(completed_at, as_of), NULL
FROM procurement_materialization
WHERE id=1 AND generation_id IS NOT NULL;
